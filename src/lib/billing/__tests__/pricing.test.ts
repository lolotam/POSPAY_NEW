/**
 * D6 PR 2b - a subscription is free when nothing was paid for it.
 *
 * The status alone does not decide it: a subscription that is 'active' but carries no
 * paid snapshot (or a zero one) was never paid for, so the time it still has left
 * carries over as trial time and never as a paid credit.
 */
import { isFreeSubscription } from '@/lib/billing/pricing'

describe('isFreeSubscription', () => {
  it('is free when the status is a trial', () => {
    expect(isFreeSubscription({ status: 'trial', subscribedPriceYearly: '50.000' })).toBe(true)
  })

  it('is free when the paid snapshot is missing', () => {
    expect(isFreeSubscription({ status: 'active', subscribedPriceYearly: null })).toBe(true)
    expect(isFreeSubscription({ status: 'active' })).toBe(true)
  })

  it('is free when the paid snapshot is zero', () => {
    expect(isFreeSubscription({ status: 'active', subscribedPriceYearly: '0.000' })).toBe(true)
    expect(isFreeSubscription({ status: 'active', subscribedPriceYearly: '0' })).toBe(true)
  })

  it('is not free when a positive amount was paid', () => {
    expect(isFreeSubscription({ status: 'active', subscribedPriceYearly: '50.000' })).toBe(false)
    expect(isFreeSubscription({ status: 'past_due', subscribedPriceYearly: '0.001' })).toBe(false)
  })

  it('is free when the snapshot cannot be read as an amount', () => {
    expect(isFreeSubscription({ status: 'active', subscribedPriceYearly: 'not-a-number' })).toBe(true)
  })
})
