/** @jest-environment node */

/**
 * The drawer of a later collection (owner decision B of 2026-12-11).
 *
 * A cash collection taken later belongs to the drawer of the collector: it is
 * refused when the collector has no open shift, and the money lands in the
 * drawer of the shift that is open now, not in the drawer of the shift of the
 * invoice.
 *
 * A receipt that was written before the column existed names no shift at all:
 * it is still read through its sale, the way every receipt was read before.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let mockCloseInstant: string | undefined
let mockCloseBeforePaymentInsert: string | undefined

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    return {
      ...pool,
      async connect() {
        const client = await pool.connect()
        return {
          ...client,
          async query(q: string | { text: string; values?: unknown[]; rowMode?: 'array' }, v?: unknown[]) {
            if (mockCloseInstant && typeof q !== 'string' && q.text.includes('select to_char(statement_timestamp()')) {
              // Replace only the clock source. PostgreSQL still evaluates the production time zone expression.
              q = { ...q, text: q.text.replace('statement_timestamp()', `timestamptz '${mockCloseInstant}'`) }
            }
            if (mockCloseBeforePaymentInsert && typeof q !== 'string' && q.text.startsWith('insert into "payments"')) {
              // Place the stored cutoff between BEGIN and INSERT on PGlite's single connection.
              await client.query("update pos_closing_entries set closing_time = statement_timestamp() AT TIME ZONE 'UTC' where id = $1", [mockCloseBeforePaymentInsert])
              mockCloseBeforePaymentInsert = undefined
              await client.query('select pg_sleep(0.01)')
            }
            return client.query(q, v)
          },
        }
      },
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

/**
 * The session of the company that the routes read.
 *
 * The mock of the auth module reads this variable instead of carrying an
 * answer of its own: the route and the test always agree on the session,
 * whichever instance of the mock each of them holds.
 */
let mockCompanySession: unknown = null

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(async () => mockCompanySession),
    resolveUserId: actual.resolveUserId,
    resolveUserIdRequired: actual.resolveUserIdRequired,
  }
})

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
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

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { closeAllPools, db, withoutTenant } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { POST as addPayment } from '@/app/api/sales/[id]/payments/route'
import { GET as getShift } from '@/app/api/pos-opening-entries/[id]/route'
import { POST as closeShift } from '@/app/api/pos-opening-entries/[id]/close/route'
import { GET as getDailySummary } from '@/app/api/pos-daily-summary/route'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'
const CASH_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'

const ACCOUNTS = {
  receivable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  income: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  cash: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  cardBank: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
  stock: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
  cogs: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7',
  tax: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8',
  payable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
  advance: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10',
  cashOverShort: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12',
}
const FISCAL_YEAR_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const SETTINGS_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'

async function seedLedger() {
  await db.insert(schema.fiscalYears).values({
    id: FISCAL_YEAR_ID,
    tenantId: TENANT_ID,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
    isClosed: false,
  })

  await db.insert(schema.chartOfAccounts).values([
    { id: ACCOUNTS.receivable, tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
    { id: ACCOUNTS.income, tenantId: TENANT_ID, currency: 'KWD', name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
    { id: ACCOUNTS.cash, tenantId: TENANT_ID, currency: 'KWD', name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
    { id: ACCOUNTS.cardBank, tenantId: TENANT_ID, currency: 'KWD', name: 'Card Bank', accountNumber: '1210', rootType: 'asset', accountType: 'bank' },
    { id: ACCOUNTS.stock, tenantId: TENANT_ID, currency: 'KWD', name: 'Stock', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
    { id: ACCOUNTS.cogs, tenantId: TENANT_ID, currency: 'KWD', name: 'Cost of Goods Sold', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
    { id: ACCOUNTS.tax, tenantId: TENANT_ID, currency: 'KWD', name: 'Sales Tax Payable', accountNumber: '2110', rootType: 'liability', accountType: 'tax' },
    { id: ACCOUNTS.payable, tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
    { id: ACCOUNTS.advance, tenantId: TENANT_ID, currency: 'KWD', name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
    { id: ACCOUNTS.cashOverShort, tenantId: TENANT_ID, currency: 'KWD', name: 'Cash Over/Short', accountNumber: '5200', rootType: 'expense', accountType: 'expense_account' },
  ])

  await db.insert(schema.accountingSettings).values({
    id: SETTINGS_ID,
    tenantId: TENANT_ID,
    defaultReceivableAccountId: ACCOUNTS.receivable,
    defaultIncomeAccountId: ACCOUNTS.income,
    defaultCashAccountId: ACCOUNTS.cash,
    defaultBankAccountId: ACCOUNTS.cardBank,
    defaultStockAccountId: ACCOUNTS.stock,
    defaultCOGSAccountId: ACCOUNTS.cogs,
    defaultTaxAccountId: ACCOUNTS.tax,
    defaultPayableAccountId: ACCOUNTS.payable,
    defaultAdvanceReceivedAccountId: ACCOUNTS.advance,
    defaultCashOverShortAccountId: ACCOUNTS.cashOverShort,
    currentFiscalYearId: FISCAL_YEAR_ID,
    autoPostSales: true,
  })

  await db.insert(schema.modesOfPayment).values([
    {
      id: CASH_METHOD_ID,
      tenantId: TENANT_ID,
      name: 'Cash',
      type: 'cash',
      methodKey: 'cash',
      defaultAccountId: ACCOUNTS.cash,
      isEnabled: true,
      sortOrder: 1,
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
      tenantId: TENANT_ID,
      name: 'Card',
      type: 'bank',
      methodKey: 'card',
      defaultAccountId: ACCOUNTS.cardBank,
      isEnabled: true,
      sortOrder: 2,
    },
  ])
}

/** The company, its branch, its cashier, its register and its goods. */
async function seedCompany() {
  await db.insert(schema.tenants).values({
    id: TENANT_ID,
    name: 'Due Store',
    slug: 'due-store',
    email: 'due@example.com',
    currency: 'KWD',
    timezone: 'UTC',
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
    email: 'cashier@example.com',
    passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
    fullName: 'Cashier',
    role: 'cashier',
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
    userId: USER_ID,
  })
  await db.insert(schema.customers).values({
    id: CUSTOMER_ID,
    tenantId: TENANT_ID,
    name: 'Due Customer',
    balance: '0.000',
  })
  await db.insert(schema.items).values({
    id: ITEM_ID,
    tenantId: TENANT_ID,
    name: 'Guarded Item',
    sku: 'GRD-1',
    sellingPrice: '10.000',
    costPrice: '2.000',
    trackStock: false,
    trackSerialNumbers: false,
  })
  await db.insert(schema.warehouseStock).values({
    tenantId: TENANT_ID,
    warehouseId: WAREHOUSE_ID,
    itemId: ITEM_ID,
    currentStock: '100.000',
    minStock: '0',
  })
}

/** The rows of a test are gone before the next one starts. */
async function clearRows() {
  await db.delete(schema.posClosingReconciliation).where(eq(schema.posClosingReconciliation.tenantId, TENANT_ID))
  await db.delete(schema.posClosingEntries).where(eq(schema.posClosingEntries.tenantId, TENANT_ID))
  await db.delete(schema.idempotencyKeys)
  await db.delete(schema.activityLogs)
  await db.delete(schema.documentCounters)
  await db.delete(schema.glEntries)
  await db.delete(schema.customerCreditTransactions)
  await db.delete(schema.payments)
  await db.delete(schema.refunds)
  await db.delete(schema.saleItems)
  await db.delete(schema.sales)
  await db.delete(schema.posOpeningBalances)
  await db.delete(schema.posOpeningEntries)
}

const COLLECTOR_ID = '22222222-2222-4222-8222-222222222223'
const COLLECTOR_PROFILE_ID = '44444444-4444-4444-8444-444444444445'
const BRANCH_B_ID = 'b0000000-0000-4000-8000-000000000002'
const WAREHOUSE_B_ID = '33333333-3333-4333-8333-333333333334'
const COLLECTOR_PROFILE_B_ID = '44444444-4444-4444-8444-444444444446'
const SHIFT_ORIGINAL_ID = '55555555-5555-4555-8555-555555555501'
const SHIFT_COLLECTOR_ID = '55555555-5555-4555-8555-555555555502'
const SALE_ID = '99999999-9999-4999-8999-999999999901'
const LEGACY_SALE_ID = '99999999-9999-4999-8999-999999999902'

function paymentsRequest(saleId: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${saleId}/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** The session of the collector. */
function buildCollectorSession() {
  return {
    user: {
      id: COLLECTOR_ID,
      accountId: null,
      email: 'collector@example.com',
      name: 'Collector',
      role: 'owner' as const,
      tenantId: TENANT_ID,
      tenantSlug: 'due-store',
      tenantName: 'Due Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

describe('The drawer of a later collection follows the collector (PGlite)', () => {
  beforeAll(async () => {
    // Match Drizzle's node-postgres text parser for timestamp without time zone.
    pglite = await createMigratedPglite({ parsers: { 1114: value => value } })
    await seedCompany()
    await seedLedger()

    // The collector is a second cashier of the company, with a register of
    // his own.
    await db.insert(schema.users).values({
      id: COLLECTOR_ID,
      tenantId: TENANT_ID,
      email: 'collector@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Collector',
      role: 'cashier',
    })
    await db.insert(schema.posProfiles).values({
      id: COLLECTOR_PROFILE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Second POS',
      warehouseId: WAREHOUSE_ID,
      allowRateChange: true,
      allowDiscountChange: true,
      maxDiscountPercent: '100',
    })
    await db.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: COLLECTOR_PROFILE_ID,
      userId: COLLECTOR_ID,
    })

    // A second branch of the company, with a stock location and a register of
    // its own: the collector may work there as well.
    await db.insert(schema.branches).values({
      id: BRANCH_B_ID,
      tenantId: TENANT_ID,
      activityId: BRANCH_ID,
      name: 'Second',
      code: 'SECOND',
      isDefault: false,
      isActive: true,
    })
    await db.insert(schema.warehouses).values({
      id: WAREHOUSE_B_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_B_ID,
      name: 'Second',
      code: 'SECOND',
      isDefault: false,
    })
    await db.insert(schema.posProfiles).values({
      id: COLLECTOR_PROFILE_B_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_B_ID,
      name: 'Second POS',
      warehouseId: WAREHOUSE_B_ID,
      allowRateChange: true,
      allowDiscountChange: true,
      maxDiscountPercent: '100',
    })
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockCompanySession = buildCollectorSession()
    await clearRows()
  })

  afterEach(async () => {
    mockCloseInstant = undefined
    mockCloseBeforePaymentInsert = undefined
    jest.restoreAllMocks()
    jest.useRealTimers()
    await pglite.exec("SET TIME ZONE 'UTC'")
    await db.update(schema.tenants).set({ timezone: 'UTC' }).where(eq(schema.tenants.id, TENANT_ID))
  })

  /** A shift of a cashier, with the cash it was opened with. */
  async function seedShift(options: {
    id: string
    userId: string
    posProfileId: string
    status: 'open' | 'closed'
    openingAmount: string
    branchId?: string
    warehouseId?: string
  }) {
    await db.insert(schema.posOpeningEntries).values({
      id: options.id,
      tenantId: TENANT_ID,
      branchId: options.branchId ?? BRANCH_ID,
      entryNumber: `OPEN-${options.id.slice(-3)}`,
      posProfileId: options.posProfileId,
      userId: options.userId,
      warehouseId: options.warehouseId ?? WAREHOUSE_ID,
      status: options.status,
      openingTime: new Date('2026-12-01T08:00:00Z'),
    })
    await db.insert(schema.posOpeningBalances).values({
      tenantId: TENANT_ID,
      openingEntryId: options.id,
      paymentMethod: 'cash',
      openingAmount: options.openingAmount,
    })
  }

  /** The drawer of a shift, read the way the close of a shift reads it. */
  async function drawerOf(shiftId: string) {
    const entry = await loadShiftDrawerEntry(db, TENANT_ID, shiftId)
    if (!entry) throw new Error(`the shift ${shiftId} does not exist`)
    return computeShiftDrawerSummary({
      db,
      tenantId: TENANT_ID,
      entry,
      currency: 'KWD',
    })
  }

  async function seedElectronicInvoice() {
    await db.insert(schema.sales).values({
      id: SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-ELECTRONIC',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '0.000',
      paymentMethod: 'credit',
      status: 'pending',
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
      posOpeningEntryId: SHIFT_ORIGINAL_ID,
    })
  }

  async function seedInvoiceShift() {
    await seedShift({
      id: SHIFT_ORIGINAL_ID,
      userId: USER_ID,
      posProfileId: POS_PROFILE_ID,
      status: 'closed',
      openingAmount: '10.000',
    })
    await seedElectronicInvoice()
  }

  async function collect(body: Record<string, unknown>) {
    const response = await addPayment(paymentsRequest(SALE_ID, body), {
      params: Promise.resolve({ id: SALE_ID }),
    })
    expect({ status: response.status, body: await response.json() }).toMatchObject({ status: 200 })
    return db.select().from(schema.payments).where(and(
      eq(schema.payments.tenantId, TENANT_ID),
      eq(schema.payments.saleId, SALE_ID),
    ))
  }

  it('returns 400 GL_ACCOUNTS_MISSING without writing a late KNET collection when auto-posting is on and no bank exists', async () => {
    await seedInvoiceShift()
    const settings = eq(schema.accountingSettings.tenantId, TENANT_ID)
    const bank = and(eq(schema.chartOfAccounts.tenantId, TENANT_ID), eq(schema.chartOfAccounts.id, ACCOUNTS.cardBank))
    await db.update(schema.accountingSettings).set({ autoPostSales: true, defaultBankAccountId: null }).where(settings)
    await db.update(schema.chartOfAccounts).set({ accountType: 'cash' }).where(bank)
    try {
      const response = await addPayment(paymentsRequest(SALE_ID, { amount: 5, method: 'knet' }), {
        params: Promise.resolve({ id: SALE_ID }),
      })
      expect({ status: response.status, body: await response.json() }).toMatchObject({
        status: 400, body: { code: 'GL_ACCOUNTS_MISSING' },
      })
      expect(await db.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))).toHaveLength(0)
      expect(await db.select().from(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_ID))).toHaveLength(0)
      expect(await db.select({ paidAmount: schema.sales.paidAmount }).from(schema.sales).where(and(
        eq(schema.sales.tenantId, TENANT_ID), eq(schema.sales.id, SALE_ID),
      ))).toEqual([{ paidAmount: '0.000' }])
    } finally {
      await db.update(schema.chartOfAccounts).set({ accountType: 'bank' }).where(bank)
      await db.update(schema.accountingSettings).set({ defaultBankAccountId: ACCOUNTS.cardBank }).where(settings)
    }
  })

  it.each(['card', 'knet', 'bank_transfer'])('counts a later %s collection once in the collector shift', async (method) => {
    await seedInvoiceShift()
    await seedShift({
      id: SHIFT_COLLECTOR_ID,
      userId: COLLECTOR_ID,
      posProfileId: COLLECTOR_PROFILE_ID,
      status: 'open',
      openingAmount: '3.000',
    })
    expect(await collect({ amount: 5, method, reference: 'terminal-1' })).toEqual([
      expect.objectContaining({ method, amount: '5.000', posOpeningEntryId: SHIFT_COLLECTOR_ID }),
    ])
    const collector = await drawerOf(SHIFT_COLLECTOR_ID)
    const original = await drawerOf(SHIFT_ORIGINAL_ID)
    // The money of the collection is in the drawer of the collector, and it is
    // counted once. It is not a transaction of the shift: the invoice belongs
    // to the drawer of the other shift (fix round 2, P2-8).
    expect(collector.methodTotals[method]).toMatchObject({ sales: '5.000', netSales: '5.000', transactionCount: 0 })
    expect(collector.keptByMethod[method]).toBe('5.000')
    expect(collector.totalSales).toBe('0.000')
    expect(original.methodTotals[method]?.sales ?? '0.000').toBe('0.000')
    expect(collector.expectedByMethod[method]).toBe('5.000')
    expect(original.expectedByMethod[method] ?? '0.000').toBe('0.000')
    expect(collector.expectedCash).toBe('3.000')
    expect(original.expectedCash).toBe('10.000')
  })

  it.each([
    ['card', 'absent'], ['knet', 'absent'], ['bank_transfer', 'absent'],
    ['card', 'closed'], ['card', 'other branch'],
  ] as const)('accepts %s with a collector shift %s', async (method, scenario) => {
    await seedInvoiceShift()
    if (scenario !== 'absent') {
      const otherBranch = scenario === 'other branch'
      await seedShift({
        id: SHIFT_COLLECTOR_ID,
        userId: COLLECTOR_ID,
        posProfileId: otherBranch ? COLLECTOR_PROFILE_B_ID : COLLECTOR_PROFILE_ID,
        status: otherBranch ? 'open' : 'closed',
        openingAmount: '0.000',
        branchId: otherBranch ? BRANCH_B_ID : BRANCH_ID,
        warehouseId: otherBranch ? WAREHOUSE_B_ID : WAREHOUSE_ID,
      })
    }
    expect(await collect({ amount: 5, method, reference: 'terminal-2' })).toEqual([
      expect.objectContaining({ method, posOpeningEntryId: null }),
    ])
  })

  it('excludes an unassigned KNET receipt and its overpayment from a cutoff after BEGIN', async () => {
    await seedInvoiceShift()
    const [closing] = await db.insert(schema.posClosingEntries).values({
      tenantId: TENANT_ID, branchId: BRANCH_ID, entryNumber: 'CLOSE-ORIGINAL',
      openingEntryId: SHIFT_ORIGINAL_ID, posProfileId: POS_PROFILE_ID, userId: USER_ID,
      openingTime: new Date('2026-12-01T08:00:00Z'), status: 'submitted',
    }).returning({ id: schema.posClosingEntries.id })
    mockCloseBeforePaymentInsert = closing.id

    expect(await collect({ amount: 12, method: 'knet', addOverpaymentToCredit: true })).toEqual([
      expect.objectContaining({ posOpeningEntryId: null }),
    ])
    expect(mockCloseBeforePaymentInsert).toBeUndefined()
    const rows = await pglite.query(`
      select p.created_at > s.closing_time as payment_after,
             c.created_at > s.closing_time as credit_after
      from pos_closing_entries s
      join payments p on p.sale_id = $1
      join customer_credit_transactions c on c.reference_id = p.sale_id and c.type = 'overpayment'
      where s.id = $2`, [SALE_ID, closing.id])
    expect(rows.rows).toEqual([{ payment_after: true, credit_after: true }])

    const detail = await getShift(new NextRequest(`http://localhost/api/pos-opening-entries/${SHIFT_ORIGINAL_ID}`), {
      params: Promise.resolve({ id: SHIFT_ORIGINAL_ID }),
    })
    expect(detail.status).toBe(200)
    const { paymentMethodBreakdown } = await detail.json()
    expect(paymentMethodBreakdown.salesByMethod.knet?.sales ?? 0).toBe(0)
  })

  const clockScenarios = ['Asia/Kuwait database session', 'app clock 3 minutes behind'] as const

  async function setDatabaseClock(scenario: typeof clockScenarios[number]) {
    // The PGlite adapter bypasses pg startup options. Begin with a backend
    // whose session defaults can differ from the app's transaction settings.
    await pglite.exec(scenario === 'Asia/Kuwait database session'
      ? "SET TIME ZONE 'Asia/Kuwait'"
      : "SET TIME ZONE 'UTC'")
  }

  async function setAppClock(scenario: typeof clockScenarios[number]) {
    if (scenario === 'app clock 3 minutes behind') {
      const realNow = Date.now
      jest.useFakeTimers({
        now: realNow() - 180_000,
        advanceTimers: true,
        doNotFake: [
          'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate',
          'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
        ],
      })
      // Intentionally keep Date.now() unskewed for PGlite's WASM host clock.
      jest.spyOn(Date, 'now').mockImplementation(realNow)
      const result = await pglite.query<{ db_ms: number }>(
        'SELECT extract(epoch FROM clock_timestamp())::float8 * 1000 AS db_ms',
      )
      expect(result.rows[0].db_ms - new Date().getTime()).toBeGreaterThanOrEqual(179_000)
    }
  }

  async function expectCloseAndReports(options: {
    expectedCash: number
    knet?: number
    cashBreakdown?: { sales?: number; returns?: number }
    transactionCount: number
  }) {
    const { expectedCash, knet, transactionCount } = options
    const amounts = { cash: expectedCash, ...(knet === undefined ? {} : { knet }) }
    const actualAmounts = Object.entries(amounts).map(([paymentMethod, amount]) => ({ paymentMethod, amount }))
    const reconciledMethod = knet === undefined ? 'cash' : 'knet'
    const reconciledAmount = (knet ?? expectedCash).toFixed(3)
    const url = `http://localhost/api/pos-opening-entries/${SHIFT_COLLECTOR_ID}`
    const params = { params: Promise.resolve({ id: SHIFT_COLLECTOR_ID }) }
    const response = await closeShift(new NextRequest(`${url}/close`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actualAmounts }),
    }), params)
    const closing = await response.json()
    expect({ status: response.status, body: closing }).toMatchObject({
      status: 200,
      body: {
        reconciliation: expect.arrayContaining([
          expect.objectContaining({ paymentMethod: reconciledMethod, expectedAmount: reconciledAmount, actualAmount: reconciledAmount, variance: 0 }),
        ]),
        summary: { totalTransactions: transactionCount },
        paymentMethodBreakdown: { expectedAmounts: amounts },
      },
    })

    const detail = await getShift(new NextRequest(url), params)
    expect({ status: detail.status, body: await detail.json() }).toMatchObject({
      status: 200,
      body: {
        status: 'closed',
        paymentMethodBreakdown: {
          expectedAmounts: amounts,
          salesByMethod: knet === undefined
            ? { cash: options.cashBreakdown }
            : { knet: { sales: knet, transactionCount: 0 } },
        },
      },
    })

    const date = new Date(closing.closingEntry.closingTime).toISOString().slice(0, 10)
    const summary = await getDailySummary(new NextRequest(`http://localhost/api/pos-daily-summary?date=${date}`))
    const expectedReconciliation = expect.objectContaining({
      paymentMethod: reconciledMethod, expectedAmount: reconciledAmount, actualAmount: reconciledAmount, variance: '0.000',
    })
    expect({ status: summary.status, body: await summary.json() }).toMatchObject({
      status: 200,
      body: {
        totalShifts: 1,
        paymentMethodBreakdown: expect.arrayContaining([expectedReconciliation]),
        shifts: [{ id: closing.closingEntry.id, reconciliation: expect.arrayContaining([expectedReconciliation]) }],
      },
    })
  }

  it.each(clockScenarios)('keeps a late KNET collection in reconciliation, detail and daily summary with %s', async (scenario) => {
    await setDatabaseClock(scenario)
    await seedInvoiceShift()
    await seedShift({
      id: SHIFT_COLLECTOR_ID, userId: COLLECTOR_ID, posProfileId: COLLECTOR_PROFILE_ID,
      status: 'open', openingAmount: '0.000',
    })
    await collect({ amount: 5, method: 'knet' })

    await setAppClock(scenario)
    await expectCloseAndReports({ expectedCash: 0, knet: 5, transactionCount: 0 })
  })

  it.each([
    ['2026-12-16T19:30:00Z', '2026-12-16', 'Asia/Kuwait'],
    ['2026-12-16T21:30:00Z', '2026-12-17', 'UTC'],
  ])('reports a Kuwait close at %s and posts variance on civil date %s', async (instant, civilDate, sessionZone) => {
    await db.update(schema.tenants).set({ timezone: 'Asia/Kuwait' }).where(eq(schema.tenants.id, TENANT_ID))
    await seedShift({
      id: SHIFT_COLLECTOR_ID, userId: COLLECTOR_ID, posProfileId: COLLECTOR_PROFILE_ID,
      status: 'open', openingAmount: '10.000',
    })
    await pglite.exec(`SET TIME ZONE '${sessionZone}'`)
    mockCloseInstant = instant
    const close = await closeShift(new NextRequest(`http://localhost/api/pos-opening-entries/${SHIFT_COLLECTOR_ID}/close`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actualAmounts: [{ paymentMethod: 'cash', amount: 11 }] }),
    }), { params: Promise.resolve({ id: SHIFT_COLLECTOR_ID }) })
    expect({ status: close.status, body: await close.json() }).toMatchObject({ status: 200 })

    const summary = await getDailySummary(new NextRequest(`http://localhost/api/pos-daily-summary?date=${civilDate}`))
    expect(await summary.json()).toMatchObject({ totalShifts: 1, shifts: [{ closingTime: new Date(instant).toISOString() }] })
    const entries = await db.select({ postingDate: schema.glEntries.postingDate }).from(schema.glEntries)
    expect(entries).toEqual([{ postingDate: civilDate }, { postingDate: civilDate }])
  })

  it.each(clockScenarios)('keeps a late cash refund in reconciliation, detail and daily summary with %s', async (scenario) => {
    await setDatabaseClock(scenario)
    await seedShift({
      id: SHIFT_COLLECTOR_ID, userId: COLLECTOR_ID, posProfileId: COLLECTOR_PROFILE_ID,
      status: 'open', openingAmount: '10.000',
    })
    // Keep the return header before either cutoff so only the refund filter is exercised.
    await db.insert(schema.sales).values({
      id: SALE_ID, tenantId: TENANT_ID, branchId: BRANCH_ID, invoiceNo: 'INV-RETURN',
      subtotal: '-4.000', total: '-4.000', paidAmount: '-4.000', paymentMethod: 'cash',
      status: 'completed', isReturn: true, createdBy: COLLECTOR_ID,
      posOpeningEntryId: SHIFT_COLLECTOR_ID, createdAt: new Date('2026-12-01T09:00:00Z'),
    })
    await withoutTenant(tx => tx.insert(schema.refunds).values({
      tenantId: TENANT_ID, branchId: BRANCH_ID, saleId: SALE_ID, method: 'cash', amount: '4.000',
    }))

    await setAppClock(scenario)
    await expectCloseAndReports({ expectedCash: 6, cashBreakdown: { returns: 4 }, transactionCount: 1 })
  })

  it.each(clockScenarios)('keeps a late customer credit in reconciliation, detail and daily summary with %s', async (scenario) => {
    await setDatabaseClock(scenario)
    await seedShift({
      id: SHIFT_COLLECTOR_ID, userId: COLLECTOR_ID, posProfileId: COLLECTOR_PROFILE_ID,
      status: 'open', openingAmount: '0.000',
    })
    const beforeCutoff = new Date('2026-12-01T09:00:00Z')
    await db.insert(schema.sales).values({
      id: SALE_ID, tenantId: TENANT_ID, branchId: BRANCH_ID, invoiceNo: 'INV-OVERPAYMENT',
      subtotal: '10.000', total: '10.000', paidAmount: '10.000', paymentMethod: 'cash',
      status: 'completed', customerId: CUSTOMER_ID, createdBy: COLLECTOR_ID,
      posOpeningEntryId: SHIFT_COLLECTOR_ID, createdAt: beforeCutoff,
    })
    // Keep the receipt before either cutoff so only the credit filter is exercised.
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID, branchId: BRANCH_ID, saleId: SALE_ID, method: 'cash',
      amount: '12.000', appliedAmount: '10.000', posOpeningEntryId: SHIFT_COLLECTOR_ID, createdAt: beforeCutoff,
    })
    await withoutTenant(tx => tx.insert(schema.customerCreditTransactions).values({
      tenantId: TENANT_ID, customerId: CUSTOMER_ID, type: 'overpayment', amount: '2.000',
      balanceAfter: '2.000', referenceType: 'sale', referenceId: SALE_ID, createdBy: COLLECTOR_ID,
    }))

    await setAppClock(scenario)
    await expectCloseAndReports({ expectedCash: 12, cashBreakdown: { sales: 12 }, transactionCount: 1 })
  })

  it('keeps a late collection without creating a voucher when auto-posting is off', async () => {
    await seedInvoiceShift()
    const settings = eq(schema.accountingSettings.tenantId, TENANT_ID)
    await db.update(schema.accountingSettings).set({ autoPostSales: false }).where(settings)
    try {
      expect(await collect({ amount: 5, method: 'knet' })).toHaveLength(1)
      expect(await db.select().from(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_ID)))
        .toHaveLength(0)
    } finally {
      await db.update(schema.accountingSettings).set({ autoPostSales: true }).where(settings)
    }
  })

  it('leaves store credit unassigned even with a collector shift', async () => {
    await seedInvoiceShift()
    await seedShift({
      id: SHIFT_COLLECTOR_ID,
      userId: COLLECTOR_ID,
      posProfileId: COLLECTOR_PROFILE_ID,
      status: 'open',
      openingAmount: '0.000',
    })
    await db.update(schema.customers).set({ balance: '5.000' }).where(and(
      eq(schema.customers.tenantId, TENANT_ID),
      eq(schema.customers.id, CUSTOMER_ID),
    ))
    expect(await collect({ amount: 0, creditAmount: 5, method: 'card' })).toEqual([
      expect.objectContaining({ method: 'credit', amount: '5.000', posOpeningEntryId: null }),
    ])
    expect((await drawerOf(SHIFT_COLLECTOR_ID)).expectedCash).toBe('0.000')
  })

  it('cannot stamp a collector shift on an invoice from another tenant', async () => {
    const foreignTenantId = 'f2000000-0000-4000-8000-000000000001'
    const foreignBranchId = 'f2000000-0000-4000-8000-000000000002'
    await db.insert(schema.tenants).values({
      id: foreignTenantId, name: 'Other store', slug: 'foreign-collection', email: 'other@example.com',
    })
    await db.insert(schema.activities).values({
      id: foreignBranchId, tenantId: foreignTenantId, name: 'Retail', businessType: 'retail',
    })
    await db.insert(schema.branches).values({
      id: foreignBranchId, tenantId: foreignTenantId, activityId: foreignBranchId, name: 'Other', code: 'OTHER',
    })
    await db.insert(schema.sales).values({
      id: SALE_ID, tenantId: foreignTenantId, branchId: foreignBranchId, invoiceNo: 'OTHER-001',
      subtotal: '10.000', total: '10.000', paidAmount: '0.000', status: 'pending',
    })
    await seedShift({
      id: SHIFT_COLLECTOR_ID, userId: COLLECTOR_ID, posProfileId: COLLECTOR_PROFILE_ID,
      status: 'open', openingAmount: '0.000',
    })
    const response = await addPayment(paymentsRequest(SALE_ID, { amount: 5, method: 'card' }), {
      params: Promise.resolve({ id: SALE_ID }),
    })
    expect(response.status).toBe(404)
    expect(await db.select().from(schema.payments).where(and(
      eq(schema.payments.tenantId, foreignTenantId), eq(schema.payments.saleId, SALE_ID),
    ))).toHaveLength(0)
    expect((await drawerOf(SHIFT_COLLECTOR_ID)).keptByMethod.card ?? '0.000').toBe('0.000')
  })

  it('puts a later cash collection in the drawer of the collector', async () => {
    // The shift that was open when the invoice was made is closed now.
    await seedShift({
      id: SHIFT_ORIGINAL_ID,
      userId: USER_ID,
      posProfileId: POS_PROFILE_ID,
      status: 'closed',
      openingAmount: '10.000',
    })
    // The collector has a shift of his own, and it is open.
    await seedShift({
      id: SHIFT_COLLECTOR_ID,
      userId: COLLECTOR_ID,
      posProfileId: COLLECTOR_PROFILE_ID,
      status: 'open',
      openingAmount: '0.000',
    })
    // The invoice was created without a shift of its own.
    await db.insert(schema.sales).values({
      id: SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-DUE-002',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '0.000',
      paymentMethod: 'cash',
      status: 'partial',
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
    })

    const res = await addPayment(
      paymentsRequest(SALE_ID, { amount: 5, method: 'cash' }),
      { params: Promise.resolve({ id: SALE_ID }) },
    )
    expect(res.status).toBe(200)

    // The receipt names the shift of the collector.
    const [payment] = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, SALE_ID))
    expect(payment.method).toBe('cash')
    expect(payment.amount).toBe('5.000')
    expect(payment.posOpeningEntryId).toBe(SHIFT_COLLECTOR_ID)

    // The cash is in the drawer of the collector.
    const collectorDrawer = await drawerOf(SHIFT_COLLECTOR_ID)
    expect(collectorDrawer.expectedCash).toBe('5.000')
    // It is not a sale of the shift of the collector: it is money that was
    // collected against an invoice of another drawer.
    expect(collectorDrawer.totalSales).toBe('0.000')

    // The drawer of the original shift holds its own opening balance only:
    // the collection was taken in another drawer.
    const originalDrawer = await drawerOf(SHIFT_ORIGINAL_ID)
    expect(originalDrawer.expectedCash).toBe('10.000')
  })

  it.each(['no shift', 'another branch'])('refuses a cash collection when the collector has %s (fix round 2, P1-6)', async (scenario) => {
    if (scenario === 'another branch') {
      // The shift of the collector is open, but in the SECOND branch: the
      // invoice belongs to the first one.
      await seedShift({
        id: SHIFT_COLLECTOR_ID,
        userId: COLLECTOR_ID,
        posProfileId: COLLECTOR_PROFILE_B_ID,
        status: 'open',
        openingAmount: '0.000',
        branchId: BRANCH_B_ID,
        warehouseId: WAREHOUSE_B_ID,
      })
    }
    await db.insert(schema.sales).values({
      id: SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-DUE-005',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '0.000',
      paymentMethod: 'cash',
      status: 'partial',
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
    })

    const res = await addPayment(
      paymentsRequest(SALE_ID, { amount: 5, method: 'cash' }),
      { params: Promise.resolve({ id: SALE_ID }) },
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('OPEN_SHIFT_REQUIRED')

    // Nothing was written, and no money landed in the drawer of another branch.
    const rows = await db
      .select()
      .from(schema.payments)
      .where(and(eq(schema.payments.tenantId, TENANT_ID), eq(schema.payments.saleId, SALE_ID)))
    expect(rows).toHaveLength(0)
  })

  it('answers 409 SHIFT_NOT_OPEN when the shift of the collector closed meanwhile (fix round 2, P2-10)', async () => {
    // The collector worked in the branch of the invoice and his shift closed.
    await seedShift({
      id: SHIFT_COLLECTOR_ID,
      userId: COLLECTOR_ID,
      posProfileId: COLLECTOR_PROFILE_ID,
      status: 'closed',
      openingAmount: '0.000',
    })
    await db.insert(schema.sales).values({
      id: SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-DUE-006',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '0.000',
      paymentMethod: 'cash',
      status: 'partial',
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
    })

    const res = await addPayment(
      paymentsRequest(SALE_ID, { amount: 5, method: 'cash' }),
      { params: Promise.resolve({ id: SALE_ID }) },
    )

    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.reason).toBe('SHIFT_NOT_OPEN')

    const rows = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, SALE_ID))
    expect(rows).toHaveLength(0)
  })

  it('keeps a receipt that names no shift in the drawer of the shift of its sale', async () => {
    await seedShift({
      id: SHIFT_ORIGINAL_ID,
      userId: USER_ID,
      posProfileId: POS_PROFILE_ID,
      status: 'open',
      openingAmount: '0.000',
    })

    // The sale belongs to the shift.
    await db.insert(schema.sales).values({
      id: LEGACY_SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-DUE-003',
      subtotal: '7.000',
      total: '7.000',
      paidAmount: '7.000',
      paymentMethod: 'cash',
      status: 'completed',
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
      posOpeningEntryId: SHIFT_ORIGINAL_ID,
    })
    // The receipt was written before the column existed: it names no shift,
    // and it is read through its sale.
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: LEGACY_SALE_ID,
      branchId: BRANCH_ID,
      method: 'cash',
      amount: '7.000',
      appliedAmount: '7.000',
      receivedBy: USER_ID,
      posOpeningEntryId: null,
    })

    const drawer = await drawerOf(SHIFT_ORIGINAL_ID)
    expect(drawer.expectedCash).toBe('7.000')
  })

  it('does not read the header of a sale whose every receipt was collected in another drawer', async () => {
    await seedShift({
      id: SHIFT_ORIGINAL_ID,
      userId: USER_ID,
      posProfileId: POS_PROFILE_ID,
      status: 'open',
      openingAmount: '0.000',
    })
    await seedShift({
      id: SHIFT_COLLECTOR_ID,
      userId: COLLECTOR_ID,
      posProfileId: COLLECTOR_PROFILE_ID,
      status: 'open',
      openingAmount: '0.000',
    })

    // The invoice belongs to the original shift and carried no receipt of its
    // own: it was paid later, in the drawer of the collector.
    await db.insert(schema.sales).values({
      id: SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-DUE-004',
      subtotal: '5.000',
      total: '5.000',
      paidAmount: '5.000',
      paymentMethod: 'cash',
      status: 'completed',
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
      posOpeningEntryId: SHIFT_ORIGINAL_ID,
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: SALE_ID,
      branchId: BRANCH_ID,
      method: 'cash',
      amount: '5.000',
      appliedAmount: '5.000',
      receivedBy: COLLECTOR_ID,
      posOpeningEntryId: SHIFT_COLLECTOR_ID,
    })

    // The money is in the drawer of the collector...
    const collectorDrawer = await drawerOf(SHIFT_COLLECTOR_ID)
    expect(collectorDrawer.expectedCash).toBe('5.000')

    // ...and the drawer of the original shift does not read the header of the
    // sale as money of its own: the only receipt of that sale names the shift
    // of the collector, so the header would count the same money twice.
    const originalDrawer = await drawerOf(SHIFT_ORIGINAL_ID)
    expect(originalDrawer.expectedCash).toBe('0.000')
  })
})
