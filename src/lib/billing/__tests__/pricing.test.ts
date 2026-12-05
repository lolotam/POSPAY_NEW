/**
 * D6 PR 2b - a subscription is free when nothing was paid for it.
 *
 * The paid flag decides it, not the status: a subscription that runs 'active' but was
 * never paid for (an admin-reactivated trial, a company built from an old credit that
 * does not know the amount) carries no paid flag, so the time it still has left carries
 * over as trial time and never as a paid credit. The status does not override the flag
 * in either direction.
 */
import { isFreeSubscription } from '@/lib/billing/pricing'

describe('isFreeSubscription', () => {
  it('is free when nothing was paid for it', () => {
    expect(isFreeSubscription({ status: 'active', isPaid: false })).toBe(true)
    expect(isFreeSubscription({ status: 'active' })).toBe(true)
    expect(isFreeSubscription({ status: 'active', isPaid: null })).toBe(true)
    expect(isFreeSubscription({ status: 'trial', isPaid: false })).toBe(true)
  })

  it('is not free when the subscription was paid for', () => {
    expect(isFreeSubscription({ status: 'active', isPaid: true })).toBe(false)
    expect(isFreeSubscription({ status: 'past_due', isPaid: true })).toBe(false)
  })

  it('lets the paid flag decide, not the status', () => {
    // A trial that was paid for is not free.
    expect(isFreeSubscription({ status: 'trial', isPaid: true })).toBe(false)
    // An active subscription that was never paid for is free.
    expect(isFreeSubscription({ status: 'active', isPaid: false })).toBe(true)
  })
})
