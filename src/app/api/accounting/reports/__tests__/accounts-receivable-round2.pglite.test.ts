/** @jest-environment node */

/**
 * The receivables of the company on the day they are asked about (fix round 2).
 *
 * Two limits of the report are pinned here:
 *
 * - R2-05: the end of a day is a border and not a moment. The money of the
 *   last fraction of a second of the day of the report belongs to that day,
 *   and the money of the first moment of the next day does not.
 * - P1-4: an allocation is counted by the moment it was made, and not by the
 *   day the entry was posted. The money of an entry of the first that was
 *   reconciled with an invoice on the fifth reached that invoice on the
 *   fifth.
 *
 * The company of this test has one customer and three invoices, so the
 * numbers of the report are read without the noise of the other fixtures.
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

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '12111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b1000000-0000-4000-8000-000000000001'
const USER_ID = '23222222-2222-4222-8222-222222222222'
const CUSTOMER_ID = '67666666-6666-4666-8666-666666666666'
const WAREHOUSE_ID = '78777777-7777-4777-8777-777777777777'
const ITEM_ID = '89888888-8888-4888-8888-888888888888'
const SALE_DATE = '2026-12-01T09:00:00.000Z'
const REPORT_DATE = '2026-12-10'
const EARLIER_DATE = '2026-12-03'
// The invoice that was paid in the last fraction of a second of the day of
// the report.
const EDGE_PAID_SALE_ID = '99111111-1111-4111-8111-111111111111'
// The invoice that was paid at the first moment of the next day.
const EDGE_NEXT_DAY_SALE_ID = '99222222-2222-4222-8222-222222222222'
// The invoice whose money sits in a payment entry that was reconciled with
// it after the day of the report.
const ALLOCATION_SALE_ID = '99333333-3333-4333-8333-333333333333'
const ALLOCATION_PE_ID = '99444444-4444-4444-8444-444444444444'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'edge-store',
      tenantName: 'Edge Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function reportRequest(asOfDate: string): NextRequest {
  return new NextRequest(
    `http://localhost/api/accounting/reports/accounts-receivable?asOfDate=${asOfDate}`,
  )
}

/** The row of the customer of the report, with its invoices and its money. */
async function reportFor(asOfDate: string) {
  const response = await accountsReceivable(reportRequest(asOfDate))
  expect(response.status).toBe(200)
  const body = await response.json()
  const row = body.data.find(
    (entry: { customerId: string | null }) => entry.customerId === CUSTOMER_ID,
  )
  expect(row).toBeDefined()
  return row
}

describe('The receivables of the company on the day of the report (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Edge Store',
      slug: 'edge-store',
      email: 'edge@example.com',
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
      name: 'Edge Customer',
      balance: '0.000',
    })
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Edge Item',
      sku: 'EDGE-1',
      sellingPrice: '10.000',
      costPrice: '5.000',
      trackStock: false,
    })

    // The invoice of 6.000, paid at 23:59:59.500 of the day of the report.
    await db.insert(schema.sales).values({
      id: EDGE_PAID_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Edge Customer',
      invoiceNo: 'INV-EDGE-1',
      subtotal: '6.000',
      total: '6.000',
      paidAmount: '6.000',
      paymentMethod: 'cash',
      status: 'completed',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DATE),
    })
    await db.insert(schema.saleItems).values({
      tenantId: TENANT_ID,
      saleId: EDGE_PAID_SALE_ID,
      itemId: ITEM_ID,
      itemName: 'Edge Item',
      quantity: '1.000',
      unitPrice: '6.000',
      discount: '0.000',
      taxAmount: '0.000',
      taxRate: '0',
      total: '6.000',
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: EDGE_PAID_SALE_ID,
      branchId: BRANCH_ID,
      amount: '6.000',
      appliedAmount: '6.000',
      method: 'cash',
      createdAt: new Date('2026-12-10T23:59:59.500Z'),
    })

    // The invoice of 7.000, paid at 00:00:00.000 of the day after the day
    // of the report.
    await db.insert(schema.sales).values({
      id: EDGE_NEXT_DAY_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Edge Customer',
      invoiceNo: 'INV-EDGE-2',
      subtotal: '7.000',
      total: '7.000',
      paidAmount: '7.000',
      paymentMethod: 'cash',
      status: 'completed',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DATE),
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: EDGE_NEXT_DAY_SALE_ID,
      branchId: BRANCH_ID,
      amount: '7.000',
      appliedAmount: '7.000',
      method: 'cash',
      createdAt: new Date('2026-12-11T00:00:00.000Z'),
    })

    // The invoice of 10.000 whose money sits in a payment entry of the first
    // of the month. The entry was reconciled with the invoice on the fifth.
    await db.insert(schema.sales).values({
      id: ALLOCATION_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Edge Customer',
      invoiceNo: 'INV-EDGE-3',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '0.000',
      status: 'pending',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DATE),
    })
    await db.insert(schema.paymentEntries).values({
      id: ALLOCATION_PE_ID,
      tenantId: TENANT_ID,
      entryNumber: 'PE-EDGE-1',
      paymentType: 'receive',
      postingDate: '2026-12-01',
      partyType: 'customer',
      partyId: CUSTOMER_ID,
      partyName: 'Edge Customer',
      // The paid amount is the base of the free balance of the entry (fix
      // round 3, P1-NEW-3), the way the entry is created: paid - allocated
      // - deductions.
      paidAmount: '10.000',
      receivedAmount: '10.000',
      totalAllocatedAmount: '10.000',
      // The column carries the money of today: the entry is fully allocated
      // now, and the report of an older day reads the allocations of that day
      // instead of this column.
      unallocatedAmount: '0.000',
      status: 'submitted',
      submittedAt: new Date('2026-12-01T09:00:00.000Z'),
      submittedBy: USER_ID,
      createdBy: USER_ID,
      createdAt: new Date('2026-12-01T09:00:00.000Z'),
    })
    await db.insert(schema.paymentEntryReferences).values({
      id: '99555555-5555-4555-8555-555555555555',
      tenantId: TENANT_ID,
      paymentEntryId: ALLOCATION_PE_ID,
      referenceType: 'sale',
      referenceId: ALLOCATION_SALE_ID,
      referenceNumber: 'INV-EDGE-3',
      totalAmount: '10.000',
      outstandingAmount: '0.000',
      allocatedAmount: '10.000',
      // The reconciliation happened on the fifth: the money of the entry
      // reached the invoice on that day.
      createdAt: new Date('2026-12-05T09:00:00.000Z'),
    })
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)
  })

  it('counts the money of the last second of the day and not the money of the next day (fix round 2, R2-05)', async () => {
    const row = await reportFor(REPORT_DATE)
    const invoices = row.invoices.map((invoice: { invoiceNo: string }) => invoice.invoiceNo)

    // The payment of 23:59:59.500 belongs to the day of the report: the
    // invoice of 6.000 is settled on it and nothing is owed on it.
    expect(invoices).not.toContain('INV-EDGE-1')

    // The payment of 00:00:00.000 of the next day belongs to the next day:
    // the invoice of 7.000 is still owed on the day of the report.
    expect(invoices).toContain('INV-EDGE-2')
    expect(
      row.invoices.find((invoice: { invoiceNo: string }) => invoice.invoiceNo === 'INV-EDGE-2')
        .outstanding,
    ).toBe(7)
  })

  it('counts an allocation of a payment entry by the day it was made (fix round 2, P1-4)', async () => {
    // The report of the third: the payment entry of the first was reconciled
    // with the invoice on the fifth, so on the third the money of the entry
    // had not reached the invoice yet.
    const early = await reportFor(EARLIER_DATE)
    const earlyInvoices = early.invoices.map((invoice: { invoiceNo: string }) => invoice.invoiceNo)

    // The invoice of 10.000 is still owed in full on the third.
    expect(earlyInvoices).toContain('INV-EDGE-3')
    expect(
      early.invoices.find((invoice: { invoiceNo: string }) => invoice.invoiceNo === 'INV-EDGE-3')
        .outstanding,
    ).toBe(10)

    // The money of the entry was still free on the third, so the report
    // shows it as a credit of the customer and not as a settled invoice.
    const earlyEntry = early.payments.find(
      (payment: { id: string }) => payment.id === ALLOCATION_PE_ID,
    )
    expect(earlyEntry).toBeDefined()
    expect(earlyEntry.allocatedAmount).toBe(0)
    expect(earlyEntry.unallocated).toBe(10)

    // The report of the tenth: the reconciliation of the fifth is part of
    // that day, so the invoice is settled and the entry has nothing free.
    const late = await reportFor(REPORT_DATE)
    const lateInvoices = late.invoices.map((invoice: { invoiceNo: string }) => invoice.invoiceNo)
    expect(lateInvoices).not.toContain('INV-EDGE-3')

    const lateEntry = late.payments.find(
      (payment: { id: string }) => payment.id === ALLOCATION_PE_ID,
    )
    expect(lateEntry).toBeUndefined()
  })
})
