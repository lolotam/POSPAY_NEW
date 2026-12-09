import { eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { gatewayTransactions, pendingCompanies, subscriptions } from '@/lib/db/schema'
import { lockAccount, type Tx } from '@/lib/billing/wallet-reservations'
import {
  cancelSupersededCheckouts,
  listPendingGatewayCheckouts,
  listPendingLegacyCheckouts,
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
 *   3. nothing is closed on a guess: one unknown answer refuses the checkout.
 */

/** How long the provider has to answer about a pending checkout. */
export const SUPERSEDE_LOOKUP_TIMEOUT_MS = 10_000

/** What the guard decided about a new checkout. */
export type CheckoutGuardOutcome =
  /** The order was written: the customer may pay it. */
  | { kind: 'created' }
  /** A payment for this plan is still open: the customer has to wait. */
  | { kind: 'in_progress'; retryAfterSeconds: number }
  /** The payment of an earlier order arrived and was applied. */
  | { kind: 'already_received' }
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

    const legacy = await listPendingLegacyCheckouts(tx, request.target)
    const rows = await listPendingGatewayCheckouts(tx, request.target)
    const blocking = rows.filter((row) => row.blocks)

    if (legacy.length > 0 || blocking.length > 0) {
      // The read is over: the transaction ends here and the provider is asked
      // outside of it. A network call never holds the lock of the account.
      return { kind: 'blocked' as const, legacy, rows, blocking }
    }

    // Nothing holds the customer: the rows that no longer hold it are closed
    // and the new order is written in the same transaction, so two concurrent
    // checkouts cannot both pass the guard.
    await cancelSupersededCheckouts(tx, rows.map((row) => row.id))
    await tx.insert(gatewayTransactions).values(request.newRow)
    return { kind: 'created' as const }
  })

  if (first.kind === 'created') return { kind: 'created' }

  // A legacy PayHere row keeps holding the customer exactly as it did before:
  // the pipeline of the legacy table is not the pipeline of the gateway.
  if (first.legacy.length > 0) {
    return { kind: 'in_progress', retryAfterSeconds: expirySeconds(first.rows, first.legacy) }
  }

  const answers = await askProviders(first.blocking)

  // A payment that arrived is settled through the path the webhook and the
  // return use, and the new checkout is refused: the customer has paid.
  for (const row of first.blocking) {
    const answer = answers.get(row.id)
    if (!answer || answer.kind !== 'paid') continue
    await applyGatewayStatus(row as GatewayTransactionRow, answer.status)
    return { kind: 'already_received' }
  }

  // Every open row has to be a payment that can no longer be made. One
  // unknown answer is enough to refuse: nothing is closed on a guess.
  const supersedeIds = new Set<string>()
  for (const row of first.blocking) {
    const answer = answers.get(row.id)
    if (!answer || answer.kind !== 'not_paid') {
      return { kind: 'in_progress', retryAfterSeconds: expirySeconds(first.rows, first.legacy) }
    }
    supersedeIds.add(row.id)
  }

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

    const legacy = await listPendingLegacyCheckouts(tx, request.target)
    // The rows are read again under the lock: the answer of the provider is
    // stale by now, and a row that was settled in the meantime must not be
    // closed by it.
    const rows = await listPendingGatewayCheckouts(tx, request.target, { lock: true })
    const blocking = rows.filter((row) => row.blocks)

    if (legacy.length > 0) {
      return { kind: 'in_progress' as const, retryAfterSeconds: expirySeconds(rows, legacy) }
    }

    // A row that was not asked about holds the customer: nothing is closed.
    if (blocking.some((row) => !supersedeIds.has(row.id))) {
      return { kind: 'in_progress' as const, retryAfterSeconds: expirySeconds(rows, legacy) }
    }

    // The rows that are replaced are closed and the new order is written in
    // the same transaction. The write of a row is conditional on its status:
    // a row that was settled in the meantime is never closed by a late answer.
    const toClose = [
      ...supersedeIds,
      ...rows.filter((row) => !row.blocks).map((row) => row.id),
    ]
    const closed = await cancelSupersededCheckouts(tx, toClose)
    if (closed.length !== toClose.length) {
      // Somebody settled one of the rows while the provider was asked. The
      // money may already be there, so nothing is written and the customer is
      // told that a payment arrived.
      const settled = await settledByUs(tx, toClose)
      return settled
        ? { kind: 'already_received' as const }
        : { kind: 'in_progress' as const, retryAfterSeconds: expirySeconds(rows, legacy) }
    }

    await tx.insert(gatewayTransactions).values(request.newRow)
    return { kind: 'created' as const }
  })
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
      answers.set(row.id, await askProvider(row, fetchImpl))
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
 */
async function askProvider(
  row: PendingGatewayCheckout,
  fetchImpl: GatewayFetch,
): Promise<ProviderAnswer> {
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

  try {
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
 * checkout is refused with that answer.
 */
async function settledByUs(tx: Tx, ids: string[]): Promise<boolean> {
  if (ids.length === 0) return false
  const rows = await tx
    .select({ id: gatewayTransactions.id, status: gatewayTransactions.status })
    .from(gatewayTransactions)
    .where(inArray(gatewayTransactions.id, ids))
  return rows.some((row) => row.status === 'success')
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
