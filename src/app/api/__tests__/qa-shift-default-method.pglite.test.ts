/** @jest-environment node */

/**
 * The method of a legacy sale is resolved before the change is computed
 * (station QA, `default_method_before_change`).
 *
 * A client of the old shape names no method and sends only the amount the
 * cashier handed over. The server resolves the method to cash (the legacy
 * default), the money of the invoice is the total of the sale, and the change
 * is the difference between the amount handed over and that total. The change
 * is only money of the drawer when the method was resolved to cash first.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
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

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { POST as createSale } from '@/app/api/sales/route'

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

function buildSession(role: 'owner' | 'cashier' = 'owner') {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'due-store',
      tenantName: 'Due Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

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

const SHIFT_ID = '55555555-5555-4555-8555-555555555501'

function salesRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('The method of a legacy sale is resolved before the change is computed (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await seedCompany()
    await seedLedger()
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockCompanySession = buildSession('owner')
    await clearRows()
  })

  /** An open shift of the cashier: the cash of a sale needs a drawer. */
  async function seedOpenShift() {
    await db.insert(schema.posOpeningEntries).values({
      id: SHIFT_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      entryNumber: 'OPEN-000001',
      posProfileId: POS_PROFILE_ID,
      userId: USER_ID,
      warehouseId: WAREHOUSE_ID,
      status: 'open',
      openingTime: new Date('2026-12-01T08:00:00Z'),
    })
    await db.insert(schema.posOpeningBalances).values({
      tenantId: TENANT_ID,
      openingEntryId: SHIFT_ID,
      paymentMethod: 'cash',
      openingAmount: '0.000',
    })
  }

  it('records the cash of a legacy sale and the change the cashier gave back', async () => {
    await seedOpenShift()

    const res = await createSale(
      salesRequest({
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          { itemId: ITEM_ID, name: 'Guarded Item', quantity: 1, unitPrice: 10, discount: 0 },
        ],
        subtotal: 10,
        discount: 0,
        tax: 0,
        total: 10,
        // The shape of the old client: no method at all, only the amount the
        // cashier handed over.
        amountPaid: 12,
      }),
    )
    expect(res.status).toBe(200)

    const [sale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.tenantId, TENANT_ID))

    // The method was resolved to cash before the change was computed.
    expect(sale.paymentMethod).toBe('cash')
    // The money of the invoice is the total of the sale: the change is not
    // money of the invoice.
    expect(sale.paidAmount).toBe('10.000')
    // The cash the cashier handed over and the change he gave back.
    expect(sale.cashTendered).toBe('12.000')
    expect(sale.changeAmount).toBe('2.000')

    // The receipt stays gross: the change is taken out of it by the engine of
    // the shift.
    const [payment] = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, sale.id))
    expect(payment.method).toBe('cash')
    expect(payment.amount).toBe('12.000')
    expect(payment.appliedAmount).toBe('10.000')
    // The money of the sale is in the drawer of the shift of the sale.
    expect(payment.posOpeningEntryId).toBe(SHIFT_ID)
  })
})
