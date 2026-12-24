import { NextRequest, NextResponse } from 'next/server'
import { and, eq, inArray } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import type { TenantDb } from '@/lib/db/tenant-context'
import { items, modifiers } from '@/lib/db/schema'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { logError } from '@/lib/ai/error-logger'
import { AbortWrite } from '@/lib/idempotency'
import { validateBody } from '@/lib/validation/helpers'
import { deliveryQuoteRequestSchema } from '@/lib/validation/schemas/restaurant-delivery'
import { ORDER_TYPE_NOT_ALLOWED } from '@/lib/pos/restaurant-order-type-policy'
import { canTakeOrderType } from '@/lib/pos/restaurant-order-type-access'
import { priceBill, refuse } from '@/lib/pos/restaurant-bill'
import { resolveCartLinePrices } from '@/lib/pos/profile-rules'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import {
  compareMoney,
  compareMoneyExact,
  MoneyRangeError,
  MoneyScaleError,
  percentOf,
  sumMoney,
} from '@/lib/money'
import { resolveDeliveryOrderBranch } from '@/lib/pos/delivery/branch-resolution'
import { loadDeliveryBranchContext } from '@/lib/pos/delivery/policy'
import {
  evaluateDeliveryQuotation,
  loadDeliveryDecisionSource,
} from '@/lib/pos/delivery/decision'
import {
  calculateEligibleMerchandise,
  calculateLineTotal,
  normalizeDeliveryAmount,
} from '@/lib/pos/delivery/calc'
import { deliveryBasketDigest } from '@/lib/pos/delivery/basket'
import type { DeliveryQuotation } from '@/lib/pos/delivery/types'

type QuoteRequest = import('zod').infer<ReturnType<typeof deliveryQuoteRequestSchema>>

interface ProposedPricing {
  currency: string
  eligibleAmount: string
  basketDigest: string
}

/**
 * Price a proposed basket from the catalogue (T038).
 *
 * Client-sent unit prices are ignored: the catalogue price and the price of
 * the chosen modifiers establish the merchandise of the quotation, so the
 * proposed basket and a persisted draft of the same lines quote identically.
 */
async function priceProposedBasket(
  db: TenantDb,
  tenantId: string,
  currency: string,
  request: QuoteRequest,
): Promise<ProposedPricing> {
  const lines = request.items ?? []
  if (lines.length === 0) refuse('A saved order or a proposed basket is required')

  const itemIds = [...new Set(lines.map((line) => line.itemId))]
  const catalogue = await db
    .select({ id: items.id, name: items.name, sellingPrice: items.sellingPrice })
    .from(items)
    .where(
      and(
        eq(items.tenantId, tenantId),
        inArray(items.id, itemIds),
        eq(items.isActive, true),
      ),
    )
  if (catalogue.length !== itemIds.length) refuse('Item not found', 404)
  const byId = new Map(catalogue.map((row) => [row.id, row]))

  for (const line of lines) {
    const selection = line.modifiers ?? []
    const ids = selection.map((modifier) => modifier.id)
    if (new Set(ids).size !== ids.length) refuse('Duplicate modifier')
  }

  const prices = await resolveCartLinePrices({
    db,
    tenantId,
    currency,
    cataloguePrices: new Map(catalogue.map((row) => [row.id, row.sellingPrice])),
    lines: lines.map((line, cartIndex) => ({
      cartIndex,
      itemId: line.itemId,
      name: byId.get(line.itemId)?.name ?? '',
      modifiers: line.modifiers ?? [],
    })),
  })

  const modifierIds = [
    ...new Set(lines.flatMap((line) => (line.modifiers ?? []).map((modifier) => modifier.id))),
  ]
  if (modifierIds.length > 0) {
    const selected = await db
      .select({ id: modifiers.id })
      .from(modifiers)
      .where(and(eq(modifiers.tenantId, tenantId), inArray(modifiers.id, modifierIds)))
    if (selected.length !== modifierIds.length) refuse('Invalid modifier')
  }

  const priced = lines.map((line, index) => {
    const selection = line.modifiers ?? []
    const resolved = prices.get(index)
    if (selection.length > 0 && (!resolved || resolved.error)) refuse('Invalid modifier')
    const rawPrice = resolved?.price ?? byId.get(line.itemId)!.sellingPrice
    const unitPrice = normalizeDeliveryAmount(rawPrice, currency, 'unit price')
    return {
      itemId: line.itemId,
      quantity: line.quantity,
      unitPrice,
      modifierIds: selection.map((modifier) => modifier.id).sort(),
      notes: line.notes ?? null,
    }
  })

  const lineTotals = priced.map((line) =>
    calculateLineTotal(line.unitPrice, line.quantity, currency),
  )
  const subtotal = sumMoney(lineTotals, currency)
  const discountType = request.discountType ?? null
  const discountValueInput = request.discountValue ?? null
  if (discountType !== null && discountValueInput === null) {
    refuse('Invalid discount')
  }
  const discountValue = discountValueInput ?? '0'
  if (
    compareMoneyExact(discountValue, '0') < 0 ||
    (discountType === 'percentage' && compareMoneyExact(discountValue, '100') > 0)
  ) {
    refuse('Invalid discount')
  }
  const discount: string =
    discountType === 'percentage'
      ? percentOf(subtotal, discountValue, currency)
      : discountType === 'fixed'
        ? normalizeDeliveryAmount(discountValue, currency, 'discount')
        : '0'
  if (compareMoney(discount, subtotal, currency) > 0) refuse('Discount exceeds subtotal')
  const eligibleAmount = calculateEligibleMerchandise({ currency, subtotal, discount })

  const basketDigest = deliveryBasketDigest({
    currency,
    lines: priced.map((line) => ({
      itemId: line.itemId,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      modifierIds: line.modifierIds,
      notes: line.notes,
    })),
    discountType,
    discountValue: discountValueInput,
  })

  return { currency, eligibleAmount, basketDigest }
}

/**
 * Authoritative delivery quotation of one branch (plan §8.4; T038).
 *
 * The route is read-only: no order, kitchen ticket or invoice is created and
 * no column is written. A rejected outcome answers 200 with the stable refusal
 * code, so a screen can present the reason without a failed request. The
 * decision instant is always the server clock.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const denied = requirePermission(session, 'takeRestaurantOrders')
    if (denied) return denied
    if (!canTakeOrderType(session, 'delivery')) {
      return NextResponse.json(
        { error: 'Order type not allowed', code: ORDER_TYPE_NOT_ALLOWED },
        { status: 403 },
      )
    }

    const tenantId = session.user.tenantId
    const userId = session.user.id
    const currency = await withTenant(session, (db) => getTenantCurrency(db, tenantId))
    const body = await validateBody(request, deliveryQuoteRequestSchema(currency), {
      strictBody: true,
    })
    if (!body.success) return body.response
    const payload = body.data

    const quotation: DeliveryQuotation = await withTenant(session, async (db) => {
      const scope = scopeOf(session)
      const resolved = await resolveDeliveryOrderBranch(db, {
        tenantId,
        userId,
        scope,
        orderId: payload.orderId ?? null,
        branchId: payload.branchId ?? null,
        posOpeningEntryId: payload.posOpeningEntryId ?? null,
      })
      const branchId = resolved.branchId
      requireBranchAccess(scope, branchId)

      const context = await loadDeliveryBranchContext(db, tenantId, branchId)
      if (!context) refuse('Branch not found', 404)

      let eligibleAmount: string
      let totalBeforeDelivery: string | undefined
      let basketDigest: string | null = null
      let evaluationCurrency = context.currency
      let destination = payload.destination
      let manualFee = payload.manualFee
      let orderId: string | null = null

      if (resolved.order) {
        const order = resolved.order
        if (order.orderType !== 'delivery') refuse('Order is not a delivery order', 409)
        const priced = await priceBill(db, order)
        evaluationCurrency = priced.currency
        eligibleAmount = priced.eligibleAmount
        totalBeforeDelivery = priced.header.total
        orderId = order.id
        basketDigest = deliveryBasketDigest({
          currency: priced.currency,
          lines: priced.lines.map((line) => ({
            itemId: line.itemId ?? null,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            modifierIds: ((line.modifiers ?? []) as { id: string }[]).map(
              (modifier) => modifier.id,
            ),
            notes: line.notes ?? null,
          })),
          discountType: order.discountType ?? null,
          discountValue: order.discountValue ?? null,
        })
        if (destination === null) {
          destination = {
            areaId: order.deliveryAreaId,
            areaName: order.deliveryAreaId ? null : order.deliveryAreaName,
            address: order.deliveryAddress,
            phone: order.deliveryPhone,
            notes: order.deliveryNotes,
          }
        }
        if (manualFee === null) manualFee = order.deliveryFee ?? null
      } else {
        const priced = await priceProposedBasket(
          db,
          tenantId,
          context.currency,
          payload,
        )
        evaluationCurrency = priced.currency
        eligibleAmount = priced.eligibleAmount
        basketDigest = priced.basketDigest
      }

      const source = await loadDeliveryDecisionSource(db, tenantId, branchId)
      return evaluateDeliveryQuotation({
        tenantId,
        branchId,
        orderId,
        draftId: null,
        surface: 'restaurant_orders',
        currency: evaluationCurrency,
        eligibleAmount,
        totalBeforeDelivery,
        policy: source.policy,
        areas: source.areas,
        exceptions: source.exceptions,
        destination,
        manualFee,
        timeZone: context.timeZone,
        now: new Date(),
        basketDigest,
      })
    })

    const response = NextResponse.json(quotation)
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    if (error instanceof MoneyRangeError || error instanceof MoneyScaleError) {
      return NextResponse.json({ error: 'Invalid amount' }, { status: 400 })
    }
    logError('api/restaurant-orders/delivery-quote', error)
    return NextResponse.json({ error: 'Failed to quote delivery' }, { status: 500 })
  }
}
