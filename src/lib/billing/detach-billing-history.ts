/**
 * Detaches a subscription's account-level money records before the subscription is deleted.
 *
 * The wallet ledger (credit_transactions), bank deposits (payment_deposits) and card payments
 * (payhere_transactions, gateway_transactions) belong to the billing account, not to the company.
 * Deleting them with the company would leave the wallet balance out of step with its ledger and
 * lose the record of money paid, so they are kept and only lose their link to the subscription.
 * An open card checkout is cancelled as well: a pending row reserves wallet credit for a plan
 * that is gone.
 */

/**
 * The statements, in order; each takes the subscription id as $1.
 *
 * The lock order of the billing paths is
 *   accounts -> subscriptions -> tenants -> pending_companies ->
 *   gateway_transactions -> payment_deposits
 * The caller holds the subscription and the tenant before it runs these
 * statements, so the card payments and the deposits are the last locks it
 * takes.
 */
export const DETACH_BILLING_HISTORY_SQL: readonly string[] = [
  // One statement, so no notification can slip in between the cancel and the detach
  `UPDATE payhere_transactions
      SET subscription_id = NULL,
          status = CASE WHEN status = 'pending' THEN 'cancelled'::payhere_transaction_status ELSE status END,
          status_message = CASE WHEN status = 'pending' THEN 'Cancelled: the company was deleted' ELSE status_message END,
          updated_at = now()
    WHERE subscription_id = $1`,
  `UPDATE gateway_transactions
      SET subscription_id = NULL,
          status = CASE WHEN status = 'pending' THEN 'cancelled'::gateway_transaction_status ELSE status END,
          updated_at = now()
    WHERE subscription_id = $1`,
  'UPDATE credit_transactions SET subscription_id = NULL WHERE subscription_id = $1',
  'UPDATE payment_deposits SET subscription_id = NULL WHERE subscription_id = $1',
]

interface QueryClient {
  query(text: string, values: unknown[]): Promise<unknown>
}

export async function detachBillingHistory(client: QueryClient, subscriptionId: string): Promise<void> {
  for (const statement of DETACH_BILLING_HISTORY_SQL) {
    await client.query(statement, [subscriptionId])
  }
}
