/** @jest-environment node */

/**
 * The money of the drawer of a shift and the day of a reading of a sale
 * (fix round 4 of the heavy review).
 *
 * - P1-A: the row that pins the money a sale carried on its header before the
 *   tenders existed is money of the drawer only when the sale carried no
 *   payment row when the row was written (reference `LEGACY_HEADER`): the
 *   row then replaces exactly the money the engine of the shift was already
 *   counting through the header of the sale. When the sale already carried
 *   rows (reference `LEGACY_HEADER_PRIOR_ROWS`), the engine never counted
 *   that money, so the row is not money of the shift: the expected cash of
 *   the drawer, the totals per method and the cash a refund has to fit leave
 *   it out. Both references still settle the invoice.
 * - P1-B: one representation of the time inside the reading of a sale. The
 *   payment rows, the header of the sale and the allocations of the payment
 *   entries and of the journal entries are compared as the wall clock the
 *   database holds, so a payment row and an allocation that were made at the
 *   same instant land on the same day of a report.
 *
 * The tests run under the time zone of Kuwait, and the pool of the tests hands
 * the timestamp columns back the way the driver of production does: as the
 * text the column holds. The ORM then builds the Date of that text with an
 * offset of zero, so a Date that is read from a column carries the wall clock
 * of the column in its UTC getters. A pool that parsed the column into a Date
 * of the time zone of the server would hide the bug this file pins.
 */

process.env.TZ = 'Asia/Kuwait'

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

/** The OID of `timestamp without time zone`, the type of every moment here. */
const TIMESTAMP_OID = 1114

function getTestDb() {
  if (!testDb) throw new Error('the PGlite test database is not ready yet')
  return testDb
}

/** The wall clock of a column, as the text the database holds it by. */
function columnText(value: unknown): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return value
  const date = value as Date
  if (typeof date.getFullYear !== 'function') return value
  const pad = (n: number, width = 2) => String(n).padStart(width, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.` +
    pad(date.getMilliseconds(), 3)
  )
}

/**
 * The result of a query, with every `timestamp` column handed back as the
 * text the column holds: the way the driver of production hands it back under
 * the type parser of the ORM.
 */
function withDriverText(result: {
  rows: unknown[]
  fields?: Array<{ name?: string; dataTypeID?: number }>
}) {
  const fields = result.fields ?? []
  const indexes = fields
    .map((field, index) => (field?.dataTypeID === TIMESTAMP_OID ? index : -1))
    .filter((index) => index >= 0)
  if (indexes.length === 0) return result

  return {
    ...result,
    rows: result.rows.map((row) => {
      if (Array.isArray(row)) {
        const copy = [...row]
        for (const index of indexes) copy[index] = columnText(copy[index])
        return copy
      }
      const copy = { ...(row as Record<string, unknown>) }
      for (const index of indexes) {
        const name = fields[index]?.name
        if (name && name in copy) copy[name] = columnText(copy[name])
      }
      return copy
    }),
  }
}

/** The pool of the tests: one PGlite session, with the shape of a pg Pool. */
function mockPool() {
  const pool = pgliteAsPool(pglite)
  const run = async (q: unknown, v?: unknown[]) => {
    const client = await pool.connect()
    return withDriverText(
      (await client.query(q as never, v as never)) as {
        rows: unknown[]
        fields?: Array<{ name?: string; dataTypeID?: number }>
      },
    )
  }
  return {
    ...pool,
    query: run,
    connect: async () => {
      const client = await pool.connect()
      return {
        ...client,
        query: async (q: unknown, v?: unknown[]) => {
          const result = (await client.query(q as never, v as never)) as {
            rows: unknown[]
            fields?: Array<{ name?: string; dataTypeID?: number }>
          }
          return withDriverText(result)
        },
      }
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
import { POST as addPayment } from '@/app/api/sales/[id]/payments/route'
import { GET as accountsReceivable } from '@/app/api/accounting/reports/accounts-receivable/route'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { addMoney, roundMoney } from '@/lib/money'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '31111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b3000000-0000-4000-8000-000000000001'
const USER_ID = '32222222-2222-4222-8222-222222222222'
const CUSTOMER_ID = '36666666-6666-4666-8666-666666666666'
const WAREHOUSE_ID = '37777777-7777-4777-8777-777777777777'
const PROFILE_ID = '34444444-4444-4444-8444-444444444444'
const SHIFT_ID = '35555555-5555-4555-8555-555555555555'
/** The sale that carries rows and whose header still carries money. */
const ROWS_SALE_ID = '39999999-9999-4999-8999-999999999991'
/** The sale that was paid before the tenders existed and carries no row. */
const HEADER_SALE_ID = '39999999-9999-4999-8999-999999999992'
/** The invoice of the day of the report. */
const DAY_SALE_ID = '39999999-9999-4999-8999-999999999993'
const JE_ID = '3ccccccc-cccc-4ccc-8ccc-cccccccccccc'
const JE_ITEM_ID = '3ddddddd-dddd-4ddd-8ddd-dddddddddddd'
const ACCOUNT_ID = '3aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PE_ID = '3eeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'

/** The day the sales of the drawer were paid on. */
const SALE_DAY = '2026-12-01T09:00:00.000Z'
/** The instant of the payment row and of the allocation of the day test. */
const LATE_ON_THE_DAY = '2026-12-01T22:30:00.000Z'
/** The day of the report of the day test. */
const REPORT_DAY = '2026-12-01'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'round-four-store',
      tenantName: 'Round Four Store',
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

function reportRequest(asOfDate: string): NextRequest {
  return new NextRequest(
    `http://localhost/api/accounting/reports/accounts-receivable?asOfDate=${asOfDate}`,
  )
}

/** The drawer of a shift, as the shift engine reads it. */
async function drawerOf(shiftId: string) {
  const entry = await loadShiftDrawerEntry(
    db as unknown as Parameters<typeof loadShiftDrawerEntry>[0],
    TENANT_ID,
    shiftId,
  )
  if (!entry) throw new Error('the shift of the test does not exist')
  return computeShiftDrawerSummary({
    db: db as unknown as Parameters<typeof computeShiftDrawerSummary>[0]['db'],
    tenantId: TENANT_ID,
    entry,
    currency: 'KWD',
  })
}

/** An open shift of the cashier. */
async function openShift() {
  await db.insert(schema.posOpeningEntries).values({
    id: SHIFT_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    entryNumber: 'OPEN-000004',
    posProfileId: PROFILE_ID,
    userId: USER_ID,
    warehouseId: WAREHOUSE_ID,
    status: 'open',
    openingTime: new Date(SALE_DAY),
  })
}

describe('The drawer of a shift and the day of a reading (fix round 4, PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    testDb = drizzle(mockPool() as never, { schema })

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Round Four Store',
      slug: 'round-four-store',
      email: 'roundfour@example.com',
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
      name: 'Round Four Customer',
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

  // ─── P1-A: the legacy row is not money of the drawer ──────────────────────

  it('leaves the legacy row out of the cash of the drawer of a shift (P1-A)', async () => {
    await openShift()

    // A sale of 10.000 in the open shift, paid 4.000 at the counter (a
    // receipt that exists) and 3.000 with a journal entry that was
    // cancelled afterwards. The header of the sale still carries the
    // 10.000, and no row carries the 3.000 of the cancelled entry.
    await db.insert(schema.sales).values({
      id: ROWS_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Round Four Customer',
      invoiceNo: 'INV-R4-ROWS-1',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '10.000',
      paymentMethod: 'cash',
      status: 'partial',
      isReturn: false,
      posOpeningEntryId: SHIFT_ID,
      createdBy: USER_ID,
      createdAt: new Date(SALE_DAY),
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: ROWS_SALE_ID,
      branchId: BRANCH_ID,
      amount: '4.000',
      appliedAmount: '4.000',
      method: 'cash',
      createdAt: new Date(SALE_DAY),
    })
    await db.insert(schema.journalEntries).values({
      id: JE_ID,
      tenantId: TENANT_ID,
      entryNumber: 'JE-R4-1',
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
      referenceId: ROWS_SALE_ID,
      totalAmount: '3.000',
      outstandingAmount: '0.000',
      allocatedAmount: '3.000',
      createdAt: new Date(SALE_DAY),
    })

    // Before the collection the drawer holds the 4.000 of the receipt.
    const before = await drawerOf(SHIFT_ID)
    expect(before.expectedCash).toBe(roundMoney('4.000', 'KWD'))

    const res = await addPayment(
      paymentRequest(ROWS_SALE_ID, { amount: 3, method: 'cash' }),
      { params: Promise.resolve({ id: ROWS_SALE_ID }) },
    )
    expect(res.status).toBe(200)

    // The historical part of the header was pinned as a row of its own. The
    // sale already carried a payment row, so the row is written with the
    // reference of the prior rows.
    const rows = await db
      .select()
      .from(schema.payments)
      .where(and(eq(schema.payments.saleId, ROWS_SALE_ID), eq(schema.payments.reference, 'LEGACY_HEADER_PRIOR_ROWS')))
    expect(rows).toHaveLength(1)
    expect(rows[0].amount).toBe('3.000')

    // The drawer holds the 4.000 of the receipt and the 3.000 of the
    // collection, and nothing of the legacy row: that money never entered a
    // drawer.
    const after = await drawerOf(SHIFT_ID)
    expect(after.expectedCash).toBe(addMoney('4.000', '3.000', 'KWD'))
    expect(after.methodTotals.cash.sales).toBe(addMoney('4.000', '3.000', 'KWD'))
    expect(after.methodTotals.cash.netSales).toBe(addMoney('4.000', '3.000', 'KWD'))

    // The row still settles the invoice: the customer owes nothing.
    const allocations = await readSalePaymentAllocations(
      // Station 1.9c.ii (R-B2): the mode is named: the money of every branch.
      { elevated: true },
      COMPANY_SCOPE,
      db,
      TENANT_ID,
      ROWS_SALE_ID,
      'KWD',
    )
    expect(saleOutstanding('10.000', allocations, 'KWD').outstanding).toBe('0')
  })

  it('keeps the legacy row of a sale that carried no row in the drawer (P1-A)', async () => {
    await openShift()

    // A sale of 10.000 that was paid 4.000 before the tenders existed: the
    // money is on the header of the sale and no row carries it.
    await db.insert(schema.sales).values({
      id: HEADER_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Round Four Customer',
      invoiceNo: 'INV-R4-HEADER-1',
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

    const res = await addPayment(
      paymentRequest(HEADER_SALE_ID, { amount: 6, method: 'cash' }),
      { params: Promise.resolve({ id: HEADER_SALE_ID }) },
    )
    expect(res.status).toBe(200)

    const rows = await db
      .select()
      .from(schema.payments)
      .where(and(eq(schema.payments.saleId, HEADER_SALE_ID), eq(schema.payments.reference, 'LEGACY_HEADER')))
    expect(rows).toHaveLength(1)
    expect(rows[0].amount).toBe('4.000')

    // The sale carried no payment row when the row was written, so the row
    // (reference LEGACY_HEADER) replaces exactly the money the engine was
    // already counting through the header of the sale: the drawer holds the
    // 4.000 of the header and the 6.000 of the collection.
    const after = await drawerOf(SHIFT_ID)
    expect(after.expectedCash).toBe(addMoney('4.000', '6.000', 'KWD'))
  })

  // ─── P1-B: one representation of the time inside a reading ────────────────

  it('counts a payment row and an allocation of the same instant on the same day (P1-B)', async () => {
    // The pool of the tests hands a timestamp column back the way the driver
    // of production does: the Date the ORM builds then carries the wall clock
    // of the column in its UTC getters.
    await db.insert(schema.sales).values({
      id: DAY_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      customerName: 'Round Four Customer',
      invoiceNo: 'INV-R4-DAY-1',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '0.000',
      status: 'pending',
      isReturn: false,
      createdBy: USER_ID,
      createdAt: new Date(LATE_ON_THE_DAY),
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: DAY_SALE_ID,
      branchId: BRANCH_ID,
      amount: '4.000',
      appliedAmount: '4.000',
      method: 'cash',
      createdAt: new Date(LATE_ON_THE_DAY),
    })
    await db.insert(schema.paymentEntries).values({
      id: PE_ID,
      tenantId: TENANT_ID,
      entryNumber: 'PE-R4-1',
      paymentType: 'receive',
      postingDate: REPORT_DAY,
      partyType: 'customer',
      partyId: CUSTOMER_ID,
      partyName: 'Round Four Customer',
      paidAmount: '3.000',
      receivedAmount: '3.000',
      totalAllocatedAmount: '3.000',
      unallocatedAmount: '0.000',
      status: 'submitted',
      submittedAt: new Date(LATE_ON_THE_DAY),
      submittedBy: USER_ID,
      createdBy: USER_ID,
    })
    await db.insert(schema.paymentEntryReferences).values({
      tenantId: TENANT_ID,
      paymentEntryId: PE_ID,
      referenceType: 'sale',
      referenceId: DAY_SALE_ID,
      totalAmount: '3.000',
      outstandingAmount: '0.000',
      allocatedAmount: '3.000',
      createdAt: new Date(LATE_ON_THE_DAY),
    })

    // The payment row was taken at 22:30 of the day of the report, and the
    // allocation was made at the very same instant: both are money of that
    // day, and the reading of the day counts both.
    const allocations = await readSalePaymentAllocations(
      // Station 1.9c.ii (R-B2): the mode is named: the money of every branch.
      { elevated: true },
      COMPANY_SCOPE,
      db,
      TENANT_ID,
      DAY_SALE_ID,
      'KWD',
      { asOfDate: REPORT_DAY },
    )
    expect(allocations.directPaid).toBe('4.000')
    expect(allocations.peAllocated).toBe('3.000')
    expect(saleOutstanding('10.000', allocations, 'KWD').outstanding).toBe('3.000')

    // The report of that day shows the invoice with what is still due of it.
    const response = await accountsReceivable(reportRequest(REPORT_DAY))
    expect(response.status).toBe(200)
    const body = await response.json()
    const row = body.data.find(
      (entry: { customerId: string | null }) => entry.customerId === CUSTOMER_ID,
    )
    expect(row).toBeDefined()
    const invoice = row.invoices.find((entry: { id: string }) => entry.id === DAY_SALE_ID)
    expect(invoice).toBeDefined()
    expect(Number(invoice.outstanding)).toBe(3)
  })
})
