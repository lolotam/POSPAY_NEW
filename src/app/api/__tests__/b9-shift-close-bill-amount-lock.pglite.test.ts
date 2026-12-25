/** @jest-environment node */

/**
 * B9 (fix round 4, MEDIUM-1): the close of a shift and the writers of the
 * amount of a table bill are serialized.
 *
 * The amount of a table bill is one of the three things the version of the
 * list of the open bills is made of, so a write that changes it changes the
 * list a manager confirmed. The writer of the amount and the close of the
 * shift therefore take the SAME locks, in the same order:
 *
 *   1. the row of the open shift of the branch (FOR SHARE),
 *   2. the branch lock of the open table bills,
 *   3. the row of the order.
 *
 * The close locks its shift FOR UPDATE, so the two never decide at the same
 * time:
 *
 * - the writer goes first: the close reads a list that is not the list that
 *   was confirmed and refuses with the stable code OPEN_TABLE_BILLS_CHANGED;
 * - the close goes first: the writer waits for the close and finds the
 *   shift closed, so the amount of the bill may not change any more and the
 *   write is refused.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

/**
 * Every statement a route ran, in order. The order of the statements is the
 * order of the locks, so a test can check that a writer takes the locks in
 * the order every other writer uses.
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
  ...jest.requireActual('@/lib/auth/resolve-user'),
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
import { PUT as updateOrderItem } from '@/app/api/restaurant-orders/[id]/items/[itemId]/route'
import { openBillsVersion } from '@/lib/pos/open-bills-version'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const CASHIER_ID = '22222222-2222-4222-8222-222222222222'
const MANAGER_ID = '33333333-3333-4333-8333-333333333333'
const WAREHOUSE_ID = '44444444-4444-4444-8444-444444444444'
const POS_PROFILE_ID = '55555555-5555-4555-8555-555555555555'
const SHIFT_ID = '66666666-6666-4666-8666-666666666666'
const ORDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01'
const ITEM_ID = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'
const KITCHEN_ORDER_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1'
const TABLE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01'
const ACCOUNTS = {
  cash: '99999999-9999-4999-8999-999999999993',
  cashOverShort: '99999999-9999-4999-8999-999999999997',
}
const FISCAL_YEAR_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const SETTINGS_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'

function sessionOf(user: { id: string; role: string; name: string; email: string }) {
  return {
    user: {
      id: user.id,
      accountId: null,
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

/** One open table bill with one line of 4.750. */
let confirmedVersion:string
async function openBill() {
  const [saved]=await db.insert(schema.restaurantOrders).values({
    id: ORDER_ID,
    tenantId: TENANT_ID,
    orderNo: 'RO-000003',updatedAt:new Date('2026-12-01T00:00:00.000Z'),
    branchId: BRANCH_ID,
    tableId: TABLE_ID,
    orderType: 'dine_in',
    status: 'open',
    subtotal: '4.750',
    taxAmount: '0.000',
    tipAmount: '0.000',
    total: '4.750',
    createdBy: CASHIER_ID,
  }).returning()
  confirmedVersion=saved.updatedAt.toISOString()
  await db.insert(schema.restaurantOrderItems).values({
    id: ITEM_ID,
    tenantId: TENANT_ID,
    orderId: ORDER_ID,
    itemName: 'Shrimp',
    quantity: 1,
    unitPrice: '4.750',
    status: 'pending',
  })
  await db.insert(schema.kitchenOrders).values({
    id: KITCHEN_ORDER_ID,
    tenantId: TENANT_ID,
    restaurantOrderId: ORDER_ID,
    status: 'pending',
  })
}

/** The list of the open bills the approver was shown. */
const SHOWN_BILL = { id: ORDER_ID, total: '4.750', status: 'open' }

/**
 * The close of an approver who confirms the list of bills they were shown.
 */
function confirmedCloseRequest(bills: { id: string; total: string; status: string }[]) {
  return new NextRequest(`http://localhost/api/pos-opening-entries/${SHIFT_ID}/close`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      actualAmounts: [{ paymentMethod: 'cash', amount: '10.000' }],
      openBillsConfirmation: {
        shiftId: SHIFT_ID,
        billIds: bills.map((bill) => bill.id),
        listVersion: openBillsVersion(bills),
      },
    }),
  })
}

/** The edit of the line of the bill: the amount of the bill changes. */
function itemEditRequest(quantity: number) {
  return new NextRequest(
    `http://localhost/api/restaurant-orders/${ORDER_ID}/items/${ITEM_ID}`,
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json','Idempotency-Key':crypto.randomUUID() },
      body: JSON.stringify({ quantity,expectedUpdatedAt:confirmedVersion }),
    },
  )
}

async function shiftStatus() {
  const [row] = await db
    .select({ status: schema.posOpeningEntries.status })
    .from(schema.posOpeningEntries)
    .where(eq(schema.posOpeningEntries.id, SHIFT_ID))
  return row?.status
}

async function billAmount() {
  const [row] = await db
    .select({ total: schema.restaurantOrders.total })
    .from(schema.restaurantOrders)
    .where(eq(schema.restaurantOrders.id, ORDER_ID))
  return String(row?.total)
}

describe('the close of a shift and the amount of a table bill (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await seed()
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
    await db.delete(schema.kitchenOrderItems)
    await db.delete(schema.kitchenOrders)
    await db.delete(schema.restaurantOrderItems)
    await db.delete(schema.restaurantOrders)
    await db.delete(schema.posOpeningBalances)
    await db.delete(schema.posOpeningEntries)
    await openShift()
  })

  it('refuses the amount change that follows a confirmed close, and the bill keeps its amount', async () => {
    await openBill()
    mockCompanySession = sessionOf(MANAGER)

    // The manager confirms the close of the shift with the list of the bills
    // they were shown.
    const close = await closeShift(
      confirmedCloseRequest([SHOWN_BILL]),
      { params: Promise.resolve({ id: SHIFT_ID }) },
    )
    expect(close.status).toBe(200)
    expect(await shiftStatus()).toBe('closed')

    // The waiter adds a line to the table of the shift that is closed: the
    // money of the table is counted and reconciled, so the amount of the
    // bill may not change any more.
    mockCompanySession = sessionOf(MANAGER)
    const edit = await updateOrderItem(
      itemEditRequest(2),
      { params: Promise.resolve({ id: ORDER_ID, itemId: ITEM_ID }) },
    )
    const body = await edit.json()

    expect(edit.status).toBe(409)
    expect(body.code).toBe('SHIFT_NOT_OPEN')
    // The bill nobody confirmed changed: the amount of the bill is the one
    // the manager confirmed.
    expect(await billAmount()).toBe('4.750')
  })

  it('refuses the close with the stable code when the amount changed after the list was read', async () => {
    await openBill()

    // The line of the table changes while the shift is open: the amount of
    // the bill changes with it.
    mockCompanySession = sessionOf(MANAGER)
    const edit = await updateOrderItem(
      itemEditRequest(2),
      { params: Promise.resolve({ id: ORDER_ID, itemId: ITEM_ID }) },
    )
    expect(edit.status).toBe(200)
    expect(await billAmount()).toBe('9.500')

    // The manager confirms the list they were shown (4.750): the list of the
    // moment is not that list any more.
    mockCompanySession = sessionOf(MANAGER)
    const close = await closeShift(
      confirmedCloseRequest([SHOWN_BILL]),
      { params: Promise.resolve({ id: SHIFT_ID }) },
    )
    const body = await close.json()

    expect(close.status).toBe(409)
    expect(body.code).toBe('OPEN_TABLE_BILLS_CHANGED')
    expect(await shiftStatus()).toBe('open')
  })

  it('takes the branch lock of the open table bills before it writes the amount', async () => {
    await openBill()
    mockCompanySession = sessionOf(MANAGER)
    mockSqlLog.length = 0

    await updateOrderItem(
      itemEditRequest(2),
      { params: Promise.resolve({ id: ORDER_ID, itemId: ITEM_ID }) },
    )

    const branchLock = mockSqlLog.findIndex((text) => text.includes('pg_advisory_xact_lock'))
    const amountWritten = mockSqlLog.findIndex(
      (text) => text.includes('update "restaurant_orders"'),
    )

    expect(branchLock).toBeGreaterThanOrEqual(0)
    expect(amountWritten).toBeGreaterThan(branchLock)
  })
})
