import { computeDeletionCredit, isUsableCredit } from '@/lib/billing/deletion-credit'

const FIXED_NOW = new Date('2026-06-01T12:00:00.000Z')
const DAY_MS = 86_400_000
const TIER_ID = '33333333-3333-4333-8333-333333333331'

describe('computeDeletionCredit', () => {
  test.each([
    {
      scenario: 'trial with future trialEndsAt returns trial credit and rounds up partial day',
      subscription: {
        status: 'trial',
        tierId: TIER_ID,
        billingCycle: 'monthly',
        trialEndsAt: new Date(FIXED_NOW.getTime() + 2 * DAY_MS + 3 * 3600 * 1000),
        currentPeriodEnd: null,
      },
      expected: {
        tierId: TIER_ID,
        billingCycle: 'monthly',
        type: 'trial',
        remainingDays: 3,
        originalEnd: new Date(FIXED_NOW.getTime() + 2 * DAY_MS + 3 * 3600 * 1000),
      },
    },
    {
      scenario: 'active with future currentPeriodEnd returns paid credit and rounds up partial day',
      subscription: {
        status: 'active',
        tierId: TIER_ID,
        billingCycle: 'yearly',
        trialEndsAt: null,
        currentPeriodEnd: new Date(FIXED_NOW.getTime() + 9 * DAY_MS + 1000),
      },
      expected: {
        tierId: TIER_ID,
        billingCycle: 'yearly',
        type: 'paid',
        remainingDays: 10,
        originalEnd: new Date(FIXED_NOW.getTime() + 9 * DAY_MS + 1000),
      },
    },
    {
      scenario: 'past_due with future currentPeriodEnd returns paid credit',
      subscription: {
        status: 'past_due',
        tierId: TIER_ID,
        billingCycle: 'monthly',
        trialEndsAt: null,
        currentPeriodEnd: new Date(FIXED_NOW.getTime() + 5 * DAY_MS),
      },
      expected: {
        tierId: TIER_ID,
        billingCycle: 'monthly',
        type: 'paid',
        remainingDays: 5,
        originalEnd: new Date(FIXED_NOW.getTime() + 5 * DAY_MS),
      },
    },
    {
      scenario: 'billingCycle null falls back to monthly',
      subscription: {
        status: 'active',
        tierId: TIER_ID,
        billingCycle: null,
        trialEndsAt: null,
        currentPeriodEnd: new Date(FIXED_NOW.getTime() + 4 * DAY_MS),
      },
      expected: {
        tierId: TIER_ID,
        billingCycle: 'monthly',
        type: 'paid',
        remainingDays: 4,
        originalEnd: new Date(FIXED_NOW.getTime() + 4 * DAY_MS),
      },
    },
    {
      scenario: 'cancelled status returns null',
      subscription: {
        status: 'cancelled',
        tierId: TIER_ID,
        billingCycle: 'monthly',
        trialEndsAt: new Date(FIXED_NOW.getTime() + 5 * DAY_MS),
        currentPeriodEnd: new Date(FIXED_NOW.getTime() + 5 * DAY_MS),
      },
      expected: null,
    },
    {
      scenario: 'expired status returns null',
      subscription: {
        status: 'expired',
        tierId: TIER_ID,
        billingCycle: 'monthly',
        trialEndsAt: new Date(FIXED_NOW.getTime() + 5 * DAY_MS),
        currentPeriodEnd: new Date(FIXED_NOW.getTime() + 5 * DAY_MS),
      },
      expected: null,
    },
    {
      scenario: 'end date in the past returns null',
      subscription: {
        status: 'active',
        tierId: TIER_ID,
        billingCycle: 'monthly',
        trialEndsAt: null,
        currentPeriodEnd: new Date(FIXED_NOW.getTime() - 1000),
      },
      expected: null,
    },
    {
      scenario: 'tierId null returns null',
      subscription: {
        status: 'active',
        tierId: null,
        billingCycle: 'monthly',
        trialEndsAt: null,
        currentPeriodEnd: new Date(FIXED_NOW.getTime() + 5 * DAY_MS),
      },
      expected: null,
    },
    {
      scenario: 'relevant end date null returns null',
      subscription: {
        status: 'trial',
        tierId: TIER_ID,
        billingCycle: 'monthly',
        trialEndsAt: null,
        currentPeriodEnd: new Date(FIXED_NOW.getTime() + 5 * DAY_MS),
      },
      expected: null,
    },
    {
      scenario: 'free plan running active (admin-reactivated trial) returns trial credit, not paid',
      subscription: {
        status: 'active',
        tierId: TIER_ID,
        billingCycle: 'monthly',
        trialEndsAt: null,
        currentPeriodEnd: new Date(FIXED_NOW.getTime() + 5 * DAY_MS),
        isFree: true,
      },
      expected: {
        tierId: TIER_ID,
        billingCycle: 'monthly',
        type: 'trial',
        remainingDays: 5,
        originalEnd: new Date(FIXED_NOW.getTime() + 5 * DAY_MS),
      },
    },
  ])('$scenario', ({ subscription, expected }) => {
    expect(computeDeletionCredit(subscription, FIXED_NOW)).toEqual(expected)
  })
})

describe('isUsableCredit', () => {
  it.each([
    { scenario: 'no credit', credit: null, expected: false },
    { scenario: 'trial credit before its end', credit: { type: 'trial', originalEnd: new Date(FIXED_NOW.getTime() + DAY_MS) }, expected: true },
    { scenario: 'trial credit after its end', credit: { type: 'trial', originalEnd: new Date(FIXED_NOW.getTime() - DAY_MS) }, expected: false },
    { scenario: 'paid credit after its end', credit: { type: 'paid', originalEnd: new Date(FIXED_NOW.getTime() - DAY_MS) }, expected: false },
    { scenario: 'trial credit with no end', credit: { type: 'trial', originalEnd: null }, expected: false },
    { scenario: 'paid credit with no end', credit: { type: 'paid', originalEnd: null }, expected: true },
  ])('$scenario → $expected', ({ credit, expected }) => {
    expect(isUsableCredit(credit, FIXED_NOW)).toBe(expected)
  })
})
