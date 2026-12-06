import { and, eq, sql } from 'drizzle-orm'
import { gatewayTransactions, paymentDeposits } from '@/lib/db/schema'

/**
 * The two ways a customer can pay for one plan.
 *
 * A plan is paid either with the card or with a bank deposit. A customer who
 * does both paid twice for one year, so the two paths have to know about each
 * other, in both directions:
 *
 * - the approval of a deposit refuses when a card payment of the same plan
 *   already succeeded;
 * - the card payment is a duplicate when the deposit of the same plan was
 *   approved already.
 *
 * Both checks look at the same window: two checkouts that race each other are
 * minutes apart, two renewals a day apart are two renewals.
 */
export const PAYMENT_CROSSING_WINDOW_HOURS = 24

/**
 * The lock order of the billing paths is
 *   accounts -> subscriptions -> tenants -> pending_companies ->
 *   gateway_transactions -> payment_deposits
 * The deposits are the last lock of the order, so the check of the card payment
 * never holds a row that the approval of a deposit waits for.
 */

/** The plan a payment belongs to. */
export interface PaymentTarget {
  subscriptionId: string | null
  pendingCompanyId: string | null
}

/** The client that can read the two tables of a crossing. */
type CrossingReader = {
  select: typeof import('@/lib/db').db.select
}

/**
 * The card payment of the same plan that already succeeded, if there is one.
 *
 * The approval of a deposit calls this: the deposit would grant a second year
 * for a payment that was already taken.
 */
export async function findCompetingGatewayPayment(
  client: CrossingReader,
  target: PaymentTarget,
): Promise<{ orderRef: string } | null> {
  if (!target.subscriptionId && !target.pendingCompanyId) return null

  const condition = target.subscriptionId
    ? eq(gatewayTransactions.subscriptionId, target.subscriptionId)
    : eq(gatewayTransactions.pendingCompanyId, target.pendingCompanyId!)

  const [row] = await client
    .select({ orderRef: gatewayTransactions.orderRef })
    .from(gatewayTransactions)
    .where(
      and(
        eq(gatewayTransactions.status, 'success'),
        eq(gatewayTransactions.ownerScope, 'platform'),
        condition,
        // The window counts from the moment the money arrived, not from the
        // moment the checkout was started: a checkout of three days ago that
        // was paid an hour ago crossed this deposit an hour ago.
        sql`COALESCE(${gatewayTransactions.succeededAt}, ${gatewayTransactions.createdAt}) > now() - make_interval(hours => ${PAYMENT_CROSSING_WINDOW_HOURS}::int)`,
      ),
    )
    .limit(1)

  return row ?? null
}

/**
 * The bank deposit of the same plan that was approved already, if there is one.
 *
 * The confirmation of a card payment calls this: the deposit already granted
 * the plan, so the card payment is recorded as a duplicate and never applied.
 */
export async function findApprovedBankDeposit(
  client: CrossingReader,
  target: PaymentTarget,
): Promise<{ id: string } | null> {
  if (!target.subscriptionId && !target.pendingCompanyId) return null

  const condition = target.subscriptionId
    ? eq(paymentDeposits.subscriptionId, target.subscriptionId)
    : eq(paymentDeposits.pendingCompanyId, target.pendingCompanyId!)

  const [row] = await client
    .select({ id: paymentDeposits.id })
    .from(paymentDeposits)
    .where(
      and(
        eq(paymentDeposits.status, 'approved'),
        condition,
        // The window counts from the moment the deposit was approved, not from
        // the moment it was submitted: a deposit of two days ago that was
        // approved a minute ago crossed this payment a minute ago.
        sql`COALESCE(${paymentDeposits.reviewedAt}, ${paymentDeposits.updatedAt}, ${paymentDeposits.createdAt}) > now() - make_interval(hours => ${PAYMENT_CROSSING_WINDOW_HOURS}::int)`,
      ),
    )
    .limit(1)
    // The deposit rows are locked, so the approval of a deposit and the
    // confirmation of a card payment wait for each other instead of crossing.
    .for('update')

  return row ?? null
}
