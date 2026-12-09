/**
 * The deadline of the call that starts a payment.
 *
 * The provider is asked outside of any transaction of the company, so a
 * provider that hangs must not hold the request of a member of the company
 * for ever: the call is given a deadline, and a provider that did not
 * answer in time is a provider that could not be reached.
 *
 * The deadline is well under the grace of a link that carries no address of
 * the customer (two minutes), so a link that is being created is never
 * closed under the feet of the member of the company.
 */

/** How long the provider may take to answer the start of a payment. */
export const LINK_CREATION_TIMEOUT_MS = 60_000

/**
 * The signal that stops the call that starts a payment.
 *
 * Every call gets a signal of its own: the deadline belongs to the call
 * and never to another one.
 */
export function linkCheckoutTimeoutSignal(): AbortSignal {
  return AbortSignal.timeout(LINK_CREATION_TIMEOUT_MS)
}
