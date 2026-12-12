/** @jest-environment node */

/**
 * The money of a sale, the shift of a cash sale and the receivables of the
 * company (fix round 3 of the heavy review).
 *
 * - P1-NEW-1: the shift is locked ONCE and with an update lock. A search
 *   that takes a share lock and a later lock that upgrades it deadlocks two
 *   writers of the same shift.
 * - P2-1 and R2-02: the sale is saved with the shift that the check of the
 *   cash found, even when the first search did not see it.
 * - P1-NEW-2: one representation of the time between the SQL and the code:
 *   the wall clock of the database. The legacy row copies the moment of the
 *   sale exactly, and the report shows the day the database holds.
 * - P1-NEW-3: the free balance of a payment entry starts at the paid amount
 *   (paid - allocated - deductions), the way the entry was created.
 * - P1-NEW-4: the allocations of the payment entries are aggregated in the
 *   database: a list of every entry in one IN breaks the limit of the
 *   parameters of PostgreSQL.
 * - R2-01: the share of the header that no row carries is pinned as a row of
 *   its own, whether the sale already carries rows or not.
 *
 * The tests of the wall clock run under the time zone of Kuwait, so the
 * server of the tests and the server of the company are never assumed to
 * share one.
 */

process.env.TZ = 'Asia/Kuwait'

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq, sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

/** The queries the routes ran, with the parameters they carried. */
interface RecordedQuery {
  text: string
  values: unknown[]
}
const recordedQueries: RecordedQuery[] = []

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
    ) => {
      const text = typeof q === 'string' ? q : q.text
      const values = v ?? (typeof q === 'object' ? q.values : undefined) ?? []
      recordedQueries.push({ text, values: values as unknown[] })
      return (await pool.connect()).query(q, v)
    },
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
        const { authWithCompany } = jest.requireMock('@/lib/auth')
        const session = await authWithCompany()
        if (!session) return null
        withScope(session)
        return cb(session, getTestDb())
      },
    ),
    withAuthTenantTransaction: jest.fn(
      async (cb: (session: unknown, tx: unknown) => Promise<unknown>) => {
        const { authWithCompany } = jest.requireMock('@/lib/auth')
        const session = await authWithCompany()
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

// The search of the shift of the cashier: the test may hide the shift from
// it, to write a sale that happens between the search and the check of the
// cash (fix round 3, P2-1).
jest.mock('@/lib/branches/operations', () => {
  const actual = jest.requireActual('@/lib/branches/operations')
  return {
    ...actual,
    findOpenShiftOfCashier: jest.fn(actual.findOpenShiftOfCashier),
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
import { findOpenShiftOfCashier } from '@/lib/branches/operations'
import { closeAllPools, db } from '@/lib/db'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as addPayment } from '@/app/api/sales/[id]/payments/route'
import { GET as accountsReceivable } from '@/app/api/accounting/reports/accounts-receivable/route'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { COMPANY_SCOPE } from '@/lib/branches/scope'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockFindOpenShiftOfCashier = findOpenShiftOfCashier as jest.Mock

const TENANT_ID = '21111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b2000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const CUSTOMER_ID = '26666666-6666-4666-8666-666666666666'
const WAREHOUSE_ID = '27777777-7777-4777-8777-777777777777'
const ITEM_ID = '28888888-8888-4888-8888-888888888888'
const PROFILE_ID = '24444444-4444-4444-8444-444444444444'
const SHIFT_ID = '25555555-5555-4555-8555-555555555555'
/** The sale that was paid before the tenders existed and that carries rows. */
const LEGACY_SALE_ID = '29999999-9999-4999-8999-999999999991'
/** The invoice whose moment of the day is in the first minutes of a day. */
const WALL_CLOCK_SALE_ID = '29999999-9999-4999-8999-999999999992'
/** The invoice that the payment entry settles. */
const AR_SALE_ID = '29999999-9999-4999-8999-999999999993'
const JE_ID = '2ccccccc-cccc-4ccc-8ccc-cccccccccccc'
const JE_ITEM_ID = '2ddddddd-dddd-4ddd-8ddd-dddddddddddd'
const ACCOUNT_ID = '2aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const AR_ENTRY_ID = '2eeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const AR_REFERENCE_ID = '2fffffff-ffff-4fff-8fff-ffffffffffff'

/** The day the sales of the tests were paid on. */
const SALE_DAY = '2026-12-01T09:00:00.000Z'
/** The day of the report of the receivables. */
const REPORT_DAY = '2026-12-02'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'round-three-store',
      tenantName: 'Round Three Store',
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
  return { body, row }
}

/** The wall clock of the moment of a payment, as the database holds it. */
async function paymentWallClock(paymentId: string): Promise<string> {
  const rows = await db.execute(
    sql`select to_char(created_at, 'YYYY-MM-DD HH24:MI:SS.US') as wall from payments where id = ${paymentId}`,
  )
  return (rows.rows as Array<{ wall: string }>)[0]?.wall ?? ''
}

/** The wall clock of the moment of a sale, as the database holds it. */
async function saleWallClock(saleId: string): Promise<string> {
  const rows = await db.execute(
    sql`select to_char(created_at, 'YYYY-MM-DD HH24:MI:SS.US') as wall from sales where id = ${saleId}`,
  )
  return (rows.rows as Array<{ wall: string }>)[0]?.wall ?? ''
}

/** A cash sale that names no shift. */
function cashSaleRequest(overrides: Record<string, unknown> = {}) {
  return saleRequest({
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Round Three Item',
        quantity: 1,
        unitPrice: 10,
      },
    ],
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    payments: [{ method: 'cash', amount: 10 }],
    ...overrides,
  })
}

/** An open shift of the cashier. */
async function openShift() {
  await db.insert(schema.posOpeningEntries).values({
    id: SHIFT_ID,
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

describe('The money of a sale and the receivables of the company (fix round 3, PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    testDb = drizzle(mockPool() as never, { schema })

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Round Three Store',
      slug: 'round-three-store',
      email: 'roundthree@example.com',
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
      name: 'Round Three Customer',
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
      name: 'Round Three Item',
      sku: 'RT3-1',
      sellingPrice: '10.000',
      costPrice: '2.000',
      trackStock: false,
      trackSerialNumbers: false,
    })
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    recordedQueries.length = 0
    mockAuthWithCompany.mockResolvedValue(buildSession())
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)
    mockFindOpenShiftOfCashier.mockImplementation(
      jest.requireActual('@/lib/branches/operations').findOpenShiftOfCashier,
    )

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

    // The queries of the test itself are not part of the reading of the
    // routes.
    recordedQueries.length = 0
  })

  // ─── P1-NEW-1: the lock of the shift ───────────────────────────────────────

  it('locks the shift of the cashier once and with an update lock (P1-NEW-1)', async () => {
    await openShift()

    const res = await createSale(cashSaleRequest())
    expect(res.status).toBe(200)

    const shiftQueries = recordedQueries.filter(
      (query) =>
        query.text.toLowerCase().startsWith('select') &&
        query.text.includes('pos_opening_entries'),
    )
    expect(shiftQueries.length).toBeGreaterThan(0)

    // The FIRST lock of the row of the shift is an update lock. A share
    // lock that is upgraded later deadlocks two writers of the same shift:
    // both hold the share lock and both wait for the other one.
    expect(shiftQueries[0].text.toUpperCase()).toContain('FOR UPDATE')
  })

  // ─── P2-1 and R2-02: the shift of the sale ────────────────────────────────

  it('saves the sale with the shift that the check of the cash found (P2-1, R2-02)', async () => {
    await openShift()

    // The first search of the shift does not see it: the shift was opened
    // between the search and the check of the cash.
    mockFindOpenShiftOfCashier.mockResolvedValueOnce(null)

    const res = await createSale(cashSaleRequest())
    expect(res.status).toBe(200)

    const [sale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.tenantId, TENANT_ID))
    // The sale carries the id of the shift that the check found, so its
    // cash lands in the drawer of that shift.
    expect(sale.posOpeningEntryId).toBe(SHIFT_ID)
  })

  it('refuses a late shift on another register and warehouse in the same branch', async () => {
    const otherWarehouseId = '33333333-3333-4333-8333-333333333334'
    const otherProfileId = '44444444-4444-4444-8444-444444444445'
    await db.insert(schema.warehouses).values({
      id: otherWarehouseId, tenantId: TENANT_ID, branchId: BRANCH_ID,
      name: 'Other Warehouse', code: 'OTHER',
    })
    await db.insert(schema.posProfiles).values({
      id: otherProfileId, tenantId: TENANT_ID, branchId: BRANCH_ID,
      name: 'Other Register', warehouseId: otherWarehouseId,
    })
    await db.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID, posProfileId: otherProfileId, userId: USER_ID,
    })
    await openShift()
    await db.update(schema.posOpeningEntries)
      .set({ posProfileId: otherProfileId, warehouseId: otherWarehouseId })
      .where(eq(schema.posOpeningEntries.id, SHIFT_ID))
    mockFindOpenShiftOfCashier.mockResolvedValueOnce(null)

    const response = await createSale(cashSaleRequest())
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'OPEN_SHIFT_REQUIRED' })
    expect(await db.select().from(schema.sales)).toHaveLength(0)
    expect(await db.select().from(schema.payments)).toHaveLength(0)
    expect(await db.select().from(schema.glEntries)).toHaveLength(0)
  })

  it('locks a matching late shift before locking the held cart', async () => {
    await openShift()
    const expiresAt = new Date(Date.now() + 60_000)
    const [hold] = await db.insert(schema.heldSales).values({
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      holdNumber: 'HOLD-LATE',
      heldBy: USER_ID,
      cartItems: [],
      expiresAt,
    }).returning()
    mockFindOpenShiftOfCashier.mockResolvedValueOnce(null)
    recordedQueries.length = 0

    const response = await createSale(cashSaleRequest({
      heldSaleId: hold.id,
      heldSaleRevision: hold.expiresAt.toISOString(),
    }))
    expect(response.status).toBe(200)
    const shiftLock = recordedQueries.findIndex(({ text }) => /from "pos_opening_entries".*for share/i.test(text))
    const holdLock = recordedQueries.findIndex(({ text }) => /from "held_sales".*for update/i.test(text))
    expect(shiftLock).toBeGreaterThanOrEqual(0)
    expect(holdLock).toBeGreaterThan(shiftLock)
  })

  // ─── R2-01: the money of the header of a sale that carries rows ──────────

  it('pins the money of the header of a sale that already carries rows (R2-01)', async () => {
    // A sale of 10.000 that was paid 4.000 at the counter (a receipt that
    // exists) and 3.000 with a journal entry that was cancelled afterwards.
    // The header of the sale still carries the 10.000.
    await db.insert(schema.sales).values({
      id: LEGACY_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Round Three Customer',
      invoiceNo: 'INV-R3-LEGACY-1',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '10.000',
      paymentMethod: 'cash',
      status: 'partial',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DAY),
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: LEGACY_SALE_ID,
      branchId: BRANCH_ID,
      amount: '4.000',
      appliedAmount: '4.000',
      method: 'cash',
      createdAt: new Date(SALE_DAY),
    })
    await db.insert(schema.journalEntries).values({
      id: JE_ID,
      tenantId: TENANT_ID,
      entryNumber: 'JE-R3-1',
      postingDate: '2026-12-01',
      totalDebit: '3.000',
      totalCredit: '3.000',
      status: 'cancelled',
      cancelledAt: new Date('2026-12-02T09:00:00.000Z'),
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
      referenceId: LEGACY_SALE_ID,
      totalAmount: '3.000',
      outstandingAmount: '0.000',
      allocatedAmount: '3.000',
      createdAt: new Date(SALE_DAY),
    })

    // Before the collection: the 4.000 of the receipt and the 3.000 that
    // the header carries and no row carries, so the customer owes 3.000.
    const before = await readSalePaymentAllocations(
      // Station 1.9c.ii (R-B2): the mode is named: the money of every branch.
      { elevated: true },
      COMPANY_SCOPE,
      db,
      TENANT_ID,
      LEGACY_SALE_ID,
      'KWD',
    )
    expect(before.legacyHeaderPaid).toBe('3.000')
    expect(saleOutstanding('10.000', before, 'KWD').outstanding).toBe('3.000')

    // Owner decision B (2026-12-11): the collector of a cash collection
    // needs an open shift of his own: the cash of the collection counts in
    // the drawer of the collector, not in the drawer of the shift of the
    // invoice.
    await openShift()

    const res = await addPayment(
      paymentRequest(LEGACY_SALE_ID, { amount: 3, method: 'cash' }),
      { params: Promise.resolve({ id: LEGACY_SALE_ID }) },
    )
    expect(res.status).toBe(200)

    // The historical part of the header is pinned as a row of its own, even
    // though the sale already carried rows.
    const rows = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, LEGACY_SALE_ID))
    // The sale already carried a payment row, so the row that pins the
    // money of the header is written with the reference of the prior rows
    // (fix round 4, P1-A): it settles the invoice like any other row and
    // stays out of the cash of the drawer of a shift.
    const legacy = rows.find((row) => row.reference === 'LEGACY_HEADER_PRIOR_ROWS')
    expect(legacy).toBeDefined()
    expect(legacy?.amount).toBe('3.000')

    // The customer does not pay the same money twice: the collection of
    // 3.000 settles the invoice.
    const after = await readSalePaymentAllocations(
      // Station 1.9c.ii (R-B2): the mode is named: the money of every branch.
      { elevated: true },
      COMPANY_SCOPE,
      db,
      TENANT_ID,
      LEGACY_SALE_ID,
      'KWD',
    )
    expect(saleOutstanding('10.000', after, 'KWD').outstanding).toBe('0')
  })

  // ─── P1-NEW-2: one representation of the time ─────────────────────────────

  it('copies the moment of the sale into the legacy row (P1-NEW-2)', async () => {
    // A sale that was paid before the tenders existed: 4.000 on the header
    // of the sale, and no payment row at all.
    await db.insert(schema.sales).values({
      id: LEGACY_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Round Three Customer',
      invoiceNo: 'INV-R3-LEGACY-2',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '4.000',
      paymentMethod: 'cash',
      status: 'partial',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DAY),
    })

    // Owner decision B (2026-12-11): the collector of a cash collection
    // needs an open shift of his own.
    await openShift()

    const res = await addPayment(
      paymentRequest(LEGACY_SALE_ID, { amount: 6, method: 'cash' }),
      { params: Promise.resolve({ id: LEGACY_SALE_ID }) },
    )
    expect(res.status).toBe(200)

    const rows = await db
      .select()
      .from(schema.payments)
      .where(
        and(
          eq(schema.payments.saleId, LEGACY_SALE_ID),
          eq(schema.payments.reference, 'LEGACY_HEADER'),
        ),
      )
    expect(rows).toHaveLength(1)

    // The row carries the very same wall clock as the sale it belongs to:
    // no offset of the time zone of the server moves it.
    expect(await paymentWallClock(rows[0].id)).toBe(
      await saleWallClock(LEGACY_SALE_ID),
    )
  })

  it('shows the day of the invoice as the day the database holds (P1-NEW-2)', async () => {
    // An invoice of 3.000 that was created at 00:30 of the day of the
    // report: the day of the invoice is the day of the report and not the
    // day before.
    await db.insert(schema.sales).values({
      id: WALL_CLOCK_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Round Three Customer',
      invoiceNo: 'INV-R3-WALL-1',
      subtotal: '3.000',
      total: '3.000',
      paidAmount: '0.000',
      status: 'pending',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date('2026-12-02T00:30:00.000Z'),
    })

    const { row } = await reportFor(REPORT_DAY)
    expect(row).toBeDefined()
    const invoice = row.invoices.find(
      (entry: { id: string }) => entry.id === WALL_CLOCK_SALE_ID,
    )
    expect(invoice).toBeDefined()
    expect(invoice.date).toBe('2026-12-02')
  })

  // ─── P1-NEW-3: the free balance of a payment entry ────────────────────────

  it('reads the free balance of a payment entry from the paid amount (P1-NEW-3)', async () => {
    // An entry of 10.000 that received 8.000 in the bank, allocated 5.000
    // to an invoice and deducted 1.000: 4.000 of it are free, the way the
    // entry was created (paid - allocated - deductions).
    await db.insert(schema.sales).values({
      id: AR_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Round Three Customer',
      invoiceNo: 'INV-R3-AR-1',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '0.000',
      status: 'pending',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DAY),
    })
    await db.insert(schema.paymentEntries).values({
      id: AR_ENTRY_ID,
      tenantId: TENANT_ID,
      entryNumber: 'PE-R3-1',
      paymentType: 'receive',
      postingDate: '2026-12-01',
      partyType: 'customer',
      partyId: CUSTOMER_ID,
      partyName: 'Round Three Customer',
      paidAmount: '10.000',
      receivedAmount: '8.000',
      totalAllocatedAmount: '5.000',
      unallocatedAmount: '5.000',
      writeOffAmount: '1.000',
      status: 'submitted',
      submittedAt: new Date(SALE_DAY),
      submittedBy: USER_ID,
      createdBy: USER_ID,
    })
    await db.insert(schema.paymentEntryReferences).values({
      id: AR_REFERENCE_ID,
      tenantId: TENANT_ID,
      paymentEntryId: AR_ENTRY_ID,
      referenceType: 'sale',
      referenceId: AR_SALE_ID,
      totalAmount: '10.000',
      outstandingAmount: '5.000',
      allocatedAmount: '5.000',
      createdAt: new Date(SALE_DAY),
    })

    const { row } = await reportFor(REPORT_DAY)
    expect(row).toBeDefined()
    const entry = row.payments.find((payment: { id: string }) => payment.id === AR_ENTRY_ID)
    expect(entry).toBeDefined()
    expect(entry.totalAmount).toBe(10)
    expect(entry.allocatedAmount).toBe(5)
    // 10.000 paid - 5.000 allocated - 1.000 deducted = 4.000 free.
    expect(entry.unallocated).toBe(4)
  })

  // ─── P1-NEW-4: the parameters of the report ───────────────────────────────

  it('does not carry one parameter per payment entry (P1-NEW-4)', async () => {
    // Forty entries of the customer: the report must not carry their ids
    // as the parameters of one query, or the company breaks the limit of
    // the parameters of PostgreSQL and the report fails as a whole.
    for (let index = 0; index < 40; index += 1) {
      await db.insert(schema.paymentEntries).values({
        tenantId: TENANT_ID,
        entryNumber: `PE-R3-FILL-${index}`,
        paymentType: 'receive',
        postingDate: '2026-12-01',
        partyType: 'customer',
        partyId: CUSTOMER_ID,
        partyName: 'Round Three Customer',
        paidAmount: '1.000',
        receivedAmount: '1.000',
        totalAllocatedAmount: '0.000',
        unallocatedAmount: '1.000',
        status: 'submitted',
        submittedAt: new Date(SALE_DAY),
        submittedBy: USER_ID,
        createdBy: USER_ID,
      })
    }

    recordedQueries.length = 0
    const response = await accountsReceivable(reportRequest(REPORT_DAY))
    expect(response.status).toBe(200)

    const widest = recordedQueries.reduce(
      (widest, query) => Math.max(widest, query.values.length),
      0,
    )
    // The parameters of a query do not grow with the number of the entries.
    expect(widest).toBeLessThanOrEqual(10)
  })
})
