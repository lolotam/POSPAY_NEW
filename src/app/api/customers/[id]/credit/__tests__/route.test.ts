/** @jest-environment node */

// Station 1.9b: the routes of this suite refuse a scoped person before any read
// (OD-3). This suite replaces withTenant with a plain callback, so the request
// scope is never loaded; every actor here is company-wide.
jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})

import { NextRequest } from 'next/server'

const mockInsertedValues: Array<Record<string, unknown>> = []

const mockTx = {
  select: jest.fn(() => ({
    from: jest.fn(() => ({
      where: jest.fn(() => ({
        for: jest.fn(async () => [{ id: '11111111-1111-4111-8111-111111111111', balance: '5.000' }]),
      })),
    })),
  })),
  update: jest.fn(() => ({
    set: jest.fn(() => ({
      where: jest.fn(async () => []),
    })),
  })),
  insert: jest.fn(() => ({
    values: jest.fn((vals: Record<string, unknown>) => {
      mockInsertedValues.push(vals)
      return {
        returning: jest.fn(async () => [{ id: '22222222-2222-4222-8222-222222222222', ...vals }]),
      }
    }),
  })),
}

const mockDb = {
  transaction: jest.fn(async (cb: (tx: typeof mockTx) => Promise<unknown>) => cb(mockTx)),
}

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => ({
    user: {
      id: '33333333-3333-4333-8333-333333333333',
      tenantId: '44444444-4444-4444-8444-444444444444',
      role: 'owner',
    },
  })),
}))

jest.mock('@/lib/auth/roles', () => ({
  requirePermission: jest.fn(() => null),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/db', () => ({
  withTenant: jest.fn(async (_tenantId: string, cb: (db: typeof mockDb) => Promise<unknown>) => cb(mockDb)),
}))

jest.mock('@/lib/utils/tenant-currency', () => ({
  getTenantCurrency: jest.fn(async () => 'KWD'),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postCustomerCreditToGL: jest.fn(async () => undefined),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { POST } from '../route'

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111'
const SALE_ID = '99999999-9999-4999-8999-999999999999'

describe('POST /api/customers/[id]/credit', () => {
  beforeEach(() => {
    mockInsertedValues.length = 0
  })

  it('refuses type: overpayment with 400', async () => {
    const response = await POST(
      new NextRequest(`http://localhost/api/customers/${CUSTOMER_ID}/credit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          amount: 5,
          type: 'overpayment',
          referenceType: 'sale',
          referenceId: SALE_ID,
        }),
      }),
      { params: Promise.resolve({ id: CUSTOMER_ID }) },
    )

    expect(response.status).toBe(400)
    expect(mockInsertedValues).toHaveLength(0)
  })

  it('forces referenceType: manual and referenceId: null for manual adjustments', async () => {
    const response = await POST(
      new NextRequest(`http://localhost/api/customers/${CUSTOMER_ID}/credit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          amount: 2.5,
          type: 'adjustment',
          referenceType: 'sale',
          referenceId: SALE_ID,
        }),
      }),
      { params: Promise.resolve({ id: CUSTOMER_ID }) },
    )

    expect(response.status).toBe(200)
    expect(mockInsertedValues).toHaveLength(1)
    expect(mockInsertedValues[0]).toMatchObject({
      type: 'adjustment',
      referenceType: 'manual',
      referenceId: null,
    })
  })
})
