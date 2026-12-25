/** @jest-environment node */

/**
 * B8: closing a shift while table bills are still open.
 *
 * The close lists the open bills and is refused unless a manager or an owner
 * who is not the cashier of the shift confirms it. The confirmation is the
 * close itself: the approver signs in and closes the shift, and the approver
 * and the moment are written in the audit trail. The cashier of the shift
 * never confirms their own close, and a shift with no open bill closes as it
 * always did.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

/**
 * Every statement a route ran, in order. The order of the statements is the
 * order of the locks, so a test can check that a writer takes the locks in the
 * order every other writer uses.
 */
const mockSqlLog: string[] = []

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    const record = (q: string | { text: string; values?: unknown[]; rowMode?: 'array' }) => {
      const text = typeof q === 'string' ? q : q?.text
      if (text) mockSqlLog.push(text)
    }
    return {
      query: async (
        q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        v?: unknown[],
      ) => {
        record(q)
        return (await pool.connect()).query(q, v)
      },
      // The tenant transaction runs on a checked-out client: its statements are
      // recorded as well.
      connect: async () => {
        const client = await pool.connect()
        return {
          query: async (
            q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
            v?: unknown[],
          ) => {
            record(q)
            return client.query(q, v)
          },
          release: () => {},
        }
      },
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

let mockCompanySession: unknown = null

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => mockCompanySession),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

import { db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { POST as closeShift } from '@/app/api/pos-opening-entries/[id]/close/route'
import { openBillsVersion } from '@/lib/pos/open-bills-version'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const CASHIER_ID = '22222222-2222-4222-8222-222222222222'
const MANAGER_ID = '33333333-3333-4333-8333-333333333333'
const WAREHOUSE_ID = '44444444-4444-4444-8444-444444444444'
const POS_PROFILE_ID = '55555555-5555-4555-8555-555555555555'
const SHIFT_ID = '66666666-6666-4666-8666-666666666666'
const ORDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01'
const SALE_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'
/** A person whose row says cashier while their session still says manager (HIGH3). */
const DEMOTED_ID = '77777777-7777-4777-8777-777777777777'
/** A person whose row says manager while their session still says cashier (HIGH3). */
const PROMOTED_ID = '88888888-8888-4888-8888-888888888888'
const TABLE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01'
/** The account of the approver of the close (B8, MEDIUM-5). */
const ACCOUNT_ID = 'abababab-abab-4bab-8bab-abababababab'
/** The override of the company that revokes a permission of a role. */
const OVERRIDE_ID = 'cdcdcdcd-cdcd-4cdc-8cdc-cdcdcdcdcdcd'
const ACCOUNTS = {
  cash: '99999999-9999-4999-8999-999999999993',
  cashOverShort: '99999999-9999-4999-8999-999999999997',
}
const FISCAL_YEAR_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const SETTINGS_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'

function sessionOf(user: { id: string; role: string; name: string; email: string }, accountId: string | null = null) {
  return {
    user: {
      id: user.id,
      accountId,
      email: user.email,
      name: user.name,
      role: user.role,
      tenantId: TENANT_ID,
      tenantSlug: 'bills-store',
      tenantName: 'Bills Store',
      businessType: 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: user.role === 'owner',
      mode: 'company' as const,
    },
  }
}

const CASHIER = { id: CASHIER_ID, role: 'cashier', name: 'Cashier', email: 'cashier@example.com' }
const MANAGER = { id: MANAGER_ID, role: 'manager', name: 'Manager', email: 'manager@example.com' }

async function seed() {
  await db.insert(schema.tenants).values({
    id: TENANT_ID,
    name: 'Bills Store',
    slug: 'bills-store',
    email: 'bills@example.com',
    currency: 'KWD',
  })
  await db.insert(schema.activities).values({
    id: BRANCH_ID,
    tenantId: TENANT_ID,
    name: 'restaurant',
    businessType: 'restaurant',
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
  await db.insert(schema.users).values([
    {
      id: CASHIER_ID,
      tenantId: TENANT_ID,
      email: CASHIER.email,
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: CASHIER.name,
      role: 'cashier',
    },
    {
      id: MANAGER_ID,
      tenantId: TENANT_ID,
      email: MANAGER.email,
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: MANAGER.name,
      role: 'manager',
    },
  ])
  await db.insert(schema.users).values([
    {
      id: DEMOTED_ID,
      tenantId: TENANT_ID,
      email: 'demoted@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Demoted',
      role: 'cashier',
    },
    {
      id: PROMOTED_ID,
      tenantId: TENANT_ID,
      email: 'promoted@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Promoted',
      role: 'manager',
    },
  ])
  await db.insert(schema.warehouses).values({
    id: WAREHOUSE_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    name: 'Main',
    code: 'MAIN',
    isDefault: true,
  })
  await db.insert(schema.posProfiles).values({
    id: POS_PROFILE_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    name: 'Main POS',
    warehouseId: WAREHOUSE_ID,
    allowRateChange: true,
    allowDiscountChange: true,
    maxDiscountPercent: '100',
  })
  await db.insert(schema.posProfileUsers).values({
    tenantId: TENANT_ID,
    posProfileId: POS_PROFILE_ID,
    userId: CASHIER_ID,
  })
  await db.insert(schema.fiscalYears).values({
    id: FISCAL_YEAR_ID,
    tenantId: TENANT_ID,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
    isClosed: false,
  })
  await db.insert(schema.chartOfAccounts).values([
    { id: ACCOUNTS.cash, tenantId: TENANT_ID, currency: 'KWD', name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
    { id: ACCOUNTS.cashOverShort, tenantId: TENANT_ID, currency: 'KWD', name: 'Cash Over/Short', accountNumber: '5200', rootType: 'expense', accountType: 'expense_account' },
  ])
  await db.insert(schema.accountingSettings).values({
    id: SETTINGS_ID,
    tenantId: TENANT_ID,
    defaultCashAccountId: ACCOUNTS.cash,
    defaultCashOverShortAccountId: ACCOUNTS.cashOverShort,
    currentFiscalYearId: FISCAL_YEAR_ID,
    autoPostSales: true,
  })
  await db.insert(schema.restaurantTables).values({
    id: TABLE_ID,
    tenantId: TENANT_ID,
    name: 'T7',
    capacity: 4,
    status: 'occupied',
  })
}

/** A fresh open shift of the cashier, with the counted cash it closes with. */
async function openShift() {
  await db.insert(schema.posOpeningEntries).values({
    id: SHIFT_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    entryNumber: 'OPEN-000001',
    posProfileId: POS_PROFILE_ID,
    userId: CASHIER_ID,
    warehouseId: WAREHOUSE_ID,
    status: 'open',
    openingTime: new Date('2026-12-01T08:00:00Z'),
  })
  await db.insert(schema.posOpeningBalances).values({
    tenantId: TENANT_ID,
    openingEntryId: SHIFT_ID,
    paymentMethod: 'cash',
    openingAmount: '10.000',
  })
}

/** One bill on the branch of the shift, with the state the test needs. */
async function openBill(overrides: {
  status?: string
  orderType?: 'dine_in' | 'takeaway' | 'delivery'
  tableId?: string | null
} = {}) {
  await db.insert(schema.restaurantOrders).values({
    id: ORDER_ID,
    tenantId: TENANT_ID,
    orderNo: 'RO-000003',
    branchId: BRANCH_ID,
    tableId: overrides.tableId === undefined ? TABLE_ID : overrides.tableId,
    orderType: overrides.orderType ?? 'dine_in',
    status: overrides.status ?? 'open',
    subtotal: '4.750',
    taxAmount: '0.000',
    tipAmount: '0.000',
    total: '4.750',
    createdBy: CASHIER_ID,
  })
}

/** An invoice of the order, with the status the test needs. */
async function invoiceOfOrder(status: 'completed' | 'partial' | 'pending') {
  await db.insert(schema.sales).values({
    id: SALE_ID,
    tenantId: TENANT_ID,
    invoiceNo: 'INV-000001',
    branchId: BRANCH_ID,
    status,
    total: '4.750',
    paidAmount: status === 'completed' ? '4.750' : '0.000',
    restaurantOrderId: ORDER_ID,
    createdBy: CASHIER_ID,
  })
}

function closeRequest() {
  return new NextRequest(`http://localhost/api/pos-opening-entries/${SHIFT_ID}/close`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ actualAmounts: [{ paymentMethod: 'cash', amount: '10.000' }] }),
  })
}

/**
 * The list of the open bills the approver was shown.
 *
 * The list of the seed: one bill of 4.750 on a table, still open.
 */
const SHOWN_BILL = { id: ORDER_ID, total: '4.750', status: 'open' }

/**
 * The close of an approver who confirms the list of bills they were shown.
 *
 * The confirmation carries the version of the list (fix round 3): the ids
 * alone do not say that the amount and the status of every bill are the ones
 * that were shown.
 */
function confirmedCloseRequest(
  bills: { id: string; total: string; status: string }[],
  shiftId: string = SHIFT_ID,
) {
  return new NextRequest(`http://localhost/api/pos-opening-entries/${SHIFT_ID}/close`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      actualAmounts: [{ paymentMethod: 'cash', amount: '10.000' }],
      openBillsConfirmation: {
        shiftId,
        billIds: bills.map((bill) => bill.id),
        listVersion: openBillsVersion(bills),
      },
    }),
  })
}

async function shiftStatus() {
  const [row] = await db
    .select({ status: schema.posOpeningEntries.status })
    .from(schema.posOpeningEntries)
    .where(eq(schema.posOpeningEntries.id, SHIFT_ID))
  return row?.status
}

describe('closing a shift with open table bills (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await seed()
  })

  afterAll(async () => {
    await pglite?.close()
  })

  beforeEach(async () => {
    mockSqlLog.length = 0
    await db.delete(schema.sales)
    await db.delete(schema.posClosingReconciliation)
    await db.delete(schema.posClosingEntries)
    await db.delete(schema.activityLogs)
    await db.delete(schema.restaurantCustomerCollectionItems)
    await db.delete(schema.restaurantCustomerCollections)
    await db.delete(schema.restaurantCustomerDisplayReadiness)
    await db.delete(schema.restaurantOrders)
    await db.delete(schema.posOpeningBalances)
    await db.delete(schema.posOpeningEntries)
    await db.delete(schema.rolePermissionOverrides).where(eq(schema.rolePermissionOverrides.tenantId, TENANT_ID))
    await db.delete(schema.accountTenants).where(eq(schema.accountTenants.accountId, ACCOUNT_ID))
    await db.delete(schema.accounts).where(eq(schema.accounts.id, ACCOUNT_ID))
    await openShift()
  })

  it('refuses the close and lists the open bills when nobody confirms', async () => {
    await openBill()
    mockCompanySession = sessionOf(CASHIER)

    const response = await closeShift(closeRequest(), { params: Promise.resolve({ id: SHIFT_ID }) })
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body.code).toBe('OPEN_TABLE_BILLS')
    expect(body.openBills).toHaveLength(1)
    expect(body.openBills[0].orderNo).toBe('RO-000003')
    expect(body.openBills[0].tableName).toBe('T7')
    expect(await shiftStatus()).toBe('open')
  })

  it('refuses the cashier of the shift even when they are a manager', async () => {
    await openBill()
    // The shift belongs to this person: a self-confirmation is never enough.
    mockCompanySession = sessionOf({ id: CASHIER_ID, role: 'manager', name: 'Cashier', email: CASHIER.email })

    const response = await closeShift(closeRequest(), { params: Promise.resolve({ id: SHIFT_ID }) })

    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('OPEN_TABLE_BILLS')
    expect(await shiftStatus()).toBe('open')
  })

  it('closes with a manager who is not the cashier, and keeps the approver and the moment in the audit trail', async () => {
    await openBill()
    mockCompanySession = sessionOf(MANAGER)

    const response = await closeShift(confirmedCloseRequest([SHOWN_BILL]), { params: Promise.resolve({ id: SHIFT_ID }) })

    expect(response.status).toBe(200)
    expect(await shiftStatus()).toBe('closed')

    const [audit] = await db
      .select()
      .from(schema.activityLogs)
      .where(eq(schema.activityLogs.entityType, 'pos_shift_close'))

    expect(audit).toBeDefined()
    expect(audit.action).toBe('approve')
    expect(audit.userId).toBe(MANAGER_ID)
    const metadata = audit.metadata as { approverUserId: string; approvedAt: string; openBillIds: string[] }
    expect(metadata.approverUserId).toBe(MANAGER_ID)
    expect(typeof metadata.approvedAt).toBe('string')
    expect(metadata.openBillIds).toEqual([ORDER_ID])
  })

  it('closes as it always did when no table bill is open', async () => {
    mockCompanySession = sessionOf(CASHIER)

    const response = await closeShift(closeRequest(), { params: Promise.resolve({ id: SHIFT_ID }) })

    expect(response.status).toBe(200)
    expect(await shiftStatus()).toBe('closed')
    const audits = await db
      .select()
      .from(schema.activityLogs)
      .where(eq(schema.activityLogs.entityType, 'pos_shift_close'))
    expect(audits).toHaveLength(0)
  })

  // ── HIGH1: a bill is open by its PAYMENT STATE and its ORDER TYPE ────────

  it('counts a bill that was sent to payment and is not invoiced yet', async () => {
    await openBill({ status: 'closed' })
    mockCompanySession = sessionOf(CASHIER)

    const response = await closeShift(closeRequest(), { params: Promise.resolve({ id: SHIFT_ID }) })
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body.code).toBe('OPEN_TABLE_BILLS')
    expect(body.openBills).toHaveLength(1)
    expect(await shiftStatus()).toBe('open')
  })

  it('does not count a takeaway order', async () => {
    await openBill({ orderType: 'takeaway', tableId: null })
    mockCompanySession = sessionOf(CASHIER)

    const response = await closeShift(closeRequest(), { params: Promise.resolve({ id: SHIFT_ID }) })

    expect(response.status).toBe(200)
    expect(await shiftStatus()).toBe('closed')
  })

  it('does not count an order an invoice already settled', async () => {
    await openBill()
    await invoiceOfOrder('completed')
    mockCompanySession = sessionOf(CASHIER)

    const response = await closeShift(closeRequest(), { params: Promise.resolve({ id: SHIFT_ID }) })

    expect(response.status).toBe(200)
    expect(await shiftStatus()).toBe('closed')
  })

  it('still counts an order whose invoice is not paid in full', async () => {
    await openBill()
    await invoiceOfOrder('partial')
    mockCompanySession = sessionOf(CASHIER)

    const response = await closeShift(closeRequest(), { params: Promise.resolve({ id: SHIFT_ID }) })

    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('OPEN_TABLE_BILLS')
    expect(await shiftStatus()).toBe('open')
  })

  // ── HIGH2: the locks are taken in the order every writer uses ───────────

  it('locks the shift row, then the branch lock of the open bills, and only then reads the bills', async () => {
    await openBill()
    mockCompanySession = sessionOf(CASHIER)
    // The statements of the seed are not part of the order of the locks.
    mockSqlLog.length = 0

    await closeShift(closeRequest(), { params: Promise.resolve({ id: SHIFT_ID }) })

    const shiftLock = mockSqlLog.findIndex(
      (text) => text.includes('"pos_opening_entries"') && /for update/i.test(text),
    )
    const branchLock = mockSqlLog.findIndex((text) => text.includes('pg_advisory_xact_lock'))
    const billsRead = mockSqlLog.findIndex((text) => text.includes('"restaurant_orders"'))

    expect(shiftLock).toBeGreaterThanOrEqual(0)
    expect(branchLock).toBeGreaterThan(shiftLock)
    expect(billsRead).toBeGreaterThan(branchLock)
  })

  // ── HIGH3: the role of the approver is the role of the database ─────────

  it('refuses a session that still says manager when the role of the database is cashier', async () => {
    await openBill()
    mockCompanySession = sessionOf({
      id: DEMOTED_ID,
      role: 'manager',
      name: 'Demoted',
      email: 'demoted@example.com',
    })

    const response = await closeShift(closeRequest(), { params: Promise.resolve({ id: SHIFT_ID }) })

    // The role of the session never closes the shift of somebody else: the row
    // of the person says cashier, so the close is refused before the bills are
    // even looked at.
    expect(response.status).toBe(403)
    expect(await shiftStatus()).toBe('open')
  })

  it('confirms with the role of the database and writes that role in the audit trail', async () => {
    await openBill()
    mockCompanySession = sessionOf({
      id: PROMOTED_ID,
      role: 'cashier',
      name: 'Promoted',
      email: 'promoted@example.com',
    })

    const response = await closeShift(confirmedCloseRequest([SHOWN_BILL]), { params: Promise.resolve({ id: SHIFT_ID }) })

    expect(response.status).toBe(200)
    expect(await shiftStatus()).toBe('closed')

    const [audit] = await db
      .select()
      .from(schema.activityLogs)
      .where(eq(schema.activityLogs.entityType, 'pos_shift_close'))

    expect(audit).toBeDefined()
    expect((audit.metadata as { approverRole: string }).approverRole).toBe('manager')
  })

  // ── MEDIUM-1: the confirmation is bound to the list that was read ────────

  it('refuses a confirmation of a list that is not the list of the moment', async () => {
    await openBill()
    mockCompanySession = sessionOf(MANAGER)

    // The approver confirmed a list that carried no bill: a bill appeared
    // after the list was read, and nobody confirmed it.
    const response = await closeShift(confirmedCloseRequest([]), { params: Promise.resolve({ id: SHIFT_ID }) })
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body.code).toBe('OPEN_TABLE_BILLS_CHANGED')
    expect(body.openBills.map((bill: { id: string }) => bill.id)).toEqual([ORDER_ID])
    expect(await shiftStatus()).toBe('open')
  })

  it('refuses a confirmation that names another shift', async () => {
    await openBill()
    mockCompanySession = sessionOf(MANAGER)

    const response = await closeShift(
      confirmedCloseRequest([SHOWN_BILL], '66666666-6666-4666-8666-666666666667'),
      { params: Promise.resolve({ id: SHIFT_ID }) },
    )

    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('OPEN_TABLE_BILLS_CHANGED')
    expect(await shiftStatus()).toBe('open')
  })

  // ── Fix round 3 (MEDIUM-1): the confirmation is bound to the VERSION ──────

  it('refuses a confirmation of a list whose amount changed (MEDIUM-1)', async () => {
    await openBill()
    mockCompanySession = sessionOf(MANAGER)

    // The approver confirmed a list that carried another amount: the bill
    // changed after the list was read, and nobody confirmed that change.
    const response = await closeShift(
      confirmedCloseRequest([{ id: ORDER_ID, total: '9.999', status: 'open' }]),
      { params: Promise.resolve({ id: SHIFT_ID }) },
    )
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body.code).toBe('OPEN_TABLE_BILLS_CHANGED')
    expect(await shiftStatus()).toBe('open')
  })

  it('refuses a confirmation of a list whose status changed (MEDIUM-1)', async () => {
    await openBill()
    mockCompanySession = sessionOf(MANAGER)

    const response = await closeShift(
      confirmedCloseRequest([{ id: ORDER_ID, total: '4.750', status: 'closed' }]),
      { params: Promise.resolve({ id: SHIFT_ID }) },
    )
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body.code).toBe('OPEN_TABLE_BILLS_CHANGED')
    expect(await shiftStatus()).toBe('open')
  })

  it('refuses a confirmation that carries no version of the list (MEDIUM-1)', async () => {
    await openBill()
    mockCompanySession = sessionOf(MANAGER)

    // The ids alone are not a confirmation of the list that was shown.
    const response = await closeShift(
      new NextRequest(`http://localhost/api/pos-opening-entries/${SHIFT_ID}/close`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          actualAmounts: [{ paymentMethod: 'cash', amount: '10.000' }],
          openBillsConfirmation: { shiftId: SHIFT_ID, billIds: [ORDER_ID] },
        }),
      }),
      { params: Promise.resolve({ id: SHIFT_ID }) },
    )
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body.code).toBe('OPEN_TABLE_BILLS_CHANGED')
    expect(await shiftStatus()).toBe('open')
  })

  // ── Fix round 3 (MEDIUM-5): the account of the approver ───────────────────

  it('refuses the close when the account of the approver was disabled (MEDIUM-5)', async () => {
    await openBill()
    await db.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'disabled-approver@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Disabled Approver',
      isActive: false,
    })
    await db.insert(schema.accountTenants).values({
      accountId: ACCOUNT_ID,
      tenantId: TENANT_ID,
      role: 'manager',
    })
    mockCompanySession = sessionOf(MANAGER, ACCOUNT_ID)

    const response = await closeShift(closeRequest(), { params: Promise.resolve({ id: SHIFT_ID }) })

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'This account is not active' })
    expect(await shiftStatus()).toBe('open')
  })

  // ── Fix round 3 (B8 entry gate): the fresh read of the permission ─────────

  it('refuses the close immediately when the company revoked the permission of the role (B8 entry gate)', async () => {
    await openBill()
    mockCompanySession = sessionOf(MANAGER)

    // The company revoked the permission of the role of the manager: the
    // cache of the application still says that the manager may create a sale,
    // and the next close has to be refused anyway.
    await db.insert(schema.rolePermissionOverrides).values({
      id: OVERRIDE_ID,
      tenantId: TENANT_ID,
      role: 'manager',
      permissionKey: 'createSales',
      isGranted: false,
    })

    const response = await closeShift(closeRequest(), { params: Promise.resolve({ id: SHIFT_ID }) })
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body.code).toBe('PERMISSION_NOT_HELD')
    expect(await shiftStatus()).toBe('open')
  })
})
