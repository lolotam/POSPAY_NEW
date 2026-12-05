/**
 * Free-subscription helpers.
 *
 * A subscription is free when nothing was paid for it: it is a trial, or it carries no
 * paid snapshot at all, or the snapshot is zero. There is one plan only, so the paid
 * snapshot - the yearly amount that was charged - decides the rest.
 *
 * The snapshot is what makes the difference on a subscription that reads 'active':
 * an admin-reactivated trial runs 'active' but was never paid for, so the time it
 * still has left carries over as trial time and never as a paid credit.
 */

import { compareMoney } from '@/lib/money'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

export interface FreeSubscriptionInput {
  status: string
  /** The yearly amount that was paid for the current period, if any. */
  subscribedPriceYearly?: string | null
}

export function isFreeSubscription(subscription: FreeSubscriptionInput): boolean {
  if (subscription.status === 'trial') return true

  const paidSnapshot = subscription.subscribedPriceYearly
  if (paidSnapshot === null || paidSnapshot === undefined) return true

  try {
    return compareMoney(paidSnapshot, '0', PLATFORM_BILLING_CURRENCY) === 0
  } catch {
    // A snapshot that cannot be read as an amount proves nothing was paid for.
    return true
  }
}
