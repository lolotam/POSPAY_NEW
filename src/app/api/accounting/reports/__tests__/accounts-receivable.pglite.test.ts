/** @jest-environment node */

/**
 * The receivables of the company (QA-046).
 *
 * The aging report used to read the header of the sale alone, so it did not
 * agree with the screen of the sale: an invoice whose money sits in its
 * payment rows looked unpaid, and an invoice that was returned in full kept
 * its outstanding. The report now reads the money of the sale with the same
 * definition the sale itself uses (station 3.4, decision D4): the payments,
 * the payment entries, the journal entries and the receivable that the
 * returns already took down.
 *
 * The case of the finding: a sale of 8.000 that was paid 3.000 and returned
 * in full. Nothing is owed on it any more, so it is not in the report, and
 * the customer only owes what the other invoice of the customer is.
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
import { GET as accountsReceivable } from '@/app/api/accounting/reports/accounts-receivable/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const SALE_ID = '99999999-9999-4999-8999-999999999991'
const RETURN_ID = '99999999-9999-4999-8999-999999999992'
const OTHER_SALE_ID = '99999999-9999-4999-8999-999999999993'
const SALE_DATE = '2026-12-01T09:00:00.000Z'
const AS_OF_DATE = '2026-12-10'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'aging-store',
      tenantName: 'Aging Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function reportRequest(): NextRequest {
  return new NextRequest(
    `http://localhost/api/accounting/reports/accounts-receivable?asOfDate=${AS_OF_DATE}`,
  )
}

describe('The receivables of the company (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Aging Store',
      slug: 'aging-store',
      email: 'aging@example.com',
      currency: 'KWD',
    })
    await db.insert(schema.activities).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'owner@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Owner',
      role: 'owner',
    })
    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Aging Customer',
      balance: '0.000',
    })

    // The invoice of the finding: 8.000, paid 3.000 at the counter.
    await db.insert(schema.sales).values({
      id: SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Aging Customer',
      invoiceNo: 'INV-000017',
      subtotal: '8.000',
      total: '8.000',
      paidAmount: '3.000',
      status: 'partial',
      isReturn: false,
      createdAt: new Date(SALE_DATE),
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: SALE_ID,
      branchId: BRANCH_ID,
      amount: '3.000',
      appliedAmount: '3.000',
      method: 'cash',
    })

    // The full return of the invoice: 3.000 went back to the customer, the
    // rest took the receivable of the invoice down.
    await db.insert(schema.sales).values({
      id: RETURN_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      originalBranchId: BRANCH_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Aging Customer',
      invoiceNo: 'RTN-000001',
      subtotal: '-8.000',
      total: '-8.000',
      paidAmount: '0.000',
      status: 'completed',
      isReturn: true,
      returnAgainst: SALE_ID,
      createdAt: new Date(SALE_DATE),
    })
    await db.insert(schema.refunds).values({
      tenantId: TENANT_ID,
      saleId: RETURN_ID,
      branchId: BRANCH_ID,
      originalSaleId: SALE_ID,
      amount: '3.000',
      method: 'cash',
      reason: 'Return RTN-000001 against original sale',
    })

    // The other invoice of the customer: 3.000, still owed.
    await db.insert(schema.sales).values({
      id: OTHER_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Aging Customer',
      invoiceNo: 'INV-000016',
      subtotal: '3.000',
      total: '3.000',
      paidAmount: '0.000',
      status: 'pending',
      isReturn: false,
      createdAt: new Date(SALE_DATE),
    })
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())
  })

  it('owes nothing on an invoice that was returned in full', async () => {
    const response = await accountsReceivable(reportRequest())
    expect(response.status).toBe(200)

    const body = await response.json()
    const row = body.data.find(
      (entry: { customerId: string | null }) => entry.customerId === CUSTOMER_ID,
    )

    // The customer only owes what the other invoice is.
    expect(row.total).toBe(3)

    const invoices = row.invoices.map((invoice: { invoiceNo: string }) => invoice.invoiceNo)
    expect(invoices).toEqual(['INV-000016'])
    expect(
      row.invoices.find((invoice: { invoiceNo: string }) => invoice.invoiceNo === 'INV-000016')
        .outstanding,
    ).toBe(3)
  })
})
