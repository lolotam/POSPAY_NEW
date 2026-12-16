import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, TenantDb } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { purchaseOrders, purchaseOrderItems, items as itemsTable } from '@/lib/db/schema'
import { eq, and, isNull } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { addMoney, mulMoney, parseMoneyInput, sumMoney, toDbAmount } from '@/lib/money'
import { moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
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
function moneyError(name: string, value: number | string, currency: string): string | null {
  const parsed = parseMoneyInput(toAmountText(value), currency)
  return parsed.ok ? null : `${name} is not valid for ${currency}: ${parsed.reason}`
}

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
    .where(eq(purchaseOrderItems.purchaseOrderId, purchaseOrderId))

  // Try template-based tax calculation
  const lineItems = items.map(item => ({
    itemId: item.itemId,
    lineTotal: mulMoney(item.quantity, item.unitPrice, currency),
  }))
  const taxResult = await recalculateDocumentTax(db, tenantId, lineItems, { type: 'purchase' })

  if (taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0) {
    // Template configured — use computed values
    await db.update(purchaseOrders)
      .set({
        subtotal: toDbAmount(taxResult.subtotal, currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(taxResult.totalTax, currency, { integerDigits: 11 }),
        taxBreakdown: toTaxBreakdownJson(taxResult.taxBreakdown),
        total: toDbAmount(taxResult.total, currency, { integerDigits: 11 }),
        updatedAt: new Date(),
      })
      .where(eq(purchaseOrders.id, purchaseOrderId))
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
      .where(eq(purchaseOrders.id, purchaseOrderId))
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
      .where(eq(purchaseOrders.id, id))

    // Station 1.9b, disposition P: the items are the children of the order, so
    // the parent is checked first and a hidden parent answers like a missing one.
    if (!visibleRow(scopeOf(session), order)) {
      return { error: NextResponse.json({ error: 'Purchase order not found' }, { status: 404 }) }
    }

    const items = await db
      .select({
        id: purchaseOrderItems.id,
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
      .leftJoin(itemsTable, eq(purchaseOrderItems.itemId, itemsTable.id))
      .where(eq(purchaseOrderItems.purchaseOrderId, id))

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

  const parsed = await validateBody(request, addPurchaseOrderItemSchema)
  if (!parsed.success) return parsed.response
  const { itemId, itemName, quantity, unitPrice, tax } = parsed.data

  let result
  try {
  result = await withAuthTenant(async (session, db) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, db)
    if (quotaError) return { error: quotaError }

    // The currency of the tenant decides the decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    const [order] = await db
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, id))

    // Station 1.9, K6: the order is a row of a branch, so the branch it
    // carries has to be inside the scope of the person before it is written.
    assertRowFoundInScope(scopeOf(session), order)

    if (!order) {
      return { error: NextResponse.json({ error: 'Purchase order not found' }, { status: 404 }) }
    }

    if (order.status !== 'draft') {
      return { error: NextResponse.json({ error: 'Items can only be added to draft orders' }, { status: 400 }) }
    }

    for (const [name, value] of [['unitPrice', unitPrice], ['tax', tax ?? 0]] as Array<[string, number]>) {
      const error = moneyError(name, value, currency)
      if (error) return { error: NextResponse.json({ error }, { status: 400 }) }
    }

    const itemTax = moneyText(Math.max(0, tax || 0), currency)
    const itemTotal = addMoney(mulMoney(unitPrice, quantity, currency), itemTax, currency)

    // Check for existing item with same itemId/name and price
    let existingItem: (typeof purchaseOrderItems.$inferSelect)[] = []
    if (itemId) {
      existingItem = await db
        .select()
        .from(purchaseOrderItems)
        .where(and(
          eq(purchaseOrderItems.purchaseOrderId, id),
          eq(purchaseOrderItems.itemId, itemId),
          eq(purchaseOrderItems.unitPrice, moneyText(unitPrice, currency))
        ))
        .limit(1)
    } else {
      existingItem = await db
        .select()
        .from(purchaseOrderItems)
        .where(and(
          eq(purchaseOrderItems.purchaseOrderId, id),
          isNull(purchaseOrderItems.itemId),
          eq(purchaseOrderItems.itemName, itemName),
          eq(purchaseOrderItems.unitPrice, moneyText(unitPrice, currency))
        ))
        .limit(1)
    }

    if (existingItem.length > 0) {
      // A quantity is not money.
      const newQuantity = parseFloat(existingItem[0].quantity) + quantity
      const newTax = addMoney(existingItem[0].tax, itemTax, currency)
      const newTotal = addMoney(mulMoney(unitPrice, newQuantity, currency), newTax, currency)

      await db.update(purchaseOrderItems)
        .set({
          quantity: newQuantity.toString(), // A quantity is not money
          tax: toDbAmount(newTax, currency, { integerDigits: 11 }),
          total: toDbAmount(newTotal, currency, { integerDigits: 11 }),
        })
        .where(eq(purchaseOrderItems.id, existingItem[0].id))
    } else {
      await db.insert(purchaseOrderItems).values({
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
      .where(eq(purchaseOrders.id, id))

    logAndBroadcast(session.user.tenantId, 'purchase-order', 'updated', id, { userId: session.user.id, branchIds: [order.branchId] })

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

// PUT update item in purchase order
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const parsed = await validateBody(request, updatePurchaseOrderItemSchema)
  if (!parsed.success) return parsed.response
  const { itemId: poItemId, quantity, unitPrice, tax } = parsed.data

  let result
  try {
  result = await withAuthTenant(async (session, db) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // The currency of the tenant decides the decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    const [order] = await db
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, id))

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

    const currentItem = await db.query.purchaseOrderItems.findFirst({
      where: and(
        eq(purchaseOrderItems.id, poItemId),
        eq(purchaseOrderItems.purchaseOrderId, id)
      ),
    })

    if (!currentItem) {
      return { error: NextResponse.json({ error: 'Item not found' }, { status: 404 }) }
    }

    for (const [name, value] of [['unitPrice', unitPrice], ['tax', tax]] as Array<[string, number | undefined]>) {
      if (value === undefined) continue
      const error = moneyError(name, value, currency)
      if (error) return { error: NextResponse.json({ error }, { status: 400 }) }
    }

    // A quantity is not money.
    const newQty = quantity !== undefined ? quantity : parseFloat(currentItem.quantity)
    const newPrice = unitPrice !== undefined ? unitPrice : moneyNumber(currentItem.unitPrice, currency)
    const newTax = tax !== undefined ? moneyText(Math.max(0, tax), currency) : moneyText(currentItem.tax, currency)
    const newTotal = addMoney(mulMoney(newPrice, newQty, currency), newTax, currency)

    await db.update(purchaseOrderItems)
      .set({
        quantity: newQty.toString(), // A quantity is not money
        unitPrice: toDbAmount(newPrice, currency, { integerDigits: 11 }),
        tax: toDbAmount(newTax, currency, { integerDigits: 11 }),
        total: toDbAmount(newTotal, currency, { integerDigits: 11 }),
      })
      .where(eq(purchaseOrderItems.id, poItemId))

    await recalculateTotals(db, session.user.tenantId, id, currency)

    const [updatedOrder] = await db
      .select({ updatedAt: purchaseOrders.updatedAt })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, id))

    logAndBroadcast(session.user.tenantId, 'purchase-order', 'updated', id, { userId: session.user.id, branchIds: [order.branchId] })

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
  result = await withAuthTenant(async (session, db) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // The currency of the tenant decides the decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    const [order] = await db
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, id))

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
        eq(purchaseOrderItems.id, itemId),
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
      .where(eq(purchaseOrders.id, id))

    logAndBroadcast(session.user.tenantId, 'purchase-order', 'updated', id, { userId: session.user.id, branchIds: [order.branchId] })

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
