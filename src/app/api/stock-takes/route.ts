import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { stockTakes, stockTakeItems, warehouseStock, items, warehouses, users } from '@/lib/db/schema'
import { eq, and, desc, sql, ilike } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireQuota } from '@/lib/db/storage-quota'
import { authWithCompany } from '@/lib/auth'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { stockTakesListSchema, createStockTakeSchema } from '@/lib/validation/schemas/stock'
import { toDbAmount } from '@/lib/money'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { findServiceItems } from '@/lib/items/item-kind'

// GET - List stock takes with pagination and filters
export async function GET(request: NextRequest) {
  const parsed = validateSearchParams(request, stockTakesListSchema)
  if (!parsed.success) return parsed.response
  const { page, pageSize, search, status, warehouseId } = parsed.data

  const result = await withAuthTenant(async (session, db) => {
    const conditions = [eq(stockTakes.tenantId, session.user.tenantId)]

    // Station 1.9b: a scoped person sees only the counts of the stock
    // locations of their own branches. The helper holds the rule, so it is
    // never written by hand here.
    const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
    if (scoped) conditions.push(scoped)

    if (status) conditions.push(eq(stockTakes.status, status))
    if (warehouseId) conditions.push(eq(stockTakes.warehouseId, warehouseId))
    if (search) conditions.push(ilike(stockTakes.countNo, `%${escapeLikePattern(search)}%`))

    const [countResult] = await db.select({ count: sql<number>`count(*)` })
      .from(stockTakes)
      .leftJoin(warehouses, eq(stockTakes.warehouseId, warehouses.id))
      .where(and(...conditions))

    const total = Number(countResult.count)
    const totalPages = Math.ceil(total / pageSize)

    const data = await db.select({
      id: stockTakes.id,
      countNo: stockTakes.countNo,
      warehouseId: stockTakes.warehouseId,
      warehouseName: warehouses.name,
      status: stockTakes.status,
      countType: stockTakes.countType,
      totalItems: stockTakes.totalItems,
      itemsCounted: stockTakes.itemsCounted,
      varianceCount: stockTakes.varianceCount,
      totalVarianceValue: stockTakes.totalVarianceValue,
      createdBy: stockTakes.createdBy,
      createdByName: users.fullName,
      createdAt: stockTakes.createdAt,
      completedAt: stockTakes.completedAt,
    })
      .from(stockTakes)
      .leftJoin(warehouses, eq(stockTakes.warehouseId, warehouses.id))
      .leftJoin(users, eq(stockTakes.createdBy, users.id))
      .where(and(...conditions))
      .orderBy(desc(stockTakes.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize)

    return {
      data,
      pagination: { page, pageSize, total, totalPages },
    }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(result)
}

// POST - Create new stock take
export async function POST(request: NextRequest) {
  try {
  const parsed = await validateBody(request, createStockTakeSchema)
  if (!parsed.success) return parsed.response
  const body = parsed.data

  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
  if (quotaError) return quotaError

  const result = await withAuthTenantTransaction(async (session, tx) => {
    const permError = requirePermission(session, 'manageInventory')
    if (permError) return { error: permError }

    // Station 1.9b: the count happens in the stock location of the request,
    // so that location has to be inside the scope of the person BEFORE
    // anything is written.
    const [countWarehouse] = await tx.select({ branchId: warehouses.branchId })
      .from(warehouses)
      .where(and(eq(warehouses.id, body.warehouseId), eq(warehouses.tenantId, session.user.tenantId)))
      .limit(1)
    requireBranchAccess(scopeOf(session), countWarehouse?.branchId ?? null)

    // The currency of the tenant decides the number of decimals of the unit cost below.
    const currency = await getTenantCurrency(tx, session.user.tenantId)

    // Advisory lock for atomic count number generation
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('stock_take_' || ${session.user.tenantId}))`)

    // Generate count number
    const today = new Date()
    const dateStr = today.toISOString().slice(0, 10).replace(/-/g, '')
    const existing = await tx
      .select({ countNo: stockTakes.countNo })
      .from(stockTakes)
      .where(and(
        eq(stockTakes.tenantId, session.user.tenantId),
        sql`${stockTakes.countNo} LIKE ${'SC-' + dateStr + '-%'}`
      ))

    const nextSeq = existing.length + 1
    const countNo = `SC-${dateStr}-${String(nextSeq).padStart(3, '0')}`

    // Get warehouse stock items for auto-population
    const stockConditions = [
      eq(warehouseStock.warehouseId, body.warehouseId),
      eq(warehouseStock.tenantId, session.user.tenantId),
    ]

    // Build query for stock items with item info
    // Use costPrice if set, otherwise fall back to valuationRate (updated by purchases)
    const stockItems = await tx.select({
      itemId: warehouseStock.itemId,
      itemName: items.name,
      itemSku: items.sku,
      currentStock: warehouseStock.currentStock,
      costPrice: sql<string>`CASE WHEN COALESCE(${items.costPrice}, 0) > 0 THEN ${items.costPrice} ELSE COALESCE(${items.valuationRate}, 0) END`,
      binLocation: warehouseStock.binLocation,
      categoryId: items.categoryId,
    })
      .from(warehouseStock)
      .innerJoin(items, eq(warehouseStock.itemId, items.id))
      .where(and(...stockConditions))
      .orderBy(items.name)

    // Salon 4.2: services carry no stock, so they are not counted.
    const serviceItems = await findServiceItems(
      tx,
      session.user.tenantId,
      stockItems.map((row) => row.itemId)
    )
    const serviceItemIds = new Set(serviceItems.map((item) => item.id))
    const countableItems = stockItems.filter((row) => !serviceItemIds.has(row.itemId))

    // Filter by category if specified
    let filteredItems = countableItems
    if (body.countType === 'category' && body.categoryId) {
      filteredItems = countableItems.filter(s => s.categoryId === body.categoryId)
    }

    // Create stock take
    const [stockTake] = await tx.insert(stockTakes).values({
      tenantId: session.user.tenantId,
      countNo,
      warehouseId: body.warehouseId,
      countType: body.countType || 'full',
      categoryId: body.categoryId || null,
      notes: body.notes || null,
      createdBy: session.user.id,
      totalItems: filteredItems.length,
    }).returning()

    // Create stock take items with expected quantities
    for (const si of filteredItems) {
      await tx.insert(stockTakeItems).values({
        tenantId: session.user.tenantId,
        stockTakeId: stockTake.id,
        itemId: si.itemId,
        itemName: si.itemName,
        itemSku: si.itemSku || null,
        binLocation: si.binLocation || null,
        expectedQuantity: si.currentStock,
        costPrice: toDbAmount(si.costPrice, currency, { integerDigits: 11 }),
      })
    }

    logAndBroadcast(session.user.tenantId, 'stock-take', 'created', stockTake.id)

    return { data: stockTake }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  return NextResponse.json(result.data, { status: 201 })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}
