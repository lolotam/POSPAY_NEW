import { screen, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import SubscriptionsClient from '../SubscriptionsClient'

describe('the subscriptions of the super admin', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  const subscription = {
    id: 'subscription-1',
    tenantId: 'tenant-1',
    status: 'active',
    currentPeriodStart: '2026-12-09T00:00:00.000Z',
    currentPeriodEnd: '2027-12-09T00:00:00.000Z',
    trialEndsAt: null,
    billingCycle: 'yearly',
    subscribedPriceYearly: '50.000',
    priceLockedAt: '2026-12-09T00:00:00.000Z',
    createdAt: '2026-12-09T00:00:00.000Z',
    tenant: {
      id: 'tenant-1',
      name: 'Existing Company',
      slug: 'existing-company',
      businessType: 'retail',
      lockedReason: null,
      deletionScheduledAt: null,
      fileStorageCapOverrideBytes: null,
    },
    plan: {
      id: 'plan-1',
      name: 'standard',
      displayName: 'Standard',
      priceYearly: '50.000',
      currency: 'KWD',
      fileStorageCapBytes: 1073741824,
    },
    billingAccount: { id: 'account-1', email: 'owner@example.com', fullName: 'Plan Owner' },
    usage: { storageBytes: 0, fileStorageBytes: 0 },
  }

  it.each([
    ['standard', 'Standard', 'قياسية'],
    ['custom', 'Active', 'Active'],
  ])('displays the plan %s correctly in Arabic', async (name, displayName, expected) => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => [{ ...subscription, plan: { ...subscription.plan, name, displayName } }],
    } as Response)) as typeof fetch

    renderWithIntl(<SubscriptionsClient />, { locale: 'ar' })

    const table = await screen.findByRole('table')
    expect(within(table).getByText(expected, { exact: true })).toBeInTheDocument()
    if (name === 'standard') {
      expect(within(table).queryByText('Standard', { exact: true })).not.toBeInTheDocument()
    }
  })

  it.each([
    ['en', 'Payment dispute pending review'],
    ['ar', 'تم تعليق الاشتراك لحين مراجعة الطلب'],
    ['ar', 'Payment dispute pending review'],
  ] as const)('preserves a custom lock reason in %s: %s', async (locale, lockedReason) => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => [{ ...subscription, status: 'locked', tenant: { ...subscription.tenant, lockedReason } }],
    } as Response)) as typeof fetch

    renderWithIntl(<SubscriptionsClient />, { locale })

    const table = await screen.findByRole('table')
    expect(within(table).getByText(lockedReason, { exact: false })).toBeInTheDocument()
  })
})

