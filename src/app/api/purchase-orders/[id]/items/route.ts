import { draftOrderLineSelection, draftTax, purchaseBody, uomErrorResponse, purchaseTransaction } from '@/lib/uom/purchase'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, TenantDb } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { purchaseOrders, purchaseOrderItems, items as itemsTable } from '@/lib/db/schema'
import { eq, and, getTableColumns } from 'drizzle-orm'
import { addMoney, mulMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addPurchaseOrderItemSchema, updatePurchaseOrderItemSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowFoundInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

/**
 * A money amount must fit the decimals of the currency of the tenant: a third decimal
 * is refused for a two-decimal company instead of being rounded away. The request
 * schema cannot know the currency, so the route checks the amount once it knows it.
 */
// Recalculate and update purchase order totals (dual mode: template or manual flat tax)
async function recalculateTotals(db: TenantDb, tenantId: string, purchaseOrderId: string, currency: string) {
  const items = await db
    .select({
      itemId: purchaseOrderItems.itemId,
      quantity: purchaseOrderItems.quantity,
      unitPrice: purchaseOrderItems.unitPrice,
      tax: purchaseOrderItems.tax,
    })
    .from(purchaseOrderItems)
    .where(and(eq(purchaseOrderItems.tenantId, tenantId), eq(purchaseOrderItems.purchaseOrderId, purchaseOrderId)))

  // Try template-based tax calculation
  const lineItems = items.map(item => ({
    itemId: item.itemId,
    lineTotal: mulMoney(item.quantity, item.unitPrice, currency),
  }))
  const taxResult = await draftTax(db, tenantId, lineItems, items)

  if (taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0) {
    // Template configured — use computed values
    await db.update(purchaseOrders)
      .set({
        subtotal: toDbAmount(taxResult.subtotal, currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(taxResult.totalTax, currency, { integerDigits: 11 }),
        taxBreakdown: taxResult.taxBreakdown,
        total: toDbAmount(taxResult.total, currency, { integerDigits: 11 }),
        updatedAt: new Date(),
      })
      .where(and(eq(purchaseOrders.tenantId, tenantId), eq(purchaseOrders.id, purchaseOrderId)))
  } else {
    // No template — use manual flat tax from items
    const subtotal = sumMoney(items.map(item => mulMoney(item.quantity, item.unitPrice, currency)), currency)
    const taxAmount = sumMoney(items.map(item => item.tax), currency)

    await db.update(purchaseOrders)
      .set({
        subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(taxAmount, currency, { integerDigits: 11 }),
        taxBreakdown: null,
        total: toDbAmount(addMoney(subtotal, taxAmount, currency), currency, { integerDigits: 11 }),
        updatedAt: new Date(),
      })
      .where(and(eq(purchaseOrders.tenantId, tenantId), eq(purchaseOrders.id, purchaseOrderId)))
  }
}

// GET items for a purchase order
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await withAuthTenant(async (session, db) => {
    // QA-022/035: the lines of an order carry the prices, so they are a
    // purchasing read like the order itself.
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    const [order] = await db
      .select({ id: purchaseOrders.id, branchId: purchaseOrders.branchId })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, id)))

    // Station 1.9b, disposition P: the items are the children of the order, so
    // the parent is checked first and a hidden parent answers like a missing one.
    if (!visibleRow(scopeOf(session), order)) {
      return { error: NextResponse.json({ error: 'Purchase order not found' }, { status: 404 }) }
    }

    const items = await db
      .select({
        ...getTableColumns(purchaseOrderItems),
        itemId: purchaseOrderItems.itemId,
        itemName: purchaseOrderItems.itemName,
        itemSku: itemsTable.sku,
        itemBarcode: itemsTable.barcode,
        itemOemPartNumber: itemsTable.oemPartNumber,
        itemPluCode: itemsTable.pluCode,
        quantity: purchaseOrderItems.quantity,
        receivedQuantity: purchaseOrderItems.receivedQuantity,
        unitPrice: purchaseOrderItems.unitPrice,
        tax: purchaseOrderItems.tax,
        total: purchaseOrderItems.total,
      })
      .from(purchaseOrderItems)
      .leftJoin(itemsTable, and(eq(itemsTable.tenantId, session.user.tenantId), eq(purchaseOrderItems.itemId, itemsTable.id)))
      .where(and(eq(purchaseOrderItems.tenantId, session.user.tenantId), eq(purchaseOrderItems.purchaseOrderId, id)))

    return { data: items }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

// POST add item to purchase order
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const parsed = await validateBody(request, addPurchaseOrderItemSchema, purchaseBody)
  if (!parsed.success) return parsed.response
  const { itemId, itemName, quantity, unitPrice, tax } = parsed.data

  let result
  try {
  result = await purchaseTransaction(async (session, db, client, afterCommit) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, db)
    if (quotaError) return { error: quotaError }

    // The currency of the tenant decides the decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    const [order] = await db
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, id))).for('update')

    // Station 1.9, K6: the order is a row of a branch, so the branch it
    // carries has to be inside the scope of the person before it is written.
    assertRowFoundInScope(scopeOf(session), order)

    if (!order) {
      return { error: NextResponse.json({ error: 'Purchase order not found' }, { status: 404 }) }
    }

    if (order.status !== 'draft') {
      return { error: NextResponse.json({ error: 'Items can only be added to draft orders' }, { status: 400 }) }
    }

    const snapshot = await draftOrderLineSelection(db, client, session.user.tenantId, id, parsed.data, parsed.data)
    const itemTax = moneyText(tax ?? '0', currency)
    const itemTotal = addMoney(mulMoney(unitPrice, quantity, currency), itemTax, currency)

    {
      await db.insert(purchaseOrderItems).values({
        ...snapshot,
        tenantId: session.user.tenantId,
        purchaseOrderId: id,
        itemId: itemId || null,
        itemName,
        quantity: quantity.toString(), // A quantity is not money
        unitPrice: toDbAmount(unitPrice, currency, { integerDigits: 11 }),
        tax: toDbAmount(itemTax, currency, { integerDigits: 11 }),
        total: toDbAmount(itemTotal, currency, { integerDigits: 11 }),
      })
    }

    await recalculateTotals(db, session.user.tenantId, id, currency)

    const [updatedOrder] = await db
      .select({ updatedAt: purchaseOrders.updatedAt })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, id)))


    afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase-order', 'updated', id, { userId: session.user.id, branchIds: [order.branchId] }))

    return { data: { success: true, orderUpdatedAt: updatedOrder?.updatedAt } }
  })
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
}

// PUT update item in purchase order
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const parsed = await validateBody(request, updatePurchaseOrderItemSchema, purchaseBody)
  if (!parsed.success) return parsed.response
  const { itemId: poItemId, quantity, unitPrice, tax } = parsed.data

  let result
  try {
  result = await purchaseTransaction(async (session, db, client, afterCommit) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // The currency of the tenant decides the decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    const [order] = await db
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, id))).for('update')

    // Station 1.9, K6: the order is a row of a branch, so the branch it
    // carries has to be inside the scope of the person before it is written.
    assertRowFoundInScope(scopeOf(session), order)

    if (!order) {
      return { error: NextResponse.json({ error: 'Purchase order not found' }, { status: 404 }) }
    }

    if (order.status !== 'draft') {
      return { error: NextResponse.json({ error: 'Items can only be modified on draft orders' }, { status: 400 }) }
    }

    if (!poItemId) {
      return { error: NextResponse.json({ error: 'Item ID is required' }, { status: 400 }) }
    }

    const [currentItem] = await db.select().from(purchaseOrderItems).where(and(
      eq(purchaseOrderItems.tenantId, session.user.tenantId), eq(purchaseOrderItems.id, poItemId),
      eq(purchaseOrderItems.purchaseOrderId, id),
    )).for('update')

    if (!currentItem) {
      return { error: NextResponse.json({ error: 'Item not found' }, { status: 404 }) }
    }

    const next = {
      ...parsed.data, itemId: currentItem.itemId, quantity: quantity ?? currentItem.quantity,
      unitPrice: unitPrice ?? currentItem.unitPrice, tax: tax ?? currentItem.tax,
    }
    const snapshot = await draftOrderLineSelection(db, client, session.user.tenantId, id, next, next, currentItem.itemUnitId)
    const updateData = { ...snapshot, quantity: next.quantity, unitPrice: next.unitPrice, tax: next.tax,
      total: toDbAmount(addMoney(mulMoney(next.unitPrice, next.quantity, currency), next.tax, currency),
        currency, { integerDigits: 11 }) }
    await db.update(purchaseOrderItems).set(updateData)
      .where(and(eq(purchaseOrderItems.tenantId, session.user.tenantId), eq(purchaseOrderItems.id, poItemId)))

    await recalculateTotals(db, session.user.tenantId, id, currency)

    const [updatedOrder] = await db
      .select({ updatedAt: purchaseOrders.updatedAt })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, id)))


    afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase-order', 'updated', id, { userId: session.user.id, branchIds: [order.branchId] }))

    return { data: { success: true, orderUpdatedAt: updatedOrder?.updatedAt } }
  })
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
}

// DELETE remove item from purchase order
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
  const { searchParams } = new URL(request.url)
  const itemId = searchParams.get('itemId')

  if (!itemId) {
    return NextResponse.json({ error: 'Item ID is required' }, { status: 400 })
  }

  let result
  try {
  result = await purchaseTransaction(async (session, db, _client, afterCommit) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // The currency of the tenant decides the decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    const [order] = await db
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, id))).for('update')

    // Station 1.9, K6: the order is a row of a branch, so the branch it
    // carries has to be inside the scope of the person before it is written.
    assertRowFoundInScope(scopeOf(session), order)

    if (!order) {
      return { error: NextResponse.json({ error: 'Purchase order not found' }, { status: 404 }) }
    }

    if (order.status !== 'draft') {
      return { error: NextResponse.json({ error: 'Items can only be removed from draft orders' }, { status: 400 }) }
    }

    const [deleted] = await db.delete(purchaseOrderItems)
      .where(and(
        eq(purchaseOrderItems.tenantId, session.user.tenantId), eq(purchaseOrderItems.id, itemId),
        eq(purchaseOrderItems.purchaseOrderId, id)
      ))
      .returning()

    if (!deleted) {
      return { error: NextResponse.json({ error: 'Item not found' }, { status: 404 }) }
    }

    await recalculateTotals(db, session.user.tenantId, id, currency)

    const [updatedOrder] = await db
      .select({ updatedAt: purchaseOrders.updatedAt })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, id)))

    afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase-order', 'updated', id, { userId: session.user.id, branchIds: [order.branchId] }))

    return { data: { success: true, orderUpdatedAt: updatedOrder?.updatedAt } }
  })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
}
