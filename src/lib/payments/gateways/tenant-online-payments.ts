import { and, eq, inArray, or } from 'drizzle-orm'
import { gatewayTransactions } from '@/lib/db/schema'

/**
 * The online payments of a company that are not settled.
 *
 * A payment that was taken on the page of the provider and that could not be
 * applied to its sale is money that a person has to settle. A company with
 * such a payment is not deleted: the money of the customer would disappear
 * with the company, and nobody would ever see it again.
 *
 * The rows that wait for a person are the rows that carry the flag of the
 * review:
 * - a payment that was taken but never applied to its sale (needs_review);
 * - a payment of a sale that was already paid in full (duplicate);
 * - a payment that came back or was taken back (refund, dispute): the status
 *   of the row stays the status it had, and the flag is what waits for a
 *   person.
 *
 * The statuses of the list below are kept as a second way of naming the
 * same rows: a row that was parked before the flag existed carries no flag,
 * and it still waits for a person.
 */

/**
 * The client that reads the rows: the pool of the platform or a transaction.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbLike = any

/** The states of a row of a company that wait for a person. */
export const UNSETTLED_ONLINE_PAYMENT_STATUSES = [
  'needs_review',
  'duplicate',
  'refunded',
  'charged_back',
] as const

/**
 * The refusal of the deletion of a company that has money to settle.
 */
export class UnsettledOnlinePaymentsError extends Error {
  readonly code = 'UNSETTLED_ONLINE_PAYMENTS'
  readonly count: number

  constructor(count: number) {
    super(
      'The company has ' +
        count +
        ' online payment(s) that are not settled yet. Settle them before deleting the company.',
    )
    this.name = 'UnsettledOnlinePaymentsError'
    this.count = count
  }
}

/**
 * The same condition in plain SQL.
 *
 * A path that talks to the database without the ORM (the admin connection of
 * the deletion of a company) names the same rows with this text.
 */
export const UNSETTLED_ONLINE_PAYMENT_SQL = `review_required = true OR status IN (${UNSETTLED_ONLINE_PAYMENT_STATUSES.map(
  (status) => `'${status}'`,
).join(', ')})`

/**
 * The condition that names the rows of a company that wait for a person.
 *
 * The flag of the review is the authority: every path that parks a row sets
 * it, and a refund or a dispute sets it on a row that was already a success.
 * The statuses are the second way of naming the same rows, for the rows
 * that were parked before the flag existed.
 */
export function unsettledOnlinePaymentCondition(tenantId: string) {
  return and(
    eq(gatewayTransactions.tenantId, tenantId),
    eq(gatewayTransactions.ownerScope, 'tenant'),
    or(
      eq(gatewayTransactions.reviewRequired, true),
      inArray(gatewayTransactions.status, [...UNSETTLED_ONLINE_PAYMENT_STATUSES]),
    ),
  )
}

/**
 * Counts the online payments of a company that wait for a person.
 */
export async function countUnsettledOnlinePayments(
  client: DbLike,
  tenantId: string,
): Promise<number> {
  const rows = await client
    .select({ id: gatewayTransactions.id })
    .from(gatewayTransactions)
    .where(unsettledOnlinePaymentCondition(tenantId))

  return rows.length
}

/**
 * Refuses the deletion of a company that has money to settle.
 */
export async function assertNoUnsettledOnlinePayments(
  client: DbLike,
  tenantId: string,
): Promise<void> {
  const count = await countUnsettledOnlinePayments(client, tenantId)
  if (count > 0) throw new UnsettledOnlinePaymentsError(count)
}
