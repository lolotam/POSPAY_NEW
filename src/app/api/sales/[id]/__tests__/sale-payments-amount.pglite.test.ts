/** @jest-environment node */

/**
 * The money of the answers of the API (QA-049).
 *
 * The receipts of a sale are written at the decimals of the currency of the
 * company, but the answer of the API used to carry the raw text of the
 * column. A company of two decimals therefore read "15.000" where its money
 * is "15.00", and a column that is not at three decimals read "15" where the
 * money of the company is "15.000". The answers now carry the text of the
 * money module: the decimals of the currency, always.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    return {
      ...pool,
      query: async (
        q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        v?: unknown[],
      ) => (await pool.connect()).query(q, v),
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(),
    resolveUserId: actual.resolveUserId,
    resolveUserIdRequired: actual.resolveUserIdRequired,
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { GET as getSale } from '@/app/api/sales/[id]/route'
import { GET as getPayments } from '@/app/api/sales/[id]/payments/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const KWD_TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USD_TENANT_ID = '11111111-1111-4111-8111-111111111112'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USD_BRANCH_ID = 'b0000000-0000-4000-8000-000000000002'
const USD_ACTIVITY_ID = 'b0000000-0000-4000-8000-000000000003'
const USD_CUSTOMER_ID = '66666666-6666-4666-8666-666666666667'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const USD_USER_ID = '22222222-2222-4222-8222-222222222223'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const KWD_SALE_ID = '99999999-9999-4999-8999-999999999991'
const USD_SALE_ID = '99999999-9999-4999-8999-999999999992'

function buildSession(tenantId: string, slug: string, userId = USER_ID) {
  return {
    user: {
      id: userId,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId,
      tenantSlug: slug,
      tenantName: slug,
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function saleRequest(saleId: string): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${saleId}`)
}

function paymentsRequest(saleId: string): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${saleId}/payments`)
}

describe('The money of the answers of the API (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values([
      {
        id: KWD_TENANT_ID,
        name: 'Kwd Store',
        slug: 'kwd-store',
        email: 'kwd@example.com',
        currency: 'KWD',
      },
      {
        id: USD_TENANT_ID,
        name: 'Usd Store',
        slug: 'usd-store',
        email: 'usd@example.com',
        currency: 'USD',
      },
    ])
    await db.insert(schema.activities).values([
      {
        id: BRANCH_ID,
        tenantId: KWD_TENANT_ID,
        name: 'retail',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      },
      {
        id: USD_ACTIVITY_ID,
        tenantId: USD_TENANT_ID,
        name: 'retail',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      },
    ])
    await db.insert(schema.branches).values([
      {
        id: BRANCH_ID,
        tenantId: KWD_TENANT_ID,
        activityId: BRANCH_ID,
        name: 'Main',
        code: 'MAIN',
        isDefault: true,
        isActive: true,
      },
      {
        id: USD_BRANCH_ID,
        tenantId: USD_TENANT_ID,
        activityId: USD_ACTIVITY_ID,
        name: 'Main',
        code: 'MAIN',
        isDefault: true,
        isActive: true,
      },
    ])
    await db.insert(schema.users).values([
      {
        id: USER_ID,
        tenantId: KWD_TENANT_ID,
        email: 'owner@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Owner',
        role: 'owner',
      },
      {
        id: USD_USER_ID,
        tenantId: USD_TENANT_ID,
        email: 'usd-owner@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Usd Owner',
        role: 'owner',
      },
    ])
    await db.insert(schema.customers).values([
      {
        id: CUSTOMER_ID,
        tenantId: KWD_TENANT_ID,
        name: 'Money Customer',
        balance: '0.000',
      },
      {
        id: USD_CUSTOMER_ID,
        tenantId: USD_TENANT_ID,
        name: 'Money Customer',
        balance: '0.000',
      },
    ])

    // The sale of the three-decimal company.
    await db.insert(schema.sales).values({
      id: KWD_SALE_ID,
      tenantId: KWD_TENANT_ID,
      branchId: BRANCH_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Money Customer',
      invoiceNo: 'INV-KWD-1',
      subtotal: '15.000',
      total: '15.000',
      paidAmount: '15.000',
      status: 'completed',
      isReturn: false,
    })
    await db.insert(schema.payments).values({
      tenantId: KWD_TENANT_ID,
      saleId: KWD_SALE_ID,
      branchId: BRANCH_ID,
      amount: '15.000',
      appliedAmount: '15.000',
      method: 'cash',
    })

    // The sale of the two-decimal company.
    await db.insert(schema.sales).values({
      id: USD_SALE_ID,
      tenantId: USD_TENANT_ID,
      branchId: USD_BRANCH_ID,
      customerId: USD_CUSTOMER_ID,
      customerName: 'Money Customer',
      invoiceNo: 'INV-USD-1',
      subtotal: '15.000',
      total: '15.000',
      paidAmount: '15.000',
      status: 'completed',
      isReturn: false,
    })
    await db.insert(schema.payments).values({
      tenantId: USD_TENANT_ID,
      saleId: USD_SALE_ID,
      branchId: USD_BRANCH_ID,
      amount: '15.000',
      appliedAmount: '15.000',
      method: 'cash',
    })
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('writes the receipts of the sale at the decimals of the currency', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(KWD_TENANT_ID, 'kwd-store'))

    const sale = await getSale(saleRequest(KWD_SALE_ID), {
      params: Promise.resolve({ id: KWD_SALE_ID }),
    })
    expect(sale.status).toBe(200)
    const saleBody = await sale.json()
    expect(saleBody.payments[0].amount).toBe('15.000')

    const payments = await getPayments(paymentsRequest(KWD_SALE_ID), {
      params: Promise.resolve({ id: KWD_SALE_ID }),
    })
    expect(payments.status).toBe(200)
    const paymentsBody = await payments.json()
    expect(paymentsBody.payments[0].amount).toBe('15.000')
  })

  it('writes the receipts of a two-decimal company at its own decimals', async () => {
    mockAuthWithCompany.mockResolvedValue(
      buildSession(USD_TENANT_ID, 'usd-store', USD_USER_ID),
    )

    const sale = await getSale(saleRequest(USD_SALE_ID), {
      params: Promise.resolve({ id: USD_SALE_ID }),
    })
    expect(sale.status).toBe(200)
    const saleBody = await sale.json()
    expect(saleBody.payments[0].amount).toBe('15.00')

    const payments = await getPayments(paymentsRequest(USD_SALE_ID), {
      params: Promise.resolve({ id: USD_SALE_ID }),
    })
    expect(payments.status).toBe(200)
    const paymentsBody = await payments.json()
    expect(paymentsBody.payments[0].amount).toBe('15.00')
  })
})
