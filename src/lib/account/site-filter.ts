import { isPlanPastGrace } from '@/lib/billing/plan-expiry'

/** The part of a site the list filters look at. */
export interface FilterableSite {
  name: string
  slug: string
  isOwner: boolean
  /** The tenant status: active, suspended, cancelled or locked. */
  status: string
  /** The plan end the company login checks (`tenants.planExpiresAt`); null for a trial. */
  planExpiresAt?: string | null
  subscription: {
    status: string
    trialEndsAt: string | null
    currentPeriodEnd: string | null
  } | null
}

export type SiteFilter = 'all' | 'active' | 'free' | 'owned'

/**
 * The subscription states that keep a shop working.
 *
 * `cancelled` and `locked` are the states the app refuses; everything else
 * works: a paid plan, a trial, and a plan that is past due but still inside
 * its grace period.
 */
const WORKING_SUBSCRIPTION_STATUSES = new Set(['active', 'trial', 'past_due'])

/**
 * Whether the shop is working: the rule of the company login
 * (`src/lib/auth`), applied to the list.
 *
 * - the tenant status is `active` (a suspended, cancelled or locked company
 *   cannot log in);
 * - a site with no subscription row works;
 * - the subscription is paid, in trial, or past due, and the plan is not past
 *   its end plus the grace period (`isPlanPastGrace` on `tenants.planExpiresAt`,
 *   the field the login reads). A trial carries no plan end, so the check never
 *   turns a trial away.
 */
export function isSiteWorking(site: FilterableSite, now: Date): boolean {
  if (site.status !== 'active') return false
  if (isPlanPastGrace(site.planExpiresAt, now)) return false
  if (!site.subscription) return true
  return WORKING_SUBSCRIPTION_STATUSES.has(site.subscription.status)
}

export function filterSites<T extends FilterableSite>(
  sites: T[],
  filter: SiteFilter,
  search: string,
  now: Date,
): T[] {
  const needle = search.toLowerCase()
  return sites.filter((site) => {
    const matchesSearch = site.name.toLowerCase().includes(needle) || site.slug.toLowerCase().includes(needle)
    if (!matchesSearch) return false
    if (filter === 'active') return isSiteWorking(site, now)
    // "free" stays the trial sites only.
    if (filter === 'free') return site.subscription?.status === 'trial'
    if (filter === 'owned') return site.isOwner
    return true
  })
}
