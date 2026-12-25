/** @jest-environment node */

/**
 * Two payment entries over the same debt (stage 3 critique, item 1).
 *
 * A draft carries the balance the screen sent when it was written. Two
 * drafts of 5.000 are written against an invoice of 5.000 while that invoice
 * still owes 5.000: the balance of the screen was true when it was read.
 *
 * The first submit posts the money. The second submit finds the invoice
 * settled and is refused, and no line of the ledger is written for it.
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
import { POST as createPaymentEntry } from '@/app/api/accounting/payment-entries/route'
import { POST as submitPaymentEntry } from '@/app/api/accounting/payment-entries/[id]/submit/route'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'
const CASH_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'
const CARD_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2'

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

const SALE_ID = '99999999-9999-4999-8999-999999999901'

function entryRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/accounting/payment-entries', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function submitRequest(): NextRequest {
  return new NextRequest('http://localhost/api/accounting/payment-entries/submit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  })
}

/** The body of a draft of 5.000 against the invoice. */
function draftBody() {
  return {
    paymentType: 'receive',
    postingDate: '2026-12-11',
    partyType: 'customer',
    partyId: CUSTOMER_ID,
    partyName: 'Due Customer',
    // R09: customer payment entries are non-cash only; cash receipts go through direct invoice payment.
    paidFromAccountId: ACCOUNTS.receivable,
    paidToAccountId: ACCOUNTS.cardBank,
    modeOfPaymentId: CARD_METHOD_ID,
    paidAmount: '5.000',
    receivedAmount: '5.000',
    references: [
      {
        referenceType: 'sale',
        referenceId: SALE_ID,
        totalAmount: '5.000',
        // The balance the screen sent: the invoice still owes 5.000.
        outstandingAmount: '5.000',
        allocatedAmount: '5.000',
      },
    ],
  }
}

describe('Two payment entries over the same debt are serialized (PGlite)', () => {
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

  /** An invoice of 5.000 that owes its whole total. */
  async function seedInvoice() {
    await db.insert(schema.sales).values({
      id: SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-DUE-001',
      subtotal: '5.000',
      total: '5.000',
      paidAmount: '0.000',
      paymentMethod: 'card',
      status: 'partial',
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
    })
  }

  /** The lines of the ledger of the company. */
  async function glRows() {
    return db
      .select({ id: schema.glEntries.id, debit: schema.glEntries.debit, credit: schema.glEntries.credit })
      .from(schema.glEntries)
      .where(eq(schema.glEntries.tenantId, TENANT_ID))
  }

  it('refuses to submit a draft after its invoice was voided', async () => {
    await seedInvoice()
    const draft = await createPaymentEntry(entryRequest(draftBody()))
    expect(draft.status).toBe(201)
    const { id } = await draft.json()

    await db.update(schema.sales).set({ status: 'void', voidedAt: new Date() })
      .where(eq(schema.sales.id, SALE_ID))

    const refused = await submitPaymentEntry(submitRequest(), { params: Promise.resolve({ id }) })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ code: 'SALE_NOT_PAYABLE', saleId: SALE_ID })
    expect(await glRows()).toHaveLength(0)
    expect(await db.select().from(schema.paymentLedger)).toHaveLength(0)
    const [sale] = await db.select().from(schema.sales).where(eq(schema.sales.id, SALE_ID))
    expect(sale).toMatchObject({ status: 'void', paidAmount: '0.000' })
    const [entry] = await db.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, id))
    expect(entry.status).toBe('draft')
  })

  it('refuses the second submit of two drafts over the same debt and posts nothing', async () => {
    await seedInvoice()

    // Both drafts are written while the invoice still owes 5.000.
    const first = await createPaymentEntry(entryRequest(draftBody()))
    expect(first.status).toBe(201)
    const firstBody = await first.json()

    const second = await createPaymentEntry(entryRequest(draftBody()))
    expect(second.status).toBe(201)
    const secondBody = await second.json()

    // A draft is not money: nothing of it is in the ledger.
    expect(await glRows()).toHaveLength(0)

    // The first submit posts the money of the invoice.
    const submitted = await submitPaymentEntry(submitRequest(), {
      params: Promise.resolve({ id: firstBody.id }),
    })
    expect(submitted.status).toBe(200)

    const ledger = await glRows()
    expect(ledger).toHaveLength(2)

    const [sale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, SALE_ID))
    expect(sale.paidAmount).toBe('5.000')
    expect(sale.status).toBe('completed')

    // The second submit finds the invoice settled: it is refused, and the
    // balance it was written with is the balance of the screen, not the one of
    // the invoice.
    const refused = await submitPaymentEntry(submitRequest(), {
      params: Promise.resolve({ id: secondBody.id }),
    })
    expect(refused.status).toBe(400)
    const refusedBody = await refused.json()
    expect(refusedBody.code).toBe('AMOUNT_OVER_OUTSTANDING')
    expect(refusedBody.saleId).toBe(SALE_ID)
    // The invoice owes nothing any more: the money module writes the zero of
    // the outstanding as it is.
    expect(refusedBody.outstanding).toBe('0')

    // Nothing of the second draft reached the ledger.
    expect(await glRows()).toHaveLength(2)

    const [afterSale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, SALE_ID))
    expect(afterSale.paidAmount).toBe('5.000')

    // The draft that was refused is still a draft.
    const [entry] = await db
      .select()
      .from(schema.paymentEntries)
      .where(eq(schema.paymentEntries.id, secondBody.id))
    expect(entry.status).toBe('draft')

    // The ledger of the customer carries the money of the first draft only.
    const customerLedger = await db
      .select({ id: schema.paymentLedger.id })
      .from(schema.paymentLedger)
      .where(eq(schema.paymentLedger.tenantId, TENANT_ID))
    expect(customerLedger).toHaveLength(1)
  })
})
