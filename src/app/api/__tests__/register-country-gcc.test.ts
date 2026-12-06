/** @jest-environment node */

import { NextRequest } from 'next/server'

const insertedAccounts: Record<string, unknown>[] = []

const tx = {
  query: {
    accounts: {
      findFirst: jest.fn(async () => null),
    },
  },
  insert: jest.fn(() => ({
    values: (values: Record<string, unknown>) => ({
      returning: async () => {
        insertedAccounts.push(values)
        return [{ id: 'account-1', ...values }]
      },
    }),
  })),
}

jest.mock('@/lib/db', () => ({
  db: {
    query: {
      accounts: {
        findFirst: jest.fn(async () => null),
      },
    },
    transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  },
}))

jest.mock('@/lib/auth/rate-limit', () => ({
  checkRateLimit: jest.fn(async () => ({ limited: false })),
  recordRateLimitAttempt: jest.fn(async () => undefined),
  REGISTER_RATE_LIMIT: { maxAttempts: 5, windowMs: 60000 },
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('jose', () => ({
  jwtVerify: jest.fn(async () => ({ payload: {} })),
}))

import { POST as registerPost } from '@/app/api/register/route'

function postRegister(country: string) {
  return new NextRequest('http://localhost/api/register', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': '203.0.113.77',
    },
    body: JSON.stringify({
      fullName: 'Country Test User',
      email: `country-${country.toLowerCase()}@example.com`,
      password: 'StrongPassword123',
      country,
      phone: '+96550000000',
      tosAcceptedAt: new Date().toISOString(),
    }),
  })
}

describe('POST /api/register country validation', () => {
  beforeEach(() => {
    insertedAccounts.length = 0
    jest.clearAllMocks()
  })

  it('rejects a country outside the GCC with COUNTRY_NOT_SUPPORTED', async () => {
    const res = await registerPost(postRegister('LK'))

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('COUNTRY_NOT_SUPPORTED')
    expect(insertedAccounts).toHaveLength(0)
  })

  it('accepts Kuwait', async () => {
    const res = await registerPost(postRegister('KW'))

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(insertedAccounts).toHaveLength(1)
    expect(insertedAccounts[0]).toMatchObject({ country: 'KW', currency: 'KWD' })
  })
})
