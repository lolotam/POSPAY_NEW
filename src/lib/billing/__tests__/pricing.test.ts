/**
 * D6 PR 2b - a subscription is free when nothing was paid for it.
 *
 * The status alone does not decide it: a subscription that is 'active' but was never
 * paid for (an admin-reactivated trial, a company built from an old credit that does
 * not know the amount) carries no paid flag, so the time it still has left carries
 * over as trial time and never as a paid credit.
 */
import { isFreeSubscription } from '@/lib/billing/pricing'

describe('isFreeSubscription', () => {
  it('is free when the status is a trial', () => {
    expect(isFreeSubscription({ status: 'trial', isPaid: true })).toBe(true)
    expect(isFreeSubscription({ status: 'trial', isPaid: false })).toBe(true)
  })

  it('is free when nothing was paid for it', () => {
    expect(isFreeSubscription({ status: 'active', isPaid: false })).toBe(true)
    expect(isFreeSubscription({ status: 'active' })).toBe(true)
    expect(isFreeSubscription({ status: 'active', isPaid: null })).toBe(true)
  })

  it('is not free when the subscription was paid for', () => {
    expect(isFreeSubscription({ status: 'active', isPaid: true })).toBe(false)
    expect(isFreeSubscription({ status: 'past_due', isPaid: true })).toBe(false)
  })
})
