import { runInNewContext } from 'node:vm'
import {
  deriveCompanyEligibility,
  type CompanyEligibilityFacts,
  type EligibilityAccountFact,
  type EligibilityMembershipFact,
} from '@/lib/billing/company-eligibility'

const ACCOUNT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const TENANT_A = '10000000-0000-4000-8000-000000000001'
const TENANT_B = '20000000-0000-4000-8000-000000000002'
const TENANT_C = '30000000-0000-4000-8000-000000000003'
const TENANT_PAID = '40000000-0000-4000-8000-000000000004'
const TENANT_FOREIGN = '50000000-0000-4000-8000-000000000005'

const JAN = new Date('2026-01-01T00:00:00.000Z')
const FEB = new Date('2026-02-01T00:00:00.000Z')
const MAR = new Date('2026-03-01T00:00:00.000Z')
const TRIAL_USED_AT = new Date('2026-01-15T00:00:00.000Z')

const DEFAULT_PLAN = {
  priceYearly: '50.000',
  currency: 'KWD',
  version: 1,
}

const UNRESOLVED_RESULT = {
  canCreateCompany: false,
  reason: 'subscription_unresolved',
  existingCompanies: [],
  nextCompanyCost: null,
  nextCompanyFlow: null,
  upgradeTargetTenantId: null,
}

function accountFact(
  overrides: Partial<EligibilityAccountFact> = {},
): EligibilityAccountFact {
  return {
    id: ACCOUNT_ID,
    isSuperAdmin: false,
    trialUsedAt: null,
    hasUsableCredit: false,
    ...overrides,
  }
}

function membershipFact(
  overrides: Partial<EligibilityMembershipFact> = {},
): EligibilityMembershipFact {
  return {
    tenantId: TENANT_A,
    name: 'Alpha Company',
    slug: 'alpha-company',
    tenantStatus: 'active',
    tenantCreatedAt: JAN,
    isOwner: true,
    isActive: true,
    subscription: {
      status: 'trial',
      isPaid: false,
      subscribedPriceYearly: null,
    },
    ...overrides,
  }
}

function facts(
  overrides: Partial<CompanyEligibilityFacts> = {},
): CompanyEligibilityFacts {
  return {
    account: accountFact(),
    memberships: [],
    plan: { ...DEFAULT_PLAN },
    ...overrides,
  }
}

function paidCompany(
  overrides: Partial<EligibilityMembershipFact> = {},
): EligibilityMembershipFact {
  return membershipFact({
    tenantId: TENANT_PAID,
    name: 'Paid Company',
    slug: 'paid-company',
    subscription: {
      status: 'active',
      isPaid: true,
      subscribedPriceYearly: '40.000',
    },
    ...overrides,
  })
}

describe('deriveCompanyEligibility', () => {
  it('blocks creation for an unpaid owned company and quotes only the current upgrade price', () => {
    const result = deriveCompanyEligibility(
      facts({
        memberships: [
          membershipFact({
            subscription: {
              status: 'trial',
              isPaid: false,
              // A stray snapshot on an unpaid subscription is not paid history.
              subscribedPriceYearly: '40.000',
            },
          }),
        ],
      }),
    )

    expect(result).toEqual({
      canCreateCompany: false,
      reason: 'upgrade_required',
      existingCompanies: [
        {
          tenantId: TENANT_A,
          name: 'Alpha Company',
          slug: 'alpha-company',
          subscriptionStatus: 'trial',
          isPaid: false,
          locked: false,
          historicalPaidAmount: null,
          historicalCurrency: null,
          upgradeQuote: { amount: '50.000', currency: 'KWD' },
        },
      ],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: null,
      upgradeTargetTenantId: TENANT_A,
    })
  })

  it('allows a new company while an expired paid company stays locked and historical', () => {
    const result = deriveCompanyEligibility(
      facts({
        account: accountFact({ trialUsedAt: TRIAL_USED_AT }),
        memberships: [
          paidCompany({
            tenantStatus: 'locked',
            subscription: {
              status: 'locked',
              isPaid: true,
              subscribedPriceYearly: '40.000',
            },
          }),
        ],
      }),
    )

    expect(result).toEqual({
      canCreateCompany: true,
      reason: 'none',
      existingCompanies: [
        {
          tenantId: TENANT_PAID,
          name: 'Paid Company',
          slug: 'paid-company',
          subscriptionStatus: 'locked',
          isPaid: true,
          locked: true,
          historicalPaidAmount: '40.000',
          historicalCurrency: 'KWD',
          upgradeQuote: null,
        },
      ],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: 'paid',
      upgradeTargetTenantId: null,
    })
  })

  it('treats a credit-built company as unpaid when isPaid is false even if its status is active', () => {
    const result = deriveCompanyEligibility(
      facts({
        account: accountFact({ trialUsedAt: TRIAL_USED_AT }),
        memberships: [
          membershipFact({
            subscription: {
              status: 'active',
              isPaid: false,
              subscribedPriceYearly: '40.000',
            },
          }),
        ],
      }),
    )

    expect(result.canCreateCompany).toBe(false)
    expect(result.reason).toBe('upgrade_required')
    expect(result.upgradeTargetTenantId).toBe(TENANT_A)
    expect(result.nextCompanyFlow).toBeNull()
    expect(result.existingCompanies).toEqual([
      {
        tenantId: TENANT_A,
        name: 'Alpha Company',
        slug: 'alpha-company',
        subscriptionStatus: 'active',
        isPaid: false,
        locked: false,
        historicalPaidAmount: null,
        historicalCurrency: null,
        upgradeQuote: { amount: '50.000', currency: 'KWD' },
      },
    ])
  })

  it('reports a null historical snapshot for a paid company that has no recorded amount', () => {
    const result = deriveCompanyEligibility(
      facts({
        account: accountFact({ trialUsedAt: TRIAL_USED_AT }),
        memberships: [
          paidCompany({
            subscription: {
              status: 'active',
              isPaid: true,
              subscribedPriceYearly: null,
            },
          }),
        ],
      }),
    )

    expect(result).toEqual({
      canCreateCompany: true,
      reason: 'none',
      existingCompanies: [
        {
          tenantId: TENANT_PAID,
          name: 'Paid Company',
          slug: 'paid-company',
          subscriptionStatus: 'active',
          isPaid: true,
          locked: false,
          historicalPaidAmount: null,
          historicalCurrency: null,
          upgradeQuote: null,
        },
      ],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: 'paid',
      upgradeTargetTenantId: null,
    })
  })

  it('collapses identical duplicate active owner facts for one tenant into one company', () => {
    const result = deriveCompanyEligibility(
      facts({
        account: accountFact({ trialUsedAt: TRIAL_USED_AT }),
        memberships: [paidCompany(), paidCompany()],
      }),
    )

    expect(result).toEqual({
      canCreateCompany: true,
      reason: 'none',
      existingCompanies: [
        {
          tenantId: TENANT_PAID,
          name: 'Paid Company',
          slug: 'paid-company',
          subscriptionStatus: 'active',
          isPaid: true,
          locked: false,
          historicalPaidAmount: '40.000',
          historicalCurrency: 'KWD',
          upgradeQuote: null,
        },
      ],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: 'paid',
      upgradeTargetTenantId: null,
    })
  })

  it('fails closed when duplicate active owner facts for one tenant conflict', () => {
    const result = deriveCompanyEligibility(
      facts({
        account: accountFact({ trialUsedAt: TRIAL_USED_AT }),
        memberships: [
          paidCompany(),
          membershipFact({
            tenantId: TENANT_PAID,
            name: 'Paid Company',
            slug: 'paid-company',
            subscription: {
              status: 'trial',
              isPaid: false,
              subscribedPriceYearly: null,
            },
          }),
        ],
      }),
    )

    expect(result).toEqual(UNRESOLVED_RESULT)
  })

  it('reports a zero paid historical snapshot literally without discounting the positive plan price', () => {
    const result = deriveCompanyEligibility(
      facts({
        account: accountFact({ trialUsedAt: TRIAL_USED_AT }),
        memberships: [
          paidCompany({
            subscription: {
              status: 'active',
              isPaid: true,
              subscribedPriceYearly: '0.000',
            },
          }),
        ],
      }),
    )

    expect(result).toEqual({
      canCreateCompany: true,
      reason: 'none',
      existingCompanies: [
        {
          tenantId: TENANT_PAID,
          name: 'Paid Company',
          slug: 'paid-company',
          subscriptionStatus: 'active',
          isPaid: true,
          locked: false,
          historicalPaidAmount: '0.000',
          historicalCurrency: 'KWD',
          upgradeQuote: null,
        },
      ],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: 'paid',
      upgradeTargetTenantId: null,
    })
  })

  it('lists only active owned companies and ignores invitations and inactive owner links', () => {
    const result = deriveCompanyEligibility(
      facts({
        account: accountFact({ trialUsedAt: TRIAL_USED_AT }),
        memberships: [
          membershipFact({
            tenantId: TENANT_FOREIGN,
            name: 'Foreign Company',
            slug: 'foreign-company',
            isOwner: false,
            isActive: true,
            subscription: {
              status: 'trial',
              isPaid: false,
              subscribedPriceYearly: null,
            },
          }),
          membershipFact({
            tenantId: TENANT_B,
            name: 'Inactive Link Company',
            slug: 'inactive-link-company',
            isOwner: true,
            isActive: false,
            subscription: {
              status: 'trial',
              isPaid: false,
              subscribedPriceYearly: null,
            },
          }),
          paidCompany(),
        ],
      }),
    )

    expect(result.canCreateCompany).toBe(true)
    expect(result.reason).toBe('none')
    expect(result.nextCompanyFlow).toBe('paid')
    expect(result.upgradeTargetTenantId).toBeNull()
    expect(result.existingCompanies.map((company) => company.tenantId)).toEqual([
      TENANT_PAID,
    ])
  })

  it('orders owned companies by creation date then tenant id and targets the earliest unpaid one', () => {
    const result = deriveCompanyEligibility(
      facts({
        account: accountFact({ trialUsedAt: TRIAL_USED_AT }),
        memberships: [
          membershipFact({
            tenantId: TENANT_C,
            name: 'Charlie Company',
            slug: 'charlie-company',
            tenantCreatedAt: MAR,
          }),
          membershipFact({
            tenantId: TENANT_B,
            name: 'Bravo Company',
            slug: 'bravo-company',
            tenantCreatedAt: FEB,
          }),
          paidCompany({ tenantCreatedAt: JAN }),
          membershipFact({
            tenantId: TENANT_A,
            name: 'Alpha Company',
            slug: 'alpha-company',
            tenantCreatedAt: FEB,
          }),
        ],
      }),
    )

    expect(result.reason).toBe('upgrade_required')
    expect(result.existingCompanies.map((company) => company.tenantId)).toEqual([
      TENANT_PAID,
      TENANT_A,
      TENANT_B,
      TENANT_C,
    ])
    expect(result.upgradeTargetTenantId).toBe(TENANT_A)
    expect(result.nextCompanyCost).toEqual({
      amount: '50.000',
      currency: 'KWD',
      planVersion: 1,
    })
  })

  it.each([
    {
      scenario: 'a fresh account gets the one trial',
      trialUsedAt: null as Date | null,
      hasUsableCredit: false,
      memberships: [] as EligibilityMembershipFact[],
      expected: 'trial',
    },
    {
      scenario: 'an unused trial takes precedence over an available credit',
      trialUsedAt: null as Date | null,
      hasUsableCredit: true,
      memberships: [] as EligibilityMembershipFact[],
      expected: 'trial',
    },
    {
      scenario: 'a used trial with a usable credit and no owned company rebuilds with the credit',
      trialUsedAt: TRIAL_USED_AT,
      hasUsableCredit: true,
      memberships: [] as EligibilityMembershipFact[],
      expected: 'credit',
    },
    {
      scenario: 'a used trial without a usable credit and no owned company pays',
      trialUsedAt: TRIAL_USED_AT,
      hasUsableCredit: false,
      memberships: [] as EligibilityMembershipFact[],
      expected: 'paid',
    },
    {
      scenario: 'an owned paid company suppresses both trial and credit flows for the next company',
      trialUsedAt: null as Date | null,
      hasUsableCredit: true,
      memberships: [paidCompany()],
      expected: 'paid',
    },
  ])('$scenario → $expected', ({ trialUsedAt, hasUsableCredit, memberships, expected }) => {
    const result = deriveCompanyEligibility(
      facts({
        account: accountFact({ trialUsedAt, hasUsableCredit }),
        memberships,
      }),
    )

    expect(result.canCreateCompany).toBe(true)
    expect(result.reason).toBe('none')
    expect(result.nextCompanyFlow).toBe(expected)
    expect(result.nextCompanyCost).toEqual({
      amount: '50.000',
      currency: 'KWD',
      planVersion: 1,
    })
    expect(result.upgradeTargetTenantId).toBeNull()
  })

  it('keeps the superadmin refusal intact when the owned subscription facts are valid', () => {
    const result = deriveCompanyEligibility(
      facts({
        account: accountFact({ isSuperAdmin: true }),
        memberships: [membershipFact()],
      }),
    )

    expect(result).toEqual({
      canCreateCompany: false,
      reason: 'superadmin',
      existingCompanies: [],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: null,
      upgradeTargetTenantId: null,
    })
  })

  it('fails closed before superadmin when an owned subscription is malformed', () => {
    const result = deriveCompanyEligibility(
      facts({
        account: accountFact({ isSuperAdmin: true }),
        memberships: [
          membershipFact({
            subscription: {
              status: 'refunded',
              isPaid: false,
              subscribedPriceYearly: null,
            },
          }),
        ],
      }),
    )

    expect(result).toEqual(UNRESOLVED_RESULT)
  })

  it('fails closed when an owned company has no subscription row or the plan is unreadable', () => {
    const unresolved = {
      canCreateCompany: false,
      reason: 'subscription_unresolved',
      existingCompanies: [],
      nextCompanyCost: null,
      nextCompanyFlow: null,
      upgradeTargetTenantId: null,
    }

    expect(
      deriveCompanyEligibility(
        facts({
          memberships: [membershipFact({ subscription: null })],
        }),
      ),
    ).toEqual(unresolved)

    expect(
      deriveCompanyEligibility(
        facts({
          memberships: [membershipFact()],
          plan: null,
        }),
      ),
    ).toEqual(unresolved)
  })

  it.each([
    {
      scenario: 'non-KWD currency',
      plan: { priceYearly: '50.000', currency: 'USD', version: 1 },
    },
    {
      scenario: 'zero price',
      plan: { priceYearly: '0.000', currency: 'KWD', version: 1 },
    },
    {
      scenario: 'malformed price',
      plan: { priceYearly: 'fifty', currency: 'KWD', version: 1 },
    },
    {
      scenario: 'more than three decimals',
      plan: { priceYearly: '50.0000', currency: 'KWD', version: 1 },
    },
    {
      scenario: 'negative price',
      plan: { priceYearly: '-50.000', currency: 'KWD', version: 1 },
    },
  ])('fails closed for an invalid plan price: $scenario', ({ plan }) => {
    const result = deriveCompanyEligibility(facts({ plan }))

    expect(result).toEqual(UNRESOLVED_RESULT)
  })

  it.each([
    { scenario: 'zero', version: 0 },
    { scenario: 'negative', version: -1 },
    { scenario: 'fractional', version: 1.5 },
    { scenario: 'not a number', version: Number.NaN },
  ])('fails closed for an invalid plan version: $scenario', ({ version }) => {
    const result = deriveCompanyEligibility(
      facts({ plan: { ...DEFAULT_PLAN, version } }),
    )

    expect(result).toEqual(UNRESOLVED_RESULT)
  })

  it.each([
    { scenario: 'more than three decimals', snapshot: '40.0000' },
    { scenario: 'unscaled whole amount', snapshot: '40' },
    { scenario: 'more than eleven integer digits', snapshot: '100000000000.000' },
    { scenario: 'negative amount', snapshot: '-40.000' },
    { scenario: 'non-numeric text', snapshot: 'forty' },
    { scenario: 'empty text', snapshot: '' },
  ])('fails closed for a malformed paid snapshot: $scenario', ({ snapshot }) => {
    const result = deriveCompanyEligibility(
      facts({
        memberships: [
          paidCompany({
            subscription: {
              status: 'active',
              isPaid: true,
              subscribedPriceYearly: snapshot,
            },
          }),
        ],
      }),
    )

    expect(result).toEqual(UNRESOLVED_RESULT)
  })

  it.each([
    { scenario: 'unknown status', status: 'refunded' },
    { scenario: 'empty status', status: '' },
    { scenario: 'padded status', status: ' active ' },
  ])('fails closed for a malformed subscription status: $scenario', ({ status }) => {
    const result = deriveCompanyEligibility(
      facts({
        memberships: [
          membershipFact({
            subscription: {
              status,
              isPaid: false,
              subscribedPriceYearly: null,
            },
          }),
        ],
      }),
    )

    expect(result).toEqual(UNRESOLVED_RESULT)
  })

  it('fails closed when an owned company has an invalid creation date', () => {
    const result = deriveCompanyEligibility(
      facts({
        memberships: [
          membershipFact({
            tenantCreatedAt: new Date('not-a-date'),
          }),
        ],
      }),
    )

    expect(result).toEqual(UNRESOLVED_RESULT)
  })

  it('accepts genuine foreign-realm Dates and orders owned companies by their time values', () => {
    const paidCreatedAt = runInNewContext(
      'new Date("2026-01-01T00:00:00.000Z")',
    ) as Date
    const trialCreatedAt = runInNewContext(
      'new Date("2026-02-01T00:00:00.000Z")',
    ) as Date

    expect(paidCreatedAt).not.toBeInstanceOf(Date)
    expect(trialCreatedAt).not.toBeInstanceOf(Date)
    expect(Date.prototype.getTime.call(paidCreatedAt)).toBe(JAN.getTime())
    expect(Date.prototype.getTime.call(trialCreatedAt)).toBe(FEB.getTime())

    const result = deriveCompanyEligibility(
      facts({
        account: accountFact({ trialUsedAt: TRIAL_USED_AT }),
        memberships: [
          membershipFact({
            tenantId: TENANT_A,
            name: 'Alpha Company',
            slug: 'alpha-company',
            tenantCreatedAt: trialCreatedAt,
          }),
          paidCompany({ tenantCreatedAt: paidCreatedAt }),
        ],
      }),
    )

    expect(result.canCreateCompany).toBe(false)
    expect(result.reason).toBe('upgrade_required')
    expect(result.existingCompanies.map((company) => company.tenantId)).toEqual([
      TENANT_PAID,
      TENANT_A,
    ])
    expect(result.nextCompanyCost).toEqual({
      amount: '50.000',
      currency: 'KWD',
      planVersion: 1,
    })
    expect(result.upgradeTargetTenantId).toBe(TENANT_A)
  })

  it('fails closed for an invalid Date from another realm', () => {
    const foreignInvalidDate = runInNewContext(
      'new Date("not-a-date")',
    ) as Date

    expect(foreignInvalidDate).not.toBeInstanceOf(Date)
    expect(Number.isNaN(Date.prototype.getTime.call(foreignInvalidDate))).toBe(true)

    const result = deriveCompanyEligibility(
      facts({
        memberships: [
          membershipFact({
            tenantCreatedAt: foreignInvalidDate,
          }),
        ],
      }),
    )

    expect(result).toEqual(UNRESOLVED_RESULT)
  })

  it('fails closed for a date-like forged object with a finite getTime', () => {
    const forgedCreatedAt = {
      getTime: () => JAN.getTime(),
      valueOf: () => JAN.getTime(),
      toISOString: () => JAN.toISOString(),
      [Symbol.toStringTag]: 'Date',
    } as unknown as Date

    const result = deriveCompanyEligibility(
      facts({
        memberships: [
          membershipFact({
            tenantCreatedAt: forgedCreatedAt,
          }),
        ],
      }),
    )

    expect(result).toEqual(UNRESOLVED_RESULT)
  })

  it('keeps literal historical amounts separate from current KWD prices and plan version', () => {
    const result = deriveCompanyEligibility(
      facts({
        account: accountFact({ trialUsedAt: TRIAL_USED_AT }),
        memberships: [
          paidCompany({ tenantCreatedAt: JAN }),
          membershipFact({ tenantCreatedAt: FEB }),
        ],
        plan: {
          priceYearly: '75.125',
          currency: 'KWD',
          version: 7,
        },
      }),
    )

    expect(result.existingCompanies).toEqual([
      {
        tenantId: TENANT_PAID,
        name: 'Paid Company',
        slug: 'paid-company',
        subscriptionStatus: 'active',
        isPaid: true,
        locked: false,
        historicalPaidAmount: '40.000',
        historicalCurrency: 'KWD',
        upgradeQuote: null,
      },
      {
        tenantId: TENANT_A,
        name: 'Alpha Company',
        slug: 'alpha-company',
        subscriptionStatus: 'trial',
        isPaid: false,
        locked: false,
        historicalPaidAmount: null,
        historicalCurrency: null,
        upgradeQuote: { amount: '75.125', currency: 'KWD' },
      },
    ])
    expect(result.nextCompanyCost).toEqual({
      amount: '75.125',
      currency: 'KWD',
      planVersion: 7,
    })
    expect(result.upgradeTargetTenantId).toBe(TENANT_A)
  })
})
