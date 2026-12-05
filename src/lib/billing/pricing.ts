/**
 * Grandfather pricing helpers.
 * When a subscriber's locked-in price differs from the current tier price,
 * the subscriber is "grandfathered" — they keep their old price.
 *
 * The prices are platform billing money, so they live in the platform billing
 * currency (owner decision 1.1) and are compared at its decimals.
 */

import { compareMoney, isZeroMoney } from '@/lib/money'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

export function getSubscriptionPrice(
  subscription: { subscribedPriceMonthly?: string | null; subscribedPriceYearly?: string | null },
  tier: { priceMonthly: string | null; priceYearly: string | null },
  billingCycle: 'monthly' | 'yearly'
): number {
  if (billingCycle === 'yearly') {
    return subscription.subscribedPriceYearly
      ? Number(subscription.subscribedPriceYearly)
      : Number(tier.priceYearly)
  }
  return subscription.subscribedPriceMonthly
    ? Number(subscription.subscribedPriceMonthly)
    : Number(tier.priceMonthly)
}

/**
 * A subscription is "free" when it is a trial or when its current plan price is zero.
 * A new first company runs as a one-month 'trial' on the zero-price trial tier. A company on
 * that tier can also be 'active' (older free companies, or one an admin reactivated), so the
 * price, not only the status, is what tells it apart from a paid plan.
 * Free -> paid upgrades are charged in full by card with a fresh billing period (no proration).
 * A missing tier counts as free only through the trial status.
 */
export function isFreeSubscription(
  subscription: {
    status: string
    subscribedPriceMonthly?: string | null
    subscribedPriceYearly?: string | null
  },
  tier: { priceMonthly: string | null; priceYearly: string | null } | null | undefined,
  billingCycle: 'monthly' | 'yearly'
): boolean {
  if (subscription.status === 'trial') return true
  if (!tier) return false
  // The price is money: zero is decided at the currency's decimals.
  return isZeroMoney(getSubscriptionPrice(subscription, tier, billingCycle), PLATFORM_BILLING_CURRENCY)
}

export function isGrandfathered(
  subscription: { subscribedPriceMonthly?: string | null },
  tier: { priceMonthly: string | null }
): boolean {
  if (!subscription.subscribedPriceMonthly) return false
  // The prices are money: they are compared at the currency's decimals.
  return compareMoney(subscription.subscribedPriceMonthly, tier.priceMonthly ?? '0', PLATFORM_BILLING_CURRENCY) !== 0
}
