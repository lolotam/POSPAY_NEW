/**
 * Wallet reservations of the legacy card checkouts.
 *
 * The card checkout that applied wallet credit stored the wallet portion on a pending
 * payhere_transactions row, and the webhook debited it only after the card payment succeeded.
 * Until then those funds were "reserved": other checkouts and wallet-paid upgrades must not
 * count them as spendable. The card gateway of today pays the full amount by card and applies
 * no wallet credit, so no new reservation is written; the rows of the legacy table are still
 * read, because a checkout that was started before the migration may still be holding funds.
 */

import type * as dbModule from '@/lib/db'
import { accounts, payhereTransactions } from '@/lib/db/schema'
import { and, eq, sql } from 'drizzle-orm'
import { fromMinor, toMinor } from '@/lib/money'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

export type Tx = Parameters<Parameters<typeof dbModule.db.transaction>[0]>[0]

// Nothing moves abandoned 'pending' rows to 'cancelled', and expiring a reservation before a late
// payment completes would hand out unpaid credit, so the window errs long.
export const WALLET_RESERVATION_WINDOW_HOURS = 24

// The wallet is denominated in the platform billing currency (owner decision 1.4), so
// its amounts are minor units of that currency: the arithmetic below is exact.
function toMinorUnits(value: string | null | undefined): bigint {
  return toMinor(value || '0', PLATFORM_BILLING_CURRENCY)
}

// The one definition of "pending": a card checkout still awaiting its webhook and not yet expired.
// Compared against the DB clock only (created_at is written by defaultNow()).
function isPendingCheckout() {
  return and(
    eq(payhereTransactions.status, 'pending'),
    sql`${payhereTransactions.createdAt} > now() - make_interval(hours => ${WALLET_RESERVATION_WINDOW_HOURS}::int)`,
  )
}

/** Response body for a plan change or checkout refused because a card payment is still pending. */
export function paymentInProgressBody(retryAfterSeconds: number) {
  return {
    error: 'A payment for this subscription is already in progress',
    code: 'PAYMENT_IN_PROGRESS' as const,
    retryAfterSeconds,
  }
}

/**
 * Response body for a checkout refused because the payment of an earlier order arrived.
 *
 * The customer has paid: the payment of the earlier order was applied, so a
 * second checkout would take their money twice. The message is shown to the
 * customer as it is, so it says what happened.
 */
export function paymentAlreadyReceivedBody() {
  return {
    error: 'A payment for this subscription was already received and applied',
    code: 'PAYMENT_ALREADY_RECEIVED' as const,
  }
}

/**
 * Response body for a checkout refused because the payment of an earlier
 * order arrived but could not be applied.
 *
 * The money is the customer's and no plan was granted for it: a person has
 * to settle what happened to it. The message says so, so the customer is not
 * told that their plan runs when it does not.
 */
export function paymentReceivedNotAppliedBody() {
  return {
    error:
      'A payment for this subscription was received but could not be applied automatically and is waiting for a review',
    code: 'PAYMENT_ALREADY_RECEIVED' as const,
  }
}

/** Takes the account row lock (FOR UPDATE); lock order is always account first, then subscription. */
export async function lockAccount(tx: Tx, accountId: string): Promise<void> {
  await tx.select({ id: accounts.id }).from(accounts)
    .where(eq(accounts.id, accountId))
    .for('update')
}

/**
 * Locks the account row (FOR UPDATE) inside the caller's transaction and returns the wallet amount
 * still free to spend: balance minus pending, unexpired reservations of OTHER subscriptions.
 *
 * Pending rows of the same subscription are not subtracted: mutating callers refuse while one is
 * pending (hasPendingCheckout), and the read-only preview must not hide funds the change could use.
 * Lock order for every transaction touching both rows: account first, then subscription; call this
 * before locking or updating the subscription.
 */
export async function getFreeWalletAmount(
  tx: Tx,
  accountId: string,
  subscriptionId: string
): Promise<number> {
  const [account] = await tx
    .select({ walletBalance: accounts.walletBalance })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .for('update')
  if (!account) return 0

  const [reserved] = await tx
    .select({ total: sql<string>`coalesce(sum(${payhereTransactions.walletCreditApplied}), 0)::text` })
    .from(payhereTransactions)
    .where(and(
      eq(payhereTransactions.accountId, accountId),
      isPendingCheckout(),
      sql`${payhereTransactions.subscriptionId} is distinct from ${subscriptionId}`,
    ))

  const freeMinorUnits = toMinorUnits(account.walletBalance) - toMinorUnits(reserved?.total)
  const freeMinorUnitsClamped = freeMinorUnits > BigInt(0) ? freeMinorUnits : BigInt(0)
  return Number(fromMinor(freeMinorUnitsClamped, PLATFORM_BILLING_CURRENCY))
}

/**
 * Whether a card checkout for this subscription is still pending. The caller must already hold the
 * account lock, otherwise a concurrent checkout can slip in between this check and the caller's write.
 * expiresInSeconds is computed in SQL (DB clock) as the time until the newest pending row expires.
 */
export async function hasPendingCheckout(
  tx: Tx,
  subscriptionId: string
): Promise<{ pending: false } | { pending: true; expiresInSeconds: number }> {
  const [row] = await tx
    .select({
      expiresInSeconds: sql<number | null>`ceil(extract(epoch from (max(${payhereTransactions.createdAt}) + make_interval(hours => ${WALLET_RESERVATION_WINDOW_HOURS}::int) - now())))::int`,
    })
    .from(payhereTransactions)
    .where(and(eq(payhereTransactions.subscriptionId, subscriptionId), isPendingCheckout()))

  if (row?.expiresInSeconds == null) return { pending: false }
  return { pending: true, expiresInSeconds: row.expiresInSeconds }
}
