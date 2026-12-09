import { and, eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm'
import { getTableColumns } from 'drizzle-orm'
import { gatewayTransactions, payhereTransactions } from '@/lib/db/schema'
import type { Tx } from '@/lib/billing/wallet-reservations'
import { appendedEvents, SUPERSEDE_EVENT_CODE, SUPERSEDE_REASON } from '@/lib/payments/gateways/events'

/**
 * The guard that refuses a second checkout while one is still pending.
 *
 * A pending checkout holds the money the customer is about to pay for. Two
 * checkouts for the same subscription would take two payments for one plan, so
 * the second one is refused until the first one is over.
 *
 * Both tables are checked: the legacy PayHere rows are history, but a checkout
 * that was started before the migration still holds a payment that may arrive.
 *
 * The window is 24 hours, like the wallet reservation window: nothing moves an
 * abandoned pending row, and expiring it before a late payment arrives would
 * hand out unpaid credit.
 */
export const PENDING_CHECKOUT_WINDOW_HOURS = 24

/**
 * How long a pending row without a provider reference still blocks a new checkout.
 *
 * The provider reference is written after the provider answered, so a row without one
 * is a checkout that never reached the provider (or one that could not be recorded).
 * After a quarter of an hour it does not hold the customer any more: nothing can be
 * paid on it, and the customer has to be able to try again.
 */
export const PENDING_CHECKOUT_UNREFERENCED_MINUTES = 15

/** The target of a checkout: a subscription, a pending company, or both. */
export interface PendingCheckoutTarget {
  subscriptionId?: string | null
  pendingCompanyId?: string | null
}

/**
 * A pending checkout of the gateway table, with the two answers the guard needs.
 *
 * The row is the whole row: the path that asks the provider about it has to be
 * able to settle it, and it settles it with the very row the provider named.
 */
export type PendingGatewayCheckout = typeof gatewayTransactions.$inferSelect & {
  /**
   * Whether the row holds the customer right now.
   *
   * A row the provider never answered for holds the customer for a quarter of an
   * hour only: nothing can be paid on it, so it must not lock the customer out
   * for a whole day.
   */
  blocks: boolean
  /** The seconds the row still holds the customer, as the clock of the database says. */
  expiresInSeconds: number | null
}

/** A pending checkout of the legacy PayHere table. */
export interface PendingLegacyCheckout {
  id: string
  orderId: string
  createdAt: Date
  expiresInSeconds: number | null
}

/**
 * The condition that names the rows of one target.
 *
 * It is written once and used by every read of the guard, so the rows that
 * block a checkout and the rows that are read when a checkout is refused are
 * always the same rows.
 */
function gatewayTargetCondition(target: PendingCheckoutTarget) {
  const subscriptionId = target.subscriptionId ?? null
  const pendingCompanyId = target.pendingCompanyId ?? null
  if (subscriptionId && pendingCompanyId) {
    return or(
      eq(gatewayTransactions.subscriptionId, subscriptionId),
      eq(gatewayTransactions.pendingCompanyId, pendingCompanyId),
    )
  }
  if (subscriptionId) return eq(gatewayTransactions.subscriptionId, subscriptionId)
  return eq(gatewayTransactions.pendingCompanyId, pendingCompanyId!)
}

/** The condition that names the rows of one target in the legacy table. */
function legacyTargetCondition(target: PendingCheckoutTarget) {
  const subscriptionId = target.subscriptionId ?? null
  const pendingCompanyId = target.pendingCompanyId ?? null
  if (subscriptionId && pendingCompanyId) {
    return or(
      eq(payhereTransactions.subscriptionId, subscriptionId),
      eq(payhereTransactions.pendingCompanyId, pendingCompanyId),
    )
  }
  if (subscriptionId) return eq(payhereTransactions.subscriptionId, subscriptionId)
  return eq(payhereTransactions.pendingCompanyId, pendingCompanyId!)
}

/** The seconds a pending row still holds the customer, as the database clock says. */
function expiresInSeconds(
  createdAt:
    | typeof gatewayTransactions.createdAt
    | typeof payhereTransactions.createdAt,
) {
  return sql<number | null>`ceil(extract(epoch from (${createdAt} + make_interval(hours => ${PENDING_CHECKOUT_WINDOW_HOURS}::int) - now())))::int`
}

/**
 * The pending checkouts of a target that are still inside the window.
 *
 * Every pending row of the target is listed, not only the ones that hold the
 * customer: a row that no longer holds the customer is closed when a new
 * checkout starts, so the trail of the order says why it was closed.
 *
 * The caller must already hold the account lock, otherwise a concurrent checkout
 * can slip in between this read and the caller's write.
 */
export async function listPendingGatewayCheckouts(
  tx: Tx,
  target: PendingCheckoutTarget,
  options: { lock?: boolean } = {},
): Promise<PendingGatewayCheckout[]> {
  const subscriptionId = target.subscriptionId ?? null
  const pendingCompanyId = target.pendingCompanyId ?? null
  if (!subscriptionId && !pendingCompanyId) return []

  const query = tx
    .select({
      ...getTableColumns(gatewayTransactions),
      // A row the provider never answered for does not hold the customer.
      blocks: sql<boolean>`(${gatewayTransactions.providerRef} is not null or ${gatewayTransactions.createdAt} > now() - make_interval(mins => ${PENDING_CHECKOUT_UNREFERENCED_MINUTES}::int))`,
      expiresInSeconds: expiresInSeconds(gatewayTransactions.createdAt),
    })
    .from(gatewayTransactions)
    .where(and(
      eq(gatewayTransactions.status, 'pending'),
      gatewayTargetCondition(target),
      sql`${gatewayTransactions.createdAt} > now() - make_interval(hours => ${PENDING_CHECKOUT_WINDOW_HOURS}::int)`,
    ))
    .orderBy(gatewayTransactions.createdAt)

  // The rows are locked when the caller is about to write them: the answer of
  // the provider is stale by the time the write happens, and the lock is what
  // makes the read and the write one thing.
  return await (options.lock ? query.for('update') : query)
}

/**
 * The pending checkouts of a target in the legacy PayHere table.
 *
 * A legacy row keeps blocking exactly as it did before: the pipeline that reads
 * it is not the pipeline of the gateway, and nothing here may let a second
 * payment for the same plan through.
 */
export async function listPendingLegacyCheckouts(
  tx: Tx,
  target: PendingCheckoutTarget,
): Promise<PendingLegacyCheckout[]> {
  const subscriptionId = target.subscriptionId ?? null
  const pendingCompanyId = target.pendingCompanyId ?? null
  if (!subscriptionId && !pendingCompanyId) return []

  return await tx
    .select({
      id: payhereTransactions.id,
      orderId: payhereTransactions.orderId,
      createdAt: payhereTransactions.createdAt,
      expiresInSeconds: expiresInSeconds(payhereTransactions.createdAt),
    })
    .from(payhereTransactions)
    .where(and(
      eq(payhereTransactions.status, 'pending'),
      legacyTargetCondition(target),
      sql`${payhereTransactions.createdAt} > now() - make_interval(hours => ${PENDING_CHECKOUT_WINDOW_HOURS}::int)`,
    ))
    .orderBy(payhereTransactions.createdAt)
}

/**
 * Whether a checkout for this target is still pending.
 *
 * The caller must already hold the account lock, otherwise a concurrent checkout
 * can slip in between this check and the caller's write.
 */
export async function hasPendingGatewayCheckout(
  tx: Tx,
  target: PendingCheckoutTarget,
): Promise<{ pending: false } | { pending: true; expiresInSeconds: number }> {
  const gatewayRows = await listPendingGatewayCheckouts(tx, target)
  const legacyRows = await listPendingLegacyCheckouts(tx, target)
  return pendingCheckoutAnswer(gatewayRows, legacyRows)
}

/**
 * Whether the rows that were read hold the customer, and for how long.
 *
 * The answer is one thing for every reader of the guard: the rows that hold
 * the customer are the open rows of the gateway and the open rows of the
 * legacy table, and the wait is the longest of them.
 */
export function pendingCheckoutAnswer(
  rows: PendingGatewayCheckout[],
  legacy: PendingLegacyCheckout[],
): { pending: false } | { pending: true; expiresInSeconds: number } {
  const candidates = [
    ...rows.filter((row) => row.blocks).map((row) => row.expiresInSeconds),
    ...legacy.map((row) => row.expiresInSeconds),
  ].filter((value): value is number => typeof value === 'number')

  if (candidates.length === 0) return { pending: false }
  return { pending: true, expiresInSeconds: Math.max(...candidates) }
}

/**
 * Closes pending checkouts that a new checkout replaces.
 *
 * The write is conditional on the status of the row: a row that was settled in
 * the meantime is never closed by a late answer. The reason is written in the
 * trail of the order, so a payment that arrives later is parked for a person
 * with the reason it was closed.
 *
 * Two rows are never closed, whatever the caller says:
 *
 *   - a UPayments order: the customer may pay the same invoice again after a
 *     failed attempt, so closing it would take a payment away from a customer
 *     who is about to make it;
 *   - a Tap order that carries no charge id: the provider knows the charge by
 *     its own id only, so nobody can say that the charge can no longer be
 *     paid, and a live charge must never be closed on a guess.
 *
 * The rule lives in the statement itself and not only in the caller: a row
 * that may not be closed is never closed, whoever asks.
 *
 * It returns the ids it closed. A row that is missing from the answer was
 * settled or closed by somebody else while the caller was away.
 */
export async function cancelSupersededCheckouts(tx: Tx, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return []

  const closed = await tx
    .update(gatewayTransactions)
    .set({
      status: 'cancelled',
      events: appendedEvents({
        at: new Date().toISOString(),
        eventCode: SUPERSEDE_EVENT_CODE,
        outcome: 'cancelled',
        reason: SUPERSEDE_REASON,
      }),
      updatedAt: new Date(),
    })
    .where(and(
      inArray(gatewayTransactions.id, ids),
      eq(gatewayTransactions.status, 'pending'),
      // A UPayments order is never closed, and a Tap order without a charge id
      // is never closed: see the note above.
      ne(gatewayTransactions.provider, 'upayments'),
      or(
        ne(gatewayTransactions.provider, 'tap'),
        isNotNull(gatewayTransactions.providerRef),
      ),
    ))
    .returning({ id: gatewayTransactions.id })

  return closed.map((row) => row.id)
}

/**
 * The checkouts of a target whose money was taken and that granted nothing.
 *
 * A payment that was received but could not be applied - the amount was not
 * the amount of the plan, the plan was gone, the money was taken twice - is
 * money the customer paid for a plan they did not get. Such a row waits for a
 * person, and while it waits the customer may not pay a second time for the
 * same plan: the money is already theirs.
 *
 * A duplicate is one of those rows: the money of the customer was taken twice
 * for the same plan, so the second payment is the money of the customer and
 * nobody applied it.
 *
 * The rows are the ones of the target inside the window of the guard, the
 * same window every other answer of the guard uses.
 */
export async function listUnappliedMoneyCheckouts(
  tx: Tx,
  target: PendingCheckoutTarget,
): Promise<Array<{ id: string; status: string; reviewReason: string | null }>> {
  const subscriptionId = target.subscriptionId ?? null
  const pendingCompanyId = target.pendingCompanyId ?? null
  if (!subscriptionId && !pendingCompanyId) return []

  return await tx
    .select({
      id: gatewayTransactions.id,
      status: gatewayTransactions.status,
      reviewReason: gatewayTransactions.reviewReason,
    })
    .from(gatewayTransactions)
    .where(and(
      gatewayTargetCondition(target),
      // A row that waits for a person, and a row that took the money of the
      // customer and failed to grant the plan for it.
      or(
        eq(gatewayTransactions.status, 'needs_review'),
        // The money was taken twice for the same plan: the second payment is
        // the money of the customer, and nobody applied it.
        eq(gatewayTransactions.status, 'duplicate'),
        and(
          eq(gatewayTransactions.status, 'failed'),
          eq(gatewayTransactions.reviewRequired, true),
        ),
      ),
      sql`${gatewayTransactions.createdAt} > now() - make_interval(hours => ${PENDING_CHECKOUT_WINDOW_HOURS}::int)`,
    ))
}

/**
 * The rows of a target, whatever their status is.
 *
 * The guard compares the state of the rows before and after it asked the
 * provider: a row that took the money of the customer in between is a payment
 * that arrived while the guard was away, and a new checkout would take the
 * money of the customer twice.
 *
 * The rows of every status are listed, and not only the pending ones: a row
 * that was paid while the provider was asked is a row that is not pending any
 * more.
 */
export async function listTargetGatewayCheckouts(
  tx: Tx,
  target: PendingCheckoutTarget,
): Promise<Array<{ id: string; status: string; reviewRequired: boolean }>> {
  const subscriptionId = target.subscriptionId ?? null
  const pendingCompanyId = target.pendingCompanyId ?? null
  if (!subscriptionId && !pendingCompanyId) return []

  return await tx
    .select({
      id: gatewayTransactions.id,
      status: gatewayTransactions.status,
      reviewRequired: gatewayTransactions.reviewRequired,
    })
    .from(gatewayTransactions)
    .where(gatewayTargetCondition(target))
}

