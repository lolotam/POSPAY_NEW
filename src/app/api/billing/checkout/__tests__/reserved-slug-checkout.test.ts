/** @jest-environment node */

/**
 * The payment of a company whose business code is reserved.
 *
 * The business code of a company is the name of its folder in the bucket, and
 * a business code that is the name of a top-level folder of the bucket
 * (`private`, `thumbnails`, `logos`, `items`, `avatars`) is reserved.
 *
 * A payment for such a company is refused before the checkout is created: the
 * money of the customer would be taken for a plan nobody gets, because the
 * activation refuses the company and the payment would go to a manual review.
 */

import { NextRequest } from 'next/server'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const PENDING_COMPANY_ID = '22222222-2222-4222-8222-222222222222'

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(async () => ({ user: { accountId: ACCOUNT_ID } })),
}))

jest.mock('@/lib/db', () => ({
  db: {
    query: {
      accounts: {
        findFirst: jest.fn(async () => ({
          id: ACCOUNT_ID,
          fullName: 'The Owner',
          email: 'owner@example.com',
          phone: null,
          language: 'en',
        })),
      },
      pendingCompanies: {
        findFirst: jest.fn(async () => ({
          accountId: ACCOUNT_ID,
          status: 'pending_payment',
          slug: 'private',
        })),
      },
      subscriptions: { findFirst: jest.fn() },
    },
    update: jest.fn(() => ({
      set: jest.fn(() => ({ where: jest.fn(async () => []) })),
    })),
    insert: jest.fn(() => ({ values: jest.fn(async () => []) })),
  },
}))

jest.mock('@/lib/billing/plan', () => ({
  AMOUNT_INTEGER_DIGITS: 3,
  getCurrentPlanPrice: jest.fn(async () => ({ amount: '50.000', currency: 'KWD' })),
}))

jest.mock('@/lib/billing/pending-checkout-guard', () => ({
  guardPendingCheckout: jest.fn(async () => ({ kind: 'created' })),
}))

jest.mock('@/lib/payments/gateways/config', () => ({
  resolveGatewayAppUrl: jest.fn(() => ({ origin: 'http://localhost', pathname: '' })),
  resolvePlatformGatewayWithDiagnostics: jest.fn(async () => ({
    ready: true,
    active: {
      connection: {
        provider: 'tap',
        ownerScope: 'platform',
        tenantId: null,
        connectionId: '44444444-4444-4444-8444-444444444444',
        baseCurrency: 'KWD',
        mode: 'platform',
      },
      gateway: {
        createCheckout: jest.fn(async () => ({
          redirectUrl: 'http://localhost/pay',
          providerRef: 'provider-1',
          currency: 'KWD',
        })),
      },
    },
  })),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { POST } from '@/app/api/billing/checkout/route'
import { guardPendingCheckout } from '@/lib/billing/pending-checkout-guard'
import { db } from '@/lib/db'

const pendingFindFirst = db.query.pendingCompanies.findFirst as unknown as jest.Mock
const guardMock = guardPendingCheckout as unknown as jest.Mock

function checkoutRequest(body: unknown) {
  return new NextRequest('http://localhost/api/billing/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('the card payment of a company whose business code is reserved', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    pendingFindFirst.mockResolvedValue({
      accountId: ACCOUNT_ID,
      status: 'pending_payment',
      slug: 'private',
    })
  })

  it('refuses the checkout before any order is written', async () => {
    const res = await POST(checkoutRequest({ pendingCompanyId: PENDING_COMPANY_ID }))
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.code).toBe('SLUG_RESERVED')
    // No order was written, and the provider was never asked.
    expect(guardMock).not.toHaveBeenCalled()
  })

  it('starts the checkout of a company whose business code is not reserved', async () => {
    pendingFindFirst.mockResolvedValue({
      accountId: ACCOUNT_ID,
      status: 'pending_payment',
      slug: 'alpha-garage',
    })

    const res = await POST(checkoutRequest({ pendingCompanyId: PENDING_COMPANY_ID }))

    expect(res.status).toBe(200)
    expect(guardMock).toHaveBeenCalledTimes(1)
  })
})
