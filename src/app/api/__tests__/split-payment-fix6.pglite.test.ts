/** @jest-environment node */

/**
 * Station 3.4, fix round 6 (the fourth and last pass, approved by the owner
 * on 2026-12-10): the six findings of the final Codex verification.
 *
 * One test per finding, and every test fails without its own fix:
 * - 1: a legacy invoice whose cash is on the header only: the share that went
 *   to the store credit is not refundable in cash a second time;
 * - 2: the manual collection: the excess of the collection is measured
 *   against the balance of the sale, not against its total;
 * - 3: a legacy invoice whose cash is on the header only: an earlier cash
 *   refund takes the reconstructed cash cap down;
 * - 4: the outstanding invoices: a return that was applied against its
 *   original invoice is not a credit note balance of its own;
 * - 5: the outstanding invoices: the money that was paid on a legacy invoice
 *   (the header of the sale, no payment row) is money that was paid;
 * - 6: the return of a legacy line that carries no item never touches the
 *   stock of an item that carries the same name.
 *
 * The legacy invoices are inserted straight into the database: the sale
 * carries the money that was paid on its header and no payment row at all,
 * the way the sales of the old engine were written.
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

// The session of the test is a company session of the seeded user. The
// resolution of the user is stubbed with the id of the row the test seeds.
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
import { POST as createSale } from '@/app/api/sales/route'
import { POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'
import { GET as outstandingInvoices } from '@/app/api/accounting/payment-entries/outstanding-invoices/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
/** The shift the cashier of the suite works in (owner decision A of 2026-12-11). */
const CASHIER_SHIFT_ID = '55555555-5555-4555-8555-555555555555'

/** The line of 4.000, the line of 6.000 and the tracked item of the legacy line. */
const ITEM_A = '77777777-7777-4777-8777-777777777771'
const ITEM_B = '77777777-7777-4777-8777-777777777772'
const ITEM_TRACKED = '77777777-7777-4777-8777-777777777773'

const LEGACY_ITEM_NAME = 'Legacy Widget'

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
    .where(eq(schema.glEntries.voucherId, voucherId))
  const voucher = rows.filter((row) => row.voucherType === voucherType)
  return {
    lines: voucher.length,
    debit: sumMoney(voucher.map((row) => row.debit), 'KWD'),
    credit: sumMoney(voucher.map((row) => row.credit), 'KWD'),
  }
}

async function customerBalance(): Promise<string> {
  const rows = await db
    .select({ balance: schema.customers.balance })
    .from(schema.customers)
    .where(eq(schema.customers.id, CUSTOMER_ID))
  return rows[0]?.balance ?? '0.000'
}

async function creditTransactionsOf(type: string) {
  return db
    .select({
      type: schema.customerCreditTransactions.type,
      amount: schema.customerCreditTransactions.amount,
    })
    .from(schema.customerCreditTransactions)
    .where(eq(schema.customerCreditTransactions.customerId, CUSTOMER_ID))
    .then((rows) => rows.filter((row) => row.type === type))
}

/** The refunds that were made against a sale, summed per method. */
async function refundTotalsOf(saleId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ method: schema.refunds.method, amount: schema.refunds.amount })
    .from(schema.refunds)
    .where(eq(schema.refunds.originalSaleId, saleId))
  const totals = new Map<string, string>()
  for (const row of rows) {
    totals.set(
      row.method,
      sumMoney([totals.get(row.method) ?? '0.000', row.amount], 'KWD'),
    )
  }
  return totals
}

async function paymentsOf(saleId: string) {
  return db
    .select({
      id: schema.payments.id,
      method: schema.payments.method,
      amount: schema.payments.amount,
    })
    .from(schema.payments)
    .where(eq(schema.payments.saleId, saleId))
}

async function saleRow(id: string) {
  const rows = await db.select().from(schema.sales).where(eq(schema.sales.id, id))
  return rows[0]
}

/**
 * A legacy invoice: the money that was paid is on the header of the sale and
 * there is no payment row at all, the way the sales of the old engine were
 * written.
 */
let legacyCounter = 0
async function insertLegacySale(input: {
  total: string
  subtotal: string
  paidAmount: string
  paymentMethod: string
  lines: {
    itemId: string | null
    itemName: string
    quantity: string
    unitPrice: string
    total: string
  }[]
  customerId?: string | null
}) {
  legacyCounter += 1
  const [sale] = await db
    .insert(schema.sales)
    .values({
      tenantId: TENANT_ID,
      invoiceNo: `LEGACY-${legacyCounter}`,
      customerId: input.customerId === undefined ? CUSTOMER_ID : input.customerId,
      warehouseId: WAREHOUSE_ID,
      branchId: BRANCH_ID,
      subtotal: input.subtotal,
      discountAmount: '0.000',
      taxAmount: '0.000',
      total: input.total,
      paidAmount: input.paidAmount,
      paymentMethod: input.paymentMethod as 'cash',
      status: 'completed',
      isReturn: false,
      createdBy: USER_ID,
    })
    .returning()

  await db.insert(schema.saleItems).values(
    input.lines.map((line) => ({
      tenantId: TENANT_ID,
      saleId: sale.id,
      itemId: line.itemId,
      itemName: line.itemName,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discount: '0.000',
      taxAmount: '0.000',
      total: line.total,
    })),
  )

  return sale
}

describe('Station 3.4 fix round 6 (PGlite)', () => {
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
      { id: ITEM_TRACKED, tenantId: TENANT_ID, name: LEGACY_ITEM_NAME, sku: 'SPL-T', sellingPrice: '10.000', costPrice: '1.000', trackStock: true, trackSerialNumbers: false },
    ])
    await db.insert(schema.warehouseStock).values({
      tenantId: TENANT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: ITEM_TRACKED,
      currentStock: '5',
      minStock: '0',
    })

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
    await db
      .update(schema.warehouseStock)
      .set({ currentStock: '5' })
      .where(eq(schema.warehouseStock.itemId, ITEM_TRACKED))
  })

  it('1: the share that went to the store credit of a legacy invoice is not refundable in cash a second time', async () => {
    // A legacy invoice of 10.000: 4.000 were paid in cash and the money is
    // on the header of the sale. There is no payment row at all.
    const legacy = await insertLegacySale({
      total: '10.000',
      subtotal: '10.000',
      paidAmount: '4.000',
      paymentMethod: 'cash',
      lines: [
        { itemId: ITEM_A, itemName: 'Line A', quantity: '1', unitPrice: '4.000', total: '4.000' },
        { itemId: ITEM_B, itemName: 'Line B', quantity: '1', unitPrice: '6.000', total: '6.000' },
      ],
    })
    const legacyPayments = await paymentsOf(legacy.id)
    expect(legacyPayments).toHaveLength(0)

    // The first return sends the cash of the legacy invoice to the store
    // credit of the customer.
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
      returnAgainst: legacy.id,
      refundAmount: 4,
      refundMethod: 'credit',
    }, crypto.randomUUID()))
    expect(firstRes.status).toBe(200)
    const first = (await firstRes.json()) as { id: string }
    expect(await customerBalance()).toBe('4.000')

    // The second return takes the rest of the invoice. The cash of the
    // legacy invoice was already given back as store credit: it is not paid
    // back in cash a second time.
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
      returnAgainst: legacy.id,
      refundAmount: 6,
      refundMethod: 'cash',
    }, crypto.randomUUID()))
    expect(secondRes.status).toBe(200)
    const second = (await secondRes.json()) as { id: string }

    // The refunds of the legacy invoice: the credit of 4.000 and no cash.
    const refunds = await refundTotalsOf(legacy.id)
    expect(refunds.get('credit')).toBe('4.000')
    expect(refunds.has('cash')).toBe(false)

    // No money went out of the drawer for the second return.
    const secondPayments = await paymentsOf(second.id)
    expect(secondPayments).toHaveLength(0)
    expect(await customerBalance()).toBe('4.000')

    // The ledger of both returns is balanced.
    const firstLedger = await ledgerBalance('refund', first.id)
    expect(firstLedger.debit).toBe(firstLedger.credit)
    const secondLedger = await ledgerBalance('refund', second.id)
    expect(secondLedger.debit).toBe(secondLedger.credit)
  })

  it('2: the excess of the manual collection is measured against the balance of the sale', async () => {
    // A sale of 10.000 that is on the account of the customer.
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
      payments: [{ method: 'credit', amount: '10.000' }],
    }))
    expect(saleRes.status).toBe(200)
    const sale = (await saleRes.json()) as { id: string }

    // The return of 6.000 takes the receivable of the sale down: 4.000 are
    // still due.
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

    // The collection of 6.000: 2.000 are over the balance of 4.000 and they
    // go to the store credit of the customer.
    const payRes = await addSalePayment(
      new NextRequest('http://localhost/api/sales/' + sale.id + '/payments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 6, method: 'cash', addOverpaymentToCredit: true }),
      }),
      { params: Promise.resolve({ id: sale.id }) },
    )
    expect(payRes.status).toBe(200)
    const payBody = (await payRes.json()) as {
      totalPaid: number
      balanceDue: number
      status: string
    }
    expect(payBody.balanceDue).toBe(0)
    expect(payBody.status).toBe('completed')

    // The customer has 2.000 of store credit: the money that was paid over
    // the balance of the sale.
    const overpayments = await creditTransactionsOf('overpayment')
    expect(overpayments).toHaveLength(1)
    expect(Number(overpayments[0].amount)).toBe(2)
    expect(await customerBalance()).toBe('2.000')

    // The payment row carries the whole collection, and the ledger of the
    // collection is balanced.
    const payments = await paymentsOf(sale.id)
    expect(payments).toHaveLength(1)
    expect(Number(payments[0].amount)).toBe(6)

    const ledger = await ledgerBalance('payment', payments[0].id)
    expect(ledger.debit).toBe(ledger.credit)
  })

  it('3: an earlier cash refund takes the reconstructed cash cap of a legacy invoice down', async () => {
    // A legacy invoice of 10.000 with 4.000 paid in cash on the header and
    // no payment row at all.
    const legacy = await insertLegacySale({
      total: '10.000',
      subtotal: '10.000',
      paidAmount: '4.000',
      paymentMethod: 'cash',
      lines: [
        { itemId: ITEM_A, itemName: 'Line A', quantity: '1', unitPrice: '4.000', total: '4.000' },
        { itemId: ITEM_B, itemName: 'Line B', quantity: '1', unitPrice: '6.000', total: '6.000' },
      ],
    })
    expect(await paymentsOf(legacy.id)).toHaveLength(0)

    // The first return pays the 4.000 of the cash back.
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
      returnAgainst: legacy.id,
      refundAmount: 4,
      refundMethod: 'cash',
    }, crypto.randomUUID()))
    expect(firstRes.status).toBe(200)
    const first = (await firstRes.json()) as { id: string }
    expect((await refundTotalsOf(legacy.id)).get('cash')).toBe('4.000')

    // The second return asks for 6.000 in cash: the cash of the legacy
    // invoice is gone, it was paid back already.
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
      returnAgainst: legacy.id,
      refundAmount: 6,
      refundMethod: 'cash',
    }, crypto.randomUUID()))
    expect(secondRes.status).toBe(200)
    const second = (await secondRes.json()) as { id: string }

    // The cash of the legacy invoice was paid back once, not twice.
    const refunds = await refundTotalsOf(legacy.id)
    expect(refunds.get('cash')).toBe('4.000')
    expect(await paymentsOf(second.id)).toHaveLength(0)

    // The ledger of both returns is balanced.
    const firstLedger = await ledgerBalance('refund', first.id)
    expect(firstLedger.debit).toBe(firstLedger.credit)
    const secondLedger = await ledgerBalance('refund', second.id)
    expect(secondLedger.debit).toBe(secondLedger.credit)
  })

  it('4: a return that was applied against its original invoice is not a credit note balance of its own', async () => {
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
    const returned = (await returnRes.json()) as { id: string }

    const listRes = await outstandingInvoices(new NextRequest(
      'http://localhost/api/accounting/payment-entries/outstanding-invoices?partyType=customer&partyId=' + CUSTOMER_ID,
    ))
    expect(listRes.status).toBe(200)
    const invoices = (await listRes.json()) as Array<{
      referenceId: string
      referenceNumber: string
      outstandingAmount: number
    }>

    // The sale still owes 4.000.
    const invoice = invoices.find((row) => row.referenceId === sale.id)
    expect(invoice).toBeDefined()
    expect(invoice?.outstandingAmount).toBe(4)

    // The return was applied against its original invoice: it is not a
    // credit note balance of its own.
    expect(invoices.find((row) => row.referenceId === returned.id)).toBeUndefined()
    expect(invoices.some((row) => row.referenceNumber.includes('(Return)'))).toBe(false)
  })

  it('5: the money that was paid on a legacy invoice is money that was paid', async () => {
    // A legacy invoice of 10.000 with 4.000 paid on the header of the sale
    // and no payment row at all.
    const legacy = await insertLegacySale({
      total: '10.000',
      subtotal: '10.000',
      paidAmount: '4.000',
      paymentMethod: 'cash',
      lines: [
        { itemId: ITEM_A, itemName: 'Line A', quantity: '1', unitPrice: '10.000', total: '10.000' },
      ],
    })
    expect(await paymentsOf(legacy.id)).toHaveLength(0)

    const listRes = await outstandingInvoices(new NextRequest(
      'http://localhost/api/accounting/payment-entries/outstanding-invoices?partyType=customer&partyId=' + CUSTOMER_ID,
    ))
    expect(listRes.status).toBe(200)
    const invoices = (await listRes.json()) as Array<{
      referenceId: string
      paidAmount: number
      outstandingAmount: number
    }>

    // 4.000 were paid, 6.000 are still due.
    const invoice = invoices.find((row) => row.referenceId === legacy.id)
    expect(invoice).toBeDefined()
    expect(invoice?.paidAmount).toBe(4)
    expect(invoice?.outstandingAmount).toBe(6)
  })

  it('6: the return of a legacy line that carries no item never touches the stock of an item with the same name', async () => {
    // A legacy invoice whose line carries no item at all.
    const legacy = await insertLegacySale({
      total: '10.000',
      subtotal: '10.000',
      paidAmount: '10.000',
      paymentMethod: 'cash',
      lines: [
        { itemId: null, itemName: LEGACY_ITEM_NAME, quantity: '1', unitPrice: '10.000', total: '10.000' },
      ],
    })

    // The return picks the current tracked item that carries the same name.
    const returnRes = await createSale(postSalesRequest({
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_TRACKED, name: LEGACY_ITEM_NAME, quantity: -1, unitPrice: 10, total: -10 },
      ],
      subtotal: -10,
      discount: 0,
      tax: 0,
      total: -10,
      isReturn: true,
      returnAgainst: legacy.id,
      refundAmount: 10,
      refundMethod: 'cash',
    }, crypto.randomUUID()))
    expect(returnRes.status).toBe(200)
    const returned = (await returnRes.json()) as { id: string }

    // The line of the return keeps no item: the item of the original line
    // was none.
    const lines = await db
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, returned.id))
    expect(lines).toHaveLength(1)
    expect(lines[0].itemId).toBeNull()
    expect(lines[0].itemName).toBe(LEGACY_ITEM_NAME)

    // The stock of the tracked item is untouched.
    const stock = await db
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, ITEM_TRACKED))
    expect(stock).toHaveLength(1)
    expect(Number(stock[0].currentStock)).toBe(5)

    // No movement of that item was written.
    const movements = await db
      .select()
      .from(schema.stockMovements)
      .where(eq(schema.stockMovements.itemId, ITEM_TRACKED))
    expect(movements).toHaveLength(0)

    // The ledger of the return is balanced.
    const ledger = await ledgerBalance('refund', returned.id)
    expect(ledger.debit).toBe(ledger.credit)
  })
})
