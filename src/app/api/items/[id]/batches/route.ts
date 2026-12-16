import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { itemBatches, warehouses, suppliers, items } from '@/lib/db/schema'
import { eq, and, desc } from 'drizzle-orm'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateSearchParams, validateBody } from '@/lib/validation'
import { itemBatchesForItemListSchema, createItemBatchForItemSchema } from '@/lib/validation/schemas/items'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { findServiceItems, serviceItemResponse } from '@/lib/items/item-kind'

// GET - List batches for an item
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
  const parsedParams = validateSearchParams(request, itemBatchesForItemListSchema)
  if (!parsedParams.success) return parsedParams.response
  const { status, warehouseId } = parsedParams.data

  const result = await withAuthTenant(async (session, db) => {
    const conditions = [eq(itemBatches.itemId, id)]

    // Station 1.9b: a scoped person sees only the batches of the stock
    // locations of their own branches. The helper holds the rule (a batch
    // without a stock location belongs to no branch), so it is never
    // written by hand here.
    const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
    if (scoped) conditions.push(scoped)

    if (status) conditions.push(eq(itemBatches.status, status))
    if (warehouseId) conditions.push(eq(itemBatches.warehouseId, warehouseId))

    const data = await db.select({
      id: itemBatches.id,
      batchNumber: itemBatches.batchNumber,
      warehouseId: itemBatches.warehouseId,
      warehouseName: warehouses.name,
      manufacturingDate: itemBatches.manufacturingDate,
      expiryDate: itemBatches.expiryDate,
      initialQuantity: itemBatches.initialQuantity,
      currentQuantity: itemBatches.currentQuantity,
      supplierBatchNumber: itemBatches.supplierBatchNumber,
      supplierId: itemBatches.supplierId,
      supplierName: suppliers.name,
      status: itemBatches.status,
      notes: itemBatches.notes,
      createdAt: itemBatches.createdAt,
    })
      .from(itemBatches)
      .leftJoin(warehouses, eq(itemBatches.warehouseId, warehouses.id))
      .leftJoin(suppliers, eq(itemBatches.supplierId, suppliers.id))
      .where(and(...conditions))
      .orderBy(desc(itemBatches.createdAt))

    return data
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(result)
}

// POST - Create a new batch
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const parsed = await validateBody(request, createItemBatchForItemSchema)
  if (!parsed.success) return parsed.response
  const body = parsed.data

  const result = await withAuthTenantTransaction(async (session, tx) => {
    const permError = requirePermission(session, 'manageItems')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
    if (quotaError) return { error: quotaError }

    const [item] = await tx
      .select({ id: items.id })
      .from(items)
      .where(eq(items.id, id))
      .limit(1)

    if (!item) {
      return { error: NextResponse.json({ error: 'Item not found' }, { status: 404 }) }
    }

    // Salon 4.2: services carry no stock.
    const serviceItems = await findServiceItems(tx, session.user.tenantId, [id])
    if (serviceItems.length > 0) {
      return { error: NextResponse.json(serviceItemResponse(
        `"${serviceItems[0].name}" is a service and cannot have batches.`
      ), { status: 400 }) }
    }

    // Station 1.9b: the batch lands in the stock location of the request, so
    // that location has to be inside the scope of the person BEFORE the
    // insert. A batch without a stock location belongs to no branch, so only
    // a company-wide person may create one.
    const batchWarehouseId = body.warehouseId || null
    const [batchWarehouse] = batchWarehouseId
      ? await tx.select({ branchId: warehouses.branchId })
          .from(warehouses)
          .where(and(eq(warehouses.id, batchWarehouseId), eq(warehouses.tenantId, session.user.tenantId)))
          .limit(1)
      : []
    requireBranchAccess(scopeOf(session), batchWarehouse?.branchId ?? null)

    const [batch] = await tx.insert(itemBatches).values({
      tenantId: session.user.tenantId,
      itemId: id,
      batchNumber: body.batchNumber,
      warehouseId: batchWarehouseId,
      manufacturingDate: body.manufacturingDate || null,
      expiryDate: body.expiryDate || null,
      initialQuantity: body.initialQuantity.toString(),
      currentQuantity: body.initialQuantity.toString(),
      supplierBatchNumber: body.supplierBatchNumber || null,
      supplierId: body.supplierId || null,
      notes: body.notes || null,
    }).returning()

    logAndBroadcast(session.user.tenantId, 'item-batch', 'created', batch.id)
    return { data: batch }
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
