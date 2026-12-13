import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { restaurantOrders, restaurantOrderItems, kitchenOrders, kitchenOrderItems, items } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { MoneyRangeError, MoneyScaleError, addMoney, mulMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText } from '@/lib/utils/money-values'
import { calculateItemTaxForCurrency, aggregateTaxBreakdownForCurrency, type TaxBreakdownItem } from '@/lib/utils/tax-template'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { resolveTaxTemplatesForItems, getDefaultTaxTemplate, getEffectiveTaxTemplate } from '@/lib/utils/tax-template-resolver'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addRestaurantOrderItemSchema } from '@/lib/validation/schemas/restaurant'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowFoundInScope, scopeOf, visibleRow, type BranchScope } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { canChangeTableBillAmount, lockTableBillWrites } from '@/lib/pos/open-table-bills'

// GET all items for a restaurant order
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: orderId } = paramsParsed.data

    return await withTenant(session, async (db) => {
      // Verify order exists
      const order = await db.query.restaurantOrders.findFirst({
        where: eq(restaurantOrders.id, orderId),
      })

      // Station 1.9b: the lines belong to the order, so an order of a
      // branch outside the scope of the person is answered like an order
      // that does not exist (P).
      const visibleOrder = visibleRow(scopeOf(session), order)

      if (!visibleOrder) {
        return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
      }

      const orderItems = await db.query.restaurantOrderItems.findMany({
        where: eq(restaurantOrderItems.orderId, orderId),
        with: {
          item: true,
        },
      })

      return NextResponse.json(orderItems)
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/restaurant-orders/[id]/items', error)
    return NextResponse.json({ error: 'Failed to fetch order items' }, { status: 500 })
  }
}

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

  // Calculate subtotal with proper rounding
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

// POST add item to restaurant order
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageRestaurantOrders')
    if (permError) return permError

    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: orderId } = paramsParsed.data
    const parsed = await validateBody(request, addRestaurantOrderItemSchema)
    if (!parsed.success) return parsed.response
    const { itemId, itemName, quantity, unitPrice, modifiers, notes } = parsed.data

    return await withTenant(session, async (db) => {
      return await db.transaction(async (tx) => {
        // The currency of the tenant decides the number of decimals of every amount below.
        const currency = await getTenantCurrency(tx, session.user.tenantId)

        // The branch of the order, read WITHOUT a lock: the locks of this
        // write are taken in the order every writer of these rows uses (the
        // row of the shift, the branch lock of the open table bills, the row
        // of the order), so the branch has to be known before the first lock
        // is taken. The branch of an order is stamped when it is taken and
        // never changes.
        const [orderPreview] = await tx
          .select({ branchId: restaurantOrders.branchId })
          .from(restaurantOrders)
          .where(eq(restaurantOrders.id, orderId))
          .limit(1)

        // Station 1.9b, B27: fail when RLS hides the restaurant order BEFORE lines are written (B15).
        assertRowFoundInScope(scopeOf(session), orderPreview)

        // B8 (fix round 4): the amount of a table bill is one of the three
        // things the version of the list of the open bills is made of, so a
        // write that changes it takes the SAME locks the close of a shift
        // takes: the row of the open shift of the branch, then the branch
        // lock of the open table bills. A close that confirmed a list can
        // therefore never be followed by an amount change it did not see.
        //
        // The money of a table belongs to the drawer of the shift that is
        // open: the amount of a bill that is still open may only change
        // while a shift of the branch is open.
        const writeLock = await lockTableBillWrites(
          tx,
          session.user.tenantId,
          orderPreview.branchId,
        )
        if (!canChangeTableBillAmount(writeLock)) {
          throw new Error('SHIFT_NOT_OPEN')
        }

        // Verify order exists and is open
        const [order] = await tx
          .select()
          .from(restaurantOrders)
          .where(eq(restaurantOrders.id, orderId))
          .for('update')

        if (order.status !== 'open') {
          throw new Error('ORDER_NOT_OPEN')
        }

        // Validate item exists if itemId provided
        if (itemId) {
          const item = await tx.query.items.findFirst({
            where: eq(items.id, itemId),
          })
          if (!item) {
            throw new Error('ITEM_NOT_FOUND')
          }
        }

        // Get the kitchen order for this restaurant order
        const kitchenOrder = await tx.query.kitchenOrders.findFirst({
          where: eq(kitchenOrders.restaurantOrderId, orderId),
        })

        if (!kitchenOrder) {
          throw new Error('KITCHEN_ORDER_NOT_FOUND')
        }

        // Create the restaurant order item
        const [newItem] = await tx.insert(restaurantOrderItems).values({
          tenantId: session.user.tenantId,
          orderId,
          itemId: itemId || null,
          itemName,
          quantity,
          unitPrice: toDbAmount(unitPrice, currency, { integerDigits: 11 }),
          modifiers: modifiersWithTextPrices(modifiers, currency),
          notes: notes || null,
          status: 'pending',
        }).returning()

        // Create the kitchen order item linked to this restaurant order item
        const [newKitchenItem] = await tx.insert(kitchenOrderItems).values({
          tenantId: session.user.tenantId,
          kitchenOrderId: kitchenOrder.id,
          restaurantOrderItemId: newItem.id,
          status: 'pending',
        }).returning()

        // Reset kitchen order status to pending if it was ready/served
        if (kitchenOrder.status === 'ready' || kitchenOrder.status === 'served') {
          await tx.update(kitchenOrders)
            .set({
              status: 'pending',
              updatedAt: new Date(),
            })
            .where(eq(kitchenOrders.id, kitchenOrder.id))
        }

        // Recalculate order totals
        await recalculateOrderTotals(tx, orderId, session.user.tenantId, scopeOf(session))

        // Broadcast changes
        logAndBroadcast(session.user.tenantId, 'restaurant-order', 'updated', orderId, { branchIds: [order.branchId] })
        logAndBroadcast(session.user.tenantId, 'kitchen-order', 'updated', kitchenOrder.id, { branchIds: [order.branchId] })

        return NextResponse.json({
          item: newItem,
          kitchenItem: newKitchenItem
        })
      })
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/restaurant-orders/[id]/items', error)
    const message = error instanceof Error ? error.message : ''

    // An amount that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
    }
    if (message === 'ORDER_NOT_OPEN') {
      return NextResponse.json({ error: 'Can only add items to open orders' }, { status: 400 })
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
    if (message === 'ITEM_NOT_FOUND') {
      return NextResponse.json({ error: 'Item not found' }, { status: 404 })
    }
    if (message === 'KITCHEN_ORDER_NOT_FOUND') {
      return NextResponse.json({ error: 'Kitchen order not found for this order' }, { status: 500 })
    }

    return NextResponse.json({ error: 'Failed to add item to order' }, { status: 500 })
  }
}
