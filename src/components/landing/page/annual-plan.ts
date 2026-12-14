import 'server-only'
import { unstable_cache } from 'next/cache'

/**
 * The yearly plan price that the landing site shows.
 *
 * The price lives in the database and moves when the platform team moves it,
 * so the landing copy reads it here and never writes a number of its own.
 * The loader answers the amount alone, with the three decimals of the
 * platform money and no currency: the offer card puts the currency of the
 * language around it.
 *
 * When the price cannot be read (no plan row, a database that is down, a
 * currency that is not the one of the platform), the answer is null and the
 * offer card falls back to the words that carry no number.
 */

/** How long the landing keeps the plan price, in seconds. A moved price shows within five minutes. */
export const LANDING_PLAN_REVALIDATE_SECONDS = 300

/** The cache key and tag of the plan price the landing shows. */
export const LANDING_PLAN_CACHE_KEY = 'landing-annual-plan'

/**
 * The plan price, read once per five minutes.
 *
 * The root layout reads request headers, so the landing pages render on every
 * request; this cache keeps those renders off the database. A failed read
 * throws, and a thrown read is never cached.
 */
export const readLandingPlanPrice = unstable_cache(
  async () => {
    const { getCurrentPlanPrice } = await import('@/lib/billing/plan')
    const plan = await getCurrentPlanPrice()
    return { amount: plan.amount, currency: plan.currency }
  },
  [LANDING_PLAN_CACHE_KEY],
  { revalidate: LANDING_PLAN_REVALIDATE_SECONDS, tags: [LANDING_PLAN_CACHE_KEY] },
)

/** The currency the landing prices are written in. */
const LANDING_CURRENCY = 'KWD'

/** The decimals of the platform money. */
const MONEY_DECIMALS = 3

/**
 * A canonical decimal amount: digits with no sign and no exponent, at most
 * eleven of them before the point and at most three after it.
 */
const CANONICAL_AMOUNT = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/

/** The digits of the amount that are not zero, so the amount is a positive one. */
const NON_ZERO_DIGIT = /[1-9]/

/**
 * Pads the fraction of a canonical amount to the three decimals of the
 * platform money, with string work only: no float touches the price.
 */
function toLandingAmount(amount: string): string | null {
  if (!CANONICAL_AMOUNT.test(amount)) return null
  if (!NON_ZERO_DIGIT.test(amount.replace('.', ''))) return null

  const [integer, fraction = ''] = amount.split('.')
  return `${integer}.${fraction.padEnd(MONEY_DECIMALS, '0')}`
}

/**
 * The yearly plan price for the offer card, as the amount only.
 *
 * Returns null when the price is missing, is not a positive canonical amount
 * of the platform currency, or cannot be read at all.
 */
export async function getLandingAnnualAmount(): Promise<string | null> {
  try {
    const plan = await readLandingPlanPrice()

    if (plan.currency !== LANDING_CURRENCY) return null

    const raw = typeof plan.amount === 'string' ? plan.amount.trim() : ''
    if (!raw) return null

    return toLandingAmount(raw)
  } catch (error) {
    console.error('[landing] annual plan unavailable', error)
    return null
  }
}
