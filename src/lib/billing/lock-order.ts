/**
 * The one order every billing path locks its rows in.
 *
 *   accounts -> subscriptions -> tenants -> pending_companies ->
 *   gateway_transactions -> payment_deposits -> sales -> customers -> payments
 *
 * Two paths that take two of these locks in a different order can deadlock.
 * PostgreSQL then cancels one of the transactions: a payment that was already
 * taken leaves the customer without a plan until a later confirmation arrives,
 * and a company that was paid for stays locked in the meantime.
 *
 * Every path that locks one of these tables follows this order, and says so in
 * a comment at its lock sites. The test
 * `src/lib/billing/__tests__/lock-order.test.ts` reads the sources and fails
 * when a path locks a table before a table that comes earlier here.
 */
export const BILLING_LOCK_ORDER = [
  'accounts',
  'subscriptions',
  'tenants',
  'pending_companies',
  'gateway_transactions',
  'payment_deposits',
  'sales',
  'customers',
  'payments',
] as const

/** The tables of the billing lock order. */
export type BillingLockTable = (typeof BILLING_LOCK_ORDER)[number]

/** Where a table stands in the lock order. */
export function lockOrderIndex(table: BillingLockTable): number {
  return BILLING_LOCK_ORDER.indexOf(table)
}
