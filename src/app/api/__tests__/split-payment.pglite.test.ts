/** @jest-environment node */

/**
 * Station 3.4 integration tests: split payments, KNET, change storage, GL posting,
 * rejections, cashier-chosen refund splits, shift expected cash, and daily sales.
 */

import { COMPANY_SCOPE } from '@/lib/branches/scope'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, asc, eq } from 'drizzle-orm'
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

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(),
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
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import type { PaymentMethod } from '@/lib/db/schema'
import { addMoney, subMoney, sumMoney } from '@/lib/money'
import { splitRefundByTender } from '@/lib/sales/tenders'
import { getPaymentCollection } from '@/lib/reports/sales'
import { POST as createSale } from '@/app/api/sales/route'
import { GET as getSale, PUT as voidSale } from '@/app/api/sales/[id]/route'
import { GET as getPosOpeningEntry } from '@/app/api/pos-opening-entries/[id]/route'
import { POST as closePosShift } from '@/app/api/pos-opening-entries/[id]/close/route'
import { GET as getDailySalesRoute } from '@/app/api/reports/daily-sales/route'
import { GET as getSalesSummaryRoute } from '@/app/api/reports/sales-summary/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const SHIFT_1_ID = '55555555-5555-4555-8555-555555555551'
const SHIFT_2_ID = '55555555-5555-4555-8555-555555555552'
/** The shift the cashier of the suite works in (owner decision A of 2026-12-11). */
const CASHIER_SHIFT_ID = '55555555-5555-4555-8555-555555555553'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'
const GIFT_CARD_ITEM_ID = '77777777-7777-4777-8777-777777777772'
const GIFT_CARD_1_ID = '88888888-8888-4888-8888-888888888881'
const GIFT_CARD_2_ID = '88888888-8888-4888-8888-888888888882'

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
  giftCardLiability: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11',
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

async function seedModesOfPayment() {
  await db.insert(schema.modesOfPayment).values([
    {
      tenantId: TENANT_ID,
      name: 'Cash',
      type: 'cash',
      methodKey: 'cash',
      defaultAccountId: ACCOUNTS.cash,
      isEnabled: true,
      sortOrder: 1,
    },
    {
      tenantId: TENANT_ID,
      name: 'Card',
      type: 'bank',
      methodKey: 'card',
      defaultAccountId: ACCOUNTS.cardBank,
      isEnabled: true,
      sortOrder: 2,
    },
    {
      tenantId: TENANT_ID,
      name: 'KNET',
      type: 'bank',
      methodKey: 'knet',
      defaultAccountId: ACCOUNTS.knetBank,
      isEnabled: true,
      sortOrder: 3,
    },
  ])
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
    { id: ACCOUNTS.giftCardLiability, tenantId: TENANT_ID, currency: 'KWD', name: 'Gift Card Liability', accountNumber: '2400', rootType: 'liability', accountType: 'current_liability' },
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
    defaultGiftCardLiabilityAccountId: ACCOUNTS.giftCardLiability,
    defaultCashOverShortAccountId: ACCOUNTS.cashOverShort,
    currentFiscalYearId: FISCAL_YEAR_ID,
    autoPostSales: true,
  })

  await seedModesOfPayment()
}

async function seedGiftCards() {
  await db.insert(schema.giftCards).values([
    {
      id: GIFT_CARD_1_ID,
      tenantId: TENANT_ID,
      cardNumber: 'GC-SPLIT-001',
      initialBalance: '25.000',
      currentBalance: '25.000',
      status: 'active',
      createdBy: USER_ID,
    },
    {
      id: GIFT_CARD_2_ID,
      tenantId: TENANT_ID,
      cardNumber: 'GC-SPLIT-002',
      initialBalance: '10.000',
      currentBalance: '10.000',
      status: 'active',
      createdBy: USER_ID,
    },
  ])
}

async function seedOpenShift(
  id: string,
  entryNumber: string,
  balances: Array<{ paymentMethod: PaymentMethod; openingAmount: string }>,
) {
  await db.insert(schema.posOpeningEntries).values({
    id,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    entryNumber,
    posProfileId: POS_PROFILE_ID,
    userId: USER_ID,
    warehouseId: WAREHOUSE_ID,
    status: 'open',
    openingTime: new Date(),
  })

  if (balances.length > 0) {
    await db.insert(schema.posOpeningBalances).values(
      balances.map((balance) => ({
        tenantId: TENANT_ID,
        openingEntryId: id,
        paymentMethod: balance.paymentMethod,
        openingAmount: balance.openingAmount,
      })),
    )
  }
}

/**
 * The open shift of the cashier (owner decision A of 2026-12-11): a sale that
 * takes cash needs an open shift of the cashier, and a branch that never
 * opened a shift is not an exception any more.
 *
 * The helper opens the shift the cashier of the suite works in, on the
 * register and the stock location of the branch, with the cash the drawer
 * holds when the shift opens. A test that names a shift of its own is not
 * touched by this one: a named shift is never substituted.
 */
async function openShiftForCashier() {
  await seedOpenShift(CASHIER_SHIFT_ID, 'OPEN-000003', [
    { paymentMethod: 'cash', openingAmount: '100.000' },
  ])
}

function postSalesRequest(body: Record<string, unknown>, idempotencyKey?: string): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey
  }
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

async function createSplitSale(
  total: string | number,
  payments: Array<{ method: string; amount: string | number; reference?: string; giftCardId?: string }>,
  options: {
    quantity?: number
    unitPrice?: number
    customerId?: string | null
    posOpeningEntryId?: string
    addOverpaymentToCredit?: boolean
    idempotencyKey?: string
  } = {},
) {
  const quantity = options.quantity ?? 1
  const unitPrice = options.unitPrice ?? Number(total) / quantity
  const response = await createSale(
    postSalesRequest(
      {
        customerId: options.customerId === null ? undefined : (options.customerId ?? CUSTOMER_ID),
        warehouseId: WAREHOUSE_ID,
        posOpeningEntryId: options.posOpeningEntryId,
        cartItems: [
          {
            itemId: ITEM_ID,
            name: 'Split Item',
            quantity,
            unitPrice,
          },
        ],
        subtotal: total,
        discount: 0,
        tax: 0,
        total,
        payments,
        addOverpaymentToCredit: options.addOverpaymentToCredit,
      },
      options.idempotencyKey,
    ),
  )
  return response
}

async function postReturn(
  returnAgainst: string,
  options: {
    quantity?: number
    unitPrice?: number
    refundAmount: number | string
    refundMethod?: 'cash' | 'card' | 'knet' | 'credit'
    refundTenders?: Array<{ method: string; amount: string | number }>
    posOpeningEntryId?: string
    customerId?: string | null
  }, idempotencyKey: string,
) {
  const quantity = Math.abs(options.quantity ?? 1)
  const unitPrice = options.unitPrice ?? Number(options.refundAmount) / quantity
  const signedTotal = -Number(options.refundAmount)
  return createSale(
    postSalesRequest({
      customerId: options.customerId === null ? undefined : (options.customerId ?? CUSTOMER_ID),
      warehouseId: WAREHOUSE_ID,
      posOpeningEntryId: options.posOpeningEntryId,
      cartItems: [
        {
          itemId: ITEM_ID,
          name: 'Split Item',
          quantity: -quantity,
          unitPrice,
          total: signedTotal,
        },
      ],
      subtotal: signedTotal,
      discount: 0,
      tax: 0,
      total: signedTotal,
      amountPaid: 0,
      creditAmount: 0,
      isReturn: true,
      returnAgainst,
      refundAmount: options.refundAmount,
      refundMethod: options.refundMethod,
      refundTenders: options.refundTenders,
    }, idempotencyKey),
  )
}

async function dbSnapshotCounts() {
  const [
    salesRows,
    saleItemRows,
    paymentRows,
    refundRows,
    glRows,
    movementRows,
    gcTxnRows,
    stockRows,
  ] = await Promise.all([
    db.select().from(schema.sales),
    db.select().from(schema.saleItems),
    db.select().from(schema.payments),
    db.select().from(schema.refunds),
    db.select().from(schema.glEntries),
    db.select().from(schema.stockMovements),
    db.select().from(schema.giftCardTransactions),
    db.select().from(schema.warehouseStock).where(eq(schema.warehouseStock.itemId, ITEM_ID)),
  ])
  return {
    sales: salesRows.length,
    saleItems: saleItemRows.length,
    payments: paymentRows.length,
    refunds: refundRows.length,
    glEntries: glRows.length,
    stockMovements: movementRows.length,
    giftCardTxns: gcTxnRows.length,
    stock: stockRows[0]?.currentStock,
  }
}

async function ledgerSummary(voucherType: 'sale' | 'refund', voucherId: string) {
  const accountNames = new Map(
    Object.entries(ACCOUNTS).map(([name, id]) => [id, name] as const),
  )
  const rows = await db
    .select()
    .from(schema.glEntries)
    .where(and(
      eq(schema.glEntries.voucherType, voucherType),
      eq(schema.glEntries.voucherId, voucherId),
    ))
  const totalDebit = sumMoney(rows.map((r) => r.debit), 'KWD')
  const totalCredit = sumMoney(rows.map((r) => r.credit), 'KWD')
  const lines = rows.map((r) => ({
    account: accountNames.get(r.accountId) ?? r.accountId,
    accountId: r.accountId,
    debit: r.debit,
    credit: r.credit,
    remarks: r.remarks,
  }))
  return { rows, totalDebit, totalCredit, lines }
}

describe('Station 3.4 split payment (PGlite)', () => {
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
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Split Item',
      sku: 'SPL-1',
      sellingPrice: '10.000',
      costPrice: '2.000',
      trackStock: true,
      trackSerialNumbers: false,
    })
    await db.insert(schema.warehouseStock).values({
      tenantId: TENANT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: ITEM_ID,
      currentStock: '100.000',
      minStock: '0',
    })
    // An item that is sold as a gift card: its money is the liability of the
    // gift cards the sale creates, not revenue.
    await db.insert(schema.items).values({
      id: GIFT_CARD_ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Gift Card Item',
      sku: 'GC-ITEM-1',
      sellingPrice: '15.000',
      costPrice: '0.000',
      trackStock: false,
      trackSerialNumbers: false,
      isGiftCard: true,
    })

    await seedLedger()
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
    await db.delete(schema.posClosingReconciliation)
    await db.delete(schema.posClosingEntries)
    await db.delete(schema.refunds)
    await db.delete(schema.customerCreditTransactions)
    await db.delete(schema.giftCardTransactions)
    await db.delete(schema.giftCards)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.delete(schema.stockMovements)
    await db.delete(schema.posOpeningBalances)
    await db.delete(schema.posOpeningEntries)
    await db.delete(schema.modesOfPayment)
    await seedModesOfPayment()
    await seedGiftCards()
    // The cashier works in an open shift: a sale that takes cash needs one
    // (owner decision A of 2026-12-11).
    await openShiftForCashier()
    await db.update(schema.chartOfAccounts).set({ balance: '0.000' })
    await db.update(schema.customers).set({ balance: '0.000' }).where(eq(schema.customers.id, CUSTOMER_ID))
    await db
      .update(schema.warehouseStock)
      .set({ currentStock: '100.000' })
      .where(eq(schema.warehouseStock.itemId, ITEM_ID))
  })

  describe('1. Mixed-tender sale (cash + card + knet + gift_card)', () => {
    test.each([
      {
        label: 'card largest with cash change',
        total: '30.000',
        tenders: [
          { method: 'cash', amount: '10.000' },
          { method: 'card', amount: '12.000', reference: 'CARD-REF-001' },
          { method: 'knet', amount: '6.000', reference: 'KNET-REF-987' },
          { method: 'gift_card', amount: '5.000', reference: 'GC-SPLIT-001', giftCardId: GIFT_CARD_1_ID },
        ],
        expectedCashTendered: '10.000',
        expectedChange: '3.000',
        expectedLargest: 'card',
        expectedGiftCardBalance: '20.000',
      },
      {
        label: 'knet largest exact 3dp fils',
        total: '12.345',
        tenders: [
          { method: 'cash', amount: '2.345' },
          { method: 'card', amount: '3.000', reference: 'CARD-REF-002' },
          { method: 'knet', amount: '5.000', reference: 'KNET-REF-654' },
          { method: 'gift_card', amount: '2.000', reference: 'GC-SPLIT-001', giftCardId: GIFT_CARD_1_ID },
        ],
        expectedCashTendered: '2.345',
        expectedChange: '0.000',
        expectedLargest: 'knet',
        expectedGiftCardBalance: '23.000',
      },
      {
        label: 'cash largest with cash change and 3dp knet',
        total: '15.125',
        tenders: [
          { method: 'cash', amount: '10.000' },
          { method: 'card', amount: '3.000', reference: 'CARD-REF-003' },
          { method: 'knet', amount: '2.125', reference: 'KNET-REF-321' },
          { method: 'gift_card', amount: '2.000', reference: 'GC-SPLIT-001', giftCardId: GIFT_CARD_1_ID },
        ],
        expectedCashTendered: '10.000',
        expectedChange: '2.000',
        expectedLargest: 'cash',
        expectedGiftCardBalance: '23.000',
      },
    ])(
      'creates atomic 4-tender sale ($label)',
      async ({
        total,
        tenders,
        expectedCashTendered,
        expectedChange,
        expectedLargest,
        expectedGiftCardBalance,
      }) => {
        const res = await createSplitSale(total, tenders)
        expect(res.status).toBe(200)
        const body = (await res.json()) as { id: string }

        const [sale] = await db.select().from(schema.sales).where(eq(schema.sales.id, body.id))
        expect(sale.total).toBe(total)
        expect(sale.paidAmount).toBe(total)
        expect(sale.status).toBe('completed')
        expect(sale.paymentMethod).toBe(expectedLargest)
        expect(sale.cashTendered).toBe(expectedCashTendered)
        expect(sale.changeAmount).toBe(expectedChange)

        const paymentRows = await db
          .select()
          .from(schema.payments)
          .where(eq(schema.payments.saleId, sale.id))
          .orderBy(asc(schema.payments.createdAt), asc(schema.payments.id))

        expect(paymentRows).toHaveLength(4)
        const byMethod = (rows: Array<{ method: string; amount: string; reference?: string | null }>) =>
          [...rows].sort((a, b) => a.method.localeCompare(b.method))
        expect(
          byMethod(
            paymentRows.map((row) => ({
              method: row.method,
              amount: row.amount,
              reference: row.reference,
            })),
          ),
        ).toEqual(
          byMethod(
            tenders.map((t) => ({
              method: t.method,
              amount: String(t.amount),
              reference: t.reference ?? null,
            })),
          ),
        )

        const [card] = await db
          .select()
          .from(schema.giftCards)
          .where(eq(schema.giftCards.id, GIFT_CARD_1_ID))
        expect(card.currentBalance).toBe(expectedGiftCardBalance)

        const gcTxns = await db
          .select()
          .from(schema.giftCardTransactions)
          .where(eq(schema.giftCardTransactions.saleId, sale.id))
        expect(gcTxns).toHaveLength(1)
        expect(gcTxns[0].type).toBe('redemption')

        // GET /api/sales/[id] exposes payments, cashTendered, changeAmount, and net refundableTenders
        const detailRes = await getSale(new NextRequest(`http://localhost/api/sales/${sale.id}`), {
          params: Promise.resolve({ id: sale.id }),
        })
        expect(detailRes.status).toBe(200)
        const detail = (await detailRes.json()) as {
          cashTendered: string
          changeAmount: string
          payments: Array<{ method: string; amount: string; reference: string | null }>
        }
        expect(detail.cashTendered).toBe(expectedCashTendered)
        expect(detail.changeAmount).toBe(expectedChange)
        expect(detail.payments).toHaveLength(4)
      },
    )

    it('supports multiple gift cards in one sale and idempotency replay adds no duplicate rows', async () => {
      const idempotencyKey = '12345678-1234-4123-8123-1234567890ab'
      const payload = {
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [{ itemId: ITEM_ID, name: 'Split Item', quantity: 1, unitPrice: 20 }],
        subtotal: '20.000',
        discount: 0,
        tax: 0,
        total: '20.000',
        payments: [
          { method: 'gift_card', amount: '12.000', giftCardId: GIFT_CARD_1_ID, reference: 'GC-1' },
          { method: 'gift_card', amount: '5.000', giftCardId: GIFT_CARD_2_ID, reference: 'GC-2' },
          { method: 'cash', amount: '5.000' },
        ],
      }

      const first = await createSale(postSalesRequest(payload, idempotencyKey))
      expect(first.status).toBe(200)
      const firstBody = (await first.json()) as { id: string }

      const replay = await createSale(postSalesRequest(payload, idempotencyKey))
      expect(replay.status).toBe(200)
      expect(replay.headers.get('Idempotent-Replay')).toBe('true')
      const replayBody = (await replay.json()) as { id: string }
      expect(replayBody.id).toBe(firstBody.id)

      expect(await db.select().from(schema.sales)).toHaveLength(1)
      expect(await db.select().from(schema.payments)).toHaveLength(3)

      const [gc1] = await db.select().from(schema.giftCards).where(eq(schema.giftCards.id, GIFT_CARD_1_ID))
      const [gc2] = await db.select().from(schema.giftCards).where(eq(schema.giftCards.id, GIFT_CARD_2_ID))
      expect(gc1.currentBalance).toBe('13.000')
      expect(gc2.currentBalance).toBe('5.000')
    })
  })

  describe('2. GL entries for mixed-tender sale', () => {
    it('balances debits = credits, posts each tender to its mode-of-payment account (KNET on knet account), and credits change from cash', async () => {
      const res = await createSplitSale('30.000', [
        { method: 'cash', amount: '10.000' },
        { method: 'card', amount: '12.000', reference: 'CARD-GL-1' },
        { method: 'knet', amount: '6.000', reference: 'KNET-GL-1' },
        { method: 'gift_card', amount: '5.000', giftCardId: GIFT_CARD_1_ID },
      ])
      expect(res.status).toBe(200)
      const { id: saleId } = (await res.json()) as { id: string }

      const { totalDebit, totalCredit, lines } = await ledgerSummary('sale', saleId)
      expect(totalDebit).toBe(totalCredit)
      // Total debits = 30.000 (AR) + 10.000 (cash) + 12.000 (card) + 6.000 (knet) + 5.000 (giftCard) + 2.000 (COGS) = 65.000
      expect(totalDebit).toBe('65.000')

      // One debit line per tender on that tender's own account
      expect(lines).toContainEqual(expect.objectContaining({ accountId: ACCOUNTS.cash, debit: '10.000', credit: '0.000' }))
      expect(lines).toContainEqual(expect.objectContaining({ accountId: ACCOUNTS.cardBank, debit: '12.000', credit: '0.000' }))
      expect(lines).toContainEqual(expect.objectContaining({ accountId: ACCOUNTS.knetBank, debit: '6.000', credit: '0.000' }))
      expect(lines).toContainEqual(expect.objectContaining({ accountId: ACCOUNTS.giftCardLiability, debit: '5.000', credit: '0.000' }))

      // Change (3.000) credited back from the cash account
      expect(lines).toContainEqual(expect.objectContaining({ accountId: ACCOUNTS.cash, debit: '0.000', credit: '3.000' }))
    })

    it('backfills knet mode of payment to the bank account when missing and never falls back to cash', async () => {
      await db
        .delete(schema.modesOfPayment)
        .where(and(eq(schema.modesOfPayment.tenantId, TENANT_ID), eq(schema.modesOfPayment.methodKey, 'knet')))

      const res = await createSplitSale('10.000', [
        { method: 'knet', amount: '10.000', reference: 'KNET-BACKFILL-1' },
      ])
      expect(res.status).toBe(200)
      const { id: saleId } = (await res.json()) as { id: string }

      const { totalDebit, totalCredit, lines } = await ledgerSummary('sale', saleId)
      expect(totalDebit).toBe(totalCredit)
      expect(lines).toContainEqual(expect.objectContaining({ accountId: ACCOUNTS.cardBank, debit: '10.000', credit: '0.000' }))
      expect(lines.some((l) => l.accountId === ACCOUNTS.cash && l.debit === '10.000')).toBe(false)

      const [knetMode] = await db
        .select()
        .from(schema.modesOfPayment)
        .where(and(eq(schema.modesOfPayment.tenantId, TENANT_ID), eq(schema.modesOfPayment.methodKey, 'knet')))
      expect(knetMode).toBeDefined()
      expect(knetMode.defaultAccountId).toBe(ACCOUNTS.cardBank)
    })
  })

  describe('3. Rejections', () => {
    test.each([
      {
        label: 'card exceeds total',
        payments: [{ method: 'card', amount: '12.000' }],
        expectedCode: 'TENDER_OVER_TENDER',
      },
      {
        label: 'knet exceeds total by 5 fils',
        payments: [{ method: 'knet', amount: '10.005' }],
        expectedCode: 'TENDER_OVER_TENDER',
      },
      {
        label: 'card + knet combined exceed total',
        payments: [
          { method: 'card', amount: '6.000' },
          { method: 'knet', amount: '5.000' },
        ],
        expectedCode: 'TENDER_OVER_TENDER',
      },
      {
        label: 'cash + card where card alone exceeds total',
        payments: [
          { method: 'cash', amount: '5.000' },
          { method: 'card', amount: '11.000' },
        ],
        expectedCode: 'TENDER_OVER_TENDER',
      },
      {
        label: 'gift_card exceeds total',
        payments: [{ method: 'gift_card', amount: '11.000', giftCardId: GIFT_CARD_1_ID }],
        expectedCode: 'TENDER_OVER_TENDER',
      },
      {
        label: 'tenders short by 1 fil',
        payments: [
          { method: 'cash', amount: '4.000' },
          { method: 'card', amount: '5.999' },
        ],
        expectedCode: 'TENDERS_DO_NOT_COVER',
      },
      {
        label: 'single knet short of total',
        payments: [{ method: 'knet', amount: '5.000' }],
        expectedCode: 'TENDERS_DO_NOT_COVER',
      },
      {
        label: 'cash change + addOverpaymentToCredit',
        payments: [{ method: 'cash', amount: '15.000' }],
        addOverpaymentToCredit: true,
        expectedCode: 'CHANGE_AND_CREDIT_OVERPAYMENT',
      },
      {
        label: 'mixed cash excess + knet + addOverpaymentToCredit',
        payments: [
          { method: 'cash', amount: '7.000' },
          { method: 'knet', amount: '5.000' },
        ],
        addOverpaymentToCredit: true,
        expectedCode: 'CHANGE_AND_CREDIT_OVERPAYMENT',
      },
    ])(
      'rejects $label with $expectedCode and writes nothing',
      async ({ payments, addOverpaymentToCredit, expectedCode }) => {
        const before = await dbSnapshotCounts()
        const res = await createSplitSale('10.000', payments, { addOverpaymentToCredit })
        expect(res.status).toBe(400)
        const body = (await res.json()) as { code?: string; error?: string }
        expect(body.code).toBe(expectedCode)
        expect(await dbSnapshotCounts()).toEqual(before)
      },
    )

    test.each([
      {
        label: 'payments array with online',
        payload: {
          customerId: CUSTOMER_ID,
          warehouseId: WAREHOUSE_ID,
          cartItems: [{ itemId: ITEM_ID, name: 'Split Item', quantity: 1, unitPrice: 10 }],
          subtotal: '10.000',
          discount: 0,
          tax: 0,
          total: '10.000',
          payments: [{ method: 'online', amount: '10.000' }],
        },
      },
      {
        label: 'mixed payments array including online',
        payload: {
          customerId: CUSTOMER_ID,
          warehouseId: WAREHOUSE_ID,
          cartItems: [{ itemId: ITEM_ID, name: 'Split Item', quantity: 1, unitPrice: 10 }],
          subtotal: '10.000',
          discount: 0,
          tax: 0,
          total: '10.000',
          payments: [
            { method: 'cash', amount: '5.000' },
            { method: 'online', amount: '5.000' },
          ],
        },
      },
      {
        label: 'legacy single paymentMethod = online',
        payload: {
          customerId: CUSTOMER_ID,
          warehouseId: WAREHOUSE_ID,
          cartItems: [{ itemId: ITEM_ID, name: 'Split Item', quantity: 1, unitPrice: 10 }],
          subtotal: '10.000',
          discount: 0,
          tax: 0,
          total: '10.000',
          paymentMethod: 'online',
          amountPaid: '10.000',
        },
      },
    ])('refuses online method ($label) and writes nothing', async ({ payload }) => {
      const before = await dbSnapshotCounts()
      const res = await createSale(postSalesRequest(payload))
      expect(res.status).toBe(400)
      expect(await dbSnapshotCounts()).toEqual(before)
    })
  })

  describe('4. Refunds of a mixed-tender sale', () => {
    it('computes proportional 3dp pre-fill from GET /api/sales/[id] refundableTenders with remainder on last tender', async () => {
      // 3 units @ 10.000 = 30.000 paid with cash 15.000 (5.000 change -> net cash 10.000), card 10.000, knet 10.000
      const saleRes = await createSplitSale(
        '30.000',
        [
          { method: 'cash', amount: '15.000' },
          { method: 'card', amount: '10.000', reference: 'CARD-R-1' },
          { method: 'knet', amount: '10.000', reference: 'KNET-R-1' },
        ],
        { quantity: 3, unitPrice: 10 },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      const detailRes = await getSale(new NextRequest(`http://localhost/api/sales/${saleId}`), {
        params: Promise.resolve({ id: saleId }),
      })
      expect(detailRes.status).toBe(200)
      const detail = (await detailRes.json()) as {
        refundableTenders: Array<{ method: string; amount: string; refunded: string; refundable: string }>
      }
      expect(detail.refundableTenders).toEqual([
        { method: 'cash', amount: '10.000', refunded: '0.000', refundable: '10.000' },
        { method: 'card', amount: '10.000', refunded: '0.000', refundable: '10.000' },
        { method: 'knet', amount: '10.000', refunded: '0.000', refundable: '10.000' },
      ])

      // Pre-fill for a 10.000 return split 3 ways: 3.333 + 3.333 + 3.334 (remainder on last tender)
      const prefill = splitRefundByTender(
        '10.000',
        detail.refundableTenders.map((t) => ({ method: t.method, amount: t.refundable })),
        'KWD',
      )
      expect(prefill).toEqual([
        { method: 'cash', amount: '3.333' },
        { method: 'card', amount: '3.333' },
        { method: 'knet', amount: '3.334' },
      ])
      expect(sumMoney(prefill.map((p) => p.amount), 'KWD')).toBe('10.000')

      // Submitting the return without explicit refundTenders uses the exact proportional split on the server
      const returnRes = await postReturn(saleId, {
        quantity: 1,
        unitPrice: 10,
        refundAmount: '10.000',
      }, crypto.randomUUID())
      expect(returnRes.status).toBe(200)
      const { id: returnSaleId } = (await returnRes.json()) as { id: string }

      const refundRows = await db
        .select()
        .from(schema.refunds)
        .where(eq(schema.refunds.saleId, returnSaleId))
      expect(refundRows).toHaveLength(3)
      expect(sumMoney(refundRows.map((r) => r.amount), 'KWD')).toBe('10.000')
      expect(refundRows.map((r) => r.amount).sort()).toEqual(['3.333', '3.333', '3.334'])

      const afterRes = await getSale(new NextRequest(`http://localhost/api/sales/${saleId}`), {
        params: Promise.resolve({ id: saleId }),
      })
      const afterDetail = (await afterRes.json()) as {
        refundableTenders: Array<{ method: string; amount: string; refunded: string; refundable: string }>
      }
      expect(sumMoney(afterDetail.refundableTenders.map((t) => t.refundable), 'KWD')).toBe('20.000')
      for (const tender of afterDetail.refundableTenders) {
        const expectedLeft = tender.refunded === '3.334' ? '6.666' : '6.667'
        expect(tender.refundable).toBe(expectedLeft)
      }
    })

    test.each([
      {
        label: 'cash share exceeds net cash (tries to include 5.000 change)',
        refundTenders: [
          { method: 'cash', amount: '11.000' },
          { method: 'card', amount: '9.000' },
        ],
        expectedCode: 'REFUND_SPLIT_OVER_CAP',
      },
      {
        label: 'card share exceeds card tender',
        refundTenders: [
          { method: 'card', amount: '11.000' },
          { method: 'knet', amount: '9.000' },
        ],
        expectedCode: 'REFUND_SPLIT_OVER_CAP',
      },
      {
        label: 'knet share exceeds knet tender by 1 fil',
        refundTenders: [
          { method: 'cash', amount: '9.999' },
          { method: 'knet', amount: '10.001' },
        ],
        expectedCode: 'REFUND_SPLIT_OVER_CAP',
      },
      {
        label: 'split sum short of refund total by 1 fil',
        refundTenders: [
          { method: 'cash', amount: '10.000' },
          { method: 'card', amount: '9.999' },
        ],
        expectedCode: 'REFUND_SPLIT_TOTAL_MISMATCH',
      },
      {
        label: 'split sum exceeds refund total by 1 fil',
        refundTenders: [
          { method: 'cash', amount: '8.000' },
          { method: 'card', amount: '6.000' },
          { method: 'knet', amount: '6.001' },
        ],
        expectedCode: 'REFUND_SPLIT_TOTAL_MISMATCH',
      },
    ])('rejects invalid refund split ($label) with $expectedCode and writes nothing', async ({ refundTenders, expectedCode }) => {
      const saleRes = await createSplitSale(
        '30.000',
        [
          { method: 'cash', amount: '15.000' },
          { method: 'card', amount: '10.000' },
          { method: 'knet', amount: '10.000' },
        ],
        { quantity: 3, unitPrice: 10 },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      const before = await dbSnapshotCounts()
      const res = await postReturn(saleId, {
        quantity: 2,
        unitPrice: 10,
        refundAmount: '20.000',
        refundTenders,
      }, crypto.randomUUID())
      expect(res.status).toBe(400)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe(expectedCode)
      expect(await dbSnapshotCounts()).toEqual(before)
    })

    it('rejects refund when cash share exceeds shift drawer (REFUND_CASH_EXCEEDS_DRAWER) and writes nothing', async () => {
      // Original sale made in the shift of the cashier: 20.000 (cash 10.000 + card 10.000)
      const saleRes = await createSplitSale(
        '20.000',
        [
          { method: 'cash', amount: '10.000' },
          { method: 'card', amount: '10.000' },
        ],
        { quantity: 2, unitPrice: 10 },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      // Open Shift 2 with only 4.000 cash in the drawer
      await seedOpenShift(SHIFT_2_ID, 'OPEN-000002', [
        { paymentMethod: 'cash', openingAmount: '4.000' },
        { paymentMethod: 'card', openingAmount: '0.000' },
      ])

      const before = await dbSnapshotCounts()
      const res = await postReturn(saleId, {
        quantity: 1,
        unitPrice: 10,
        refundAmount: '10.000',
        posOpeningEntryId: SHIFT_2_ID,
        refundTenders: [
          { method: 'cash', amount: '5.000' },
          { method: 'card', amount: '5.000' },
        ],
      }, crypto.randomUUID())

      expect(res.status).toBe(400)
      const body = (await res.json()) as {
        code?: string
        requestedCash?: string
        availableCash?: string
      }
      expect(body.code).toBe('REFUND_CASH_EXCEEDS_DRAWER')
      expect(body.requestedCash).toBe('5.000')
      expect(body.availableCash).toBe('4.000')
      expect(await dbSnapshotCounts()).toEqual(before)
    })

    it('accepts valid custom refund split, writes negative payment + refund row per method, and balances refund GL voucher', async () => {
      await seedOpenShift(SHIFT_1_ID, 'OPEN-000001', [
        { paymentMethod: 'cash', openingAmount: '5.000' },
        { paymentMethod: 'card', openingAmount: '0.000' },
        { paymentMethod: 'knet', openingAmount: '0.000' },
      ])

      const saleRes = await createSplitSale(
        '30.000',
        [
          { method: 'cash', amount: '15.000' },
          { method: 'card', amount: '10.000', reference: 'CARD-SALE-1' },
          { method: 'knet', amount: '10.000', reference: 'KNET-SALE-1' },
        ],
        { quantity: 3, unitPrice: 10, posOpeningEntryId: SHIFT_1_ID },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      // Custom split: cash 8.000 (fits drawer 5 + 10 = 15), card 5.000, knet 7.000
      const returnRes = await postReturn(saleId, {
        quantity: 2,
        unitPrice: 10,
        refundAmount: '20.000',
        posOpeningEntryId: SHIFT_1_ID,
        refundTenders: [
          { method: 'cash', amount: '8.000' },
          { method: 'card', amount: '5.000' },
          { method: 'knet', amount: '7.000' },
        ],
      }, crypto.randomUUID())
      expect(returnRes.status).toBe(200)
      const { id: returnSaleId } = (await returnRes.json()) as { id: string }

      const returnPayments = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, returnSaleId))
      expect(
        returnPayments.map((p) => ({ method: p.method, amount: p.amount })).sort((a, b) => a.method.localeCompare(b.method)),
      ).toEqual([
        { method: 'card', amount: '-5.000' },
        { method: 'cash', amount: '-8.000' },
        { method: 'knet', amount: '-7.000' },
      ])

      const refundRows = await db
        .select()
        .from(schema.refunds)
        .where(eq(schema.refunds.saleId, returnSaleId))
      expect(
        refundRows.map((r) => ({ method: r.method, amount: r.amount, originalSaleId: r.originalSaleId }))
          .sort((a, b) => a.method.localeCompare(b.method)),
      ).toEqual([
        { method: 'card', amount: '5.000', originalSaleId: saleId },
        { method: 'cash', amount: '8.000', originalSaleId: saleId },
        { method: 'knet', amount: '7.000', originalSaleId: saleId },
      ])

      const { totalDebit, totalCredit, lines } = await ledgerSummary('refund', returnSaleId)
      expect(totalDebit).toBe(totalCredit)
      // Dr Income 20.000 + Dr Stock 4.000 = 24.000; Cr Cash 8.000 + Cr CardBank 5.000 + Cr KnetBank 7.000 + Cr COGS 4.000 = 24.000
      expect(totalDebit).toBe('24.000')
      expect(lines).toContainEqual(expect.objectContaining({ accountId: ACCOUNTS.cash, debit: '0.000', credit: '8.000' }))
      expect(lines).toContainEqual(expect.objectContaining({ accountId: ACCOUNTS.cardBank, debit: '0.000', credit: '5.000' }))
      expect(lines).toContainEqual(expect.objectContaining({ accountId: ACCOUNTS.knetBank, debit: '0.000', credit: '7.000' }))
    })
  })

  describe('5. Shift expected cash and getDailySales subtract change from cash', () => {
    it('subtracts change from cash on shift close, getDailySales, and sales-summary by payment_method', async () => {
      await seedOpenShift(SHIFT_1_ID, 'OPEN-000001', [
        { paymentMethod: 'cash', openingAmount: '10.000' },
        { paymentMethod: 'card', openingAmount: '0.000' },
        { paymentMethod: 'knet', openingAmount: '0.000' },
      ])

      // Total 25.000 paid cash 20.000 (5.000 change -> 15.000 net cash), card 6.000, knet 4.000
      const saleRes = await createSplitSale(
        '25.000',
        [
          { method: 'cash', amount: '20.000' },
          { method: 'card', amount: '6.000', reference: 'CARD-SH-1' },
          { method: 'knet', amount: '4.000', reference: 'KNET-SH-1' },
        ],
        { posOpeningEntryId: SHIFT_1_ID },
      )
      expect(saleRes.status).toBe(200)
      const [saleRow] = await db.select().from(schema.sales)

      // Close shift with exact expected amounts (cash 10 + 20 - 5 = 25, card 6, knet 4)
      const closeRes = await closePosShift(
        new NextRequest(`http://localhost/api/pos-opening-entries/${SHIFT_1_ID}/close`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            actualAmounts: [
              { paymentMethod: 'cash', amount: '25.000' },
              { paymentMethod: 'card', amount: '6.000' },
              { paymentMethod: 'knet', amount: '4.000' },
            ],
          }),
        }),
        { params: Promise.resolve({ id: SHIFT_1_ID }) },
      )
      expect(closeRes.status).toBe(200)
      const closeBody = (await closeRes.json()) as {
        summary: { totalSales: number; totalVariance: number }
        reconciliation: Array<{ paymentMethod: string; expectedAmount: string; actualAmount: string }>
        paymentMethodBreakdown: {
          salesByMethod: Record<string, { netSales: number }>
          expectedAmounts: Record<string, number>
        }
      }

      expect(closeBody.summary.totalSales).toBe(25)
      expect(closeBody.summary.totalVariance).toBe(0)
      expect(closeBody.paymentMethodBreakdown.expectedAmounts).toEqual({
        cash: 25,
        card: 6,
        knet: 4,
      })
      expect(closeBody.paymentMethodBreakdown.salesByMethod.cash.netSales).toBe(15)
      expect(closeBody.paymentMethodBreakdown.salesByMethod.card.netSales).toBe(6)
      expect(closeBody.paymentMethodBreakdown.salesByMethod.knet.netSales).toBe(4)

      // Daily sales and sales-summary subtract change (5.000) from cash (20.000 -> 15.000)
      const saleDate = new Date(saleRow.createdAt)
      const fromDate = new Date(saleDate.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
      const toDate = new Date(saleDate.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)

      const dailyRes = await getDailySalesRoute(
        new NextRequest(`http://localhost/api/reports/daily-sales?fromDate=${fromDate}&toDate=${toDate}`),
      )
      expect(dailyRes.status).toBe(200)
      const dailyRows = (await dailyRes.json()) as Array<{
        totalSales: number
        payments: Record<string, number>
      }>
      expect(dailyRows).toHaveLength(1)
      expect(dailyRows[0].totalSales).toBe(25)
      expect(dailyRows[0].payments).toEqual({
        cash: 15,
        card: 6,
        knet: 4,
      })

      const summaryRes = await getSalesSummaryRoute(
        new NextRequest(`http://localhost/api/reports/sales-summary?fromDate=${fromDate}&toDate=${toDate}&groupBy=payment_method`),
      )
      expect(summaryRes.status).toBe(200)
      const summaryBody = (await summaryRes.json()) as {
        data: Array<{ group: string; totalSales: number }>
      }
      const byMethod = Object.fromEntries(summaryBody.data.map((row) => [row.group, row.totalSales]))
      expect(byMethod).toEqual({
        cash: 15,
        card: 6,
        knet: 4,
      })
    })

    it('reports knet alongside cash and card in GET /api/pos-opening-entries/[id] paymentMethodBreakdown', async () => {
      await seedOpenShift(SHIFT_1_ID, 'OPEN-000001', [
        { paymentMethod: 'cash', openingAmount: '10.000' },
        { paymentMethod: 'card', openingAmount: '0.000' },
        { paymentMethod: 'knet', openingAmount: '0.000' },
      ])

      const saleRes = await createSplitSale(
        '25.000',
        [
          { method: 'cash', amount: '20.000' },
          { method: 'card', amount: '6.000' },
          { method: 'knet', amount: '4.000' },
        ],
        { posOpeningEntryId: SHIFT_1_ID },
      )
      expect(saleRes.status).toBe(200)

      const shiftRes = await getPosOpeningEntry(
        new NextRequest(`http://localhost/api/pos-opening-entries/${SHIFT_1_ID}`),
        { params: Promise.resolve({ id: SHIFT_1_ID }) },
      )
      expect(shiftRes.status).toBe(200)
      const shiftBody = (await shiftRes.json()) as {
        paymentMethodBreakdown: {
          salesByMethod: Record<string, { netSales: number }>
          expectedAmounts: Record<string, number>
        }
      }

      expect(shiftBody.paymentMethodBreakdown.expectedAmounts.cash).toBe(25)
      expect(shiftBody.paymentMethodBreakdown.expectedAmounts.card).toBe(6)
      expect(shiftBody.paymentMethodBreakdown.expectedAmounts.knet).toBe(4)
      expect(shiftBody.paymentMethodBreakdown.salesByMethod.knet?.netSales).toBe(4)
    })
  })

  describe('6. Voiding a 3-tender sale', () => {
    it('voids all active tenders, preserves an earlier voidedAt timestamp, and reverses GL once', async () => {
      const saleRes = await createSplitSale('30.000', [
        { method: 'cash', amount: '10.000' },
        { method: 'card', amount: '10.000' },
        { method: 'knet', amount: '10.000' },
      ])
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      const originalPayments = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, saleId))
        .orderBy(asc(schema.payments.method))
      expect(originalPayments).toHaveLength(3)

      const earlierVoidedAt = new Date('2026-01-01T10:00:00.000Z')
      await db
        .update(schema.payments)
        .set({ voidedAt: earlierVoidedAt, voidedBy: USER_ID, voidReason: 'Pre-voided card' })
        .where(eq(schema.payments.id, originalPayments[0].id))
      const [preVoidedRow] = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.id, originalPayments[0].id))

      const voidRes = await voidSale(
        new NextRequest(`http://localhost/api/sales/${saleId}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ voidReason: 'Void 3-tender sale' }),
        }),
        { params: Promise.resolve({ id: saleId }) },
      )
      expect(voidRes.status).toBe(200)

      const afterPayments = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, saleId))
        .orderBy(asc(schema.payments.method))
      expect(afterPayments[0].voidedAt?.toISOString()).toBe(preVoidedRow.voidedAt?.toISOString())
      expect(afterPayments[1].voidedAt).not.toBeNull()
      expect(afterPayments[2].voidedAt).not.toBeNull()

      const allGl = await db.select().from(schema.glEntries)
      const totalDebit = sumMoney(allGl.map((r) => r.debit), 'KWD')
      const totalCredit = sumMoney(allGl.map((r) => r.credit), 'KWD')
      expect(totalDebit).toBe(totalCredit)

      // Net balance across every account after void is 0.000
      const netByAccount = new Map<string, string>()
      for (const row of allGl) {
        const cur = netByAccount.get(row.accountId) ?? '0.000'
        const delta = addMoney(cur, row.debit, 'KWD')
        netByAccount.set(row.accountId, delta)
      }
      const creditByAccount = new Map<string, string>()
      for (const row of allGl) {
        const cur = creditByAccount.get(row.accountId) ?? '0.000'
        creditByAccount.set(row.accountId, addMoney(cur, row.credit, 'KWD'))
      }
      for (const [acctId, debits] of netByAccount) {
        expect(debits).toBe(creditByAccount.get(acctId) ?? '0.000')
      }
    })
  })

  describe('7. Regression tests of the fix list (round 2)', () => {
    test.each([
      {
        label: 'the card is redeemed once for the sum of its two tenders',
        tenders: [
          { method: 'gift_card', amount: '10.000', giftCardId: GIFT_CARD_1_ID },
          { method: 'gift_card', amount: '5.000', giftCardId: GIFT_CARD_1_ID },
        ],
        total: '15.000',
        unitPrice: 15,
        expectedStatus: 200,
        expectedBalance: '10.000',
        expectedRedemptions: [
          { amount: '10.000', balanceAfter: '15.000' },
          { amount: '5.000', balanceAfter: '10.000' },
        ],
      },
      {
        label: 'the sum of the two tenders is refused when the card does not carry it',
        tenders: [
          { method: 'gift_card', amount: '20.000', giftCardId: GIFT_CARD_1_ID },
          { method: 'gift_card', amount: '10.000', giftCardId: GIFT_CARD_1_ID },
        ],
        total: '30.000',
        unitPrice: 30,
        expectedStatus: 400,
        expectedError: 'Insufficient gift card balance',
      },
    ])('$label', async ({ tenders, total, unitPrice, expectedStatus, expectedBalance, expectedRedemptions, expectedError }) => {
      const before = await dbSnapshotCounts()
      const res = await createSplitSale(total, tenders, { quantity: 1, unitPrice })
      expect(res.status).toBe(expectedStatus)

      if (expectedStatus === 400) {
        const body = (await res.json()) as { error?: string }
        expect(body.error).toBe(expectedError)
        // Nothing of the refused sale is kept.
        expect(await dbSnapshotCounts()).toEqual(before)
        return
      }

      const { id: saleId } = (await res.json()) as { id: string }

      // The balance of the card is taken off once, for the sum of the tenders.
      const [card] = await db
        .select()
        .from(schema.giftCards)
        .where(eq(schema.giftCards.id, GIFT_CARD_1_ID))
      expect(card.currentBalance).toBe(expectedBalance)

      // One transaction row per tender, each with the balance that was left
      // after it.
      const gcTxns = await db
        .select()
        .from(schema.giftCardTransactions)
        .where(eq(schema.giftCardTransactions.saleId, saleId))
      expect(gcTxns).toHaveLength(2)
      const redemptions = gcTxns
        .map((txn) => ({ amount: txn.amount, balanceAfter: txn.balanceAfter }))
        .sort((left, right) => Number(right.amount) - Number(left.amount))
      expect(redemptions).toEqual(expectedRedemptions)

      // The tenders of the sale are the two tenders of the cashier.
      const paymentRows = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, saleId))
      expect(paymentRows).toHaveLength(2)
    })

    test.each([
      {
        label: 'the cash gives change on a sale that is on the account',
        payments: [
          { method: 'cash', amount: '20.000' },
          { method: 'credit', amount: '10.000' },
        ],
      },
      {
        label: 'the cash gives change on a sale that is on the account of another amount',
        payments: [
          { method: 'cash', amount: '25.000' },
          { method: 'credit', amount: '5.000' },
        ],
      },
    ])('refuses $label (CHANGE_WITH_ON_ACCOUNT) and writes nothing', async ({ payments }) => {
      const before = await dbSnapshotCounts()
      const res = await createSplitSale('20.000', payments)
      expect(res.status).toBe(400)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('CHANGE_WITH_ON_ACCOUNT')
      expect(await dbSnapshotCounts()).toEqual(before)
    })

    test.each([
      {
        label: 'the tender of the sale',
        field: 'payments' as const,
        expectedErrorPart: 'Payment 1 amount is not valid for KWD',
      },
      {
        label: 'the share of the refund',
        field: 'refundTenders' as const,
        expectedErrorPart: 'Refund tender 1 amount is not valid for KWD',
      },
    ])('refuses $label that carries more decimals than the currency', async ({ field, expectedErrorPart }) => {
      let saleId: string | undefined
      if (field === 'refundTenders') {
        const saleRes = await createSplitSale(
          '20.000',
          [
            { method: 'cash', amount: '10.000' },
            { method: 'card', amount: '10.000' },
          ],
          { quantity: 2, unitPrice: 10 },
        )
        expect(saleRes.status).toBe(200)
        saleId = ((await saleRes.json()) as { id: string }).id
      }

      const before = await dbSnapshotCounts()
      const res =
        field === 'payments'
          ? await createSplitSale('10.000', [{ method: 'cash', amount: '10.0004' }])
          : await postReturn(saleId!, {
              quantity: 1,
              unitPrice: 10,
              refundAmount: '10.000',
              refundTenders: [{ method: 'cash', amount: '10.0004' }],
            }, crypto.randomUUID())

      expect(res.status).toBe(400)
      const body = (await res.json()) as { error?: string }
      expect(body.error).toContain(expectedErrorPart)
      expect(await dbSnapshotCounts()).toEqual(before)
    })

    test.each([
      {
        label: 'the cash is refunded twice',
        refundTenders: [
          { method: 'cash', amount: '10.000' },
          { method: 'cash', amount: '10.000' },
        ],
      },
      {
        label: 'the card is refunded twice',
        refundTenders: [
          { method: 'card', amount: '5.000' },
          { method: 'card', amount: '5.000' },
        ],
      },
    ])('refuses a refund split that pays the same method twice ($label) and writes nothing', async ({ refundTenders }) => {
      const saleRes = await createSplitSale(
        '20.000',
        [
          { method: 'cash', amount: '10.000' },
          { method: 'card', amount: '10.000' },
        ],
        { quantity: 2, unitPrice: 10 },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      const before = await dbSnapshotCounts()
      const res = await postReturn(saleId, {
        quantity: 2,
        unitPrice: 10,
        refundAmount: '20.000',
        refundTenders,
      }, crypto.randomUUID())
      expect(res.status).toBe(400)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('REFUND_SPLIT_DUPLICATE_METHOD')
      expect(await dbSnapshotCounts()).toEqual(before)
    })

    it('accepts a refund split with a share of zero and writes one row per method', async () => {
      const saleRes = await createSplitSale(
        '20.000',
        [
          { method: 'cash', amount: '10.000' },
          { method: 'card', amount: '10.000' },
        ],
        { quantity: 2, unitPrice: 10 },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      const res = await postReturn(saleId, {
        quantity: 1,
        unitPrice: 10,
        refundAmount: '10.000',
        refundTenders: [
          { method: 'cash', amount: '10.000' },
          { method: 'card', amount: '0.000' },
        ],
      }, crypto.randomUUID())
      expect(res.status).toBe(200)
      const { id: returnSaleId } = (await res.json()) as { id: string }

      // The share that carries no money is dropped: the cash is refunded and
      // the card is not.
      const returnPayments = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, returnSaleId))
      expect(returnPayments.map((p) => ({ method: p.method, amount: p.amount }))).toEqual([
        { method: 'cash', amount: '-10.000' },
      ])

      const refundRows = await db
        .select()
        .from(schema.refunds)
        .where(eq(schema.refunds.saleId, returnSaleId))
      expect(refundRows.map((r) => ({ method: r.method, amount: r.amount }))).toEqual([
        { method: 'cash', amount: '10.000' },
      ])
    })

    it('posts a gift card item of a split sale into the voucher of the sale and never into the cash account', async () => {
      const res = await createSale(
        postSalesRequest({
          customerId: CUSTOMER_ID,
          warehouseId: WAREHOUSE_ID,
          cartItems: [
            { itemId: ITEM_ID, name: 'Split Item', quantity: 1, unitPrice: 5 },
            { itemId: GIFT_CARD_ITEM_ID, name: 'Gift Card Item', quantity: 1, unitPrice: 15 },
          ],
          subtotal: '20.000',
          discount: 0,
          tax: 0,
          total: '20.000',
          payments: [
            { method: 'knet', amount: '10.000', reference: 'KNET-GC-1' },
            { method: 'cash', amount: '15.000' },
          ],
        }),
      )
      expect(res.status).toBe(200)
      const { id: saleId } = (await res.json()) as { id: string }

      const { totalDebit, totalCredit, lines } = await ledgerSummary('sale', saleId)
      expect(totalDebit).toBe(totalCredit)

      // The KNET tender is on the KNET bank account, never on the cash account.
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.knetBank, debit: '10.000', credit: '0.000' }),
      )
      // The cash the cashier handed over is debited and the change credited.
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.cash, debit: '15.000', credit: '0.000' }),
      )
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.cash, debit: '0.000', credit: '5.000' }),
      )
      // The money of the gift card item is the liability of the gift cards,
      // not revenue.
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.giftCardLiability, debit: '0.000', credit: '15.000' }),
      )
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.income, debit: '0.000', credit: '5.000' }),
      )

      // The cash account never carries the money of the KNET tender.
      const cashDebits = lines
        .filter((line) => line.accountId === ACCOUNTS.cash)
        .reduce((sum, line) => addMoney(sum, line.debit, 'KWD'), '0.000')
      expect(cashDebits).toBe('15.000')

      // The liability of the gift cards is in the voucher of the sale itself:
      // one voucher, no second one for the gift card items.
      const voucherRows = await db
        .select()
        .from(schema.glEntries)
        .where(eq(schema.glEntries.voucherId, saleId))
      expect(voucherRows.length).toBeGreaterThan(0)
      expect(voucherRows.every((row) => row.voucherType === 'sale')).toBe(true)

      const [sale] = await db.select().from(schema.sales).where(eq(schema.sales.id, saleId))
      expect(sale.changeAmount).toBe('5.000')
      expect(sale.cashTendered).toBe('15.000')
      expect(sale.paidAmount).toBe('20.000')
    })
  })

  describe('8. The return of a sale that was paid part on account (decision D4)', () => {
    // A payment entry that is allocated to the sale settles the part of the
    // sale that was put on the account of the customer.
    async function settleSaleReceivable(saleId: string, amount: string) {
      const entryId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
      await db.insert(schema.paymentEntries).values({
        id: entryId,
        tenantId: TENANT_ID,
        entryNumber: 'PE-SETTLE-1',
        paymentType: 'receive',
        postingDate: '2026-12-10',
        partyType: 'customer',
        partyId: CUSTOMER_ID,
        paidAmount: amount,
        receivedAmount: amount,
        totalAllocatedAmount: amount,
        unallocatedAmount: '0.000',
        writeOffAmount: '0.000',
        status: 'submitted',
        createdBy: USER_ID,
      })
      await db.insert(schema.paymentEntryReferences).values({
        tenantId: TENANT_ID,
        paymentEntryId: entryId,
        referenceType: 'sale',
        referenceId: saleId,
        totalAmount: amount,
        outstandingAmount: '0.000',
        allocatedAmount: amount,
      })
    }

    async function receivableBalance() {
      const rows = await db
        .select()
        .from(schema.glEntries)
        .where(eq(schema.glEntries.accountId, ACCOUNTS.receivable))
      return sumMoney(rows.map((row) => subMoney(row.debit, row.credit, 'KWD')), 'KWD')
    }

    it('pays back only the money that was handed over and clears the rest of the receivable', async () => {
      // 10.000 = 4.000 cash + 6.000 on the account of the customer.
      const saleRes = await createSplitSale(
        '10.000',
        [
          { method: 'cash', amount: '4.000' },
          { method: 'credit', amount: '6.000' },
        ],
        { quantity: 1, unitPrice: 10 },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      // The part on account is not a payment: the sale has one money row.
      const salePayments = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, saleId))
      expect(salePayments.map((row) => ({ method: row.method, amount: row.amount }))).toEqual([
        { method: 'cash', amount: '4.000' },
      ])

      // The screen of the sale reads the same plan as the server.
      const detailRes = await getSale(new NextRequest(`http://localhost/api/sales/${saleId}`), {
        params: Promise.resolve({ id: saleId }),
      })
      expect(detailRes.status).toBe(200)
      const detail = (await detailRes.json()) as {
        refundableTenders: Array<{ method: string; amount: string; refunded: string; refundable: string }>
        refundableMoneyTotal: string
        balanceDue: string
      }
      expect(detail.refundableTenders).toEqual([
        { method: 'cash', amount: '4.000', refunded: '0.000', refundable: '4.000' },
      ])
      expect(detail.refundableMoneyTotal).toBe('4.000')
      // The customer still owes the part that was put on the account. The
      // money of the invoice travels as exact decimal text at the decimals of
      // the currency (station QA, shift prefill), so it is 6.000 and not 6.
      expect(detail.balanceDue).toBe('6.000')

      const receivableBefore = await receivableBalance()

      const returnRes = await postReturn(saleId, {
        quantity: 1,
        unitPrice: 10,
        refundAmount: '10.000',
      }, crypto.randomUUID())
      expect(returnRes.status).toBe(200)
      const { id: returnSaleId } = (await returnRes.json()) as { id: string }

      // The money that goes out is the money that came in: 4.000 of cash.
      const returnPayments = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, returnSaleId))
      expect(returnPayments.map((row) => ({ method: row.method, amount: row.amount }))).toEqual([
        { method: 'cash', amount: '-4.000' },
      ])
      const refundRows = await db
        .select()
        .from(schema.refunds)
        .where(eq(schema.refunds.saleId, returnSaleId))
      expect(refundRows.map((row) => ({ method: row.method, amount: row.amount }))).toEqual([
        { method: 'cash', amount: '4.000' },
      ])

      // The rest is not money: the store credit of the customer does not move.
      const creditTxns = await db.select().from(schema.customerCreditTransactions)
      expect(creditTxns).toHaveLength(0)

      // The voucher of the return balances: the revenue is reversed against
      // the cash and against the receivable of the customer.
      const { totalDebit, totalCredit, lines } = await ledgerSummary('refund', returnSaleId)
      expect(totalDebit).toBe(totalCredit)
      expect(totalDebit).toBe('12.000')
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.cash, debit: '0.000', credit: '4.000' }),
      )
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.receivable, debit: '0.000', credit: '6.000' }),
      )
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.income, debit: '10.000', credit: '0.000' }),
      )

      // The receivable of the sale is settled by the return: the 6.000 that
      // was on account goes down on the receivable.
      expect(await receivableBalance()).toBe(subMoney(receivableBefore, '6.000', 'KWD'))
    })

    it('returns a sale that was paid on account only without paying out money', async () => {
      const saleRes = await createSplitSale(
        '10.000',
        [{ method: 'credit', amount: '10.000' }],
        { quantity: 1, unitPrice: 10 },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      // Nothing was handed over, so the sale has no payment row at all.
      const salePayments = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, saleId))
      expect(salePayments).toHaveLength(0)

      const receivableBefore = await receivableBalance()

      const returnRes = await postReturn(saleId, {
        quantity: 1,
        unitPrice: 10,
        refundAmount: '10.000',
      }, crypto.randomUUID())
      expect(returnRes.status).toBe(200)
      const { id: returnSaleId } = (await returnRes.json()) as { id: string }

      // No money goes out and nothing is refunded in money.
      const returnPayments = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, returnSaleId))
      expect(returnPayments).toHaveLength(0)
      const refundRows = await db
        .select()
        .from(schema.refunds)
        .where(eq(schema.refunds.saleId, returnSaleId))
      expect(refundRows).toHaveLength(0)

      // The whole amount reduces what the customer owes.
      const { totalDebit, totalCredit, lines } = await ledgerSummary('refund', returnSaleId)
      expect(totalDebit).toBe(totalCredit)
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.receivable, debit: '0.000', credit: '10.000' }),
      )
      // The cash of the drawer is never touched by a return that paid nothing.
      expect(lines.some((line) => line.accountId === ACCOUNTS.cash)).toBe(false)
      // The whole amount went down on the receivable of the sale.
      expect(await receivableBalance()).toBe(subMoney(receivableBefore, '10.000', 'KWD'))
    })

    it('pays back the money of a partial return and leaves the rest on the receivable', async () => {
      const saleRes = await createSplitSale(
        '10.000',
        [
          { method: 'cash', amount: '4.000' },
          { method: 'credit', amount: '6.000' },
        ],
        { quantity: 1, unitPrice: 10 },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      // A partial return of 6.000: the money that is paid back is the 4.000
      // that was handed over, and 2.000 reduces the receivable.
      const receivableBefore = await receivableBalance()
      const returnRes = await postReturn(saleId, {
        quantity: 0.6,
        unitPrice: 10,
        refundAmount: '6.000',
      }, crypto.randomUUID())
      expect(returnRes.status).toBe(200)
      const { id: returnSaleId } = (await returnRes.json()) as { id: string }

      const returnPayments = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, returnSaleId))
      expect(returnPayments.map((row) => ({ method: row.method, amount: row.amount }))).toEqual([
        { method: 'cash', amount: '-4.000' },
      ])

      const { totalDebit, totalCredit, lines } = await ledgerSummary('refund', returnSaleId)
      expect(totalDebit).toBe(totalCredit)
      // The revenue of 6.000 and the stock of 1.200 are debited; the cash of
      // 4.000, the receivable of 2.000 and the cost of goods of 1.200 are
      // credited.
      expect(totalDebit).toBe('7.200')
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.cash, debit: '0.000', credit: '4.000' }),
      )
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.receivable, debit: '0.000', credit: '2.000' }),
      )
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.income, debit: '6.000', credit: '0.000' }),
      )
      // The receivable of the sale is 2.000 less than it was.
      expect(await receivableBalance()).toBe(subMoney(receivableBefore, '2.000', 'KWD'))
    })

    it('gives the rest of a settled sale to the store credit of the customer', async () => {
      const saleRes = await createSplitSale(
        '10.000',
        [
          { method: 'cash', amount: '4.000' },
          { method: 'credit', amount: '6.000' },
        ],
        { quantity: 1, unitPrice: 10 },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      // The customer settles the part that was on account: the sale is
      // settled, so the rest of the return cannot go down on the receivable.
      await settleSaleReceivable(saleId, '6.000')

      const receivableBefore = await receivableBalance()
      const returnRes = await postReturn(saleId, {
        quantity: 1,
        unitPrice: 10,
        refundAmount: '10.000',
      }, crypto.randomUUID())
      expect(returnRes.status).toBe(200)
      const { id: returnSaleId } = (await returnRes.json()) as { id: string }

      // The money that was handed over is paid back in cash.
      const returnPayments = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, returnSaleId))
      expect(returnPayments.map((row) => ({ method: row.method, amount: row.amount }))).toEqual([
        { method: 'cash', amount: '-4.000' },
      ])

      // The rest goes to the store credit of the customer.
      const [customerAfter] = await db
        .select()
        .from(schema.customers)
        .where(eq(schema.customers.id, CUSTOMER_ID))
      expect(customerAfter.balance).toBe('6.000')
      const creditTxns = await db.select().from(schema.customerCreditTransactions)
      expect(creditTxns.map((row) => ({ type: row.type, amount: row.amount, referenceId: row.referenceId }))).toEqual([
        { type: 'refund', amount: '6.000', referenceId: returnSaleId },
      ])

      // The voucher of the return balances: the cash and the liability of
      // the customer carry the return.
      const { totalDebit, totalCredit, lines } = await ledgerSummary('refund', returnSaleId)
      expect(totalDebit).toBe(totalCredit)
      expect(totalDebit).toBe('12.000')
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.cash, debit: '0.000', credit: '4.000' }),
      )
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.advance, debit: '0.000', credit: '6.000' }),
      )
      // The receivable of the sale was settled by the payment of the
      // customer, so the return does not touch it.
      // The receivable of the sale was settled by the payment of the
      // customer, so the return does not touch it: the voucher of the
      // return has no line on the receivable.
      expect(lines.some((line) => line.accountId === ACCOUNTS.receivable)).toBe(false)
      expect(await receivableBalance()).toBe(receivableBefore)
    })
  })

  describe('9. The findings of the second review (station 3.4)', () => {
    // The receivable of the customer, as the ledger holds it.
    async function receivableBalance() {
      const rows = await db
        .select()
        .from(schema.glEntries)
        .where(eq(schema.glEntries.accountId, ACCOUNTS.receivable))
      return sumMoney(rows.map((row) => subMoney(row.debit, row.credit, 'KWD')), 'KWD')
    }

    /**
     * The customer pays the rest of the debt of the sale. The payment is
     * posted to the ledger as well: the receivable of the sale goes down by
     * the amount that was paid.
     */
    async function settleReceivable(saleId: string, amount: string) {
      const entryId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
      await db.insert(schema.paymentEntries).values({
        id: entryId,
        tenantId: TENANT_ID,
        entryNumber: 'PE-SETTLE-2',
        paymentType: 'receive',
        postingDate: '2026-12-10',
        partyType: 'customer',
        partyId: CUSTOMER_ID,
        paidAmount: amount,
        receivedAmount: amount,
        totalAllocatedAmount: amount,
        unallocatedAmount: '0.000',
        writeOffAmount: '0.000',
        status: 'submitted',
        createdBy: USER_ID,
      })
      await db.insert(schema.paymentEntryReferences).values({
        tenantId: TENANT_ID,
        paymentEntryId: entryId,
        referenceType: 'sale',
        referenceId: saleId,
        totalAmount: amount,
        outstandingAmount: '0.000',
        allocatedAmount: amount,
      })
      await db.insert(schema.glEntries).values([
        {
          tenantId: TENANT_ID,
          postingDate: '2026-12-10',
          accountId: ACCOUNTS.cash,
          debit: amount,
          credit: '0.000',
          voucherType: 'payment_entry',
          voucherId: entryId,
          remarks: 'Payment of the customer',
        },
        {
          tenantId: TENANT_ID,
          postingDate: '2026-12-10',
          accountId: ACCOUNTS.receivable,
          debit: '0.000',
          credit: amount,
          voucherType: 'payment_entry',
          voucherId: entryId,
          remarks: 'Payment of the customer',
        },
      ])
    }

    it('never turns the debt of the customer into store credit when the refund goes to the credit', async () => {
      // A sale of 10.000 that was put on the account of the customer: the
      // customer never paid a fil.
      const saleRes = await createSplitSale(
        '10.000',
        [{ method: 'credit', amount: '10.000' }],
        { quantity: 1, unitPrice: 10 },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      const receivableBefore = await receivableBalance()

      // The cashier sends the whole refund to the store credit of the
      // customer.
      const returnRes = await postReturn(saleId, {
        quantity: 1,
        unitPrice: 10,
        refundAmount: '10.000',
        refundMethod: 'credit',
      }, crypto.randomUUID())
      expect(returnRes.status).toBe(200)
      const { id: returnSaleId } = (await returnRes.json()) as { id: string }

      // The debt of the customer is not money: there is no store credit at
      // all, and no money went out.
      const [customerAfter] = await db
        .select()
        .from(schema.customers)
        .where(eq(schema.customers.id, CUSTOMER_ID))
      expect(customerAfter.balance).toBe('0.000')
      const creditTxns = await db.select().from(schema.customerCreditTransactions)
      expect(creditTxns).toHaveLength(0)
      const returnPayments = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, returnSaleId))
      expect(returnPayments).toHaveLength(0)
      const refundRows = await db
        .select()
        .from(schema.refunds)
        .where(eq(schema.refunds.saleId, returnSaleId))
      expect(refundRows).toHaveLength(0)

      // The whole amount went down on the receivable of the sale, and the
      // voucher of the return balances.
      const { totalDebit, totalCredit, lines } = await ledgerSummary('refund', returnSaleId)
      expect(totalDebit).toBe(totalCredit)
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.receivable, debit: '0.000', credit: '10.000' }),
      )
      expect(lines.some((line) => line.accountId === ACCOUNTS.advance)).toBe(false)
      expect(await receivableBalance()).toBe(subMoney(receivableBefore, '10.000', 'KWD'))
    })

    it('gives only the money that was really paid to the store credit when the refund goes to the credit', async () => {
      // 10.000 = 4.000 cash + 6.000 on the account of the customer.
      const saleRes = await createSplitSale(
        '10.000',
        [
          { method: 'cash', amount: '4.000' },
          { method: 'credit', amount: '6.000' },
        ],
        { quantity: 1, unitPrice: 10 },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      const receivableBefore = await receivableBalance()

      const returnRes = await postReturn(saleId, {
        quantity: 1,
        unitPrice: 10,
        refundAmount: '10.000',
        refundMethod: 'credit',
      }, crypto.randomUUID())
      expect(returnRes.status).toBe(200)
      const { id: returnSaleId } = (await returnRes.json()) as { id: string }

      // The 4.000 that were paid in cash become store credit: the money the
      // customer paid comes back as money. The 6.000 that were never paid
      // reduce what the customer owes.
      const [customerAfter] = await db
        .select()
        .from(schema.customers)
        .where(eq(schema.customers.id, CUSTOMER_ID))
      expect(customerAfter.balance).toBe('4.000')

      // No money goes out of the drawer.
      const returnPayments = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, returnSaleId))
      expect(returnPayments).toHaveLength(0)

      const { totalDebit, totalCredit, lines } = await ledgerSummary('refund', returnSaleId)
      expect(totalDebit).toBe(totalCredit)
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.receivable, debit: '0.000', credit: '6.000' }),
      )
      expect(lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.advance, debit: '0.000', credit: '4.000' }),
      )
      // The receivable of the sale goes down by the part that was never paid.
      expect(await receivableBalance()).toBe(subMoney(receivableBefore, '6.000', 'KWD'))
    })

    it('takes the receivable of the earlier returns off the outstanding, so the returns never drive it negative', async () => {
      await db.delete(schema.paymentEntryReferences)
      await db.delete(schema.paymentEntries)

      // A sale of 10.000 that was put on the account of the customer.
      const saleRes = await createSplitSale(
        '10.000',
        [{ method: 'credit', amount: '10.000' }],
        { quantity: 2, unitPrice: 5 },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      // The first return takes 6.000 of the sale: the receivable goes down by
      // 6.000 and no money goes out.
      const firstRes = await postReturn(saleId, {
        quantity: 1.2,
        unitPrice: 5,
        refundAmount: '6.000',
      }, crypto.randomUUID())
      expect(firstRes.status).toBe(200)
      const { id: firstReturnId } = (await firstRes.json()) as { id: string }
      expect(await receivableBalance()).toBe('4.000')

      // The customer pays the rest of the debt: the receivable is settled.
      await settleReceivable(saleId, '4.000')
      expect(await receivableBalance()).toBe('0.000')

      // The second return takes the rest of the sale. The receivable is
      // already gone, so nothing is credited to it a second time.
      const secondRes = await postReturn(saleId, {
        quantity: 0.8,
        unitPrice: 5,
        refundAmount: '4.000',
      }, crypto.randomUUID())
      expect(secondRes.status).toBe(200)
      const { id: secondReturnId } = (await secondRes.json()) as { id: string }

      // The receivable never goes below zero.
      expect(await receivableBalance()).toBe('0.000')

      // The money the customer paid comes back as store credit.
      const [customerAfter] = await db
        .select()
        .from(schema.customers)
        .where(eq(schema.customers.id, CUSTOMER_ID))
      expect(customerAfter.balance).toBe('4.000')

      // The second return does not touch the receivable of the customer.
      const second = await ledgerSummary('refund', secondReturnId)
      expect(second.totalDebit).toBe(second.totalCredit)
      expect(second.lines.some((line) => line.accountId === ACCOUNTS.receivable)).toBe(false)
      expect(second.lines).toContainEqual(
        expect.objectContaining({ accountId: ACCOUNTS.advance, debit: '0.000', credit: '4.000' }),
      )

      // The first return balances as well.
      const first = await ledgerSummary('refund', firstReturnId)
      expect(first.totalDebit).toBe(first.totalCredit)

      // The sale is fully returned: it is not payable any more.
      const detailRes = await getSale(new NextRequest(`http://localhost/api/sales/${saleId}`), {
        params: Promise.resolve({ id: saleId }),
      })
      expect(detailRes.status).toBe(200)
      const detail = (await detailRes.json()) as { balanceDue: string }
      // The money of the invoice travels as exact decimal text at the decimals
      // of the currency (station QA, shift prefill), so it is 0.000 and not 0.
      expect(detail.balanceDue).toBe('0.000')
    })


    it('reads the voided payment rows of the sale the same way on the screen and on the return', async () => {
      const saleRes = await createSplitSale(
        '10.000',
        [{ method: 'cash', amount: '10.000' }],
        { quantity: 1, unitPrice: 10 },
      )
      expect(saleRes.status).toBe(200)
      const { id: saleId } = (await saleRes.json()) as { id: string }

      // The tender of the sale was voided: the money of the sale is gone.
      await db
        .update(schema.payments)
        .set({ voidedAt: new Date() })
        .where(eq(schema.payments.saleId, saleId))

      // The screen of the sale reads the same rows as the return itself: the
      // voided row is in the basis, and the plan drops it.
      const detailRes = await getSale(new NextRequest(`http://localhost/api/sales/${saleId}`), {
        params: Promise.resolve({ id: saleId }),
      })
      expect(detailRes.status).toBe(200)
      const detail = (await detailRes.json()) as {
        refundableTenders: unknown[]
        refundBasis: { rows: Array<{ method: string; voidedAt: string | null }> }
      }
      expect(detail.refundBasis.rows).toHaveLength(1)
      expect(detail.refundBasis.rows[0].voidedAt).not.toBeNull()
      expect(detail.refundableTenders).toEqual([])

      // The return of the sale pays nothing out: the money of the sale was
      // never kept.
      const returnRes = await postReturn(saleId, {
        quantity: 1,
        unitPrice: 10,
        refundAmount: '10.000',
      }, crypto.randomUUID())
      expect(returnRes.status).toBe(200)
      const { id: returnSaleId } = (await returnRes.json()) as { id: string }
      const returnPayments = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, returnSaleId))
      expect(returnPayments).toHaveLength(0)
    })

    it('counts only the money the company collected, not the payments to a supplier', async () => {
      await db.delete(schema.paymentEntryReferences)
      await db.delete(schema.paymentEntries)

      const saleRes = await createSplitSale(
        '10.000',
        [{ method: 'cash', amount: '10.000' }],
        { quantity: 1, unitPrice: 10 },
      )
      expect(saleRes.status).toBe(200)

      // A payment to a supplier takes money out of the drawer: it is not a
      // collection of the sales.
      const supplierEntryId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
      await db.insert(schema.paymentEntries).values({
        id: supplierEntryId,
        tenantId: TENANT_ID,
        entryNumber: 'PE-SUPPLIER-1',
        paymentType: 'pay',
        postingDate: '2026-12-10',
        partyType: 'supplier',
        paidAmount: '5.000',
        receivedAmount: '0.000',
        totalAllocatedAmount: '5.000',
        unallocatedAmount: '0.000',
        writeOffAmount: '0.000',
        status: 'submitted',
        createdBy: USER_ID,
      })
      await db.insert(schema.glEntries).values([
        {
          tenantId: TENANT_ID,
          postingDate: '2026-12-10',
          accountId: ACCOUNTS.cash,
          debit: '0.000',
          credit: '5.000',
          voucherType: 'payment_entry',
          voucherId: supplierEntryId,
          remarks: 'Payment to a supplier',
        },
        {
          tenantId: TENANT_ID,
          postingDate: '2026-12-10',
          accountId: ACCOUNTS.payable,
          debit: '5.000',
          credit: '0.000',
          voucherType: 'payment_entry',
          voucherId: supplierEntryId,
          remarks: 'Payment to a supplier',
        },
      ])

      const collection = await getPaymentCollection(
        db,
        TENANT_ID,
        { fromDate: '2020-01-01', toDate: '2035-12-31' },
        'KWD',
        COMPANY_SCOPE,
      )
      const cash = collection.data.find((row) => row.method === 'cash')
      expect(cash?.totalAmount).toBe(10)
      expect(collection.grandTotal).toBe(10)
    })
  })
})

