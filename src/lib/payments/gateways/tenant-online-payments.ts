import { and, eq, inArray } from 'drizzle-orm'
import { gatewayTransactions } from '@/lib/db/schema'

/**
 * The online payments of a company that are not settled.
 *
 * A payment that was taken on the page of the provider and that could not be
 * applied to its sale is money that a person has to settle. A company with
 * such a payment is not deleted: the money of the customer would disappear
 * with the company, and nobody would ever see it again.
 *
 * The rows that wait for a person are:
 * - a payment that was taken but never applied to its sale (needs_review);
 * - a payment of a sale that was already paid in full (duplicate);
 * - a payment that came back or was taken back (refunded, charged_back).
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
 * Counts the online payments of a company that wait for a person.
 */
export async function countUnsettledOnlinePayments(
  client: DbLike,
  tenantId: string,
): Promise<number> {
  const rows = await client
    .select({ id: gatewayTransactions.id })
    .from(gatewayTransactions)
    .where(
      and(
        eq(gatewayTransactions.tenantId, tenantId),
        eq(gatewayTransactions.ownerScope, 'tenant'),
        inArray(gatewayTransactions.status, [...UNSETTLED_ONLINE_PAYMENT_STATUSES]),
      ),
    )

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
