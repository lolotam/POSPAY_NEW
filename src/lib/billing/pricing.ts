/**
 * Grandfather pricing helpers.
 * When a subscriber's locked-in price differs from the current tier price,
 * the subscriber is "grandfathered" — they keep their old price.
 */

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
 * The free first company is stored as 'active' on the zero-price trial tier with a far-future
 * period end, so the price (not the status or the date) is what tells it apart from a paid plan.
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
  return getSubscriptionPrice(subscription, tier, billingCycle) === 0
}

export function isGrandfathered(
  subscription: { subscribedPriceMonthly?: string | null },
  tier: { priceMonthly: string | null }
): boolean {
  if (!subscription.subscribedPriceMonthly) return false
  return Number(subscription.subscribedPriceMonthly) !== Number(tier.priceMonthly)
}
