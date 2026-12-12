/** @jest-environment node */

/**
 * Investigation: does completing a layaway post the cash of its instalments to the
 * General Ledger twice when the tenant has auto-posting of sales enabled?
 *
 * The scenario, on the REAL route handlers and the REAL posting code:
 *   1. a layaway of 10.000 KWD,
 *   2. two cash instalments of 4.000 and 6.000 KWD through
 *      POST /api/layaways/[id]/payments,
 *   3. the completion through POST /api/layaways/[id]/complete,
 *   4. auto-posting of sales ON (accounting_settings.auto_post_sales = true).
 *
 * The CORRECT accounting for that scenario is asserted here:
 *   - the cash account is debited 10.000 KWD in total (the money entered the drawer
 *     once, through the instalments),
 *   - the customer-advance account of the customer is back to 0.000 (the deposit is
 *     consumed by the sale it paid for),
 *   - the receivable of the sale is 0.000 (the sale is paid).
 *
 * The header row of the layaway is seeded directly instead of going through
 * POST /api/layaways, because that route refuses a deposit under 10% of the total
 * and posts its own deposit entry: a deposit would add a third cash entry and the
 * split could no longer be the 4.000 + 6.000 the scenario asks for. The second test
 * runs the whole path through POST /api/layaways (deposit 1.000 + 4.000 + 5.000) and
 * asserts the same accounting.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => {}),
}))

// The posting code and the accounting configuration check are NOT mocked: this test
// is about what they write.

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { subMoney, sumMoney } from '@/lib/money'
import { POST as createLayaway } from '@/app/api/layaways/route'
import { POST as payLayaway } from '@/app/api/layaways/[id]/payments/route'
import { POST as completeLayaway } from '@/app/api/layaways/[id]/complete/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222c1'
const ACTIVITY_ID = '33333333-3333-4333-8333-3333333333c1'
const BRANCH_ID = '44444444-4444-4444-8444-4444444444c1'
const WAREHOUSE_ID = '55555555-5555-4555-8555-5555555555c1'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666c1'
const ITEM_ID = '77777777-7777-4777-8777-7777777777c1'
const LAYAWAY_ID = '88888888-8888-4888-8888-8888888888c1'
const FY_ID = '99999999-9999-4999-8999-9999999999c1'
const ACC_CASH_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac1'
const ACC_RECEIVABLE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac2'
const ACC_INCOME_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac3'
const ACC_ADVANCE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac4'
const ACC_COGS_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac5'
const ACC_STOCK_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac6'

const ACCOUNT_NAMES = new Map<string, string>([
  [ACC_CASH_ID, 'Cash'],
  [ACC_RECEIVABLE_ID, 'Accounts Receivable'],
  [ACC_INCOME_ID, 'Sales Revenue'],
  [ACC_ADVANCE_ID, 'Customer Advances'],
  [ACC_COGS_ID, 'Cost of Goods Sold'],
  [ACC_STOCK_ID, 'Stock / Inventory'],
])

const CURRENCY = 'KWD'
const STOCK_BEFORE = '5.000'

function buildSession() {
  return {
    user: {
      id: OWNER_ID,
      accountId: null,
      email: 'owner@layaway-gl.test',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'layaway-gl',
      tenantName: 'Layaway GL',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

/** A fresh session object per call: the branch scope is kept on the session object. */
function actAsOwner() {
  mockAuthWithCompany.mockImplementation(async () => buildSession())
}

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

interface RouteAnswer {
  status: number
  body: unknown
}

/** The answer of a handler; a handler that rethrows answers the 500 the server would send. */
async function callRoute(handler: () => Promise<Response | undefined>): Promise<RouteAnswer> {
  try {
    const res = await handler()
    if (!res) return { status: 500, body: { error: 'the handler answered nothing' } }
    const text = await res.text()
    let body: unknown = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = text
    }
    return { status: res.status, body }
  } catch (error) {
    return { status: 500, body: { error: error instanceof Error ? error.message : String(error) } }
  }
}

type GlRow = typeof schema.glEntries.$inferSelect

async function readGlRows(): Promise<GlRow[]> {
  return withoutTenant((tx) =>
    tx.select().from(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_ID))
  )
}

/** The total debited to an account across every entry of the tenant. */
function debitOf(rows: GlRow[], accountId: string): string {
  return sumMoney(
    rows.filter((row) => row.accountId === accountId).map((row) => row.debit),
    CURRENCY
  )
}

/** The total credited to an account across every entry of the tenant. */
function creditOf(rows: GlRow[], accountId: string): string {
  return sumMoney(
    rows.filter((row) => row.accountId === accountId).map((row) => row.credit),
    CURRENCY
  )
}

/** What the account owes in its own direction: debit - credit for an asset, credit - debit for a liability. */
function netOf(rows: GlRow[], accountId: string, sign: 'debit' | 'credit'): string {
  const debit = debitOf(rows, accountId)
  const credit = creditOf(rows, accountId)
  return sign === 'debit'
    ? subMoney(debit, credit, CURRENCY)
    : subMoney(credit, debit, CURRENCY)
}

/** The entries of the ledger, one printable line per row. */
function describeEntries(rows: GlRow[]): string[] {
  return rows
    .map((row) => {
      const account = ACCOUNT_NAMES.get(row.accountId) ?? row.accountId
      const side = Number(row.debit) > 0 ? `Dr ${account} ${row.debit}` : `Cr ${account} ${row.credit}`
      return `[${row.voucherType} ${row.voucherNumber ?? row.voucherId}] ${side} — ${row.remarks ?? ''}`
    })
    .sort()
}

/**
 * The three numbers the scenario turns on, printed before they are asserted so the
 * report of a failing run carries the actual ledger.
 */
function reportLedger(rows: GlRow[]) {
  const cashDebit = debitOf(rows, ACC_CASH_ID)
  const cashCredit = creditOf(rows, ACC_CASH_ID)
  const advanceBalance = netOf(rows, ACC_ADVANCE_ID, 'credit')
  const receivableBalance = netOf(rows, ACC_RECEIVABLE_ID, 'debit')

  // eslint-disable-next-line no-console
  console.log(
    [
      '--- GL of the layaway scenario ---',
      `cash: debit total ${cashDebit}, credit total ${cashCredit}`,
      `customer advance (credit balance): ${advanceBalance}`,
      `receivable (debit balance): ${receivableBalance}`,
      ...describeEntries(rows),
      '----------------------------------',
    ].join('\n')
  )

  return { cashDebit, cashCredit, advanceBalance, receivableBalance }
}

/** The correct accounting of a layaway of 10.000 KWD that was paid in full and completed. */
function expectCorrectAccounting(rows: GlRow[]) {
  const { cashDebit, advanceBalance, receivableBalance } = reportLedger(rows)

  // The money entered the drawer once, through the instalments.
  expect(cashDebit).toBe('10.000')
  // The deposit is consumed by the sale it paid for.
  expect(advanceBalance).toBe('0.000')
  // The sale is paid: nothing is owed on it.
  expect(receivableBalance).toBe('0.000')
}

describe('completing a layaway with auto-posting of sales ON (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    // The role switch is skipped in this test: the assertions are about what the
    // posting code writes, not about RLS.
    delete process.env.DATABASE_APP_ROLE

    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Layaway GL Tenant',
        slug: 'layaway-gl',
        email: 'owner@layaway-gl.test',
        businessType: 'retail',
        currency: CURRENCY,
        timezone: 'UTC',
      })
      await tx.insert(schema.activities).values({
        id: ACTIVITY_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values({
        id: BRANCH_ID,
        tenantId: TENANT_ID,
        activityId: ACTIVITY_ID,
        name: 'Main Branch',
        code: 'BR-1',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.warehouses).values({
        id: WAREHOUSE_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Main Warehouse',
        code: 'WH-1',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.users).values({
        id: OWNER_ID,
        tenantId: TENANT_ID,
        email: 'owner@layaway-gl.test',
        passwordHash: 'h',
        fullName: 'Owner',
        role: 'owner',
        accessMode: 'company',
        isActive: true,
      })
      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Layaway Customer',
      })
      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Layaway Item',
        kind: 'product',
        trackStock: true,
        sellingPrice: '10.000',
        costPrice: '6.000',
      })
      await tx.insert(schema.warehouseStock).values({
        tenantId: TENANT_ID,
        warehouseId: WAREHOUSE_ID,
        itemId: ITEM_ID,
        currentStock: STOCK_BEFORE,
      })
      await tx.insert(schema.fiscalYears).values({
        id: FY_ID,
        tenantId: TENANT_ID,
        name: '2020-2035',
        startDate: '2020-01-01',
        endDate: '2035-12-31',
        isClosed: false,
      })
      await tx.insert(schema.chartOfAccounts).values([
        { id: ACC_CASH_ID, tenantId: TENANT_ID, currency: CURRENCY, name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
        { id: ACC_RECEIVABLE_ID, tenantId: TENANT_ID, currency: CURRENCY, name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
        { id: ACC_INCOME_ID, tenantId: TENANT_ID, currency: CURRENCY, name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
        { id: ACC_ADVANCE_ID, tenantId: TENANT_ID, currency: CURRENCY, name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
        { id: ACC_COGS_ID, tenantId: TENANT_ID, currency: CURRENCY, name: 'Cost of Goods Sold', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
        { id: ACC_STOCK_ID, tenantId: TENANT_ID, currency: CURRENCY, name: 'Stock / Inventory', accountNumber: '1300', rootType: 'asset', accountType: 'stock' },
      ])
      // Auto-posting of sales is ON for this tenant.
      await tx.insert(schema.accountingSettings).values({
        tenantId: TENANT_ID,
        defaultCashAccountId: ACC_CASH_ID,
        defaultReceivableAccountId: ACC_RECEIVABLE_ID,
        defaultIncomeAccountId: ACC_INCOME_ID,
        defaultAdvanceReceivedAccountId: ACC_ADVANCE_ID,
        defaultCOGSAccountId: ACC_COGS_ID,
        defaultStockAccountId: ACC_STOCK_ID,
        currentFiscalYearId: FY_ID,
        autoPostSales: true,
        autoPostPurchases: true,
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    actAsOwner()

    await withoutTenant(async (tx) => {
      await tx.delete(schema.glEntries)
      await tx.delete(schema.layawayPayments)
      await tx.delete(schema.layawayItems)
      // The summary payment of a completion points at its layaway (station
      // layaway-cash, R11), so the payments are removed before the layaways.
      // The assertions of this file are unchanged.
      await tx.delete(schema.payments)
      await tx.delete(schema.layaways)
      await tx.delete(schema.saleItems)
      await tx.delete(schema.sales)
      await tx.delete(schema.stockMovements)
      await tx.delete(schema.documentCounters)
      await tx.update(schema.warehouseStock).set({ currentStock: STOCK_BEFORE })
      await tx.update(schema.chartOfAccounts).set({ balance: '0' })
    })
  })

  it('posts the cash of two instalments of 4.000 and 6.000 exactly once when the layaway is completed', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.layaways).values({
        id: LAYAWAY_ID,
        tenantId: TENANT_ID,
        layawayNo: 'LAY-000001',
        customerId: CUSTOMER_ID,
        subtotal: '10.000',
        taxAmount: '0.000',
        total: '10.000',
        depositAmount: '0.000',
        paidAmount: '0.000',
        balanceDue: '10.000',
        status: 'active',
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.layawayItems).values({
        tenantId: TENANT_ID,
        layawayId: LAYAWAY_ID,
        itemId: ITEM_ID,
        itemName: 'Layaway Item',
        quantity: '1.000',
        unitPrice: '10.000',
        total: '10.000',
      })
    })

    const first = await callRoute(() =>
      payLayaway(
        makeRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/payments`, 'POST', {
          amount: 4,
          paymentMethod: 'cash',
        }),
        idParams(LAYAWAY_ID)
      )
    )
    expect(first.status).toBe(200)

    const second = await callRoute(() =>
      payLayaway(
        makeRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/payments`, 'POST', {
          amount: 6,
          paymentMethod: 'cash',
        }),
        idParams(LAYAWAY_ID)
      )
    )
    expect(second.status).toBe(200)

    const completed = await callRoute(() =>
      completeLayaway(
        makeRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/complete`, 'POST', {
          warehouseId: WAREHOUSE_ID,
        }),
        idParams(LAYAWAY_ID)
      )
    )
    expect(completed.status).toBe(200)

    const layawayRows = await withoutTenant((tx) =>
      tx.select().from(schema.layaways).where(eq(schema.layaways.id, LAYAWAY_ID))
    )
    expect(layawayRows[0].status).toBe('completed')

    expectCorrectAccounting(await readGlRows())
  }, 120_000)

  it('posts the cash exactly once when the layaway is created with a deposit through POST /api/layaways', async () => {
    // The create route requires a deposit of at least 10% of the total, so the
    // instalments are 4.000 and 5.000 here; the money paid is still 10.000 in total.
    const created = await callRoute(() =>
      createLayaway(
        makeRequest('http://localhost/api/layaways', 'POST', {
          customerId: CUSTOMER_ID,
          items: [{ itemId: ITEM_ID, itemName: 'Layaway Item', quantity: 1, unitPrice: 10 }],
          depositAmount: 1,
          taxAmount: 0,
        })
      )
    )
    expect(created.status).toBe(200)
    const layawayId = (created.body as { id: string }).id

    const first = await callRoute(() =>
      payLayaway(
        makeRequest(`http://localhost/api/layaways/${layawayId}/payments`, 'POST', {
          amount: 4,
          paymentMethod: 'cash',
        }),
        idParams(layawayId)
      )
    )
    expect(first.status).toBe(200)

    const second = await callRoute(() =>
      payLayaway(
        makeRequest(`http://localhost/api/layaways/${layawayId}/payments`, 'POST', {
          amount: 5,
          paymentMethod: 'cash',
        }),
        idParams(layawayId)
      )
    )
    expect(second.status).toBe(200)

    const completed = await callRoute(() =>
      completeLayaway(
        makeRequest(`http://localhost/api/layaways/${layawayId}/complete`, 'POST', {
          warehouseId: WAREHOUSE_ID,
        }),
        idParams(layawayId)
      )
    )
    expect(completed.status).toBe(200)

    const layawayRows = await withoutTenant((tx) =>
      tx.select().from(schema.layaways).where(and(eq(schema.layaways.id, layawayId), eq(schema.layaways.tenantId, TENANT_ID)))
    )
    expect(layawayRows[0].status).toBe('completed')

    expectCorrectAccounting(await readGlRows())
  }, 120_000)
})
