import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { posPaymentAttempts, restaurantOrders, sales } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency'
import { compareMoneyExact, subMoney } from '@/lib/money'
import { physical, protectionFields, terminalState, type Evidence, type Resolution } from './terminal-attempt-core'

export const posSaleProtection = z.object({
  ...protectionFields, operation: z.literal('pos_sale'), posOpeningEntryId: z.string().uuid(),
}).strict()

export type AttemptResults = {
  evidence?: Record<number, Evidence>
  commands?: Record<number, string>
  resolution?: Resolution
  /**
   * True when the snapshot of the terms could no longer be sold when the
   * manager verified the approval. The attempt stays open in `review` and only
   * `review_required` and `verified_compensated` remain: the snapshot is never
   * sold a second time.
   */
  saleRefused?: boolean
}

type AttemptRow = typeof posPaymentAttempts.$inferSelect

/** The leg that puts the sale on the account of the customer: it is not a money tender. */
const ON_ACCOUNT_LEG = 'credit'

export const OPEN_PAYMENT_ATTEMPT_STATES = ['pending', 'review', 'approved']
export const openPaymentAttempt = (state: string) => OPEN_PAYMENT_ATTEMPT_STATES.includes(state)

export async function assertNoDeliveryAttempt(
  db: TenantDb,
  order: Pick<typeof restaurantOrders.$inferSelect, 'tenantId' | 'branchId' | 'id' | 'orderType'>,
  settling?: string,
) {
  if (order.orderType !== 'delivery') return
  const a = posPaymentAttempts
  // The order lock serializes initiation and edits. Checkout locks its
  // attempt before the order, so this read must never lock the attempt.
  const [pending] = await db.select({ id: a.id }).from(a).where(and(
    eq(a.tenantId, order.tenantId), eq(a.branchId, order.branchId),
    inArray(a.state, OPEN_PAYMENT_ATTEMPT_STATES),
    or(
      eq(a.restaurantOrderId, order.id),
      and(isNull(a.restaurantOrderId), sql`lower(${a.terms} #>> '{sale,restaurantOrderId}') = lower(${order.id})`),
    ),
    settling ? sql`${a.attemptKey} <> ${settling}` : undefined,
  )).limit(1)
  if (pending) refuseAttempt('PAYMENT_VERIFICATION_PENDING', 409)
}

export function attemptWhere(tenantId: string, attemptKey: string) {
  return and(eq(posPaymentAttempts.tenantId, tenantId), eq(posPaymentAttempts.attemptKey, attemptKey))
}

export function refuseAttempt(code: string, status = 400, message?: string): never {
  throw new AbortWrite(NextResponse.json({ error: message ?? code, code }, { status }))
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Refuse terminal initiation for an unconfirmed delivery (spec FR-023,
 * FR-025; plan §9.2; T049). The attempt names the restaurant order in its
 * `restaurantOrderId` column and, for legacy attempts that carried no column
 * value, in the `sale` snapshot of its terms; both are honored here. A
 * delivery draft has no accepted charge, so no provider charge may start
 * against it. The sale route rechecks the same rule inside its own
 * transaction before any invoice is written.
 */
export async function assertProtectedDeliveryPaymentAllowed(
  db: TenantDb,
  tenantId: string,
  terms: {
    restaurantOrderId?: string | undefined
    restaurantOrderVersion?: string | undefined
    sale?: Record<string, unknown> | undefined
  },
  branchId: string,
): Promise<void> {
  const sale = terms.sale && typeof terms.sale === 'object' && !Array.isArray(terms.sale)
    ? terms.sale
    : undefined
  const orderId = terms.restaurantOrderId ?? sale?.restaurantOrderId
  if (orderId == null && sale?.orderType !== 'delivery') return
  if (typeof orderId !== 'string' || !UUID_PATTERN.test(orderId)) refuseAttempt('POS_ATTEMPT_TERMS')
  const [order] = await db.select().from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.branchId, branchId),
    eq(restaurantOrders.id, orderId),
  )).for('update')
  if (!order) refuseAttempt('POS_ATTEMPT_TERMS', 404)
  if (order.orderType !== 'delivery') {
    if (sale?.orderType === 'delivery') refuseAttempt('POS_ATTEMPT_TERMS', 409)
    return
  }
  if (order.pendingOfflineActionId) refuseAttempt('PAYMENT_VERIFICATION_PENDING', 409)
  if (sale?.expectedUpdatedAt != null && typeof sale.expectedUpdatedAt !== 'string') {
    refuseAttempt('POS_ATTEMPT_TERMS', 409)
  }
  const expectedVersion = terms.restaurantOrderVersion ??
    (typeof sale?.expectedUpdatedAt === 'string' ? sale.expectedUpdatedAt : undefined)
  if (order.splitMode || order.saleId || !['open', 'closed'].includes(order.status) ||
      (expectedVersion != null && Date.parse(expectedVersion) !== order.updatedAt.getTime())) {
    refuseAttempt('POS_ATTEMPT_TERMS', 409)
  }
  const [invoice] = await db.select({ id: sales.id }).from(sales).where(and(
    eq(sales.tenantId, tenantId), eq(sales.branchId, branchId),
    eq(sales.restaurantOrderId, orderId), sql`${sales.status} <> 'void'`,
  )).limit(1)
  if (invoice) refuseAttempt('POS_ATTEMPT_TERMS', 409)
  await assertNoDeliveryAttempt(db, order)
  if (order.deliveryPolicyState === 'draft' || order.deliveryPolicyState === 'unclassified') {
    refuseAttempt('DELIVERY_NOT_CONFIRMED', 409, 'Delivery not confirmed')
  }
}

export function paymentAttemptView(row: AttemptRow, canResolve: boolean) {
  return {
    attemptKey: row.attemptKey,
    attemptRevision: row.version,
    state: row.state,
    terms: row.terms as z.infer<typeof posSaleProtection>,
    results: (row.results as AttemptResults).evidence ?? {},
    saleId: row.saleId,
    ...(row.restaurantOrderId ? { restaurantOrderId: row.restaurantOrderId } : {}),
    canResolve,
  }
}

/**
 * Checks that the sale the client sends is the sale the attempt protected.
 *
 * The reference of the terminal is the evidence of the attempt: the
 * reference the cashier typed in the payment modal is never compared with
 * it, and the payment row of the sale carries the reference of the terminal
 * (the receipt of the terminal is the proof of the payment, not the text of
 * the cashier).
 *
 * The legs of the sale are the legs of the terms, in the same order, and each
 * terminal leg keeps its own terminal and its own business date: a sale may
 * be paid on two terminals.
 */
export function verifyPaymentAttempt(row: AttemptRow, sale: {
  /** The full invoice total of the sale, before the deposit is applied. */
  total: string
  /** The deposit of the appointment that the sale applies. */
  depositApplied: string
  credit: string
  currency: string
  points: number
  /** Station 5.2: the accepted restaurant bill the sale settles. */
  orderId?: string
  serviceAmount?: string
  serviceBase?: string
  serviceRateBps?: number
  servicePolicyRevision?: string
  serviceRemovalId?: string
  legs: readonly { method: string; amount: string | number; giftCardId?: string | null; reference?: string | null }[]
}) {
  const { terms, results } = paymentAttemptView(row, false)
  const expectedOrderId = (row.restaurantOrderId ?? terms.restaurantOrderId)?.toLowerCase()
  // The attempt protects the money that is due after the deposit, and the
  // deposit of the sale is part of its terms: the invoice total of the sale
  // (validated apart by the route) is not the amount the terminal charged.
  const termsDeposit = terms.depositApplied ?? '0'
  const due = subMoney(sale.total, sale.depositApplied, sale.currency)
  if (sale.currency !== row.currency || compareMoneyExact(sale.depositApplied, termsDeposit) !== 0 ||
    compareMoneyExact(due, row.amount) !== 0 ||
    compareMoneyExact(sale.credit, terms.creditAmount) !== 0 || sale.points !== terms.loyaltyPointsRedeemed ||
    (expectedOrderId !== undefined && sale.orderId?.toLowerCase() !== expectedOrderId) ||
    (terms.serviceAmount !== undefined && (sale.serviceAmount === undefined ||
      compareMoneyExact(sale.serviceAmount, terms.serviceAmount) !== 0)) ||
    (terms.serviceBase !== undefined && (sale.serviceBase === undefined ||
      compareMoneyExact(sale.serviceBase, terms.serviceBase) !== 0)) ||
    (terms.serviceRateBps !== undefined && sale.serviceRateBps !== terms.serviceRateBps) ||
    (terms.servicePolicyRevision !== undefined && sale.servicePolicyRevision !== terms.servicePolicyRevision) ||
    (terms.serviceRemovalId !== undefined && sale.serviceRemovalId !== terms.serviceRemovalId) ||
    sale.legs.length !== terms.payments.length || terminalState(terms.payments, results, row.currency) !== 'approved' ||
    sale.legs.some((leg, index) => {
      const expected = terms.payments[index]
      return leg.method !== expected.method || compareMoneyExact(String(leg.amount), expected.amount) !== 0 ||
        (leg.giftCardId ?? null) !== (expected.giftCardId ?? null)
    })) refuseAttempt('POS_ATTEMPT_TERMS', 409)
  // The answer is read by the index of the MONEY tender of the sale: the
  // rows of the sale are written from the money tenders of its plan, and a
  // leg that puts the sale on the account of the customer is not one of them.
  // The evidence stays on the index of the leg inside the terms, so a credit
  // leg before a terminal leg never shifts the terminal of the row that is
  // written (the payment row of the terminal would otherwise carry no
  // terminal and no reference, and a cash row would inherit the terminal of
  // the leg that follows the credit one).
  return terms.payments
    .map((leg, index) => ({ leg, index }))
    .filter(({ leg }) => leg.method !== ON_ACCOUNT_LEG)
    .map(({ leg, index }) => physical(leg) ? {
      reference: results[index]?.reference ?? null,
      terminalId: leg.terminalId,
      terminalBusinessDate: leg.businessDate,
    } : null)
}
