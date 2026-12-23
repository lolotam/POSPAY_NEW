import { randomUUID } from 'node:crypto'
import { freezeOrders } from '@/lib/uom/purchase'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { assertAmount } from '@/lib/uom/cost'
import { selections, draftTax, parents, purchaseBody, uomErrorResponse, purchaseTransaction } from '@/lib/uom/purchase'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withAuthTenant } from '@/lib/db'
import { nextDailyCounterNumber } from '@/lib/db/document-number'
import { purchaseOrders, purchaseOrderItems, suppliers, warehouses, users } from '@/lib/db/schema'
import { eq, and, ilike, sql, desc, asc, or } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { logError } from '@/lib/ai/error-logger'
import { addMoney, mulMoney, parseMoneyInput, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { branchOfWarehouse } from '@/lib/branches/writers'
import { purchaseOrderInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { purchaseOrdersListSchema, createPurchaseOrderSchema } from '@/lib/validation/schemas/purchases'

/**
 * A money amount must fit the decimals of the currency of the tenant: a third decimal
 * is refused for a two-decimal company instead of being rounded away. The request
 * schema cannot know the currency, so the route checks the amount once it knows it.
 */
function moneyError(name: string, value: number | string, currency: string): string | null {
  const parsed = parseMoneyInput(toAmountText(value), currency)
  return parsed.ok ? null : `${name} is not valid for ${currency}: ${parsed.reason}`
}

// GET all purchase orders for the tenant (with pagination support)
export async function GET(request: NextRequest) {
  try {
    const parsed = validateSearchParams(request, purchaseOrdersListSchema)
    if (!parsed.success) return parsed.response
    const { page, pageSize, search, all, status, supplierId: filterSupplierId, warehouseId: filterWarehouseId, sortBy, sortOrder: sortOrderParam } = parsed.data

    const result = await withAuthTenant(async (session, db) => {
      // QA-022/035: the purchase orders are a purchasing read.
      const permError = requirePermission(session, 'managePurchases')
      if (permError) return { error: permError }

      // Build where conditions - RLS handles tenant filtering
      const conditions: ReturnType<typeof eq>[] = [eq(purchaseOrders.tenantId, session.user.tenantId)]

      // Station 1.9b, disposition F: the list is filtered by the branches of
      // the person, on the count as well as on the rows (B10).
      const scope = scopeOf(session)
      const scopedOrders = branchFilter(scope, purchaseOrders.branchId)
      if (scopedOrders) conditions.push(scopedOrders)

      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(purchaseOrders.orderNo, `%${escaped}%`),
            ilike(suppliers.name, `%${escaped}%`)
          )!
        )
      }

      if (status) {
        conditions.push(eq(purchaseOrders.status, status))
      }

      if (filterSupplierId) {
        conditions.push(eq(purchaseOrders.supplierId, filterSupplierId))
      }

      if (filterWarehouseId) {
        conditions.push(eq(purchaseOrders.warehouseId, filterWarehouseId))
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Build sort order
      const sortFn = sortOrderParam === 'asc' ? asc : desc
      const sortFieldMap: Record<string, typeof purchaseOrders.createdAt | typeof purchaseOrders.orderNo | typeof purchaseOrders.status | typeof purchaseOrders.total | typeof suppliers.name> = {
        createdAt: purchaseOrders.createdAt,
        orderNo: purchaseOrders.orderNo,
        status: purchaseOrders.status,
        total: purchaseOrders.total,
        supplierName: suppliers.name,
      }
      const orderByField = sortFieldMap[sortBy] || purchaseOrders.createdAt
      const orderByClause = sortFn(orderByField)

      // Return all purchase orders (for dropdowns)
      if (all) {
        const data = await db
          .select({
            id: purchaseOrders.id,
            orderNo: purchaseOrders.orderNo,
            supplierId: purchaseOrders.supplierId,
            supplierName: suppliers.name,
            warehouseId: purchaseOrders.warehouseId,
            warehouseName: warehouses.name,
            expectedDeliveryDate: purchaseOrders.expectedDeliveryDate,
            subtotal: purchaseOrders.subtotal,
            taxAmount: purchaseOrders.taxAmount,
            total: purchaseOrders.total,
            status: purchaseOrders.status,
            notes: purchaseOrders.notes,
            createdBy: purchaseOrders.createdBy,
            createdByName: users.fullName,
            approvedBy: purchaseOrders.approvedBy,
            approvedAt: purchaseOrders.approvedAt,
            cancellationReason: purchaseOrders.cancellationReason,
            cancelledAt: purchaseOrders.cancelledAt,
            tags: purchaseOrders.tags,
            createdAt: purchaseOrders.createdAt,
            updatedAt: purchaseOrders.updatedAt,
          })
          .from(purchaseOrders)
          .leftJoin(suppliers, and(eq(suppliers.tenantId, session.user.tenantId), eq(purchaseOrders.supplierId, suppliers.id)))
          .leftJoin(warehouses, and(eq(warehouses.tenantId, session.user.tenantId), eq(purchaseOrders.warehouseId, warehouses.id)))
          .leftJoin(users, and(eq(users.tenantId, session.user.tenantId), eq(purchaseOrders.createdBy, users.id)))
          .where(whereClause)
          .orderBy(orderByClause)
          .limit(1000)

        return { data, isAll: true }
      }

      // Get total count
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(purchaseOrders)
        .leftJoin(suppliers, and(eq(suppliers.tenantId, session.user.tenantId), eq(purchaseOrders.supplierId, suppliers.id)))
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      // Get paginated results
      const data = await db
        .select({
          id: purchaseOrders.id,
          orderNo: purchaseOrders.orderNo,
          supplierId: purchaseOrders.supplierId,
          supplierName: suppliers.name,
          warehouseId: purchaseOrders.warehouseId,
          warehouseName: warehouses.name,
          expectedDeliveryDate: purchaseOrders.expectedDeliveryDate,
          subtotal: purchaseOrders.subtotal,
          taxAmount: purchaseOrders.taxAmount,
          total: purchaseOrders.total,
          status: purchaseOrders.status,
          notes: purchaseOrders.notes,
          createdBy: purchaseOrders.createdBy,
          createdByName: users.fullName,
          approvedBy: purchaseOrders.approvedBy,
          approvedAt: purchaseOrders.approvedAt,
          cancellationReason: purchaseOrders.cancellationReason,
          cancelledAt: purchaseOrders.cancelledAt,
          tags: purchaseOrders.tags,
          createdAt: purchaseOrders.createdAt,
          updatedAt: purchaseOrders.updatedAt,
        })
        .from(purchaseOrders)
        .leftJoin(suppliers, and(eq(suppliers.tenantId, session.user.tenantId), eq(purchaseOrders.supplierId, suppliers.id)))
        .leftJoin(warehouses, and(eq(warehouses.tenantId, session.user.tenantId), eq(purchaseOrders.warehouseId, warehouses.id)))
        .leftJoin(users, and(eq(users.tenantId, session.user.tenantId), eq(purchaseOrders.createdBy, users.id)))
        .where(whereClause)
        .orderBy(orderByClause)
        .limit(pageSize)
        .offset(offset)

      return { data, pagination: { page, pageSize, total, totalPages } }
    })

    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if ('error' in result) {
      return result.error
    }

    if ('isAll' in result && result.isAll) {
      return NextResponse.json(result.data)
    }
    return NextResponse.json({ data: result.data, pagination: result.pagination })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/purchase-orders', error)
    return NextResponse.json(
      { error: 'Failed to fetch purchase orders' },
      { status: 500 }
    )
  }
}

// POST create new purchase order
export async function POST(request: NextRequest) {
  try {
  const parsed = await validateBody(request, createPurchaseOrderSchema, purchaseBody)
  if (!parsed.success) return parsed.response
  const { supplierId, warehouseId, expectedDeliveryDate, notes, tags, items } = parsed.data

  // Quota check before transaction
  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const quotaError = await requireQuota(preSession.user.tenantId, 'standard')
  if (quotaError) return quotaError

  const result = await purchaseTransaction(async (session, tx, client, afterCommit) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // Validate supplier exists (RLS filters by tenant)
    await parents(tx, session.user.tenantId, session.user.id, supplierId)
    const [supplier] = await tx
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(and(eq(suppliers.tenantId, session.user.tenantId), eq(suppliers.id, supplierId)))

    if (!supplier) {
      return { error: NextResponse.json({ error: 'Supplier not found' }, { status: 404 }) }
    }

    // Validate warehouse exists (explicit tenant predicate, WSR-012)
    const [warehouse] = await tx
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(and(
        eq(warehouses.id, warehouseId),
        eq(warehouses.tenantId, session.user.tenantId)
      ))

    if (!warehouse) {
      return { error: NextResponse.json({ error: 'Warehouse not found' }, { status: 404 }) }
    }

    // Station 1.8: the branch of this order is the branch of the stock
    // location that receives the goods. The resolver locks that stock
    // location FOR SHARE, so it cannot move between this decision and the
    // insert below.
    let orderBranchId: string | null = null
    try {
      orderBranchId = await branchOfWarehouse(
        tx,
        session.user.tenantId,
        warehouseId
      )
    } catch (error) {
      const conflict = hierarchyErrorResponse(error)
      if (conflict) return { error: conflict }
      throw error
    }

    // Create purchase order
    // Station 1.9, K6: the order lands in the branch of its receiving stock
    // location, so that branch has to be inside the scope of the person.
    // Station 1.9b, B15: the check runs before the counter is written, so a
    // refused request consumes no number.
    requireBranchAccess(scopeOf(session), orderBranchId)

    const orderNo = await nextDailyCounterNumber(tx, session.user.tenantId, 'PO', new Date())

    const terms = parsed.data.documentDiscount !== undefined || items?.some(i => i.lineDiscount !== undefined)
    const snapshots = await selections(tx, client, session.user.tenantId, parsed.data,
      (items ?? []).map(i => terms ? { ...i, total: undefined } : i))
    const [newOrder] = await tx.insert(purchaseOrders).values(purchaseOrderInsert({
      tenantId: session.user.tenantId,
      orderNo,
      supplierId,
      warehouseId,
      // Station 1.8: the branch of the receiving stock location.
      branchId: orderBranchId,
      expectedDeliveryDate: expectedDeliveryDate || null,
      notes: notes || null,
      tags: tags && tags.length > 0 ? JSON.stringify(tags) : null,
      status: 'draft',
      createdBy: session.user.id,
    })).returning()

    // Add items if provided
    if (items && items.length > 0) {
      // The currency of the tenant decides the decimals of every amount below.
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      for (const item of items) {
        for (const [name, value] of [
          [`Unit price of "${item.itemName}"`, item.unitPrice],
          [`Tax of "${item.itemName}"`, item.tax ?? 0],
        ] as Array<[string, string | number]>) {
          const error = moneyError(name, value, currency)
          if (error) return { error: NextResponse.json({ error }, { status: 400 }) }
        }
      }

      const itemTotals: string[] = []
      let taxAmount = '0'

      const orderItems = items.map((item, index) => {
        const itemTotal = mulMoney(item.unitPrice, item.quantity, currency)
        const itemTax = moneyText(item.tax ?? '0', currency)
        itemTotals.push(itemTotal)
        taxAmount = addMoney(taxAmount, itemTax, currency)

        return {
          id: randomUUID(),
          tenantId: session.user.tenantId,
          purchaseOrderId: newOrder.id,
          itemId: item.itemId || null,
          itemName: item.itemName,
          quantity: item.quantity.toString(), // A quantity is not money
          ...snapshots[index],
          unitPrice: toDbAmount(item.unitPrice, currency, { integerDigits: 11 }),
          tax: toDbAmount(itemTax, currency, { integerDigits: 11 }),
          total: toDbAmount(addMoney(itemTotal, itemTax, currency), currency, { integerDigits: 11 }),
        }
      })

      await tx.insert(purchaseOrderItems).values(orderItems)

      if (terms) {
        await freezeOrders(tx, scopeOf(session), session.user.tenantId, [newOrder], {
          lines: new Map(orderItems.map((l, i) => [l.id, items[i].lineDiscount ?? '0'])),
          document: parsed.data.documentDiscount ?? '0',
        })
        const saved = await tx.select().from(purchaseOrderItems).where(and(eq(purchaseOrderItems.tenantId, session.user.tenantId),
          eq(purchaseOrderItems.purchaseOrderId, newOrder.id)))
        orderItems.forEach((l, i) => assertAmount(items[i].total, saved.find(s => s.id === l.id)!.total, currency))
      } else {
      // Dual mode: try template-based tax recalculation
      const lineItems = items.map((item, index) => ({
        itemId: item.itemId || null,
        lineTotal: itemTotals[index],
      }))
      const taxResult = await draftTax(tx, session.user.tenantId, lineItems, items)

      if (taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0) {
        // Template configured — use computed values
        await tx.update(purchaseOrders)
          .set({
            subtotal: toDbAmount(taxResult.subtotal, currency, { integerDigits: 11 }),
            taxAmount: toDbAmount(taxResult.totalTax, currency, { integerDigits: 11 }),
            taxBreakdown: taxResult.taxBreakdown,
            total: toDbAmount(taxResult.total, currency, { integerDigits: 11 }),
            updatedAt: new Date(),
          })
          .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, newOrder.id)))
      } else {
        // No template — use manual flat tax
        const subtotal = sumMoney(itemTotals, currency)

        await tx.update(purchaseOrders)
          .set({
            subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
            taxAmount: toDbAmount(taxAmount, currency, { integerDigits: 11 }),
            total: toDbAmount(addMoney(subtotal, taxAmount, currency), currency, { integerDigits: 11 }),
            updatedAt: new Date(),
          })
          .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, newOrder.id)))
      }
      }
    }

    const [saved] = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, newOrder.id),
      eq(purchaseOrders.tenantId, session.user.tenantId)))
    assertAmount(parsed.data.total, saved.total, await getTenantCurrency(tx, session.user.tenantId))
    afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase-order', 'created', newOrder.id, {
      userId: session.user.id,
      entityName: newOrder.orderNo,
      branchIds: [newOrder.branchId],
    }))

    return { data: saved }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}
