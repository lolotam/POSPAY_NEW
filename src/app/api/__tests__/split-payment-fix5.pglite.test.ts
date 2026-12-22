/** @jest-environment node */

/**
 * Station 3.4, round 5: the findings of the final review.
 *
 * One test per finding:
 * - P0: the void of an original sale that has an active return is refused;
 * - P1-a: a refund that went to the store credit of the customer takes the
 *   money of the tender it came from off the cap of that tender;
 * - P1-b: the manual collection and the report of the outstanding invoices
 *   read the receivable the returns already took down;
 * - P1-c: the amount of a return is the amount the server computes, and the
 *   screen of the return computes it the same way;
 * - P1-d: the remainder of the rounding of the split never passes the cap of
 *   the last tender;
 * - P1-e: a sale that is paid with the store credit of the customer alone
 *   travels with the credit and without a tender of zero;
 * - P1-f: the report by payment method has a row of its own for the money
 *   that was not collected.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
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

// The session of the test is a company session of the seeded user. The
// resolution of the user is stubbed with the id of the row the test seeds:
// loading the real module inside the factory would load the database module
// before this mock is ready, and the routes that read the session through
// the database module would see no session at all.
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserId: jest.fn(async () => '22222222-2222-4222-8222-222222222222'),
  resolveUserIdRequired: jest.fn(async () => '22222222-2222-4222-8222-222222222222'),
}))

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
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { sumMoney } from '@/lib/money'
import { computeReturnAmount, type ReturnSourceLine } from '@/lib/sales/return-amount'
import { POST as createSale } from '@/app/api/sales/route'
import { GET as getSale, PUT as voidSale } from '@/app/api/sales/[id]/route'
import { POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'
import { GET as outstandingInvoices } from '@/app/api/accounting/payment-entries/outstanding-invoices/route'
import { GET as getSalesSummaryRoute } from '@/app/api/reports/sales-summary/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
/** The shift the cashier of the suite works in (owner decision A of 2026-12-11). */
const CASHIER_SHIFT_ID = '55555555-5555-4555-8555-555555555555'

/** The line of 4.000, the line of 6.000, two lines of 10.000 and the tiny ones. */
const ITEM_A = '77777777-7777-4777-8777-777777777771'
const ITEM_B = '77777777-7777-4777-8777-777777777772'
const ITEM_C = '77777777-7777-4777-8777-777777777773'
const ITEM_D = '77777777-7777-4777-8777-777777777774'
const ITEM_E = '77777777-7777-4777-8777-777777777775'
const ITEM_F = '77777777-7777-4777-8777-777777777776'
const ITEM_G = '77777777-7777-4777-8777-777777777777'
const ITEM_H = '77777777-7777-4777-8777-777777777778'

const ACCOUNTS = {
  receivable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  income: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  cash: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  cardBank: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
  knetBank: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
  stock: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
  cogs: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7',
  tax: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8',
  payable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
  advance: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10',
  cashOverShort: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12',
}
const FISCAL_YEAR_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const SETTINGS_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'split-store',
      tenantName: 'Split Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function postSalesRequest(body: Record<string, unknown>, idempotencyKey?: string): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(idempotencyKey !== undefined ? { "Idempotency-Key": idempotencyKey } : {}) },
    body: JSON.stringify(body),
  })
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
    { id: ACCOUNTS.knetBank, tenantId: TENANT_ID, currency: 'KWD', name: 'KNET Bank', accountNumber: '1220', rootType: 'asset', accountType: 'bank' },
    { id: ACCOUNTS.stock, tenantId: TENANT_ID, currency: 'KWD', name: 'Inventory', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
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

}

async function seedModesOfPayment() {
  await db.insert(schema.modesOfPayment).values([
    { tenantId: TENANT_ID, name: 'Cash', type: 'cash', methodKey: 'cash', defaultAccountId: ACCOUNTS.cash, isEnabled: true, sortOrder: 1 },
    { tenantId: TENANT_ID, name: 'Card', type: 'bank', methodKey: 'card', defaultAccountId: ACCOUNTS.cardBank, isEnabled: true, sortOrder: 2 },
    { tenantId: TENANT_ID, name: 'KNET', type: 'bank', methodKey: 'knet', defaultAccountId: ACCOUNTS.knetBank, isEnabled: true, sortOrder: 3 },
    { tenantId: TENANT_ID, name: 'Transfer', type: 'bank', methodKey: 'bank_transfer', defaultAccountId: ACCOUNTS.cardBank, isEnabled: true, sortOrder: 4 },
  ])
}

/**
 * The open shift of the cashier (owner decision A of 2026-12-11): a sale that
 * takes cash needs an open shift of the cashier, and a later cash collection
 * needs one too (owner decision B).
 *
 * The helper opens the shift the cashier of the suite works in, on the
 * register and the stock location of the branch, with the cash the drawer
 * holds when the shift opens.
 */
async function openShiftForCashier() {
  await db.insert(schema.posOpeningEntries).values({
    id: CASHIER_SHIFT_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    entryNumber: 'OPEN-000001',
    posProfileId: POS_PROFILE_ID,
    userId: USER_ID,
    warehouseId: WAREHOUSE_ID,
    status: 'open',
    openingTime: new Date(),
  })
  await db.insert(schema.posOpeningBalances).values({
    tenantId: TENANT_ID,
    openingEntryId: CASHIER_SHIFT_ID,
    paymentMethod: 'cash',
    openingAmount: '100.000',
  })
}

async function ledgerBalance(voucherType: string, voucherId: string) {
  const rows = await db
    .select()
    .from(schema.glEntries)
    .where(and(
      eq(schema.glEntries.voucherType, voucherType),
      eq(schema.glEntries.voucherId, voucherId),
    ))
  return {
    lines: rows.length,
    debit: sumMoney(rows.map((row) => row.debit), 'KWD'),
    credit: sumMoney(rows.map((row) => row.credit), 'KWD'),
  }
}

async function customerBalance(): Promise<string> {
  const rows = await db
    .select({ balance: schema.customers.balance })
    .from(schema.customers)
    .where(eq(schema.customers.id, CUSTOMER_ID))
  return rows[0]?.balance ?? '0.000'
}

async function refundsOf(saleId: string) {
  return db
    .select({ method: schema.refunds.method, amount: schema.refunds.amount })
    .from(schema.refunds)
    .where(eq(schema.refunds.originalSaleId, saleId))
}

async function paymentsOf(saleId: string) {
  return db
    .select({ method: schema.payments.method, amount: schema.payments.amount })
    .from(schema.payments)
    .where(eq(schema.payments.saleId, saleId))
}

async function saleRow(id: string) {
  const rows = await db.select().from(schema.sales).where(eq(schema.sales.id, id))
  return rows[0]
}

describe('Station 3.4 final review (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Split Store',
      slug: 'split-store',
      email: 'split@example.com',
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
      id: POS_PROFILE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main POS',
      warehouseId: WAREHOUSE_ID,
    })
    await db.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: POS_PROFILE_ID,
      userId: USER_ID,
    })
    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Split Customer',
      balance: '0.000',
    })
    await db.insert(schema.items).values([
      { id: ITEM_A, tenantId: TENANT_ID, name: 'Line A', sku: 'SPL-A', sellingPrice: '4.000', costPrice: '1.000', trackStock: false, trackSerialNumbers: false },
      { id: ITEM_B, tenantId: TENANT_ID, name: 'Line B', sku: 'SPL-B', sellingPrice: '6.000', costPrice: '1.000', trackStock: false, trackSerialNumbers: false },
      { id: ITEM_C, tenantId: TENANT_ID, name: 'Line C', sku: 'SPL-C', sellingPrice: '10.000', costPrice: '1.000', trackStock: false, trackSerialNumbers: false },
      { id: ITEM_D, tenantId: TENANT_ID, name: 'Line D', sku: 'SPL-D', sellingPrice: '10.000', costPrice: '1.000', trackStock: false, trackSerialNumbers: false },
      { id: ITEM_E, tenantId: TENANT_ID, name: 'Tiny E', sku: 'SPL-E', sellingPrice: '0.002', costPrice: '0.001', trackStock: false, trackSerialNumbers: false },
      { id: ITEM_F, tenantId: TENANT_ID, name: 'Tiny F', sku: 'SPL-F', sellingPrice: '0.002', costPrice: '0.001', trackStock: false, trackSerialNumbers: false },
      { id: ITEM_G, tenantId: TENANT_ID, name: 'Tiny G', sku: 'SPL-G', sellingPrice: '0.002', costPrice: '0.001', trackStock: false, trackSerialNumbers: false },
      { id: ITEM_H, tenantId: TENANT_ID, name: 'Tiny H', sku: 'SPL-H', sellingPrice: '0.001', costPrice: '0.001', trackStock: false, trackSerialNumbers: false },
    ])

    await seedLedger()

    // The cashier works in an open shift: a sale that takes cash needs one,
    // and so does a later cash collection (owner decisions A and B of 2026-12-11).
    await openShiftForCashier()
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.activityLogs)
    await db.delete(schema.documentCounters)
    await db.delete(schema.glEntries)
    await db.delete(schema.refunds)
    await db.delete(schema.customerCreditTransactions)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.delete(schema.stockMovements)
    await db.delete(schema.modesOfPayment)
    await seedModesOfPayment()
    await db.update(schema.customers).set({ balance: '0.000' }).where(eq(schema.customers.id, CUSTOMER_ID))
  })

  it('P0: refuses the void of an original sale that has an active return', async () => {
    await db.update(schema.customers).set({ balance: '6.000' }).where(eq(schema.customers.id, CUSTOMER_ID))

    const saleRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_A, name: 'Line A', quantity: 1, unitPrice: 4 },
        { itemId: ITEM_B, name: 'Line B', quantity: 1, unitPrice: 6 },
      ],
      subtotal: 10,
      discount: 0,
      tax: 0,
      total: 10,
      creditAmount: 6,
      payments: [{ method: 'cash', amount: '4.000' }],
    }))
    expect(saleRes.status).toBe(200)
    const sale = (await saleRes.json()) as { id: string }
    expect(await customerBalance()).toBe('0.000')

    // The full return: the money of the sale goes to the store credit of the
    // customer.
    const returnRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_A, name: 'Line A', quantity: -1, unitPrice: 4, total: -4 },
        { itemId: ITEM_B, name: 'Line B', quantity: -1, unitPrice: 6, total: -6 },
      ],
      subtotal: -10,
      discount: 0,
      tax: 0,
      total: -10,
      amountPaid: 0,
      creditAmount: 0,
      isReturn: true,
      returnAgainst: sale.id,
      refundAmount: 10,
      refundMethod: 'credit',
    }, crypto.randomUUID()))
    expect(returnRes.status).toBe(200)

    const balanceBeforeVoid = await customerBalance()
    expect(balanceBeforeVoid).toBe('10.000')

    // The void of the original sale is refused: the return already gave the
    // store credit of the customer back.
    const voidRes = await voidSale(
      new NextRequest('http://localhost/api/sales/' + sale.id, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voidReason: 'should not be allowed' }),
      }),
      { params: Promise.resolve({ id: sale.id }) },
    )
    expect(voidRes.status).toBe(409)
    const voidBody = (await voidRes.json()) as { code?: string }
    expect(voidBody.code).toBe('SALE_HAS_ACTIVE_RETURN')

    // Nothing moved: the invoice is not voided and the store credit of the
    // customer is the one the return gave it.
    expect((await saleRow(sale.id))?.status).not.toBe('void')
    expect(await customerBalance()).toBe(balanceBeforeVoid)
    const payments = await paymentsOf(sale.id)
    expect(payments.every((payment) => payment.method !== 'cash' || Number(payment.amount) > 0)).toBe(true)
  })

  it('P1-a: a refund that went to the store credit takes the money of its tender off the cap', async () => {
    const saleRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_A, name: 'Line A', quantity: 1, unitPrice: 4 },
        { itemId: ITEM_B, name: 'Line B', quantity: 1, unitPrice: 6 },
      ],
      subtotal: 10,
      discount: 0,
      tax: 0,
      total: 10,
      payments: [
        { method: 'cash', amount: '4.000' },
        { method: 'card', amount: '6.000' },
      ],
    }))
    expect(saleRes.status).toBe(200)
    const sale = (await saleRes.json()) as { id: string }

    // The first return goes to the store credit of the customer: the money of
    // the cash tender became the credit of the customer.
    const firstRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_A, name: 'Line A', quantity: -1, unitPrice: 4, total: -4 },
      ],
      subtotal: -4,
      discount: 0,
      tax: 0,
      total: -4,
      isReturn: true,
      returnAgainst: sale.id,
      refundAmount: 4,
      refundMethod: 'credit',
    }, crypto.randomUUID()))
    expect(firstRes.status).toBe(200)
    const first = (await firstRes.json()) as { id: string }
    expect(await customerBalance()).toBe('4.000')

    // The second return pays the money of the card back. The cash is not
    // refundable any more: it became the store credit of the customer.
    const secondRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_B, name: 'Line B', quantity: -1, unitPrice: 6, total: -6 },
      ],
      subtotal: -6,
      discount: 0,
      tax: 0,
      total: -6,
      isReturn: true,
      returnAgainst: sale.id,
      refundAmount: 6,
      refundMethod: 'cash',
    }, crypto.randomUUID()))
    expect(secondRes.status).toBe(200)
    const second = (await secondRes.json()) as { id: string }

    const refunds = await refundsOf(sale.id)
    const byMethod = new Map(refunds.map((refund) => [refund.method, refund.amount]))
    expect(byMethod.get('credit')).toBe('4.000')
    expect(byMethod.get('card')).toBe('6.000')
    // The cash was never paid back in money: it is the store credit now.
    expect(byMethod.has('cash')).toBe(false)

    const secondPayments = await paymentsOf(second.id)
    expect(secondPayments).toHaveLength(1)
    expect(secondPayments[0].method).toBe('card')
    expect(Number(secondPayments[0].amount)).toBe(-6)

    // The credit of the customer is the one the first return gave it.
    expect(await customerBalance()).toBe('4.000')

    // Every voucher of the sale and of its returns is balanced.
    const saleLedger = await ledgerBalance('sale', sale.id)
    expect(saleLedger.debit).toBe(saleLedger.credit)
    const firstLedger = await ledgerBalance('refund', first.id)
    expect(firstLedger.debit).toBe(firstLedger.credit)
    const secondLedger = await ledgerBalance('refund', second.id)
    expect(secondLedger.debit).toBe(secondLedger.credit)
  })

  it('P1-b: the manual collection and the report of the outstanding invoices read the returns', async () => {
    const saleRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_A, name: 'Line A', quantity: 1, unitPrice: 4 },
        { itemId: ITEM_B, name: 'Line B', quantity: 1, unitPrice: 6 },
      ],
      subtotal: 10,
      discount: 0,
      tax: 0,
      total: 10,
      // The whole sale is on the account of the customer.
      payments: [{ method: 'credit', amount: '10.000' }],
    }))
    expect(saleRes.status).toBe(200)
    const sale = (await saleRes.json()) as { id: string }

    // The return of 6.000 takes the receivable of the sale down.
    const returnRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_B, name: 'Line B', quantity: -1, unitPrice: 6, total: -6 },
      ],
      subtotal: -6,
      discount: 0,
      tax: 0,
      total: -6,
      isReturn: true,
      returnAgainst: sale.id,
      refundAmount: 6,
      refundMethod: 'cash',
    }, crypto.randomUUID()))
    expect(returnRes.status).toBe(200)

    // The report of the outstanding invoices: what is left is 4.000, not 10.000.
    const listRes = await outstandingInvoices(new NextRequest(
      'http://localhost/api/accounting/payment-entries/outstanding-invoices?partyType=customer&partyId=' + CUSTOMER_ID,
    ))
    expect(listRes.status).toBe(200)
    const invoices = (await listRes.json()) as Array<{
      referenceType: string
      referenceId: string
      outstandingAmount: number
    }>
    const invoice = invoices.find((row) => row.referenceId === sale.id)
    expect(invoice).toBeDefined()
    expect(invoice?.outstandingAmount).toBe(4)

    // A collection of 6.000 is refused: the customer owes 4.000 only.
    const tooMuchRes = await addSalePayment(
      new NextRequest('http://localhost/api/sales/' + sale.id + '/payments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 6, method: 'cash' }),
      }),
      { params: Promise.resolve({ id: sale.id }) },
    )
    expect(tooMuchRes.status).toBe(400)
    const tooMuchBody = (await tooMuchRes.json()) as {
      code?: string
      remainingBalance?: string
    }
    expect(tooMuchBody.code).toBe('OVERPAYMENT')
    // The remaining balance is the exact decimal string of the currency
    // (fix round 2, P2-12), not a number that lost its decimals.
    expect(tooMuchBody.remainingBalance).toBe('4.000')

    // A collection of 4.000 settles the sale.
    const collectedRes = await addSalePayment(
      new NextRequest('http://localhost/api/sales/' + sale.id + '/payments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 4, method: 'cash' }),
      }),
      { params: Promise.resolve({ id: sale.id }) },
    )
    expect(collectedRes.status).toBe(200)
    const collectedBody = (await collectedRes.json()) as {
      totalPaid: number
      balanceDue: number
      status: string
    }
    expect(collectedBody.balanceDue).toBe(0)
    expect(collectedBody.totalPaid).toBe(4)
    expect(collectedBody.status).toBe('completed')

    // The sale is not outstanding any more.
    const afterRes = await outstandingInvoices(new NextRequest(
      'http://localhost/api/accounting/payment-entries/outstanding-invoices?partyType=customer&partyId=' + CUSTOMER_ID,
    ))
    const afterInvoices = (await afterRes.json()) as Array<{ referenceId: string }>
    expect(afterInvoices.find((row) => row.referenceId === sale.id)).toBeUndefined()
  })

  it('P1-c: the amount of a return is the net amount, on the screen and on the server', async () => {
    const saleRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_C, name: 'Line C', quantity: 1, unitPrice: 10 },
        { itemId: ITEM_D, name: 'Line D', quantity: 1, unitPrice: 10 },
      ],
      subtotal: 20,
      discount: 4,
      discountType: 'fixed',
      tax: 0,
      total: 16,
      payments: [{ method: 'cash', amount: '16.000' }],
    }))
    expect(saleRes.status).toBe(200)
    const sale = (await saleRes.json()) as { id: string }

    // What the screen of the return reads: the original sale and the returns
    // that were already posted against it.
    const getRes = await getSale(
      new NextRequest('http://localhost/api/sales/' + sale.id),
      { params: Promise.resolve({ id: sale.id }) },
    )
    expect(getRes.status).toBe(200)
    const saleData = (await getRes.json()) as {
      total: string
      subtotal: string
      discountAmount: string | null
      items: Array<{
        itemId: string | null
        itemName: string
        unitPrice: string
        quantity: string
        total: string
        discount: string | null
        taxAmount: string | null
        taxBreakdown?: unknown
      }>
      returns: Array<{
        total: string
        discountAmount: string | null
        items: Array<{
          itemId: string | null
          itemName: string
          unitPrice: string
          quantity: string
          total: string
          discount: string | null
          taxAmount: string | null
          taxBreakdown?: unknown
        }>
      }>
    }
    expect(saleData.returns).toEqual([])

    // The calculation of the screen: the same function the server runs, over
    // the same data.
    const screen = computeReturnAmount({
      originalTotal: saleData.total,
      originalSubtotal: saleData.subtotal,
      originalDiscount: saleData.discountAmount || '0',
      originalLines: saleData.items,
      existingReturns: saleData.returns,
      existingReturnLines: saleData.returns.flatMap((returned) => returned.items),
      cartLines: [
        { itemId: ITEM_C, name: 'Line C', unitPrice: '10.000', quantity: -1 },
      ],
      currency: 'KWD',
    })
    expect(screen.ok).toBe(true)
    if (!screen.ok) return
    // The gross of the line is 10.000, the discount of the invoice is
    // prorated: the return is worth 8.000, not 10.000.
    expect(screen.amount.subtotal).toBe('10.000')
    expect(screen.amount.discount).toBe('2.000')
    expect(screen.amount.total).toBe('8.000')

    // The server accepts exactly that amount.
    const returnRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_C, name: 'Line C', quantity: -1, unitPrice: 10, total: -10 },
      ],
      subtotal: -10,
      discount: 0,
      tax: 0,
      total: -10,
      isReturn: true,
      returnAgainst: sale.id,
      refundAmount: 10,
      refundMethod: 'cash',
    }, crypto.randomUUID()))
    expect(returnRes.status).toBe(200)
    const returned = (await returnRes.json()) as { id: string }

    const returnRow = await saleRow(returned.id)
    expect(Number(returnRow?.total)).toBe(8)
    expect(Number(returnRow?.discountAmount)).toBe(2)

    // The screen of the return has the returns it needs to compute the next
    // amount: the GET of the sale carries them.
    const afterRes = await getSale(
      new NextRequest('http://localhost/api/sales/' + sale.id),
      { params: Promise.resolve({ id: sale.id }) },
    )
    const afterData = (await afterRes.json()) as {
      returns: Array<{ id: string; total: string; items: unknown[] }>
    }
    expect(afterData.returns).toHaveLength(1)
    expect(afterData.returns[0].id).toBe(returned.id)
  })

  it('P1-d: the rounding of the split never passes the cap of the last tender', async () => {
    const saleRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_E, name: 'Tiny E', quantity: 1, unitPrice: '0.002' },
        { itemId: ITEM_F, name: 'Tiny F', quantity: 1, unitPrice: '0.002' },
        { itemId: ITEM_G, name: 'Tiny G', quantity: 1, unitPrice: '0.002' },
        { itemId: ITEM_H, name: 'Tiny H', quantity: 1, unitPrice: '0.001' },
      ],
      subtotal: '0.007',
      discount: 0,
      tax: 0,
      total: '0.007',
      payments: [
        { method: 'cash', amount: '0.002' },
        { method: 'card', amount: '0.002' },
        { method: 'knet', amount: '0.002' },
        { method: 'bank_transfer', amount: '0.001' },
      ],
    }))
    expect(saleRes.status).toBe(200)
    const sale = (await saleRes.json()) as { id: string }

    // The return is worth 0.005: the proportional split of it over the four
    // tenders of 0.002, 0.002, 0.002 and 0.001 rounds to 0.001, 0.001, 0.001
    // and 0.002, and the last one is above the cap of its tender.
    const returnRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_E, name: 'Tiny E', quantity: -1, unitPrice: '0.002', total: '-0.002' },
        { itemId: ITEM_F, name: 'Tiny F', quantity: -1, unitPrice: '0.002', total: '-0.002' },
        { itemId: ITEM_G, name: 'Tiny G', quantity: -0.5, unitPrice: '0.002', total: '-0.001' },
      ],
      subtotal: '-0.005',
      discount: 0,
      tax: 0,
      total: '-0.005',
      isReturn: true,
      returnAgainst: sale.id,
      refundAmount: '0.005',
      refundMethod: 'cash',
    }, crypto.randomUUID()))
    expect(returnRes.status).toBe(200)
    const returned = (await returnRes.json()) as { id: string }

    const refunds = await refundsOf(sale.id)
    const byMethod = new Map(refunds.map((refund) => [refund.method, refund.amount]))
    // The remainder is spread over the tenders that have room for it.
    expect(byMethod.get('cash')).toBe('0.002')
    expect(byMethod.get('card')).toBe('0.001')
    expect(byMethod.get('knet')).toBe('0.001')
    expect(byMethod.get('bank_transfer')).toBe('0.001')

    // No share is above the cap of its tender, and the shares add up exactly.
    const caps: Record<string, number> = {
      cash: 0.002,
      card: 0.002,
      knet: 0.002,
      bank_transfer: 0.001,
    }
    for (const [method, amount] of byMethod.entries()) {
      expect(Number(amount)).toBeLessThanOrEqual(caps[method])
    }
    expect(sumMoney(refunds.map((refund) => refund.amount), 'KWD')).toBe('0.005')

    // The ledger of the return is balanced.
    const ledger = await ledgerBalance('refund', returned.id)
    expect(ledger.debit).toBe(ledger.credit)
  })

  it('P1-e: a sale that is paid with the store credit alone travels without a tender', async () => {
    await db.update(schema.customers).set({ balance: '10.000' }).where(eq(schema.customers.id, CUSTOMER_ID))

    // The body the screen sends now: the credit of the customer and no
    // tender at all.
    const saleRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_C, name: 'Line C', quantity: 1, unitPrice: 10 },
      ],
      subtotal: 10,
      discount: 0,
      tax: 0,
      total: 10,
      amountPaid: 0,
      creditAmount: 10,
    }))
    expect(saleRes.status).toBe(200)
    const sale = (await saleRes.json()) as { id: string }

    // The credit of the customer paid the sale.
    expect(await customerBalance()).toBe('0.000')
    const payments = await paymentsOf(sale.id)
    expect(payments).toHaveLength(1)
    expect(payments[0].method).toBe('credit')
    expect(Number(payments[0].amount)).toBe(10)

    const creditRows = await db
      .select({ type: schema.customerCreditTransactions.type, amount: schema.customerCreditTransactions.amount })
      .from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.customerId, CUSTOMER_ID))
    expect(creditRows).toHaveLength(1)
    expect(creditRows[0].type).toBe('use')
    expect(Number(creditRows[0].amount)).toBe(10)

    // The body the screen used to send: a tender of zero is refused by the
    // server, because a tender has to be positive.
    const refusedRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_C, name: 'Line C', quantity: 1, unitPrice: 10 },
      ],
      subtotal: 10,
      discount: 0,
      tax: 0,
      total: 10,
      amountPaid: 0,
      creditAmount: 10,
      payments: [{ method: 'credit', amount: '0.000' }],
    }))
    expect(refusedRes.status).toBe(400)

    // The ledger of the sale is balanced.
    const ledger = await ledgerBalance('sale', sale.id)
    expect(ledger.debit).toBe(ledger.credit)
  })

  it('P1-f: the report by payment method has a row of its own for the money that was not collected', async () => {
    const saleRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_A, name: 'Line A', quantity: 1, unitPrice: 4 },
        { itemId: ITEM_B, name: 'Line B', quantity: 1, unitPrice: 6 },
      ],
      subtotal: 10,
      discount: 0,
      tax: 0,
      total: 10,
      // 4.000 in cash and 6.000 on the account of the customer: the part on
      // the account has no payment row at all.
      payments: [
        { method: 'cash', amount: '4.000' },
        { method: 'credit', amount: '6.000' },
      ],
    }))
    expect(saleRes.status).toBe(200)
    const sale = (await saleRes.json()) as { id: string }

    const returnRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_B, name: 'Line B', quantity: -1, unitPrice: 6, total: -6 },
      ],
      subtotal: -6,
      discount: 0,
      tax: 0,
      total: -6,
      isReturn: true,
      returnAgainst: sale.id,
      refundAmount: 6,
      refundMethod: 'cash',
    }, crypto.randomUUID()))
    expect(returnRes.status).toBe(200)

    const reportRes = await getSalesSummaryRoute(new NextRequest(
      'http://localhost/api/reports/sales-summary?fromDate=2020-01-01&toDate=2035-12-31&groupBy=payment_method',
    ))
    expect(reportRes.status).toBe(200)
    const report = (await reportRes.json()) as {
      summary: { totalSales: number; totalReturns: number; netSales: number }
      data: Array<{
        group: string
        totalSales: number
        totalReturns: number
        netSales: number
      }>
    }

    // The money that was not collected is a row of its own: the 6.000 of
    // the sale that are on the account of the customer, and the 2.000 of the
    // return that took the receivable down.
    const onAccount = report.data.find((row) => row.group === 'on_account')
    expect(onAccount).toBeDefined()
    expect(onAccount?.totalSales).toBe(6)
    expect(onAccount?.totalReturns).toBe(2)
    expect(onAccount?.netSales).toBe(4)

    // The cash is a row of its own: it was paid and it was paid back.
    const cash = report.data.find((row) => row.group === 'cash')
    expect(cash?.totalSales).toBe(4)
    expect(cash?.totalReturns).toBe(4)
    expect(cash?.netSales).toBe(0)

    // The rows of the report add up to the totals of the summary.
    expect(sumMoney(report.data.map((row) => String(row.totalSales)), 'KWD')).toBe('10.000')
    expect(sumMoney(report.data.map((row) => String(row.totalReturns)), 'KWD')).toBe('6.000')
    expect(sumMoney(report.data.map((row) => String(row.netSales)), 'KWD')).toBe('4.000')
    expect(report.summary.totalSales).toBe(10)
    expect(report.summary.totalReturns).toBe(6)
    expect(report.summary.netSales).toBe(4)
  })
})
