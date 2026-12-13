import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { restaurantOrders, restaurantOrderItems, kitchenOrders, kitchenOrderItems } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { MoneyRangeError, MoneyScaleError, addMoney, mulMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText } from '@/lib/utils/money-values'
import { logError } from '@/lib/ai/error-logger'
import { calculateItemTaxForCurrency, aggregateTaxBreakdownForCurrency, type TaxBreakdownItem } from '@/lib/utils/tax-template'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { resolveTaxTemplatesForItems, getDefaultTaxTemplate, getEffectiveTaxTemplate } from '@/lib/utils/tax-template-resolver'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateRestaurantOrderItemSchema } from '@/lib/validation/schemas/restaurant'
import { assertRowFoundInScope, scopeOf, type BranchScope } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { canChangeTableBillAmount, lockTableBillWrites } from '@/lib/pos/open-table-bills'
import { z } from 'zod'

/**
 * The modifiers of a line, with their price as decimal text at the currency's decimals.
 * The modifier price is money, so it is written as text; a reader accepts both shapes.
 */
function modifiersWithTextPrices(modifiers: unknown, currency: string): unknown[] {
  if (!Array.isArray(modifiers)) return []

  return modifiers.map((modifier) => {
    if (!modifier || typeof modifier !== 'object') return modifier
    const record = modifier as Record<string, unknown>
    if (record.price === undefined || record.price === null) return modifier
    return { ...record, price: moneyText(String(record.price), currency) }
  })
}

// Helper function to recalculate order totals with per-item tax templates
async function recalculateOrderTotals(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  orderId: string,
  tenantId: string,
  scope: BranchScope
) {
  // The currency of the tenant decides the number of decimals of every amount below.
  const currency = await getTenantCurrency(db, tenantId)

  // Get all items for this order
  const orderItems = await db.query.restaurantOrderItems.findMany({
    where: eq(restaurantOrderItems.orderId, orderId),
  })

  // Calculate subtotal
  // The subtotal is money: the lines are summed exactly at the currency's decimals.
  const subtotal = sumMoney(
    orderItems.map((item: { unitPrice: string; quantity: number }) =>
      mulMoney(moneyText(item.unitPrice, currency), item.quantity, currency)
    ),
    currency,
  )

  // Per-item tax calculation using tax templates
  const defaultTemplate = await getDefaultTaxTemplate(db, tenantId)
  const itemIds = orderItems
    .map((oi: { itemId: string | null }) => oi.itemId)
    .filter(Boolean) as string[]
  const itemTemplateMap = itemIds.length > 0
    ? await resolveTaxTemplatesForItems(db, itemIds, tenantId)
    : new Map()

  const allBreakdowns: TaxBreakdownItem[][] = []
  const taxAmounts: string[] = []

  for (const oi of orderItems as Array<{ itemId: string | null; unitPrice: string; quantity: number }>) {
    const lineTotal = mulMoney(moneyText(oi.unitPrice, currency), oi.quantity, currency)
    if (Number(lineTotal) <= 0) continue
    const template = getEffectiveTaxTemplate(itemTemplateMap, oi.itemId, defaultTemplate)
    const taxResult = calculateItemTaxForCurrency(lineTotal, currency, template)
    taxAmounts.push(moneyText(taxResult.totalTax, currency))
    if (taxResult.breakdown.length > 0) allBreakdowns.push(taxResult.breakdown)
  }

  const totalTax = sumMoney(taxAmounts, currency)
  const taxBreakdown = allBreakdowns.length > 0 ? aggregateTaxBreakdownForCurrency(allBreakdowns, currency) : null

  // Get current order for tip amount
  const currentOrder = await db.query.restaurantOrders.findFirst({
    where: eq(restaurantOrders.id, orderId),
  })
  const tipAmount = currentOrder ? moneyText(currentOrder.tipAmount || '0', currency) : moneyText('0', currency)

  // Only add exclusive tax to total (inclusive is already in subtotal)
  const exclusiveTax = sumMoney(
    (taxBreakdown || []).filter(b => !b.includedInPrice).map(b => moneyText(b.amount, currency)),
    currency,
  )
  const total = addMoney(addMoney(subtotal, exclusiveTax, currency), tipAmount, currency)

  // Update order totals
  // Station 1.9b, B27: fail when RLS hides the restaurant order.
  assertRowFoundInScope(scope, currentOrder)

  await db.update(restaurantOrders)
    .set({
      subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
      taxAmount: toDbAmount(totalTax, currency, { integerDigits: 11 }),
      // The tax breakdown is stored as decimal text, so a reader gets the same amount
      // back whatever wrote it.
      taxBreakdown: toTaxBreakdownJson(taxBreakdown),
      total: toDbAmount(total, currency, { integerDigits: 11 }),
      updatedAt: new Date(),
    })
    .where(eq(restaurantOrders.id, orderId))
}

// Helper function to check and update kitchen order status
async function updateKitchenOrderStatus(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  kitchenOrderId: string
) {
  // Get all kitchen order items
  const kitchenItems = await db.query.kitchenOrderItems.findMany({
    where: eq(kitchenOrderItems.kitchenOrderId, kitchenOrderId),
  })

  if (kitchenItems.length === 0) {
    return
  }

  // Check if all items are ready
  const allReady = kitchenItems.every(
    (item: { status: string }) => item.status === 'ready' || item.status === 'served'
  )

  // Check if all items are served
  const allServed = kitchenItems.every(
    (item: { status: string }) => item.status === 'served'
  )

  // Check if any item is being prepared
  const anyPreparing = kitchenItems.some(
    (item: { status: string }) => item.status === 'preparing'
  )

  let newStatus: 'pending' | 'preparing' | 'ready' | 'served' = 'pending'

  if (allServed) {
    newStatus = 'served'
  } else if (allReady) {
    newStatus = 'ready'
  } else if (anyPreparing) {
    newStatus = 'preparing'
  }

  await db.update(kitchenOrders)
    .set({
      status: newStatus,
      updatedAt: new Date(),
    })
    .where(eq(kitchenOrders.id, kitchenOrderId))
}

// PUT update restaurant order item
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; itemId: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageRestaurantOrders')
    if (permError) return permError

    const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), itemId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id: orderId, itemId } = paramsParsed.data
    const parsed = await validateBody(request, updateRestaurantOrderItemSchema)
    if (!parsed.success) return parsed.response
    const { quantity, modifiers, notes, status } = parsed.data

    return await withTenant(session, async (db) => {
      return await db.transaction(async (tx) => {
        // The currency of the tenant decides the number of decimals of every amount below.
        const currency = await getTenantCurrency(tx, session.user.tenantId)

        // Verify order exists
        const order = await tx.query.restaurantOrders.findFirst({
          where: eq(restaurantOrders.id, orderId),
        })

        // Station 1.9b, B27: fail when RLS hides the restaurant order BEFORE lines are written (B15).
        assertRowFoundInScope(scopeOf(session), order)

        // B8 (fix round 4): a write that changes the AMOUNT of a table bill
        // takes the SAME locks the close of a shift takes: the row of the open
        // shift of the branch, then the branch lock of the open table bills.
        // A write that changes no amount (a note, the state of the line in
        // the kitchen) changes no list and takes no lock.
        //
        // The money of a table belongs to the drawer of the shift that is
        // open: the amount of a bill that is still open may only change
        // while a shift of the branch is open.
        const changesAmount = quantity !== undefined || modifiers !== undefined
        if (changesAmount) {
          const writeLock = await lockTableBillWrites(
            tx,
            session.user.tenantId,
            order.branchId,
          )
          if (!canChangeTableBillAmount(writeLock)) {
            throw new Error('SHIFT_NOT_OPEN')
          }
        }

        // Get the item
        const [currentItem] = await tx
          .select()
          .from(restaurantOrderItems)
          .where(and(
            eq(restaurantOrderItems.id, itemId),
            eq(restaurantOrderItems.orderId, orderId)
          ))
          .for('update')

        if (!currentItem) {
          throw new Error('ITEM_NOT_FOUND')
        }

        // Build update data
        const updateData: Record<string, unknown> = {}

        // Handle quantity update (only if order is open)
        if (quantity !== undefined) {
          if (order.status !== 'open') {
            throw new Error('CANNOT_UPDATE_QUANTITY_CLOSED_ORDER')
          }
          updateData.quantity = quantity
        }

        // Handle modifiers update (only if order is open)
        if (modifiers !== undefined) {
          if (order.status !== 'open') {
            throw new Error('CANNOT_UPDATE_MODIFIERS_CLOSED_ORDER')
          }
          updateData.modifiers = modifiersWithTextPrices(modifiers, currency)
        }

        // Handle notes update
        if (notes !== undefined) {
          updateData.notes = notes || null
        }

        // Handle status update
        if (status !== undefined) {
          updateData.status = status
        }

        // Update the item
        const [updated] = await tx.update(restaurantOrderItems)
          .set(updateData)
          .where(and(
            eq(restaurantOrderItems.id, itemId),
            eq(restaurantOrderItems.orderId, orderId)
          ))
          .returning()

        // If status was updated, also update the kitchen order item status
        if (status !== undefined) {
          // Find the corresponding kitchen order item
          const kitchenOrder = await tx.query.kitchenOrders.findFirst({
            where: eq(kitchenOrders.restaurantOrderId, orderId),
          })

          if (kitchenOrder) {
            await tx.update(kitchenOrderItems)
              .set({ status: status as 'pending' | 'preparing' | 'ready' | 'served' | 'cancelled' })
              .where(eq(kitchenOrderItems.restaurantOrderItemId, itemId))

            // Update kitchen order overall status
            await updateKitchenOrderStatus(tx, kitchenOrder.id)

            // Broadcast kitchen order update
            logAndBroadcast(session.user.tenantId, 'kitchen-order', 'updated', kitchenOrder.id, { branchIds: [order.branchId] })
          }
        }

        // Recalculate order totals if quantity changed
        if (quantity !== undefined) {
          await recalculateOrderTotals(tx, orderId, session.user.tenantId, scopeOf(session))
        }

        // Broadcast restaurant order update
        logAndBroadcast(session.user.tenantId, 'restaurant-order', 'updated', orderId, { branchIds: [order.branchId] })

        return NextResponse.json(updated)
      })
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/restaurant-orders/[id]/items/[itemId]', error)
    const message = error instanceof Error ? error.message : ''

    // An amount that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    if (message === 'ORDER_NOT_FOUND') {
      return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
    }
    if (message === 'ITEM_NOT_FOUND') {
      return NextResponse.json({ error: 'Item not found' }, { status: 404 })
    }
    if (message === 'CANNOT_UPDATE_QUANTITY_CLOSED_ORDER') {
      return NextResponse.json({ error: 'Cannot update quantity on closed orders' }, { status: 400 })
    }
    if (message === 'SHIFT_NOT_OPEN') {
      // B8 (fix round 4): the shift of the branch is closed, so the money of
      // the table is counted and reconciled. The amount of the bill may not
      // change any more.
      return NextResponse.json({
        error: 'The shift of this branch is closed. Open a shift before you change the amount of a table bill.',
        code: 'SHIFT_NOT_OPEN',
        reason: 'SHIFT_NOT_OPEN',
      }, { status: 409 })
    }
    if (message === 'CANNOT_UPDATE_MODIFIERS_CLOSED_ORDER') {
      return NextResponse.json({ error: 'Cannot update modifiers on closed orders' }, { status: 400 })
    }
    if (message === 'INVALID_QUANTITY') {
      return NextResponse.json({ error: 'Quantity must be a positive integer' }, { status: 400 })
    }
    if (message === 'INVALID_STATUS') {
      return NextResponse.json({ error: 'Invalid status' }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to update order item' }, { status: 500 })
  }
}

// DELETE remove item from restaurant order
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; itemId: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageRestaurantOrders')
    if (permError) return permError

    const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), itemId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id: orderId, itemId } = paramsParsed.data

    return await withTenant(session, async (db) => {
      return await db.transaction(async (tx) => {
        // Verify order exists and is open
        const order = await tx.query.restaurantOrders.findFirst({
          where: eq(restaurantOrders.id, orderId),
        })

        // Station 1.9b, B27: fail when RLS hides the restaurant order BEFORE lines are deleted (B15).
        assertRowFoundInScope(scopeOf(session), order)

        // B8 (fix round 4): removing a line changes the amount of the bill,
        // so it takes the SAME locks the close of a shift takes: the row of
        // the open shift of the branch, then the branch lock of the open
        // table bills.
        //
        // The money of a table belongs to the drawer of the shift that is
        // open: the amount of a bill that is still open may only change
        // while a shift of the branch is open.
        const writeLock = await lockTableBillWrites(
          tx,
          session.user.tenantId,
          order.branchId,
        )
        if (!canChangeTableBillAmount(writeLock)) {
          throw new Error('SHIFT_NOT_OPEN')
        }

        if (order.status !== 'open') {
          throw new Error('ORDER_NOT_OPEN')
        }

        // Get the item
        const [currentItem] = await tx
          .select()
          .from(restaurantOrderItems)
          .where(and(
            eq(restaurantOrderItems.id, itemId),
            eq(restaurantOrderItems.orderId, orderId)
          ))
          .for('update')

        if (!currentItem) {
          throw new Error('ITEM_NOT_FOUND')
        }

        // Only allow deletion if item is still pending (not sent to kitchen)
        if (currentItem.status !== 'pending') {
          throw new Error('ITEM_ALREADY_SENT_TO_KITCHEN')
        }

        // Get the kitchen order
        const kitchenOrder = await tx.query.kitchenOrders.findFirst({
          where: eq(kitchenOrders.restaurantOrderId, orderId),
        })

        // Delete kitchen order item first (if exists)
        if (kitchenOrder) {
          await tx.delete(kitchenOrderItems)
            .where(eq(kitchenOrderItems.restaurantOrderItemId, itemId))
        }

        // Delete the restaurant order item
        await tx.delete(restaurantOrderItems)
          .where(and(
            eq(restaurantOrderItems.id, itemId),
            eq(restaurantOrderItems.orderId, orderId)
          ))

        // Recalculate order totals
        await recalculateOrderTotals(tx, orderId, session.user.tenantId, scopeOf(session))

        // Broadcast changes
        logAndBroadcast(session.user.tenantId, 'restaurant-order', 'updated', orderId, { branchIds: [order.branchId] })
        if (kitchenOrder) {
          logAndBroadcast(session.user.tenantId, 'kitchen-order', 'updated', kitchenOrder.id, { branchIds: [order.branchId] })
        }

        return NextResponse.json({ success: true })
      })
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/restaurant-orders/[id]/items/[itemId]', error)
    const message = error instanceof Error ? error.message : ''

    // An amount that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    if (message === 'ORDER_NOT_FOUND') {
      return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
    }
    if (message === 'ORDER_NOT_OPEN') {
      return NextResponse.json({ error: 'Can only remove items from open orders' }, { status: 400 })
    }
    if (message === 'ITEM_NOT_FOUND') {
      return NextResponse.json({ error: 'Item not found' }, { status: 404 })
    }
    if (message === 'SHIFT_NOT_OPEN') {
      // B8 (fix round 4): the shift of the branch is closed, so the money of
      // the table is counted and reconciled. The amount of the bill may not
      // change any more.
      return NextResponse.json({
        error: 'The shift of this branch is closed. Open a shift before you change the amount of a table bill.',
        code: 'SHIFT_NOT_OPEN',
        reason: 'SHIFT_NOT_OPEN',
      }, { status: 409 })
    }
    if (message === 'ITEM_ALREADY_SENT_TO_KITCHEN') {
      return NextResponse.json({
        error: 'Cannot remove item that has been sent to the kitchen. Change status to cancelled instead.'
      }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to remove item from order' }, { status: 500 })
  }
}
