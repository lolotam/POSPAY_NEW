/**
 * Free-subscription helpers.
 *
 * A subscription is free when nothing was paid for it. The paid flag is what every
 * payment path sets, so it answers the question the paid snapshot cannot: a company
 * built from an old credit that does not know the amount was paid for, and an
 * admin-reactivated trial that carries a snapshot it never paid for are not the same
 * thing.
 *
 * The flag decides it on its own: the status does not override it in either direction.
 * A subscription that reads 'active' but was never paid for keeps its time as trial time
 * and never as a paid credit.
 */

export interface FreeSubscriptionInput {
  status: string
  /** True when the subscription was paid for. */
  isPaid?: boolean | null
}

export function isFreeSubscription(subscription: FreeSubscriptionInput): boolean {
  return !subscription.isPaid
}
