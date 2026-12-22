/** @jest-environment node */

/**
 * The receivables of the company (QA-046, fix round 8).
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
 * the customer only owes what the other invoice of the customer is. The
 * return is posted through the real route, so the money of the customer is
 * the money the route wrote: the store credit of the customer stays what it
 * was.
 *
 * The report also answers for the day it is asked about: a sale that was
 * paid after that day was still open on it, and a sale that was returned
 * after that day was still owed on it.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { eq, sql } from 'drizzle-orm'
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
    resolveUserIdRequired: jest.fn(),
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
  requireOverpaymentAdvanceAccount: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postSaleToGL: jest.fn(async () => null),
  postGiftCardSaleToGL: jest.fn(async () => null),
  postPaymentToGL: jest.fn(async () => null),
  postCreditPaymentToGL: jest.fn(async () => null),
  reverseGLEntries: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { GET as accountsReceivable } from '@/app/api/accounting/reports/accounts-receivable/route'
import { GET as saleDetail } from '@/app/api/sales/[id]/route'
import { POST as createSale } from '@/app/api/sales/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const WAREHOUSE_ID = '77777777-7777-4777-8777-777777777777'
const ITEM_ID = '88888888-8888-4888-8888-888888888888'
const SALE_ID = '99999999-9999-4999-8999-999999999991'
const OTHER_SALE_ID = '99999999-9999-4999-8999-999999999993'
const SALE_DATE = '2026-12-01T09:00:00.000Z'
const AS_OF_DATE = '2026-12-10'
// The day the report is asked about in the case of the point in time.
const POINT_IN_TIME = '2026-12-03'
const LATE_SALE_ID = '99999999-9999-4999-8999-999999999994'
const LATE_PAID_SALE_ID = '99999999-9999-4999-8999-999999999995'
const LATE_RETURN_ID = '99999999-9999-4999-8999-999999999996'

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

function reportRequest(asOfDate = AS_OF_DATE): NextRequest {
  return new NextRequest(
    `http://localhost/api/accounting/reports/accounts-receivable?asOfDate=${asOfDate}`,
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
    await db.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
    })
    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Aging Customer',
      balance: '0.000',
    })
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Aging Item',
      sku: 'AGE-1',
      sellingPrice: '8.000',
      costPrice: '4.000',
      trackStock: false,
    })

    // The invoice of the finding: 8.000, paid 3.000 at the counter.
    await db.insert(schema.sales).values({
      id: SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Aging Customer',
      invoiceNo: 'INV-000017',
      subtotal: '8.000',
      total: '8.000',
      paidAmount: '3.000',
      paymentMethod: 'cash',
      status: 'partial',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DATE),
    })
    await db.insert(schema.saleItems).values({
      tenantId: TENANT_ID,
      saleId: SALE_ID,
      itemId: ITEM_ID,
      itemName: 'Aging Item',
      quantity: '1.000',
      unitPrice: '8.000',
      discount: '0.000',
      taxAmount: '0.000',
      taxRate: '0',
      total: '8.000',
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: SALE_ID,
      branchId: BRANCH_ID,
      amount: '3.000',
      appliedAmount: '3.000',
      method: 'cash',
      createdAt: new Date(SALE_DATE),
    })

    // The other invoice of the customer: 3.000, still owed.
    await db.insert(schema.sales).values({
      id: OTHER_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Aging Customer',
      invoiceNo: 'INV-000016',
      subtotal: '3.000',
      total: '3.000',
      paidAmount: '0.000',
      status: 'pending',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DATE),
    })

    // The invoice that was returned after the day of the report: on that day
    // it was still owed in full.
    await db.insert(schema.sales).values({
      id: LATE_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Aging Customer',
      invoiceNo: 'INV-000018',
      subtotal: '5.000',
      total: '5.000',
      paidAmount: '0.000',
      status: 'pending',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DATE),
    })
    await db.insert(schema.sales).values({
      id: LATE_RETURN_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      originalBranchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Aging Customer',
      invoiceNo: 'RTN-000002',
      subtotal: '-5.000',
      total: '-5.000',
      paidAmount: '0.000',
      status: 'completed',
      isReturn: true,
      returnAgainst: LATE_SALE_ID,
      createdBy: USER_ID,
      createdAt: new Date('2026-12-05T09:00:00.000Z'),
    })

    // The invoice that was paid after the day of the report: on that day it
    // was still owed in full.
    await db.insert(schema.sales).values({
      id: LATE_PAID_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Aging Customer',
      invoiceNo: 'INV-000019',
      subtotal: '4.000',
      total: '4.000',
      paidAmount: '4.000',
      paymentMethod: 'cash',
      status: 'completed',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DATE),
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: LATE_PAID_SALE_ID,
      branchId: BRANCH_ID,
      amount: '4.000',
      appliedAmount: '4.000',
      method: 'cash',
      createdAt: new Date('2026-12-05T09:00:00.000Z'),
    })
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)
  })

  it('owes nothing on an invoice that was returned in full (QA-046)', async () => {
    // The full return of the invoice, posted through the real route: 3.000
    // go back in cash and the rest takes the receivable of the invoice down.
    const request = new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify({
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          {
            itemId: ITEM_ID,
            name: 'Aging Item',
            quantity: -1,
            unitPrice: 8,
          },
        ],
        subtotal: 8,
        discount: 0,
        tax: 0,
        total: 8,
        isReturn: true,
        returnAgainst: SALE_ID,
        refundAmount: 8,
        refundMethod: 'cash',
      }),
    })
    const created = await createSale(request)
    expect(created.status).toBe(200)

    // The report is asked about the day the return was posted, as the
    // database holds it: the return took the receivable of the invoice down
    // on that day. A report of an older day still shows what was owed on
    // that day (the case of the point in time below), so the day of the
    // report cannot be a day that is written in the test.
    const [returnRow] = await db
      .select({ day: sql<string>`to_char(${schema.sales.createdAt}, 'YYYY-MM-DD')` })
      .from(schema.sales)
      .where(eq(schema.sales.returnAgainst, SALE_ID))

    const response = await accountsReceivable(reportRequest(returnRow.day))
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

    // The store credit of the customer is untouched: the part of the return
    // that took the receivable down is not money the customer may spend.
    const [customer] = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe('0.000')

    // The screen of the sale agrees with the report: nothing is owed on it.
    const saleResponse = await saleDetail(
      new NextRequest(`http://localhost/api/sales/${SALE_ID}`),
      { params: Promise.resolve({ id: SALE_ID }) },
    )
    expect(saleResponse.status).toBe(200)
    const saleBody = await saleResponse.json()
    // Station QA (shift prefill): the balance of the invoice is exact decimal
    // text for the currency of the company, so nothing is owed reads 0.000.
    expect(saleBody.balanceDue).toBe('0.000')
  })

  it('answers for the day of the report: the money that came later does not count', async () => {
    const response = await accountsReceivable(reportRequest(POINT_IN_TIME))
    expect(response.status).toBe(200)

    const body = await response.json()
    const row = body.data.find(
      (entry: { customerId: string | null }) => entry.customerId === CUSTOMER_ID,
    )
    const invoices = row.invoices.map((invoice: { invoiceNo: string }) => invoice.invoiceNo)

    // The invoice of 5.000 was returned on the 5th: on the 3rd it was still
    // owed in full.
    expect(invoices).toContain('INV-000018')
    expect(
      row.invoices.find((invoice: { invoiceNo: string }) => invoice.invoiceNo === 'INV-000018')
        .outstanding,
    ).toBe(5)

    // The invoice of 4.000 was paid on the 5th: on the 3rd it was still owed
    // in full.
    expect(invoices).toContain('INV-000019')
    expect(
      row.invoices.find((invoice: { invoiceNo: string }) => invoice.invoiceNo === 'INV-000019')
        .outstanding,
    ).toBe(4)

    // The invoice of 8.000 was returned after the 3rd: on the 3rd the
    // return had not happened yet, so it was still owed what was not paid.
    expect(invoices).toContain('INV-000017')
    expect(
      row.invoices.find((invoice: { invoiceNo: string }) => invoice.invoiceNo === 'INV-000017')
        .outstanding,
    ).toBe(5)
  })
})
