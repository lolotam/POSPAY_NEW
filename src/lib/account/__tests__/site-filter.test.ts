import { filterSites, isSiteWorking, type FilterableSite } from '../site-filter'

const NOW = new Date('2026-12-15T12:00:00Z')
const DAY = 24 * 60 * 60 * 1000

function site(name: string, over: Partial<FilterableSite> = {}): FilterableSite {
  return { name, slug: name.toLowerCase(), isOwner: false, status: 'active', subscription: null, ...over }
}
const sub = (status: string, currentPeriodEnd: Date | null = null): FilterableSite['subscription'] => ({
  status,
  trialEndsAt: null,
  currentPeriodEnd: currentPeriodEnd ? currentPeriodEnd.toISOString() : null,
})

// SITES-ACTIVE-FILTER: "active" means the shop is working, not "paid".
describe('the active filter shows the shops that work', () => {
  const planEnd = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString()
  const paid = site('paid', { planExpiresAt: planEnd(30), subscription: sub('active', new Date(NOW.getTime() + 30 * DAY)) })
  const trial = site('trial', { subscription: sub('trial') })
  const none = site('none')
  const pastDueInGrace = site('grace', { planExpiresAt: planEnd(-1), subscription: sub('past_due', new Date(NOW.getTime() - 1 * DAY)) })
  const expiredPaid = site('expired', { planExpiresAt: planEnd(-10), subscription: sub('active', new Date(NOW.getTime() - 10 * DAY)) })
  const locked = site('locked', { subscription: sub('locked') })
  const cancelled = site('cancelled', { subscription: sub('cancelled') })
  const inactiveTenant = site('suspended', { status: 'suspended', subscription: sub('active', new Date(NOW.getTime() + 30 * DAY)) })
  const all = [paid, trial, none, pastDueInGrace, expiredPaid, locked, cancelled, inactiveTenant]

  it('keeps paid, trial, no-subscription and past-due-in-grace sites', () => {
    expect(filterSites(all, 'active', '', NOW).map((s) => s.name)).toEqual(['paid', 'trial', 'none', 'grace'])
  })

  it.each([
    ['an expired paid plan', expiredPaid],
    ['a locked subscription', locked],
    ['a cancelled subscription', cancelled],
    ['an inactive tenant', inactiveTenant],
  ])('hides %s', (_label, candidate) => {
    expect(isSiteWorking(candidate, NOW)).toBe(false)
  })

  it('follows the plan end the login checks, not the subscription copy of it', () => {
    const tenantExpired = site('t', { planExpiresAt: planEnd(-10), subscription: sub('active', new Date(NOW.getTime() + 30 * DAY)) })
    const subscriptionStale = site('s', { planExpiresAt: planEnd(30), subscription: sub('active', new Date(NOW.getTime() - 10 * DAY)) })
    expect(isSiteWorking(tenantExpired, NOW)).toBe(false)
    expect(isSiteWorking(subscriptionStale, NOW)).toBe(true)
  })

  it('a trial with a past trial end still works until the cron locks it', () => {
    const t = site('t', { subscription: { status: 'trial', trialEndsAt: planEnd(-3), currentPeriodEnd: null } })
    expect(isSiteWorking(t, NOW)).toBe(true)
  })

  it('keeps the free filter to trial sites only', () => {
    expect(filterSites(all, 'free', '', NOW).map((s) => s.name)).toEqual(['trial'])
  })

  it('still searches by name and slug inside the active filter', () => {
    expect(filterSites(all, 'active', 'TRI', NOW).map((s) => s.name)).toEqual(['trial'])
  })

  it('all and owned are unchanged', () => {
    expect(filterSites(all, 'all', '', NOW)).toHaveLength(all.length)
    expect(filterSites([{ ...paid, isOwner: true }, trial], 'owned', '', NOW)).toHaveLength(1)
  })
})
