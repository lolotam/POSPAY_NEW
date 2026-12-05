import { isPlanPastGrace, planExpiresAtFor, SUBSCRIPTION_GRACE_DAYS } from '@/lib/billing/plan-expiry'

const NOW = new Date('2026-06-10T12:00:00.000Z')
const DAY_MS = 86_400_000

describe('planExpiresAtFor', () => {
  it('gives a trial no plan expiry, so the cron alone ends it', () => {
    expect(planExpiresAtFor('trial', new Date(NOW.getTime() + DAY_MS))).toBeNull()
  })

  it.each(['active', 'past_due', 'locked', 'cancelled'])('mirrors the period end for %s', (status) => {
    const end = new Date(NOW.getTime() + 30 * DAY_MS)
    expect(planExpiresAtFor(status, end)).toEqual(end)
  })

  it('has no expiry when the period end is unknown', () => {
    expect(planExpiresAtFor('active', null)).toBeNull()
  })
})

describe('isPlanPastGrace', () => {
  it.each([
    { scenario: 'no expiry', expiresAt: null, expected: false },
    { scenario: 'still inside the period', expiresAt: new Date(NOW.getTime() + DAY_MS), expected: false },
    { scenario: 'inside the grace period', expiresAt: new Date(NOW.getTime() - (SUBSCRIPTION_GRACE_DAYS - 1) * DAY_MS), expected: false },
    { scenario: 'past the grace period', expiresAt: new Date(NOW.getTime() - (SUBSCRIPTION_GRACE_DAYS + 1) * DAY_MS), expected: true },
  ])('$scenario → $expected', ({ expiresAt, expected }) => {
    expect(isPlanPastGrace(expiresAt, NOW)).toBe(expected)
  })
})
