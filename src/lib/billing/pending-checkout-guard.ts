import { eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { gatewayTransactions, pendingCompanies, subscriptions } from '@/lib/db/schema'
import { lockAccount, type Tx } from '@/lib/billing/wallet-reservations'
import {
  cancelSupersededCheckouts,
  listPendingGatewayCheckouts,
  listPendingLegacyCheckouts,
  listTargetGatewayCheckouts,
  listUnappliedMoneyCheckouts,
  pendingCheckoutAnswer,
  type PendingCheckoutTarget,
  type PendingGatewayCheckout,
  type PendingLegacyCheckout,
} from '@/lib/billing/pending-checkout'
import { connectionSettlesCurrency, envConnectionSource } from '@/lib/payments/gateways/connections'
import { getGatewayFetchImpl } from '@/lib/payments/gateways/config'
import { createGateway } from '@/lib/payments/gateways/index'
import { isTerminalNotPaid } from '@/lib/payments/gateways/terminal-failure'
import {
  providerTraits,
  type GatewayFetch,
  type GatewayStatusKey,
  type GatewayStatusResult,
} from '@/lib/payments/gateways/types'
import {
  applyGatewayStatus,
  type GatewayTransactionRow,
  type GatewayWebhookOutcome,
} from '@/lib/payments/gateways/webhook'
import { logError } from '@/lib/ai/error-logger'

/**
 * The guard of a new checkout, and the path that lets a stuck checkout go.
 *
 * A pending checkout holds the money the customer is about to pay for, so a
 * second checkout for the same plan is refused while the first one is open.
 *
 * A checkout that the provider already closed is no money anybody holds: the
 * customer would wait a whole day for a payment that can no longer be made.
 * This path asks the provider about the open rows, and closes the ones the
 * provider says can no longer be paid, so the customer may try again.
 *
 * The shape of the path is fixed by what must never happen:
 *
 *   1. the provider is never asked while the account lock is held: a network
 *      call must not hold a lock of the database;
 *   2. the answer of the provider is stale by the time the rows are written:
 *      the rows are read again under the lock, and a row that was settled in
 *      the meantime is never closed;
 *   3. nothing is closed on a guess: one unknown answer refuses the checkout,
 *      and a row is only closed when the provider says the payment can no
 *      longer be made;
 *   4. a refusal writes nothing: a checkout that is refused cancels no row
 *      and opens no new one.
 *
 * The rows that no longer hold the customer keep the rule of the main
 * branch: an order the provider never answered for stops holding the
 * customer after a quarter of an hour, and it stays pending and untouched.
 * It is asked about before anything is written, because the provider may know
 * a payment of it: MyFatoorah looks a payment up by the reference we sent
 * with it.
 */

/** How long the provider has to answer about a pending checkout. */
export const SUPERSEDE_LOOKUP_TIMEOUT_MS = 10_000

/**
 * How long the answer of the provider about a row is reused.
 *
 * A customer who retries in a loop must not make the provider answer again
 * and again: the answer of a few seconds ago is as good as a new one, and the
 * owner return already waits the same few seconds before it asks the provider
 * about an order again.
 */
export const SUPERSEDE_ANSWER_TTL_MS = 5_000

/** What the guard decided about a new checkout. */
export type CheckoutGuardOutcome =
  /** The order was written: the customer may pay it. */
  | { kind: 'created' }
  /** A payment for this plan is still open: the customer has to wait. */
  | { kind: 'in_progress'; retryAfterSeconds: number }
  /** The payment of an earlier order arrived and was applied. */
  | { kind: 'already_received' }
  /**
   * The payment of an earlier order arrived but could not be applied: the
   * money is the customer's and a person has to settle it.
   */
  | { kind: 'payment_received_unapplied' }
  /** The plan the customer pays for is gone. */
  | { kind: 'target_gone'; status: number; error: string }

/** What the guard needs to write the order of a new checkout. */
export interface CheckoutGuardRequest {
  /** The account that pays. */
  accountId: string
  /** The plan the checkout pays for. */
  target: PendingCheckoutTarget
  /** The row of the new checkout. */
  newRow: typeof gatewayTransactions.$inferInsert
}

/** The answer of the provider about one pending row. */
type ProviderAnswer =
  /** The money arrived: the row is settled through the paid-payment path. */
  | { kind: 'paid'; status: GatewayStatusResult }
  /** The payment can no longer be made: the row may be closed. */
  | { kind: 'not_paid'; status: GatewayStatusResult }
  /** Nothing is known: the row keeps holding the customer. */
  | { kind: 'unknown' }

/**
 * The answers of the provider, kept for a short while.
 *
 * The map is per process: it keeps a customer who retries in a loop from
 * spending the quota of the provider, and it is empty again after a few
 * seconds, so an answer is never used long after it was given.
 */
const answerCache = new Map<string, { answer: ProviderAnswer; at: number }>()

/** The answer of the provider about a row, when it is still fresh enough. */
function cachedAnswer(rowId: string): ProviderAnswer | null {
  const entry = answerCache.get(rowId)
  if (!entry) return null
  if (Date.now() - entry.at > SUPERSEDE_ANSWER_TTL_MS) {
    answerCache.delete(rowId)
    return null
  }
  return entry.answer
}

/** Keeps the answer of the provider about a row for a short while. */
function rememberAnswer(rowId: string, answer: ProviderAnswer): void {
  // The map is a cache and not a ledger: it never grows without a bound.
  if (answerCache.size > 500) answerCache.clear()
  answerCache.set(rowId, { answer, at: Date.now() })
}

/**
 * The statuses of a row that mean the money of the customer was taken.
 *
 * A row that waits for a person, a row whose money came back and a row whose
 * money was taken back all carry money that was taken: the customer paid, and
 * a person has to settle what happened to it.
 */
const MONEY_TAKEN_STATUSES = new Set(['needs_review', 'refunded', 'charged_back'])

/**
 * The conflict of a row that was settled while the provider was asked.
 *
 * The transaction is rolled back when it is thrown, so a refusal never
 * commits a cancellation.
 */
class SupersedeConflictError extends Error {}

/**
 * Decides whether a new checkout may start, and writes its order.
 *
 * The order is written when nothing holds the customer. When something does
 * hold the customer, the provider is asked about the open rows first, and the
 * order is written only when the provider says the payment can no longer be
 * made.
 */
export async function guardPendingCheckout(
  request: CheckoutGuardRequest,
): Promise<CheckoutGuardOutcome> {
  const first = await db.transaction(async (tx) => {
    // The lock order of the billing paths is
    //   accounts -> subscriptions -> tenants -> pending_companies ->
    //   gateway_transactions -> payment_deposits
    // and this path follows it: the account first, the orders of the gateway
    // after it, and never a subscription before the account.
    await lockAccount(tx, request.accountId)

    // The money of the customer that was taken and granted nothing: while it
    // waits for a person, the customer may not pay a second time for the same
    // plan.
    const unapplied = await listUnappliedMoneyCheckouts(tx, request.target)
    if (unapplied.length > 0) {
      return { kind: 'unapplied' as const }
    }

    const legacy = await listPendingLegacyCheckouts(tx, request.target)
    const rows = await listPendingGatewayCheckouts(tx, request.target)
    const blocking = rows.filter((row) => row.blocks)

    if (legacy.length > 0) {
      // A legacy PayHere row keeps holding the customer exactly as it did
      // before: the pipeline of the legacy table is not the pipeline of the
      // gateway, and nothing here may let a second payment through.
      return { kind: 'blocked' as const, legacy, rows, blocking }
    }

    if (rows.length > 0) {
      // The state of every row of the target is remembered before the
      // provider is asked: a row that took the money of the customer while the
      // provider was asked is a row that changed or appeared in between, and
      // the new checkout would take the money of the customer twice.
      const known = await listTargetGatewayCheckouts(tx, request.target)

      // The read is over: the transaction ends here and the provider is asked
      // outside of it. A network call never holds the lock of the account.
      //
      // Every open row is asked about, not only the ones that hold the
      // customer: a row that no longer holds the customer may still carry a
      // payment the provider knows about, and it is never closed on a guess.
      return { kind: 'ask' as const, legacy, rows, blocking, known }
    }

    // Nothing is open at all: the order is written in the same transaction,
    // so two concurrent checkouts cannot both pass the guard.
    await tx.insert(gatewayTransactions).values(request.newRow)
    return { kind: 'created' as const }
  })

  if (first.kind === 'created') return { kind: 'created' }
  if (first.kind === 'unapplied') return { kind: 'payment_received_unapplied' }

  // A legacy PayHere row keeps holding the customer exactly as it did before:
  // the pipeline of the legacy table is not the pipeline of the gateway.
  if (first.kind === 'blocked') {
    return { kind: 'in_progress', retryAfterSeconds: expirySeconds(first.rows, first.legacy) }
  }

  const answers = await askProviders(first.rows)

  // A payment that arrived is settled through the path the webhook and the
  // return use, and the new checkout is refused: the customer has paid.
  //
  // Every paid answer is applied, not only the first one: two payments of two
  // orders of the same plan are two payments the customer has to settle.
  const paid = first.rows.filter((row) => answers.get(row.id)?.kind === 'paid')
  if (paid.length > 0) {
    const outcomes: GatewayWebhookOutcome[] = []
    for (const row of paid) {
      const answer = answers.get(row.id)
      if (!answer || answer.kind !== 'paid') continue
      outcomes.push(await applyGatewayStatus(row as GatewayTransactionRow, answer.status))
    }
    // The customer is told the truth: a payment that was applied says so, and
    // a payment that waits for a person says that instead.
    return outcomes.some(isAppliedOutcome)
      ? { kind: 'already_received' }
      : { kind: 'payment_received_unapplied' }
  }

  // Every row that holds the customer has to be a payment that can no longer
  // be made. One unknown answer is enough to refuse: nothing is closed on a
  // guess.
  const closable = new Set<string>()
  for (const row of first.rows) {
    const answer = answers.get(row.id)
    if (answer?.kind === 'not_paid' && canBeClosed(row)) {
      // The provider says the payment can no longer be made: the row may be
      // closed.
      closable.add(row.id)
      continue
    }
    if (row.blocks) {
      // Nothing is known about a row that holds the customer, or the row may
      // not be closed: it holds the customer until the window ends.
      return { kind: 'in_progress', retryAfterSeconds: expirySeconds(first.rows, first.legacy) }
    }
    // A row that does not hold the customer any more (an order the provider
    // never answered for, older than a quarter of an hour) stays pending and
    // untouched: it is not closed on a guess, and it does not hold the
    // customer either.
  }

  try {
    return await db.transaction(async (tx) => {
      // The lock order of the billing paths is
      //   accounts -> subscriptions -> tenants -> pending_companies ->
      //   gateway_transactions -> payment_deposits
      // and this path follows it: the account first, the orders of the gateway
      // after it.
      await lockAccount(tx, request.accountId)

      // The plan is checked again: the answer of the provider took time, and a
      // bank deposit may have been approved in the meantime.
      const problem = await checkTarget(tx, request.accountId, request.target)
      if (problem) return problem

      // The money that was taken and granted nothing is checked again too: a
      // payment may have arrived while the provider was asked.
      const unapplied = await listUnappliedMoneyCheckouts(tx, request.target)
      if (unapplied.length > 0) {
        return { kind: 'payment_received_unapplied' as const }
      }

      const legacy = await listPendingLegacyCheckouts(tx, request.target)
      if (legacy.length > 0) {
        return { kind: 'in_progress' as const, retryAfterSeconds: expirySeconds([], legacy) }
      }

      // The rows are read again under the lock: the answer of the provider is
      // stale by now, and a row that was settled in the meantime must not be
      // closed by it.
      const rows = await listPendingGatewayCheckouts(tx, request.target, { lock: true })
      const blocking = rows.filter((row) => row.blocks)

      // Somebody paid one of the rows while the provider was asked: the money
      // is there, so nothing is written at all and the customer is told that a
      // payment arrived. The check comes before every write, so a refusal
      // closes no row.
      const settled = await settledByUs(tx, first.rows.map((row) => row.id))
      if (settled.applied) return { kind: 'already_received' as const }
      if (settled.moneyTaken) return { kind: 'payment_received_unapplied' as const }

      // The money of the customer that was taken by another order of the same
      // plan while the provider was asked: a concurrent retry superseded the
      // order and its own order was paid. The money is there, so nothing is
      // written at all and the customer is told that a payment arrived.
      const arrived = moneyTakenSince(
        first.known,
        await listTargetGatewayCheckouts(tx, request.target),
      )
      if (arrived.applied) return { kind: 'already_received' as const }
      if (arrived.moneyTaken) return { kind: 'payment_received_unapplied' as const }

      // A row that was not asked about holds the customer: nothing is closed.
      if (blocking.some((row) => !closable.has(row.id))) {
        return { kind: 'in_progress' as const, retryAfterSeconds: expirySeconds(rows, legacy) }
      }

      // The rows that are replaced are closed and the new order is written in
      // the same transaction. The ids are the ones the provider said can no
      // longer be paid, and not the ones the rows have now: a row that left
      // 'pending' between the two transactions was closed or settled by
      // somebody else, and a stale answer never closes a row of somebody else.
      const toClose = Array.from(closable)
      const closed = await cancelSupersededCheckouts(tx, toClose)
      if (closed.length !== toClose.length) {
        // Somebody settled or closed one of the rows while the provider was
        // asked. The money may already be there, so the transaction is rolled
        // back: the refusal commits no cancellation at all.
        throw new SupersedeConflictError()
      }

      await tx.insert(gatewayTransactions).values(request.newRow)
      return { kind: 'created' as const }
    })
  } catch (error) {
    if (error instanceof SupersedeConflictError) {
      return { kind: 'in_progress', retryAfterSeconds: expirySeconds(first.rows, first.legacy) }
    }
    throw error
  }
}

/**
 * Whether an answer of the paid-payment path applied the money.
 *
 * A payment that was applied, a payment that another payment already covered
 * and a payment that was already settled are money that reached the plan.
 */
function isAppliedOutcome(outcome: GatewayWebhookOutcome): boolean {
  if (outcome.kind === 'applied' || outcome.kind === 'duplicate') return true
  if (outcome.kind === 'already_final') return outcome.status === 'success'
  return false
}

/**
 * Whether a row may be closed when the provider says the payment can no
 * longer be made.
 *
 * Two rows are never closed, whatever the provider says:
 *
 *   - a UPayments order: the customer may pay the same invoice again after a
 *     failed attempt, so the payment can still be made;
 *   - a Tap order that carries no charge id: nobody can say that the charge
 *     can no longer be paid, and a live charge must never be closed on a
 *     guess.
 */
function canBeClosed(row: PendingGatewayCheckout): boolean {
  if (row.provider === 'upayments') return false
  if (row.provider === 'tap' && !row.providerRef) return false
  return true
}

/**
 * Asks the provider about every open row, in parallel, under one deadline.
 *
 * The customer waits for one answer, not for one answer per row: every call
 * shares the same signal, so a provider that hangs holds the request for the
 * length of the deadline and not for the length of the deadline per row.
 */
async function askProviders(
  rows: PendingGatewayCheckout[],
): Promise<Map<string, ProviderAnswer>> {
  const answers = new Map<string, ProviderAnswer>()
  if (rows.length === 0) return answers

  const deadline = AbortSignal.timeout(SUPERSEDE_LOOKUP_TIMEOUT_MS)
  const fetchImpl: GatewayFetch = (url, init) =>
    getGatewayFetchImpl()(url, { ...init, signal: deadline })

  await Promise.all(
    rows.map(async (row) => {
      const cached = cachedAnswer(row.id)
      if (cached) {
        answers.set(row.id, cached)
        return
      }
      const answer = await askProvider(row, fetchImpl)
      rememberAnswer(row.id, answer)
      answers.set(row.id, answer)
    }),
  )

  return answers
}

/**
 * Asks the provider about one row, with the connection of that row.
 *
 * The connection of the row is the one that started the payment: a row of the
 * sandbox is never asked with the account of the live environment. A
 * connection that is gone, a connection that cannot settle the currency of the
 * order and a provider that cannot be asked about this row are all the same
 * thing here: nothing is known, so the row keeps holding the customer.
 *
 * Everything that can fail is inside the try: a connection that cannot be
 * read is an unknown answer and never an error of the checkout.
 */
async function askProvider(
  row: PendingGatewayCheckout,
  fetchImpl: GatewayFetch,
): Promise<ProviderAnswer> {
  try {
    const connection = await envConnectionSource.getConnection(row.connectionId)
    if (!connection) return { kind: 'unknown' }
    if (!connectionSettlesCurrency(connection, row.currency)) return { kind: 'unknown' }
    if (!connection.credentials?.apiKey) return { kind: 'unknown' }

    const traits = providerTraits(row.provider)
    let reference: string
    let keyType: GatewayStatusKey
    if (row.providerRef) {
      reference = row.providerRef
      keyType = 'providerRef'
    } else if (traits.canLookupByOrderRef) {
      // The provider knows the payment by the reference we sent with it.
      reference = row.orderRef
      keyType = 'orderRef'
    } else {
      // There is nothing to ask about: the provider knows this payment by a
      // reference the row does not carry.
      return { kind: 'unknown' }
    }

    const gateway = createGateway(connection, fetchImpl)
    const status = await gateway.fetchStatus(reference, keyType)

    // The answer has to be about our own order.
    if (status.orderRef && status.orderRef !== row.orderRef) return { kind: 'unknown' }

    if (status.status === 'paid') return { kind: 'paid', status }
    if (status.status === 'refunded' || status.status === 'charged_back') {
      // The money went back: the row still holds the customer, and a person
      // has to settle it.
      return { kind: 'unknown' }
    }
    if (isTerminalNotPaid(row.provider, status)) return { kind: 'not_paid', status }
    return { kind: 'unknown' }
  } catch (error) {
    logError('api/billing/checkout', error)
    return { kind: 'unknown' }
  }
}

/**
 * Whether one of the rows was paid while the provider was asked.
 *
 * A row that was settled is money the customer already paid for, so the new
 * checkout is refused with that answer. Every status that means the money was
 * taken counts, not only the success: a payment that waits for a person took
 * the money of the customer as well.
 */
async function settledByUs(
  tx: Tx,
  ids: string[],
): Promise<{ applied: boolean; moneyTaken: boolean }> {
  if (ids.length === 0) return { applied: false, moneyTaken: false }
  const rows = await tx
    .select({
      id: gatewayTransactions.id,
      status: gatewayTransactions.status,
      reviewRequired: gatewayTransactions.reviewRequired,
    })
    .from(gatewayTransactions)
    .where(inArray(gatewayTransactions.id, ids))

  let applied = false
  let moneyTaken = false
  for (const row of rows) {
    if (!takesMoney(row)) continue
    // A success and a duplicate are money that reached the plan.
    if (row.status === 'success' || row.status === 'duplicate') applied = true
    moneyTaken = true
  }
  return { applied, moneyTaken }
}

/**
 * Whether a row carries money of the customer that was taken.
 *
 * A row that waits for a person, a row whose money came back and a row whose
 * money was taken back all carry money that was taken: the customer paid, and
 * a person has to settle what happened to it. A success and a duplicate are
 * money that reached the plan.
 *
 * A failed row that was flagged for a review took the money of the customer
 * and granted nothing for it.
 */
function takesMoney(row: { status: string; reviewRequired: boolean }): boolean {
  if (row.status === 'success' || row.status === 'duplicate') return true
  if (MONEY_TAKEN_STATUSES.has(row.status)) return true
  return row.status === 'failed' && row.reviewRequired
}

/**
 * The money of the customer that was taken while the provider was asked.
 *
 * The state of the rows of the target before and after the provider was asked
 * is compared: a row that took the money in between is a payment that arrived
 * while the guard was away, and a new checkout would take the money of the
 * customer twice.
 *
 * A row that already carried the money before the provider was asked is not a
 * payment that arrived in between: a plan that was paid for yesterday does not
 * stop the customer from paying for it again today.
 */
function moneyTakenSince(
  before: ReadonlyArray<{ id: string; status: string; reviewRequired: boolean }>,
  after: ReadonlyArray<{ id: string; status: string; reviewRequired: boolean }>,
): { applied: boolean; moneyTaken: boolean } {
  const known = new Map(before.map((row) => [row.id, row]))
  let applied = false
  let moneyTaken = false
  for (const row of after) {
    const was = known.get(row.id)
    // The row carried the money before the provider was asked: nothing arrived.
    if (was && takesMoney(was)) continue
    if (!takesMoney(row)) continue
    // The money reached the plan: the customer has paid.
    if (row.status === 'success' || row.status === 'duplicate') applied = true
    moneyTaken = true
  }
  return { applied, moneyTaken }
}

/**
 * Checks that the plan the customer pays for is still there.
 *
 * The route checks it before the transaction as well: this check is the one
 * that counts, because it runs after the provider was asked.
 */
async function checkTarget(
  tx: Tx,
  accountId: string,
  target: PendingCheckoutTarget,
): Promise<{ kind: 'target_gone'; status: number; error: string } | null> {
  if (target.subscriptionId) {
    const [subscription] = await tx
      .select({ id: subscriptions.id, billingAccountId: subscriptions.billingAccountId })
      .from(subscriptions)
      .where(eq(subscriptions.id, target.subscriptionId))
    if (!subscription || subscription.billingAccountId !== accountId) {
      return { kind: 'target_gone', status: 404, error: 'Subscription not found' }
    }
    return null
  }

  if (target.pendingCompanyId) {
    const [pending] = await tx
      .select({
        id: pendingCompanies.id,
        accountId: pendingCompanies.accountId,
        status: pendingCompanies.status,
      })
      .from(pendingCompanies)
      .where(eq(pendingCompanies.id, target.pendingCompanyId))
    if (!pending || pending.accountId !== accountId) {
      return { kind: 'target_gone', status: 404, error: 'Pending company not found' }
    }
    if (pending.status !== 'pending_payment') {
      return {
        kind: 'target_gone',
        status: 400,
        error: 'Pending company is not awaiting payment',
      }
    }
  }

  return null
}

/**
 * The seconds the customer still has to wait, as the clock of the database says.
 *
 * It is the longest wait of the rows that hold the customer, exactly as the
 * guard of the pending checkout has always answered it.
 */
function expirySeconds(
  rows: PendingGatewayCheckout[],
  legacy: PendingLegacyCheckout[],
): number {
  const answer = pendingCheckoutAnswer(rows, legacy)
  return answer.pending ? answer.expiresInSeconds : 0
}
