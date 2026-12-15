/** @jest-environment node */

/**
 * The money of a legacy sale, the end of a day, the list of the outstanding
 * invoices and the shift of a cash sale (fix round 2 of the heavy review).
 *
 * - R2-01: the money that a sale paid before the tenders existed lives on
 *   the header of the sale, and every collection rewrites that header. The
 *   share of the header that no payment row carries is written once, as a
 *   payment row of its own, so that the later reads never derive it again
 *   from a header that moved. A draft payment entry never touched the
 *   header, so it does not shrink the money of the header either.
 * - R2-02: a cash sale that names no shift is taken in the open shift of
 *   the cashier, so its cash lands in the drawer of that shift.
 * - R2-05: the reading of a day ends at the start of the next day, and the
 *   end is exclusive.
 * - The list of the outstanding invoices: the header of the sale is not the
 *   filter. A sale whose header says it is paid may still be owed.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) throw new Error('the PGlite test database is not ready yet')
  return testDb
}

/** The pool of the tests: one PGlite session, with the shape of a pg Pool. */
function mockPool() {
  const pool = pgliteAsPool(pglite)
  return {
    ...pool,
    query: async (
      q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
      v?: unknown[],
    ) => (await pool.connect()).query(q, v),
  }
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool(),
  getTenantPool: () => mockPool(),
  closeSharedPool: jest.fn(),
}))

// The database of the tests: the same instance for every reader of the
// routes, and the tenant context of the routes is the tenant of the test.
jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    },
  )
  const sessionOf = async (): Promise<unknown> => {
    const { authWithCompany } = jest.requireMock('@/lib/auth')
    return authWithCompany()
  }
  // The person of the company has the scope of the company, exactly as in
  // the product.
  const withScope = (session: unknown) => {
    const { setRequestScope, COMPANY_SCOPE } = jest.requireActual<
      typeof import('@/lib/branches/scope')
    >('@/lib/branches/scope')
    setRequestScope(session as object, COMPANY_SCOPE)
  }
  return {
    db: dbProxy,
    getDb: jest.fn(() => getTestDb()),
    withTenant: jest.fn(async (session: unknown, cb: (tx: unknown) => Promise<unknown>) => {
      withScope(session)
      return cb(getTestDb())
    }),
    withTenantTransaction: jest.fn(
      async (session: unknown, cb: (tx: unknown) => Promise<unknown>) => {
        withScope(session)
        return getTestDb().transaction((tx) => cb(tx) as never)
      },
    ),
    withAuthTenant: jest.fn(
      async (cb: (session: unknown, tx: unknown) => Promise<unknown>) => {
        const session = await sessionOf()
        if (!session) return null
        withScope(session)
        return cb(session, getTestDb())
      },
    ),
    withAuthTenantTransaction: jest.fn(
      async (cb: (session: unknown, tx: unknown) => Promise<unknown>) => {
        const session = await sessionOf()
        if (!session) return null
        withScope(session)
        return getTestDb().transaction((tx) => cb(session, tx) as never)
      },
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
    closeAllPools: jest.fn(),
    isUnauthorized: jest.fn(() => false),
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
  // Enabled collection posting must return a voucher to postIfEnabled.
  postPaymentToGL: jest.fn(async () => ['voucher-of-the-collection']),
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
import { postPaymentToGL } from '@/lib/accounting/auto-post'
import { closeAllPools, db } from '@/lib/db'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as addPayment } from '@/app/api/sales/[id]/payments/route'
import { GET as outstandingInvoices } from '@/app/api/accounting/payment-entries/outstanding-invoices/route'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import {
  computeShiftDrawerSummary,
  loadShiftDrawerEntry,
} from '@/lib/pos/shift-drawer-cash'
import { COMPANY_SCOPE } from '@/lib/branches/scope'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockPostPaymentToGL = postPaymentToGL as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const WAREHOUSE_ID = '77777777-7777-4777-8777-777777777777'
const ITEM_ID = '88888888-8888-4888-8888-888888888888'
const PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const SHIFT_ID = '55555555-5555-4555-8555-555555555555'
// The shift the collector opens: the cash of a collection needs a drawer
// (owner decision B of 2026-12-11).
const COLLECTOR_SHIFT_ID = '55555555-5555-4555-8555-555555555556'
const LEGACY_SALE_ID = '99999999-9999-4999-8999-999999999991'
const JE_SALE_ID = '99999999-9999-4999-8999-999999999992'
const DRAFT_PE_SALE_ID = '99999999-9999-4999-8999-999999999993'
const VOIDED_SALE_ID = '99999999-9999-4999-8999-999999999994'
const JE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const JE_ITEM_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const ACCOUNT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const DRAFT_ENTRY_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff'

/** The day the legacy sales of the tests were paid on. */
const SALE_DAY = '2026-12-01T09:00:00.000'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'round-two-store',
      tenantName: 'Round Two Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function paymentRequest(saleId: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${saleId}/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function saleRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** The money of the drawer of a shift, as the shift engine reads it. */
async function drawerCashOf(shiftId: string): Promise<string> {
  const entry = await loadShiftDrawerEntry(
    db as unknown as Parameters<typeof loadShiftDrawerEntry>[0],
    TENANT_ID,
    shiftId,
  )
  if (!entry) throw new Error('the shift of the test does not exist')
  const summary = await computeShiftDrawerSummary({
    db: db as unknown as Parameters<typeof computeShiftDrawerSummary>[0]['db'],
    tenantId: TENANT_ID,
    entry,
    currency: 'KWD',
  })
  return summary.expectedCash
}

/**
 * An open shift of the collector: the cash of a later collection needs
 * the drawer of the collector (owner decision B of 2026-12-11).
 */
async function openShift() {
  await db.insert(schema.posOpeningEntries).values({
    id: COLLECTOR_SHIFT_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    entryNumber: 'OPEN-000003',
    posProfileId: PROFILE_ID,
    userId: USER_ID,
    warehouseId: WAREHOUSE_ID,
    status: 'open',
    openingTime: new Date(SALE_DAY),
  })
}

describe('The money of a legacy sale and the end of a day (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    testDb = drizzle(mockPool() as never, { schema })

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Round Two Store',
      slug: 'round-two-store',
      email: 'roundtwo@example.com',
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
    await db.insert(schema.posProfiles).values({
      id: PROFILE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main POS',
      warehouseId: WAREHOUSE_ID,
    })
    await db.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: PROFILE_ID,
      userId: USER_ID,
    })
    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Round Two Customer',
      balance: '0.000',
    })
    await db.insert(schema.chartOfAccounts).values({
      id: ACCOUNT_ID,
      tenantId: TENANT_ID,
      name: 'Accounts Receivable',
      accountNumber: '1100',
      rootType: 'asset',
      accountType: 'receivable',
      currency: 'KWD',
      isActive: true,
    })
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Round Two Item',
      sku: 'RT2-1',
      sellingPrice: '10.000',
      costPrice: '2.000',
      trackStock: false,
      trackSerialNumbers: false,
    })
    await db.insert(schema.accountingSettings).values({
      tenantId: TENANT_ID,
      autoPostSales: true,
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

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.activityLogs)
    await db.delete(schema.documentCounters)
    await db.delete(schema.glEntries)
    await db.delete(schema.customerCreditTransactions)
    await db.delete(schema.paymentEntryReferences)
    await db.delete(schema.paymentEntries)
    await db.delete(schema.journalEntryItems)
    await db.delete(schema.journalEntries)
    await db.delete(schema.payments)
    await db.delete(schema.refunds)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.delete(schema.posOpeningBalances)
    await db.delete(schema.posOpeningEntries)
  })

  // ─── R2-01: the legacy money of a sale ─────────────────────────────────────

  it('writes the money of the header of a legacy sale as a row of its own (R2-01)', async () => {
    // The collector opens a shift: the cash of the collection needs a
    // drawer (owner decision B of 2026-12-11).
    await openShift()

    // A sale that was paid before the tenders existed: 4.000 on the header
    // of the sale, and no payment row at all.
    await db.insert(schema.sales).values({
      id: LEGACY_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Round Two Customer',
      invoiceNo: 'INV-LEGACY-1',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '4.000',
      paymentMethod: 'cash',
      status: 'partial',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DAY),
    })

    const res = await addPayment(
      paymentRequest(LEGACY_SALE_ID, { amount: 6, method: 'cash' }),
      { params: Promise.resolve({ id: LEGACY_SALE_ID }) },
    )
    expect(res.status).toBe(200)

    const rows = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, LEGACY_SALE_ID))
      .orderBy(schema.payments.createdAt)

    // Two rows: the legacy money of the header, and the collection.
    expect(rows).toHaveLength(2)
    const legacy = rows[0]
    expect(legacy.reference).toBe('LEGACY_HEADER')
    expect(legacy.amount).toBe('4.000')
    expect(legacy.appliedAmount).toBe('4.000')
    expect(legacy.method).toBe('cash')
    // The money was paid on the day of the sale, not on the day of the
    // collection.
    const [sale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, LEGACY_SALE_ID))
    expect(legacy.createdAt?.getTime()).toBe(sale.createdAt?.getTime())

    // The legacy row is not posted to the general ledger: that money was
    // posted when it was paid. Only the collection is posted.
    expect(mockPostPaymentToGL).toHaveBeenCalledTimes(1)

    // The reading of the sale never derives the money from the header again.
    const allocations = await readSalePaymentAllocations(
      // Station 1.9c.ii (R-B2): the mode is named: the money of every branch.
      { elevated: true },
      COMPANY_SCOPE,
      db,
      TENANT_ID,
      LEGACY_SALE_ID,
      'KWD',
    )
    expect(allocations.directPaid).toBe('10.000')
    expect(allocations.legacyHeaderPaid).toBe('0.000')
    const { outstanding } = saleOutstanding('10.000', allocations, 'KWD')
    expect(outstanding).toBe('0')
  })

  it('keeps the cash of the drawer of a shift: the legacy money is counted once (R2-01)', async () => {
    // The legacy sale happens in a shift of the cashier.
    await db.insert(schema.posOpeningEntries).values({
      id: SHIFT_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      entryNumber: 'OPEN-000001',
      posProfileId: PROFILE_ID,
      userId: USER_ID,
      warehouseId: WAREHOUSE_ID,
      status: 'open',
      openingTime: new Date(SALE_DAY),
    })
    await db.insert(schema.sales).values({
      id: LEGACY_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Round Two Customer',
      invoiceNo: 'INV-LEGACY-2',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '4.000',
      paymentMethod: 'cash',
      status: 'partial',
      isReturn: false,
      posOpeningEntryId: SHIFT_ID,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DAY),
    })

    // The drawer holds the 4.000 the customer paid before.
    expect(await drawerCashOf(SHIFT_ID)).toBe('4.000')

    const res = await addPayment(
      paymentRequest(LEGACY_SALE_ID, { amount: 6, method: 'cash' }),
      { params: Promise.resolve({ id: LEGACY_SALE_ID }) },
    )
    expect(res.status).toBe(200)

    // The drawer holds the 4.000 of the legacy sale and the 6.000 of the
    // collection: the legacy money is counted once, and the row that
    // carries it does not count it a second time. The sale carried no
    // payment row when the row was written, so the row (reference
    // LEGACY_HEADER) replaces exactly the money the engine was already
    // counting through the header of the sale.
    expect(await drawerCashOf(SHIFT_ID)).toBe('10.000')
  })

  it('keeps the money of the header when a collection follows a cancelled entry (R2-01)', async () => {
    // The collector opens a shift: the cash of the collection needs a
    // drawer (owner decision B of 2026-12-11).
    await openShift()

    // A sale of 10.000 that was paid 2.000 at the counter before the
    // tenders existed, and 3.000 with a journal entry that was cancelled
    // afterwards. The header of the sale still carries the 5.000.
    await db.insert(schema.sales).values({
      id: JE_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Round Two Customer',
      invoiceNo: 'INV-JE-1',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '5.000',
      paymentMethod: 'cash',
      status: 'partial',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DAY),
    })
    await db.insert(schema.journalEntries).values({
      id: JE_ID,
      tenantId: TENANT_ID,
      entryNumber: 'JE-1',
      postingDate: '2026-12-01',
      totalDebit: '3.000',
      totalCredit: '3.000',
      status: 'cancelled',
      cancelledAt: new Date('2026-12-02T09:00:00.000'),
      cancellationReason: 'The entry was wrong',
      createdBy: USER_ID,
    })
    await db.insert(schema.journalEntryItems).values({
      id: JE_ITEM_ID,
      tenantId: TENANT_ID,
      journalEntryId: JE_ID,
      accountId: ACCOUNT_ID,
      debit: '3.000',
      credit: '0.000',
    })
    await db.insert(schema.paymentEntryReferences).values({
      tenantId: TENANT_ID,
      sourceJeItemId: JE_ITEM_ID,
      referenceType: 'sale',
      referenceId: JE_SALE_ID,
      totalAmount: '3.000',
      outstandingAmount: '0.000',
      allocatedAmount: '3.000',
    })

    const res = await addPayment(
      paymentRequest(JE_SALE_ID, { amount: 1, method: 'cash' }),
      { params: Promise.resolve({ id: JE_SALE_ID }) },
    )
    expect(res.status).toBe(200)

    const allocations = await readSalePaymentAllocations(
      // Station 1.9c.ii (R-B2): the mode is named: the money of every branch.
      { elevated: true },
      COMPANY_SCOPE,
      db,
      TENANT_ID,
      JE_SALE_ID,
      'KWD',
    )
    // The 2.000 the customer paid before the tenders existed, and the 1.000
    // of this collection: the customer owes 7.000.
    expect(allocations.directPaid).toBe('3.000')
    const { outstanding } = saleOutstanding('10.000', allocations, 'KWD')
    expect(outstanding).toBe('7.000')
  })

  it('does not let a draft payment entry shrink the money of the header (R2-01)', async () => {
    // A sale of 10.000 with 4.000 on its header, and a payment entry that
    // is still a draft and allocates 3.000 to it. The draft never touched
    // the header of the sale, so the customer still owes 6.000.
    await db.insert(schema.sales).values({
      id: DRAFT_PE_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Round Two Customer',
      invoiceNo: 'INV-DRAFT-1',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '4.000',
      paymentMethod: 'cash',
      status: 'partial',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DAY),
    })
    await db.insert(schema.paymentEntries).values({
      id: DRAFT_ENTRY_ID,
      tenantId: TENANT_ID,
      entryNumber: 'PE-DRAFT-1',
      paymentType: 'receive',
      postingDate: '2026-12-01',
      paidAmount: '3.000',
      receivedAmount: '3.000',
      totalAllocatedAmount: '3.000',
      unallocatedAmount: '0.000',
      status: 'draft',
      createdBy: USER_ID,
    })
    await db.insert(schema.paymentEntryReferences).values({
      tenantId: TENANT_ID,
      paymentEntryId: DRAFT_ENTRY_ID,
      referenceType: 'sale',
      referenceId: DRAFT_PE_SALE_ID,
      totalAmount: '10.000',
      outstandingAmount: '6.000',
      allocatedAmount: '3.000',
    })

    const allocations = await readSalePaymentAllocations(
      // Station 1.9c.ii (R-B2): the mode is named: the money of every branch.
      { elevated: true },
      COMPANY_SCOPE,
      db,
      TENANT_ID,
      DRAFT_PE_SALE_ID,
      'KWD',
    )
    expect(allocations.legacyHeaderPaid).toBe('4.000')
    expect(allocations.peAllocated).toBe('0.000')

    const { outstanding } = saleOutstanding('10.000', allocations, 'KWD')
    expect(outstanding).toBe('6.000')
  })

  // ─── The list of the outstanding invoices ──────────────────────────────────

  it('keeps an invoice of the list whose header says it is paid (section 6, item 2)', async () => {
    // The header of the sale says 10.000, but the receipt of the customer
    // was voided: the customer owes the 10.000 all the same.
    await db.insert(schema.sales).values({
      id: VOIDED_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Round Two Customer',
      invoiceNo: 'INV-VOIDED-1',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '10.000',
      paymentMethod: 'cash',
      status: 'completed',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DAY),
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: VOIDED_SALE_ID,
      branchId: BRANCH_ID,
      amount: '10.000',
      appliedAmount: '10.000',
      method: 'cash',
      voidedAt: new Date('2026-12-02T09:00:00.000'),
      createdAt: new Date(SALE_DAY),
    })

    const res = await outstandingInvoices(
      new NextRequest(
        'http://localhost/api/accounting/payment-entries/outstanding-invoices?partyType=customer&partyId=' +
          CUSTOMER_ID,
      ),
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    const invoice = body.find(
      (entry: { referenceId: string }) => entry.referenceId === VOIDED_SALE_ID,
    )
    expect(invoice).toBeDefined()
    expect(invoice.outstandingAmount).toBe(10)
  })

  // ─── R2-02: the shift of a cash sale ───────────────────────────────────────

  it('takes a cash sale in the open shift of the cashier (R2-02)', async () => {
    await db.insert(schema.posOpeningEntries).values({
      id: SHIFT_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      entryNumber: 'OPEN-000002',
      posProfileId: PROFILE_ID,
      userId: USER_ID,
      warehouseId: WAREHOUSE_ID,
      status: 'open',
      openingTime: new Date(SALE_DAY),
    })

    // The request names no shift: the sale is taken in the open shift of
    // the cashier, so its cash lands in the drawer of that shift.
    const res = await createSale(
      saleRequest({
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          {
            itemId: ITEM_ID,
            name: 'Round Two Item',
            quantity: 1,
            unitPrice: 10,
          },
        ],
        subtotal: 10,
        discount: 0,
        tax: 0,
        total: 10,
        payments: [{ method: 'cash', amount: 10 }],
      }),
    )
    expect(res.status).toBe(200)

    const [sale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.tenantId, TENANT_ID))
    expect(sale.posOpeningEntryId).toBe(SHIFT_ID)

    // The cash of the sale is in the drawer of the shift.
    expect(await drawerCashOf(SHIFT_ID)).toBe('10.000')
  })
})
