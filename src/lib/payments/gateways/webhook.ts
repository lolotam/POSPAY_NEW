import { and, eq, inArray, ne, notInArray, or, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import {
  accounts,
  gatewayTransactions,
  pendingCompanies,
  subscriptions,
  tenants,
} from '@/lib/db/schema'
import { compareMoneyExact } from '@/lib/money'
import { findApprovedBankDeposit } from '@/lib/billing/payment-crossing'
import { getCurrentPlan } from '@/lib/billing/plan'
import { planExpiresAtFor } from '@/lib/billing/plan-expiry'
import {
  activateCompanyFromPending,
  ActivationError,
  type ActivationTx,
} from '@/lib/billing/activate-company'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { createGateway, parseGatewayEvent } from './index'
import { appendedEvents, lastEventValue, MAX_RECORDED_EVENTS } from './events'
import { getGatewayFetchImpl } from './config'
import { connectionSettlesCurrency, type ConnectionSource } from './connections'
import type {
  GatewayConnection,
  GatewayEventPeek,
  GatewayFetch,
  GatewayOwnerScope,
  GatewayProvider,
  GatewayStatusResult,
  GatewayVerifiedEvent,
  GatewayWebhookHeaders,
  PaymentGateway,
} from './types'

/**
 * The pipeline a payment webhook runs through.
 *
 * It is written once and works for every owner: the route hands over the connection
 * source, the pipeline finds the row the event belongs to, resolves the connection of
 * that row, verifies the signature with it, reads the status from the provider again
 * and applies the payment.
 *
 * The status of a payment is never taken from the body of the webhook. The body
 * carries the identity of the payment and the signature; the status comes from the
 * provider, server to server, so a forged body cannot grant a plan.
 */

/**
 * The statuses a webhook must never move a row out of.
 *
 * `failed` is not one of them: a payment that failed once can still be paid later on the
 * same invoice, and a failed attempt inside a pending invoice is not a failed payment.
 */
export const TERMINAL_GATEWAY_STATUSES = [
  'success',
  'duplicate',
  'refunded',
  'charged_back',
  'cancelled',
] as const

/**
 * The statuses that need a human. They are never overwritten, but a paid delivery may
 * try the apply again: the apply is what decides whether the row can become a success.
 */
export const REVIEW_GATEWAY_STATUSES = ['needs_review'] as const

/**
 * How close two payments of the same plan have to be to be one payment taken twice.
 *
 * Two checkouts that race each other are minutes apart; two renewals a day apart are
 * two renewals.
 */
export const DUPLICATE_PAYMENT_WINDOW_HOURS = 24

export { MAX_RECORDED_EVENTS }

/** The row of the gateway transactions table the pipeline works on. */
export interface GatewayTransactionRow {
  id: string
  provider: 'tap' | 'myfatoorah' | 'upayments'
  ownerScope: 'platform' | 'tenant'
  tenantId: string | null
  connectionId: string
  accountId: string
  subscriptionId: string | null
  pendingCompanyId: string | null
  orderRef: string
  providerRef: string | null
  amount: string
  currency: string
  periodMonths: number
  status: string
  createdAt: Date
  /** The last moment the provider was asked about this transaction. */
  lastCheckedAt?: Date | null
  /** The status the row was in when the provider was asked the last time. */
  lastCheckedStatus?: string | null
  /** The moment the payment became a success. */
  succeededAt?: Date | null
  /** Whether a verified refund or dispute flagged this row for manual review. */
  reviewRequired?: boolean
  /** Reason for the review flag ('refund' | 'dispute'). */
  reviewReason?: string | null
  /** When the review flag was set. */
  reviewFlaggedAt?: Date | null
  /** The audit trail of the events this transaction received. */
  events?: unknown
}

/** What the pipeline did with a webhook. */
export type GatewayWebhookOutcome =
  | { kind: 'invalid_signature' }
  | { kind: 'not_found' }
  | { kind: 'gateway_error'; message: string }
  | { kind: 'ignored' }
  | { kind: 'pending' }
  | { kind: 'recorded'; status: string }
  | { kind: 'applied'; subscriptionId: string | null }
  | { kind: 'duplicate' }
  | { kind: 'needs_review'; reason: string }
  | { kind: 'unconfigured'; reason: string }
  | { kind: 'mismatch'; reason: string }
  | { kind: 'already_final'; status: string }

/** The options of the pipeline. */
export interface GatewayWebhookOptions {
  /** The HTTP client the connector uses. */
  fetchImpl?: GatewayFetch
  /** The provider whose events this route accepts. */
  provider: GatewayProvider
  /** The owner scope this route accepts. */
  ownerScope: GatewayOwnerScope
  /**
   * The connections this route accepts, when the route knows them.
   *
   * The route of the platform knows its own connections: a row of another
   * connection is never looked at, not even to try its signature on it.
   */
  connectionIds?: readonly string[]
}

/** Whether a status is one a webhook must never move a row out of. */
export function isTerminalGatewayStatus(status: string): boolean {
  return (TERMINAL_GATEWAY_STATUSES as readonly string[]).includes(status)
}

/**
 * Handles a payment webhook of a connection.
 *
 * The route of the platform calls it with the connection source of the platform and the
 * platform owner scope; a route of a tenant calls it with the source of that tenant and
 * the tenant owner scope. The connection that verifies the signature is always the one
 * the transaction was started with, never the one the route happens to hold.
 */
export async function handleGatewayWebhook(
  connectionSource: ConnectionSource,
  rawBody: string,
  headers: GatewayWebhookHeaders,
  options: GatewayWebhookOptions,
): Promise<GatewayWebhookOutcome> {
  const fetchImpl = options.fetchImpl ?? getGatewayFetchImpl()

  // 1. Read the identity of the event. This is a lookup and nothing is written from it:
  //    the row carries the connection the payment was started with, and only that
  //    connection's secret can verify the signature.
  const peek = parseGatewayEvent(options.provider, rawBody)
  if (!peek) {
    logError('api/billing/webhook', new Error('A webhook arrived with an unreadable body'))
    return { kind: 'invalid_signature' }
  }

  // The events that carry no payment of ours are acknowledged and change nothing.
  if (!peek.handled) return { kind: 'ignored' }

  // 2. Find the row the event belongs to: by our order reference first, else by the
  //    provider's own reference.
  const candidates = await findTransactionCandidates(
    peek,
    options.provider,
    options.ownerScope,
    options.connectionIds,
  )
  if (candidates.length === 0) {
    logError(
      'api/billing/webhook',
      new Error('No gateway transaction for the webhook of order ' + String(peek.orderRef)),
    )
    return { kind: 'not_found' }
  }

  // 3. Verify the signature with the connection of the row. A tenant payment is signed
  //    with the secret of its own tenant, so the platform secret cannot verify it.
  let row: GatewayTransactionRow | null = null
  let gateway: PaymentGateway | null = null
  let event: GatewayVerifiedEvent | null = null
  let connection: GatewayConnection | null = null

  for (const candidate of candidates) {
    const candidateConnection = await connectionSource.getConnection(candidate.connectionId)
    if (!candidateConnection) continue
    const candidateGateway = createGateway(candidateConnection, fetchImpl)
    const verified = candidateGateway.verifyWebhook(rawBody, headers)
    if (!verified) continue
    row = candidate
    connection = candidateConnection
    gateway = candidateGateway
    event = verified
    break
  }

  if (!row || !gateway || !event || !connection) {
    logError(
      'api/billing/webhook',
      new Error('A webhook arrived with an invalid signature'),
    )
    return { kind: 'invalid_signature' }
  }

  // 4. Every verified refund or dispute event is flagged for manual review
  //    (review_required, review_reason, review_flagged_at) and appended to events
  //    without ever changing `status`. Full refund handling moves to a later PR.
  if (
    event.eventCode === 'REFUND_STATUS_CHANGED' ||
    event.eventCode === 'DISPUTE_STATUS_CHANGED'
  ) {
    return flagRefundOrDisputeForReview(row, event)
  }

  // 5. For payment events, an unconfigured (missing API key or non-KWD) connection
  //    changes nothing and responds 503 so the provider retries once configuration is fixed.
  if (!connection.credentials.apiKey) {
    const reason = 'The payment provider connection is missing an API key'
    logError('api/billing/webhook', new Error(reason + ' (order ' + row.orderRef + ')'))
    return { kind: 'unconfigured', reason }
  }
  if (!connectionSettlesCurrency(connection, row.currency)) {
    const reason = 'The account of the payment provider is not in the currency of the order'
    logError('api/billing/webhook', new Error(reason + ' (order ' + row.orderRef + ')'))
    return { kind: 'unconfigured', reason }
  }

  const providerRef = row.providerRef ?? event.providerRef
  if (!providerRef) {
    logError(
      'api/billing/webhook',
      new Error('The webhook of order ' + row.orderRef + ' carries no provider reference'),
    )
    return { kind: 'not_found' }
  }

  // The status always comes from the provider, never from the body.
  let status: GatewayStatusResult
  try {
    status = await gateway.fetchStatus(providerRef)
  } catch (error) {
    logError('api/billing/webhook', error)
    return {
      kind: 'gateway_error',
      message: error instanceof Error ? error.message : String(error),
    }
  }

  return applyGatewayStatus(row, status, event)
}

/**
 * The rows an event may belong to.
 *
 * Our order reference is unique, so it names one row. The provider's reference may be
 * reused by another merchant, so it may name several; each of them is tried with its own
 * connection until one of them verifies the signature.
 */
async function findTransactionCandidates(
  peek: GatewayEventPeek,
  provider: GatewayProvider,
  ownerScope: GatewayOwnerScope,
  connectionIds?: readonly string[],
): Promise<GatewayTransactionRow[]> {
  const isRefundOrDispute =
    peek.eventCode === 'REFUND_STATUS_CHANGED' ||
    peek.eventCode === 'DISPUTE_STATUS_CHANGED'

  const conditions = []
  if (isRefundOrDispute) {
    // Refund and dispute events must match ONLY by the signed invoice reference
    // against provider_ref, never by an order/customer reference.
    if (peek.providerRef) {
      conditions.push(
        and(
          eq(gatewayTransactions.provider, provider),
          eq(gatewayTransactions.providerRef, peek.providerRef),
        ),
      )
    }
  } else {
    if (peek.orderRef) {
      conditions.push(eq(gatewayTransactions.orderRef, peek.orderRef))
    }
    if (peek.providerRef) {
      conditions.push(
        and(
          eq(gatewayTransactions.provider, provider),
          eq(gatewayTransactions.providerRef, peek.providerRef),
        ),
      )
    }
  }
  if (conditions.length === 0) return []

  const filters = [
    or(...conditions),
    // The route of the platform never touches a tenant row, and the other way round.
    eq(gatewayTransactions.ownerScope, ownerScope),
  ]
  if (connectionIds && connectionIds.length > 0) {
    // The route only accepts the rows of the connections it serves: a row of
    // another connection is not even read.
    filters.push(inArray(gatewayTransactions.connectionId, [...connectionIds]))
  }

  const rows = await db
    .select()
    .from(gatewayTransactions)
    .where(and(...filters))

  return rows as GatewayTransactionRow[]
}

/**
 * Applies the status the provider reported to a transaction.
 *
 * The amount and the currency are compared exactly against the row: a payment of a
 * different amount is a failed payment, and nothing is activated for it.
 */
export async function applyGatewayStatus(
  row: GatewayTransactionRow,
  status: GatewayStatusResult,
  event: GatewayVerifiedEvent | null = null,
): Promise<GatewayWebhookOutcome> {
  const mismatch = findPaymentMismatch(row, status)
  if (mismatch) {
    await markFailed(db, row, mismatch, event)
    return { kind: 'mismatch', reason: mismatch }
  }

  // The provider answered about another order. The payment of this row was
  // never made, so nothing of it is applied.
  if (status.orderRef && status.orderRef !== row.orderRef) {
    const reason =
      'The provider answered about the order ' + status.orderRef + ', not about this one'
    await markFailed(db, row, reason, event)
    logError(
      'api/billing/webhook',
      new Error(reason + ' (order ' + row.orderRef + ')'),
    )
    return { kind: 'mismatch', reason }
  }

  if (status.status === 'pending') {
    await rememberProviderRef(db, row, status, event)
    return { kind: 'pending' }
  }

  if (status.status !== 'paid') {
    await markFailed(db, row, 'The provider reported a failed payment', event)
    return { kind: 'recorded', status: 'failed' }
  }

  return applyPaidPayment(row, event, status)
}

/**
 * Applies a paid payment.
 *
 * The transition is atomic: the row only becomes a success in the same transaction that
 * extends the subscription or activates the pending company. When the apply cannot
 * happen, the row becomes `needs_review` and waits for a human; it is never a success
 * without the apply.
 */
export async function applyPaidPayment(
  row: GatewayTransactionRow,
  event: GatewayVerifiedEvent | null,
  status: GatewayStatusResult,
): Promise<GatewayWebhookOutcome> {
  const outcome = await db.transaction(async (tx) => {
    // The lock order of the billing paths is
    //   accounts -> subscriptions -> tenants -> pending_companies ->
    //   gateway_transactions -> payment_deposits
    // and this path follows it, so it cannot deadlock with the company delete,
    // the subscription cron, the approval of a deposit or the admin edit of a
    // subscription.
    await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.id, row.accountId))
      .for('update')

    let subscription: typeof subscriptions.$inferSelect | null = null
    if (row.subscriptionId) {
      const [found] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, row.subscriptionId))
        .for('update')
      subscription = found ?? null
    }

    // The tenant comes after the subscription: the company delete path locks the
    // subscription before the tenant as well, so the two orders are the same.
    if (subscription?.tenantId) {
      await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, subscription.tenantId))
        .for('update')
    }

    let pending: typeof pendingCompanies.$inferSelect | null = null
    if (row.pendingCompanyId) {
      const [found] = await tx
        .select()
        .from(pendingCompanies)
        .where(eq(pendingCompanies.id, row.pendingCompanyId))
        .for('update')
      pending = found ?? null
    }

    const [locked] = await tx
      .select()
      .from(gatewayTransactions)
      .where(eq(gatewayTransactions.id, row.id))
      .for('update')
    if (!locked) return { kind: 'not_found' as const }

    // A payment that waits for a human never leaves that state on its own: the
    // money was taken, so the row stays in the review until a person moves it.
    // A later event only records what the provider says about it.
    if (locked.status === 'needs_review') {
      await recordEventOnly(tx, locked.id, event, 'needs_review')
      return {
        kind: 'needs_review' as const,
        reason: 'The payment waits for a review',
      }
    }

    // The row moved under us: another delivery already finished it.
    if (isTerminalGatewayStatus(locked.status)) {
      // A payment that arrives after the company was deleted is money taken for a
      // plan that is gone. It waits for a human instead of being swallowed: the
      // row was cancelled because the checkout it belonged to was closed, and the
      // money still has to be settled.
      if (locked.status === 'cancelled') {
        const reason = 'The payment arrived after the company was deleted'
        await markNeedsReview(tx, locked, event, reason)
        return { kind: 'needs_review' as const, reason }
      }
      return { kind: 'already_final' as const, status: locked.status }
    }

    // A row flagged by a money-moving refund or an open/lost dispute before it
    // became `success` must never activate or extend a subscription: move it to
    // `needs_review` for human review. Non-blocking events (such as a CANCELED
    // refund or WON dispute) keep `review_required = true` for admin visibility
    // while allowing the paid payment to apply normally.
    const blockingReason = findBlockingReviewReason(locked.events)
    if (blockingReason) {
      const reason =
        blockingReason === 'dispute'
          ? 'The payment carries a dispute flag and cannot activate without review'
          : 'The payment carries a refund flag and cannot activate without review'
      await markNeedsReview(tx, locked, event, reason)
      return { kind: 'needs_review' as const, reason }
    }

    // A payment that another payment of the same plan already covered is a duplicate:
    // it is recorded for the admin and never applied. It never credits the wallet
    // either (owner rule WSR-013).
    if (await hasCompetingPaidPayment(tx, locked, status)) {
      await markDuplicate(tx, locked, event, status)
      return { kind: 'duplicate' as const }
    }

    // A bank deposit of the same plan was approved in the same window: the
    // customer paid for the plan twice, so this payment is recorded and never
    // applied. The approval of the deposit refuses the other way round.
    const deposit = await findApprovedBankDeposit(tx, {
      subscriptionId: locked.subscriptionId,
      pendingCompanyId: locked.pendingCompanyId,
    })
    if (deposit) {
      await markDuplicate(tx, locked, event, status)
      return { kind: 'duplicate' as const }
    }

    // The pending company was activated already, by another payment or by an approved
    // bank deposit.
    if (row.pendingCompanyId && pending && pending.status === 'approved') {
      await markDuplicate(tx, locked, event, status)
      return { kind: 'duplicate' as const }
    }

    if (row.pendingCompanyId) {
      if (!pending) {
        const reason = 'The pending company of the payment is gone'
        await markNeedsReview(tx, locked, event, reason)
        return { kind: 'needs_review' as const, reason }
      }
      try {
        // The activation runs in this transaction: the payment is only a success when
        // the company exists.
        await activateCompanyFromPending(pending, row.amount, row.periodMonths, tx)
      } catch (error) {
        if (error instanceof ActivationError) {
          await markNeedsReview(tx, locked, event, error.message)
          return { kind: 'needs_review' as const, reason: error.message }
        }
        throw error
      }
    } else if (row.subscriptionId) {
      if (!subscription) {
        const reason = 'The subscription of the payment is gone'
        await markNeedsReview(tx, locked, event, reason)
        return { kind: 'needs_review' as const, reason }
      }
      await applySubscriptionPayment(tx, subscription, row)
    }

    await tx
      .update(gatewayTransactions)
      .set({
        status: 'success',
        providerRef: locked.providerRef ?? status.providerRef,
        // The moment the money arrived: the time the provider confirmed, or
        // the moment of the check when it confirmed none. The crossing window
        // of the card and the bank deposit counts from here, and so does the
        // window of a duplicate payment. The creation of the row is never
        // used: an invoice may sit open for days.
        succeededAt: locked.succeededAt ?? status.paidAt ?? new Date(),
        lastEvent: lastEventValue(event?.raw ?? null),
        events: appendedEvents(eventEntry(event, 'success')),
        updatedAt: new Date(),
      })
      .where(eq(gatewayTransactions.id, row.id))

    return { kind: 'applied' as const, subscriptionId: row.subscriptionId }
  })

  if (outcome.kind === 'applied' && outcome.subscriptionId) {
    broadcastAccountChange(
      row.accountId,
      'account-subscription',
      'updated',
      outcome.subscriptionId,
    )
  }

  if (outcome.kind === 'duplicate') {
    logError(
      'api/billing/webhook',
      new Error(
        'Duplicate payment for order ' + row.orderRef + ': recorded for review, not applied',
      ),
    )
  }

  if (outcome.kind === 'needs_review') {
    logError(
      'api/billing/webhook',
      new Error(
        'The payment of order ' + row.orderRef + ' needs a review: ' + outcome.reason,
      ),
    )
  }

  return outcome
}

/**
 * Extends the subscription of a paid payment.
 *
 * The card payment is the whole amount, so no wallet credit is applied and the wallet
 * stays as it is.
 *
 * The paid months are never lost: the new period starts where the current one ends, so
 * a renewal on a subscription that still has six months left adds a year to those six
 * months instead of replacing them.
 */
async function applySubscriptionPayment(
  tx: ActivationTx,
  subscription: typeof subscriptions.$inferSelect,
  row: GatewayTransactionRow,
): Promise<void> {
  const now = new Date()
  const months = row.periodMonths > 0 ? row.periodMonths : 12

  const currentEnd = subscription.currentPeriodEnd
    ? new Date(subscription.currentPeriodEnd)
    : null
  const renewing = !!currentEnd && currentEnd.getTime() > now.getTime()
  const base = renewing ? (currentEnd as Date) : now
  const periodEnd = addMonths(base, months)
  const periodStart =
    renewing && subscription.currentPeriodStart
      ? new Date(subscription.currentPeriodStart)
      : now

  const plan = await getCurrentPlan(tx)

  await tx
    .update(subscriptions)
    .set({
      status: 'active',
      planId: plan.id,
      billingCycle: 'yearly',
      lastPaymentAt: now,
      // The amount that was paid is snapshotted, so a receipt can name what was
      // charged even after the plan price changes.
      subscribedPriceYearly: row.amount,
      priceLockedAt: now,
      // A card payment is a payment: the subscription was paid for.
      isPaid: true,
      // The plan is paid for, so it does not stop at the end of the period any more.
      cancelAtPeriodEnd: false,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      updatedAt: now,
    })
    .where(eq(subscriptions.id, subscription.id))

  await tx
    .update(tenants)
    .set({
      status: 'active',
      plan: 'standard',
      lockedAt: null,
      lockedReason: null,
      deletionScheduledAt: null,
      planExpiresAt: planExpiresAtFor('active', periodEnd),
      updatedAt: now,
    })
    .where(eq(tenants.id, subscription.tenantId))
}

/** The same day of the month, months later. The day is clamped in a shorter month. */
function addMonths(base: Date, months: number): Date {
  const result = new Date(base.getTime())
  const day = result.getDate()
  result.setMonth(result.getMonth() + months)
  if (result.getDate() < day) result.setDate(0)
  return result
}

/**
 * A payment is a duplicate when another successful payment for the same subscription or
 * pending company covers the same window.
 *
 * The window is the same in both directions: two checkouts that race each other are
 * minutes apart, and the older one may be confirmed first. A row of another owner or of
 * another connection never makes a payment a duplicate.
 */
async function hasCompetingPaidPayment(
  tx: ActivationTx,
  row: typeof gatewayTransactions.$inferSelect,
  status: GatewayStatusResult,
): Promise<boolean> {
  const target = row.subscriptionId
    ? eq(gatewayTransactions.subscriptionId, row.subscriptionId)
    : row.pendingCompanyId
      ? eq(gatewayTransactions.pendingCompanyId, row.pendingCompanyId)
      : null
  if (!target) return false

  // The moment the money of this payment arrived. It is the time the provider
  // confirmed, or the moment of the check when the provider names none. The
  // creation of the row is never used: a checkout of three days ago that was
  // paid an hour ago is a payment of an hour ago.
  const paidAt = (status.paidAt ?? new Date()).toISOString()

  const [other] = await tx
    .select({ id: gatewayTransactions.id })
    .from(gatewayTransactions)
    .where(
      and(
        // The row itself is never the other payment.
        ne(gatewayTransactions.id, row.id),
        eq(gatewayTransactions.status, 'success'),
        // The decision never crosses an owner or a connection.
        eq(gatewayTransactions.ownerScope, row.ownerScope),
        eq(gatewayTransactions.connectionId, row.connectionId),
        target,
        // Two payments of the same plan are one payment taken twice when their
        // money arrived at the same time: computed in SQL on timestamptz columns
        // so PostgreSQL session TimeZone never shifts the window.
        sql`abs(extract(epoch from (COALESCE(${gatewayTransactions.succeededAt}, ${gatewayTransactions.createdAt}) - ${paidAt}::timestamptz))) <= ${DUPLICATE_PAYMENT_WINDOW_HOURS * 3600}`,
      ),
    )
    .limit(1)

  return !!other
}

/**
 * A payment only counts when it carries exactly what the order was created for.
 * A missing amount is a mismatch too: without it nothing shows what was paid.
 *
 * The currency of the invoice is compared with the currency of the row. A provider
 * that names no currency for the invoice names a mismatch: a payment whose currency
 * cannot be read is never a payment of the plan.
 */
export function findPaymentMismatch(
  row: { amount: string; currency: string },
  status: { amount: string; currency: string | null; baseCurrency?: string | null },
): string | null {
  // The amount of an invoice is in the base currency of the account of the
  // merchant. When that currency is not the currency of our own order, the
  // amount is not our money, whatever the provider shows on its page.
  const baseCurrency = status.baseCurrency ?? null
  if (baseCurrency && baseCurrency !== row.currency) {
    return 'Base currency mismatch: expected ' + row.currency + ', got ' + baseCurrency
  }
  // A currency the provider names in a field of its own has to be the currency
  // of the order as well.
  if (status.currency && status.currency !== row.currency) {
    return 'Currency mismatch: expected ' + row.currency + ', got ' + status.currency
  }
  try {
    if (compareMoneyExact(row.amount, status.amount) !== 0) {
      return 'Amount mismatch: expected ' + row.amount + ', got ' + status.amount
    }
  } catch {
    return 'Amount mismatch: expected ' + row.amount + ', got ' + status.amount
  }
  return null
}

/** The client that can write a gateway transaction row: the pool or a transaction. */
type GatewayRowWriter = Pick<typeof db, 'update'>

/** One entry of the audit trail of a transaction. */
function eventEntry(
  event: GatewayVerifiedEvent | null,
  outcome: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    at: new Date().toISOString(),
    eventCode: event?.eventCode ?? null,
    outcome,
    ...extra,
  }
}

/**
 * Records a failed payment. Nothing is activated.
 *
 * The write is conditional on the status of the row: a payment that is already
 * settled, or that waits for a human, is never pushed into a failure by a late
 * answer.
 */
async function markFailed(
  client: GatewayRowWriter,
  row: { id: string; orderRef: string },
  reason: string,
  event: GatewayVerifiedEvent | null,
): Promise<void> {
  await client
    .update(gatewayTransactions)
    .set({
      status: 'failed',
      lastEvent: lastEventValue(event?.raw ?? null),
      events: appendedEvents(eventEntry(event, 'failed')),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gatewayTransactions.id, row.id),
        notInArray(gatewayTransactions.status, [
          ...TERMINAL_GATEWAY_STATUSES,
          ...REVIEW_GATEWAY_STATUSES,
        ]),
      ),
    )

  logError('api/billing/webhook', new Error(reason + ' for order ' + row.orderRef))
}

/**
 * Records a payment that another payment already covered.
 *
 * The write is conditional on the status of the row, so a row that was settled in
 * the meantime is never turned into a duplicate.
 */
async function markDuplicate(
  client: GatewayRowWriter,
  row: typeof gatewayTransactions.$inferSelect,
  event: GatewayVerifiedEvent | null,
  status: GatewayStatusResult,
): Promise<void> {
  await client
    .update(gatewayTransactions)
    .set({
      status: 'duplicate',
      providerRef: row.providerRef ?? status.providerRef,
      lastEvent: lastEventValue(event?.raw ?? null),
      events: appendedEvents(eventEntry(event, 'duplicate')),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gatewayTransactions.id, row.id),
        notInArray(gatewayTransactions.status, [
          ...TERMINAL_GATEWAY_STATUSES,
          ...REVIEW_GATEWAY_STATUSES,
        ]),
      ),
    )
}

/**
 * Records a payment that was paid but cannot be applied.
 *
 * The row waits for a human. It is never a success: money that was taken without a
 * plan is money that has to be settled by a person.
 *
 * A row that is already a success (or refunded, or charged back) is never pushed
 * back into the review.
 */
export async function markNeedsReview(
  client: GatewayRowWriter,
  row: { id: string; orderRef: string },
  event: GatewayVerifiedEvent | null,
  reason: string,
): Promise<void> {
  await client
    .update(gatewayTransactions)
    .set({
      status: 'needs_review',
      lastEvent: lastEventValue(event?.raw ?? null),
      events: appendedEvents(eventEntry(event, 'needs_review')),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gatewayTransactions.id, row.id),
        notInArray(gatewayTransactions.status, [
          'success',
          'duplicate',
          'refunded',
          'charged_back',
        ]),
      ),
    )

  logError(
    'api/billing/webhook',
    new Error('The payment of order ' + row.orderRef + ' needs a review: ' + reason),
  )
}

/**
 * Writes the provider reference of a payment that had none yet.
 *
 * The write is conditional on the status of the row: a payment that is settled or
 * that waits for a human is not touched by a late answer, and the provider
 * reference that is already written is never replaced.
 */
async function rememberProviderRef(
  client: GatewayRowWriter,
  row: { id: string; providerRef: string | null },
  status: GatewayStatusResult,
  event: GatewayVerifiedEvent | null,
): Promise<void> {
  await client
    .update(gatewayTransactions)
    .set({
      providerRef: sql`coalesce(${gatewayTransactions.providerRef}, ${status.providerRef})`,
      lastEvent: lastEventValue(event?.raw ?? null),
      events: appendedEvents(eventEntry(event, 'pending')),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gatewayTransactions.id, row.id),
        notInArray(gatewayTransactions.status, [
          ...TERMINAL_GATEWAY_STATUSES,
          ...REVIEW_GATEWAY_STATUSES,
        ]),
      ),
    )
}

const BLOCKING_REFUND_STATUSES = new Set([
  'REFUNDED',
  'SUCCESS',
  'SUCCSS',
  'SUCCEEDED',
  'PARTIALLY_REFUNDED',
])

const BLOCKING_DISPUTE_STATUSES = new Set([
  'LOST',
  'OPEN',
  'PENDING',
  'RAISED',
  'IN_REVIEW',
  'UNDER_REVIEW',
  'IN_PROGRESS',
  'ACTIVE',
  'DISPUTED',
  'CHARGEBACK',
])

function isBlockingRefundStatus(providerStatus: unknown): boolean {
  if (typeof providerStatus !== 'string') return false
  return BLOCKING_REFUND_STATUSES.has(providerStatus.trim().toUpperCase())
}

function isBlockingDisputeStatus(providerStatus: unknown): boolean {
  if (typeof providerStatus !== 'string') return false
  return BLOCKING_DISPUTE_STATUSES.has(providerStatus.trim().toUpperCase())
}

function reviewEventBlocksActivation(eventCode: string, providerStatus: unknown): boolean {
  if (eventCode === 'REFUND_STATUS_CHANGED') {
    return isBlockingRefundStatus(providerStatus)
  }
  if (eventCode === 'DISPUTE_STATUS_CHANGED') {
    return isBlockingDisputeStatus(providerStatus)
  }
  return false
}

/**
 * Inspects the recorded audit trail (`events`) to determine whether any
 * money-moving refund or open/lost dispute blocks first activation.
 *
 * Latest status per refundId / disputeId wins when an identifier is present so
 * a dispute that transitions from PENDING/OPEN to WON/CANCELLED/RESOLVED no
 * longer blocks activation, while an independent blocking refund/dispute still
 * blocks.
 */
function findBlockingReviewReason(events: unknown): 'refund' | 'dispute' | null {
  if (!Array.isArray(events)) return null

  const refundStateById = new Map<string, boolean>()
  const disputeStateById = new Map<string, boolean>()
  let anonymousRefundBlocking = false
  let anonymousDisputeBlocking = false

  for (const rawEntry of events) {
    if (!rawEntry || typeof rawEntry !== 'object') continue
    const entry = rawEntry as Record<string, unknown>

    if (entry.eventCode === 'REFUND_STATUS_CHANGED') {
      const blocks =
        typeof entry.providerStatus === 'string'
          ? isBlockingRefundStatus(entry.providerStatus)
          : entry.blocksActivation === true || entry.blocks_activation === true
      const refundId = typeof entry.refundId === 'string' && entry.refundId !== '' ? entry.refundId : null
      if (refundId) {
        refundStateById.set(refundId, blocks)
      } else if (blocks) {
        anonymousRefundBlocking = true
      }
    } else if (entry.eventCode === 'DISPUTE_STATUS_CHANGED') {
      const blocks =
        typeof entry.providerStatus === 'string'
          ? isBlockingDisputeStatus(entry.providerStatus)
          : entry.blocksActivation === true || entry.blocks_activation === true
      const disputeId =
        typeof entry.disputeId === 'string' && entry.disputeId !== '' ? entry.disputeId : null
      if (disputeId) {
        disputeStateById.set(disputeId, blocks)
      } else if (blocks) {
        anonymousDisputeBlocking = true
      }
    }
  }

  if (anonymousDisputeBlocking || Array.from(disputeStateById.values()).some(Boolean)) {
    return 'dispute'
  }
  if (anonymousRefundBlocking || Array.from(refundStateById.values()).some(Boolean)) {
    return 'refund'
  }
  return null
}

/**
 * Flags a transaction for manual review when a verified refund or dispute arrives.
 *
 * A refund or dispute event NEVER changes `status`: `success` rows keep counting
 * in duplicate/crossing checks (no auto-reversal; full refund handling is deferred),
 * while non-`success` rows flagged here are blocked from activation inside `applyPaidPayment`
 * only when the recorded events include a money-moving refund or open/lost dispute.
 * Only fields covered by the webhook signature plus our own received time are persisted
 * in `events` and `last_event`.
 */
async function flagRefundOrDisputeForReview(
  row: GatewayTransactionRow,
  event: GatewayVerifiedEvent,
): Promise<GatewayWebhookOutcome> {
  const receivedAt = new Date().toISOString()
  const isRefund = event.eventCode === 'REFUND_STATUS_CHANGED'
  const reason = isRefund ? 'refund' : 'dispute'
  const providerStatus = isRefund ? (event.refundStatus ?? null) : (event.disputeStatus ?? null)
  const blocksActivation = reviewEventBlocksActivation(event.eventCode, providerStatus)

  const entry = isRefund
    ? {
        at: receivedAt,
        eventCode: event.eventCode,
        outcome: reason,
        refundId: event.refundId ?? null,
        amount: event.refundAmount ?? event.amount ?? null,
        referencedInvoiceId: event.providerRef ?? null,
        providerStatus,
        blocksActivation,
      }
    : {
        at: receivedAt,
        eventCode: event.eventCode,
        outcome: reason,
        disputeId: event.disputeId ?? null,
        providerStatus,
        invoiceId: event.providerRef ?? null,
        orderRef: event.orderRef ?? null,
        blocksActivation,
      }

  const signedLastEvent = {
    receivedAt,
    eventCode: event.eventCode,
    Data:
      event.signedData ??
      (isRefund
        ? {
            Refund: {
              Id: event.refundId ?? null,
              Status: event.refundStatus ?? null,
            },
            Amount: {
              ValueInBaseCurrency: event.refundAmount ?? event.amount ?? null,
            },
            ReferencedInvoice: {
              Id: event.providerRef ?? null,
            },
          }
        : {
            Dispute: {
              DisputeTransactionId: event.disputeId ?? null,
              Status: event.disputeStatus ?? null,
            },
            Invoice: {
              Id: event.providerRef ?? null,
              ExternalIdentifier: event.orderRef ?? null,
            },
          }),
  }

  const [updated] = await db
    .update(gatewayTransactions)
    .set({
      reviewRequired: true,
      reviewReason: reason,
      reviewFlaggedAt: sql`now()`,
      lastEvent: lastEventValue(signedLastEvent),
      events: appendedEvents(entry),
      updatedAt: new Date(),
    })
    .where(eq(gatewayTransactions.id, row.id))
    .returning({ status: gatewayTransactions.status })

  if (!updated) {
    return { kind: 'not_found' }
  }

  const logMessage = isRefund
    ? 'Refund event received; flagged for manual review'
    : 'Dispute event received; flagged for manual review'
  logError('api/billing/webhook', new Error(logMessage + ' for order ' + row.orderRef))
  return { kind: 'recorded', status: updated.status }
}

/**
 * Writes the event into the audit trail without changing the status of the row.
 *
 * The events are appended in the database, so a writer that read the row a moment
 * ago can never erase the events of a writer that was faster.
 */
async function recordEventOnly(
  client: GatewayRowWriter,
  rowId: string,
  event: GatewayVerifiedEvent | null,
  outcome: string,
): Promise<void> {
  await client
    .update(gatewayTransactions)
    .set({
      lastEvent: lastEventValue(event?.raw ?? null),
      events: appendedEvents(eventEntry(event, outcome)),
      updatedAt: new Date(),
    })
    .where(eq(gatewayTransactions.id, rowId))
}
