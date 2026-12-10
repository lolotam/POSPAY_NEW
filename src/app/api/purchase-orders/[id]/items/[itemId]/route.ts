import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, TenantDb } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { purchaseOrders, purchaseOrderItems } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { addMoney, mulMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updatePurchaseOrderItemSchema } from '@/lib/validation/schemas/purchases'
import { z } from 'zod'
import { assertRowFoundInScope, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// Recalculate and update purchase order totals
async function recalculateTotals(db: TenantDb, purchaseOrderId: string, currency: string) {
  const items = await db
    .select({
      total: purchaseOrderItems.total,
      tax: purchaseOrderItems.tax,
    })
    .from(purchaseOrderItems)
    .where(eq(purchaseOrderItems.purchaseOrderId, purchaseOrderId))

  // The totals are exact: the line total is the stored total without its flat tax.
  const subtotal = sumMoney(
    items.map(item => subMoney(item.total, item.tax, currency)),
    currency,
  )
  const taxAmount = sumMoney(items.map(item => item.tax), currency)

  await db.update(purchaseOrders)
    .set({
      subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
      taxAmount: toDbAmount(taxAmount, currency, { integerDigits: 11 }),
      total: toDbAmount(addMoney(subtotal, taxAmount, currency), currency, { integerDigits: 11 }),
      updatedAt: new Date(),
    })
    .where(eq(purchaseOrders.id, purchaseOrderId))
}

// PUT update item in purchase order
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; itemId: string }> }
) {
  const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), itemId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id, itemId } = paramsParsed.data

  const parsed = await validateBody(request, updatePurchaseOrderItemSchema)
  if (!parsed.success) return parsed.response
  const { quantity, unitPrice, tax } = parsed.data

  let result
  try {
  result = await withAuthTenant(async (session, db) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // The currency of the tenant decides the decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    // Verify purchase order exists and is editable (RLS filters by tenant)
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
      return { error: NextResponse.json({ error: 'Items can only be edited on draft orders' }, { status: 400 }) }
    }

    // Verify item exists
    const [existingItem] = await db
      .select()
      .from(purchaseOrderItems)
      .where(eq(purchaseOrderItems.id, itemId))

    if (!existingItem || existingItem.purchaseOrderId !== id) {
      return { error: NextResponse.json({ error: 'Item not found' }, { status: 404 }) }
    }

    // Build update data
    const updateData: Record<string, string> = {}

    if (quantity !== undefined) {
      if (quantity <= 0) {
        return { error: NextResponse.json({ error: 'Quantity must be greater than 0' }, { status: 400 }) }
      }
      updateData.quantity = quantity.toString() // A quantity is not money
    }

    if (unitPrice !== undefined) {
      if (unitPrice < 0) {
        return { error: NextResponse.json({ error: 'Unit price cannot be negative' }, { status: 400 }) }
      }
      updateData.unitPrice = toDbAmount(unitPrice, currency, { integerDigits: 11 })
    }

    if (tax !== undefined) {
      updateData.tax = toDbAmount(tax, currency, { integerDigits: 11 })
    }

    // Calculate new total
    // A quantity is not money.
    const newQuantity = quantity !== undefined ? quantity : parseFloat(existingItem.quantity)
    const newUnitPrice = unitPrice !== undefined ? unitPrice : moneyNumber(existingItem.unitPrice, currency)
    const newTax = tax !== undefined ? moneyText(tax, currency) : moneyText(existingItem.tax, currency)
    updateData.total = toDbAmount(
      addMoney(mulMoney(newUnitPrice, newQuantity, currency), newTax, currency),
      currency,
      { integerDigits: 11 },
    )

    const [updated] = await db.update(purchaseOrderItems)
      .set(updateData)
      .where(eq(purchaseOrderItems.id, itemId))
      .returning()

    await recalculateTotals(db, id, currency)

    const [updatedOrder] = await db
      .select({ updatedAt: purchaseOrders.updatedAt })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, id))

    logAndBroadcast(session.user.tenantId, 'purchase-order', 'updated', id, { userId: session.user.id, branchIds: [order.branchId] })

    return { data: { ...updated, orderUpdatedAt: updatedOrder?.updatedAt } }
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
  { params }: { params: Promise<{ id: string; itemId: string }> }
) {
  const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), itemId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id, itemId } = paramsParsed.data

  let result
  try {
  result = await withAuthTenant(async (session, db) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // The currency of the tenant decides the decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    // Verify purchase order exists and is editable (RLS filters by tenant)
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

    // Delete item
    const [deleted] = await db.delete(purchaseOrderItems)
      .where(and(
        eq(purchaseOrderItems.id, itemId),
        eq(purchaseOrderItems.purchaseOrderId, id)
      ))
      .returning()

    if (!deleted) {
      return { error: NextResponse.json({ error: 'Item not found' }, { status: 404 }) }
    }

    await recalculateTotals(db, id, currency)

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
