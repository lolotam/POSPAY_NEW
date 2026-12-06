import { and, eq, or, sql } from 'drizzle-orm'
import { gatewayTransactions, payhereTransactions } from '@/lib/db/schema'
import type { Tx } from '@/lib/billing/wallet-reservations'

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
 * Whether a checkout for this target is still pending.
 *
 * The caller must already hold the account lock, otherwise a concurrent checkout
 * can slip in between this check and the caller's write.
 */
export async function hasPendingGatewayCheckout(
  tx: Tx,
  target: PendingCheckoutTarget,
): Promise<{ pending: false } | { pending: true; expiresInSeconds: number }> {
  const subscriptionId = target.subscriptionId ?? null
  const pendingCompanyId = target.pendingCompanyId ?? null
  if (!subscriptionId && !pendingCompanyId) return { pending: false }

  const targetCondition = subscriptionId && pendingCompanyId
    ? or(
        eq(gatewayTransactions.subscriptionId, subscriptionId),
        eq(gatewayTransactions.pendingCompanyId, pendingCompanyId),
      )
    : subscriptionId
      ? eq(gatewayTransactions.subscriptionId, subscriptionId)
      : eq(gatewayTransactions.pendingCompanyId, pendingCompanyId!)

  const [gatewayRow] = await tx
    .select({
      expiresInSeconds: sql<number | null>`ceil(extract(epoch from (max(${gatewayTransactions.createdAt}) + make_interval(hours => ${PENDING_CHECKOUT_WINDOW_HOURS}::int) - now())))::int`,
    })
    .from(gatewayTransactions)
    .where(and(
      eq(gatewayTransactions.status, 'pending'),
      targetCondition,
      sql`${gatewayTransactions.createdAt} > now() - make_interval(hours => ${PENDING_CHECKOUT_WINDOW_HOURS}::int)`,
      // A row the provider never answered for does not hold the customer.
      sql`(${gatewayTransactions.providerRef} is not null or ${gatewayTransactions.createdAt} > now() - make_interval(mins => ${PENDING_CHECKOUT_UNREFERENCED_MINUTES}::int))`,
    ))

  const legacyTargetCondition = subscriptionId && pendingCompanyId
    ? or(
        eq(payhereTransactions.subscriptionId, subscriptionId),
        eq(payhereTransactions.pendingCompanyId, pendingCompanyId),
      )
    : subscriptionId
      ? eq(payhereTransactions.subscriptionId, subscriptionId)
      : eq(payhereTransactions.pendingCompanyId, pendingCompanyId!)

  const [legacyRow] = await tx
    .select({
      expiresInSeconds: sql<number | null>`ceil(extract(epoch from (max(${payhereTransactions.createdAt}) + make_interval(hours => ${PENDING_CHECKOUT_WINDOW_HOURS}::int) - now())))::int`,
    })
    .from(payhereTransactions)
    .where(and(
      eq(payhereTransactions.status, 'pending'),
      legacyTargetCondition,
      sql`${payhereTransactions.createdAt} > now() - make_interval(hours => ${PENDING_CHECKOUT_WINDOW_HOURS}::int)`,
    ))

  const candidates = [gatewayRow?.expiresInSeconds, legacyRow?.expiresInSeconds]
    .filter((value): value is number => typeof value === 'number')

  if (candidates.length === 0) return { pending: false }
  return { pending: true, expiresInSeconds: Math.max(...candidates) }
}
