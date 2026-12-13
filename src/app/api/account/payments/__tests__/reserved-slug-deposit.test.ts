/** @jest-environment node */

/**
 * The bank deposit of a company whose business code is reserved.
 *
 * The business code of a company is the name of its folder in the bucket, and
 * a business code that is the name of a top-level folder of the bucket
 * (`private`, `thumbnails`, `logos`, `items`, `avatars`) is reserved.
 *
 * A deposit for such a company is refused before it is written: the money of
 * the customer would be paid for a plan nobody gets, because the activation
 * refuses the company and the payment would go to a manual review.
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
      pendingCompanies: {
        findFirst: jest.fn(async () => ({
          accountId: ACCOUNT_ID,
          status: 'pending_payment',
          slug: 'private',
        })),
      },
      subscriptions: { findFirst: jest.fn() },
    },
    insert: jest.fn(() => ({
      values: jest.fn(() => ({ returning: jest.fn(async () => [{ id: 'deposit-1' }]) })),
    })),
    update: jest.fn(() => ({
      set: jest.fn(() => ({ where: jest.fn(async () => []) })),
    })),
  },
}))

jest.mock('@/lib/billing/plan', () => ({
  AMOUNT_INTEGER_DIGITS: 3,
  getCurrentPlanPrice: jest.fn(async () => ({ amount: '50.000', currency: 'KWD' })),
  matchAcceptableYearlyAmount: jest.fn(async () => '50.000'),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { POST } from '@/app/api/account/payments/route'
import { db } from '@/lib/db'

const insertMock = db.insert as unknown as jest.Mock
const pendingFindFirst = db.query.pendingCompanies.findFirst as unknown as jest.Mock

function depositRequest(body: unknown) {
  return new NextRequest('http://localhost/api/account/payments', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function depositBody() {
  return {
    pendingCompanyId: PENDING_COMPANY_ID,
    amount: '50.000',
    depositDate: '2026-12-01',
    bankReference: 'REF-1',
  }
}

describe('the bank deposit of a company whose business code is reserved', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    pendingFindFirst.mockResolvedValue({
      accountId: ACCOUNT_ID,
      status: 'pending_payment',
      slug: 'private',
    })
  })

  it('refuses the deposit before any row is written', async () => {
    const res = await POST(depositRequest(depositBody()))
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.code).toBe('SLUG_RESERVED')
    // No deposit was written.
    expect(insertMock).not.toHaveBeenCalled()
  })

  it('accepts the deposit of a company whose business code is not reserved', async () => {
    pendingFindFirst.mockResolvedValue({
      accountId: ACCOUNT_ID,
      status: 'pending_payment',
      slug: 'alpha-garage',
    })

    const res = await POST(depositRequest(depositBody()))

    expect(res.status).toBe(200)
    expect(insertMock).toHaveBeenCalledTimes(1)
  })
})
