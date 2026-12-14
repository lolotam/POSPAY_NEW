/** @jest-environment node */

/**
 * The ledger of a layaway that is completed and of a layaway that is
 * cancelled (station layaway cash, R06, R07, R18 and R19).
 *
 * Two bugs are proved here, on the real route handlers and the real posting
 * code:
 *
 * - R19: the completion counted the money of the instalments a second time.
 *   The completion takes no money at all: the money entered the store when
 *   the instalments were collected. The voucher of the completion settles
 *   the sale with the advance of the customer (Dr Customer Advances, Cr
 *   Revenue and Tax), and it moves no cash, no bank and no card.
 *
 * - R18: the cancellation reversed the journals of the receipts, so the
 *   ledger booked the cash of the store down and removed the advance of the
 *   customer, while the money stayed in the store and became the store credit
 *   of the customer. A cancellation consumes no journal balance and needs no
 *   new posting.
 *
 * The summary payment row of the completion is not a tender: the report of
 * the tenders, the breakdown of the payment methods and the drawer of a shift
 * show the receipts it stands for, once.
 *
 * The only stubs are the pool, the session, the quota and the broadcasts.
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

let mockCompanySession: unknown = null

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => mockCompanySession),
  resolveUserId: jest.fn(async () => null),
  resolveUserIdRequired: jest.fn(async () => {
    const session = mockCompanySession as { user?: { id?: string } } | null
    const id = session?.user?.id
    if (!id) throw new Error('No person in the session of the test')
    return id
  }),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => undefined),
}))

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { fetchChartData } from '@/lib/workspace/metrics'
import { getTenderAmountsByMethod } from '@/lib/reports/tender-amounts'
import { computeShiftKeptByMethod } from '@/lib/utils/pos-calculations'
import { layawaySummaryReference } from '@/lib/layaways/summary-reference'
import { POST as addLayawayPayment } from '@/app/api/layaways/[id]/payments/route'
import { POST as completeLayaway } from '@/app/api/layaways/[id]/complete/route'
import { POST as forfeitLayaway } from '@/app/api/layaways/[id]/forfeit/route'
import { PUT as updateLayaway } from '@/app/api/layaways/[id]/route'

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const ACTIVITY_ID = '22222222-2222-4222-8222-2222222222c1'
const BRANCH_ID = '33333333-3333-4333-8333-3333333333c1'
const WAREHOUSE_ID = '44444444-4444-4444-8444-4444444444c1'
const USER_ID = '55555555-5555-4555-8555-5555555555c1'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666c1'
const ITEM_ID = '77777777-7777-4777-8777-7777777777c1'
const LAYAWAY_ID = '88888888-8888-4888-8888-8888888888c1'
const LAYAWAY_NO = 'LAY-000001'
/** A second layaway, of a taxed item: its total carries a VAT of 1.000. */
const TAXED_LAYAWAY_ID = '88888888-8888-4888-8888-8888888888c2'
const TAXED_LAYAWAY_NO = 'LAY-000002'
const TAXED_ITEM_ID = '77777777-7777-4777-8777-7777777777c2'
const TAX_TEMPLATE_ID = '77777777-7777-4777-8777-7777777777c3'
const FY_ID = '99999999-9999-4999-8999-9999999999c1'

const ACC_CASH = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac1'
const ACC_BANK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac2'
const ACC_RECEIVABLE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac3'
const ACC_INCOME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac4'
const ACC_ADVANCE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac5'
const ACC_COGS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac6'
const ACC_STOCK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac7'
const ACC_TAX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac8'

const CURRENCY = 'KWD'
const TOTAL = '10.000'
/** The money the customer paid: 4.000 in cash and 6.000 on a card. */
const CASH_PART = '4.000'
const CARD_PART = '6.000'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@layaway-gl.test',
      name: 'Owner',
      role: 'owner' as const,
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

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

function postRequest(url: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function putRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

interface RouteAnswer {
  status: number
  body: unknown
}

async function readAnswer(res: Response | undefined): Promise<RouteAnswer> {
  if (!res) throw new Error('The handler answered nothing')
  const text = await res.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  return { status: res.status, body }
}

type GlRow = typeof schema.glEntries.$inferSelect

async function glRows(): Promise<GlRow[]> {
  return db
    .select()
    .from(schema.glEntries)
    .where(eq(schema.glEntries.tenantId, TENANT_ID))
}

/** The rows of one voucher. */
async function voucherRows(voucherType: string, voucherId: string): Promise<GlRow[]> {
  const rows = await glRows()
  return rows.filter((row) => row.voucherType === voucherType && row.voucherId === voucherId)
}

/** The total debited to an account across every row of the tenant. */
function debitOf(rows: GlRow[], accountId: string): number {
  return rows
    .filter((row) => row.accountId === accountId)
    .reduce((total, row) => total + Number(row.debit), 0)
}

/** The total credited to an account across every row of the tenant. */
function creditOf(rows: GlRow[], accountId: string): number {
  return rows
    .filter((row) => row.accountId === accountId)
    .reduce((total, row) => total + Number(row.credit), 0)
}

/** A layaway of 10.000 KWD that owes its whole total. */
async function seedLayaway(): Promise<void> {
  await db.insert(schema.layaways).values({
    id: LAYAWAY_ID,
    tenantId: TENANT_ID,
    layawayNo: LAYAWAY_NO,
    customerId: CUSTOMER_ID,
    subtotal: TOTAL,
    taxAmount: '0.000',
    total: TOTAL,
    depositAmount: '0.000',
    paidAmount: '0.000',
    balanceDue: TOTAL,
    status: 'active',
    createdBy: USER_ID,
  })
  await db.insert(schema.layawayItems).values({
    tenantId: TENANT_ID,
    layawayId: LAYAWAY_ID,
    itemId: ITEM_ID,
    itemName: 'Layaway Item',
    quantity: '1.000',
    unitPrice: TOTAL,
    total: TOTAL,
  })
}

/** The money of the layaway: 4.000 in cash and 6.000 on a card. */
async function payTwoInstalments(): Promise<void> {
  for (const [amount, paymentMethod] of [
    [CASH_PART, 'cash'],
    [CARD_PART, 'card'],
  ] as const) {
    const answer = await readAnswer(
      await addLayawayPayment(
        postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/payments`, { amount, paymentMethod }),
        idParams(LAYAWAY_ID),
      ),
    )
    expect(answer.status).toBe(200)
  }
}

describe('the ledger of a completed and of a cancelled layaway (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    // The role switch is skipped in this test: the assertions are about what
    // the posting code writes, not about RLS.
    delete process.env.DATABASE_APP_ROLE
    mockCompanySession = buildSession()

    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Layaway GL',
      slug: 'layaway-gl',
      email: 'owner@layaway-gl.test',
      businessType: 'retail',
      currency: CURRENCY,
      timezone: 'UTC',
    })
    await db.insert(schema.activities).values({
      id: ACTIVITY_ID,
      tenantId: TENANT_ID,
      name: 'Main',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: ACTIVITY_ID,
      name: 'Main Branch',
      code: 'BR-1',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main Warehouse',
      code: 'WH-1',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'owner@layaway-gl.test',
      passwordHash: 'h',
      fullName: 'Owner',
      role: 'owner',
      accessMode: 'company',
      isActive: true,
    })
    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Layaway Customer',
      balance: '0.000',
    })
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Layaway Item',
      kind: 'product',
      trackStock: false,
      sellingPrice: TOTAL,
      costPrice: '4.000',
    })
    await db.insert(schema.fiscalYears).values({
      id: FY_ID,
      tenantId: TENANT_ID,
      name: '2020-2035',
      startDate: '2020-01-01',
      endDate: '2035-12-31',
      isClosed: false,
    })
    await db.insert(schema.chartOfAccounts).values([
      { id: ACC_CASH, tenantId: TENANT_ID, currency: CURRENCY, name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
      { id: ACC_BANK, tenantId: TENANT_ID, currency: CURRENCY, name: 'Bank', accountNumber: '1210', rootType: 'asset', accountType: 'bank' },
      { id: ACC_RECEIVABLE, tenantId: TENANT_ID, currency: CURRENCY, name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
      { id: ACC_INCOME, tenantId: TENANT_ID, currency: CURRENCY, name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
      { id: ACC_ADVANCE, tenantId: TENANT_ID, currency: CURRENCY, name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
      { id: ACC_COGS, tenantId: TENANT_ID, currency: CURRENCY, name: 'Cost of Goods Sold', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
      { id: ACC_STOCK, tenantId: TENANT_ID, currency: CURRENCY, name: 'Stock / Inventory', accountNumber: '1300', rootType: 'asset', accountType: 'stock' },
      { id: ACC_TAX, tenantId: TENANT_ID, currency: CURRENCY, name: 'VAT Payable', accountNumber: '4500', rootType: 'liability', accountType: 'tax' },
    ])
    // The tax template and the item that carries it. The template names the
    // account of the VAT, so it is written after the chart of accounts.
    await db.insert(schema.taxTemplates).values({
      id: TAX_TEMPLATE_ID,
      tenantId: TENANT_ID,
      name: 'VAT 10%',
      isActive: true,
    })
    await db.insert(schema.taxTemplateItems).values({
      tenantId: TENANT_ID,
      taxTemplateId: TAX_TEMPLATE_ID,
      taxName: 'VAT',
      rate: '10.00',
      accountId: ACC_TAX,
      includedInPrice: false,
    })
    await db.insert(schema.items).values({
      id: TAXED_ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Taxed Item',
      kind: 'product',
      trackStock: false,
      sellingPrice: '10.000',
      costPrice: '4.000',
      taxTemplateId: TAX_TEMPLATE_ID,
    })

    // Auto-posting of sales is ON for this tenant.
    await db.insert(schema.accountingSettings).values({
      tenantId: TENANT_ID,
      defaultCashAccountId: ACC_CASH,
      defaultBankAccountId: ACC_BANK,
      defaultReceivableAccountId: ACC_RECEIVABLE,
      defaultIncomeAccountId: ACC_INCOME,
      defaultAdvanceReceivedAccountId: ACC_ADVANCE,
      defaultTaxAccountId: ACC_TAX,
      defaultCOGSAccountId: ACC_COGS,
      defaultStockAccountId: ACC_STOCK,
      currentFiscalYearId: FY_ID,
      autoPostSales: true,
      autoPostPurchases: true,
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockCompanySession = buildSession()

    await db.delete(schema.glEntries)
    await db.delete(schema.activityLogs)
    await db.delete(schema.documentCounters)
    await db.delete(schema.customerCreditTransactions)
    await db.delete(schema.layawayPayments)
    await db.delete(schema.layawayItems)
    await db.delete(schema.layaways)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.update(schema.customers).set({ balance: '0.000' }).where(eq(schema.customers.id, CUSTOMER_ID))
  })

  it('settles the completion with the advance of the customer and takes no money (R06, R19)', async () => {
    await seedLayaway()
    await payTwoInstalments()

    const completed = await readAnswer(
      await completeLayaway(
        postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/complete`, { warehouseId: WAREHOUSE_ID }),
        idParams(LAYAWAY_ID),
      ),
    )
    expect(completed.status).toBe(200)
    const saleId = (completed.body as { sale: { id: string } }).sale.id

    const rows = await glRows()

    // The money of the layaway entered the store once, through the receipts.
    expect(debitOf(rows, ACC_CASH)).toBeCloseTo(4, 3)
    expect(debitOf(rows, ACC_BANK)).toBeCloseTo(6, 3)

    // The voucher of the completion settles the sale with the advance.
    const saleVoucher = await voucherRows('sale', saleId)
    expect(saleVoucher.length).toBeGreaterThan(0)
    const debits = saleVoucher.reduce((total, row) => total + Number(row.debit), 0)
    const credits = saleVoucher.reduce((total, row) => total + Number(row.credit), 0)
    // The voucher is balanced.
    expect(debits).toBeCloseTo(credits, 3)

    // The advance of the customer is debited with the money that paid the sale.
    const advanceDebit = saleVoucher
      .filter((row) => row.accountId === ACC_ADVANCE)
      .reduce((total, row) => total + Number(row.debit), 0)
    expect(advanceDebit).toBeCloseTo(10, 3)

    // The revenue of the sale is credited.
    const revenueCredit = saleVoucher
      .filter((row) => row.accountId === ACC_INCOME)
      .reduce((total, row) => total + Number(row.credit), 0)
    expect(revenueCredit).toBeCloseTo(10, 3)

    // No cash, no bank and no card moves at the completion.
    expect(saleVoucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
    expect(saleVoucher.some((row) => row.accountId === ACC_BANK)).toBe(false)

    // The advance of the customer is back to zero for this layaway.
    expect(creditOf(rows, ACC_ADVANCE) - debitOf(rows, ACC_ADVANCE)).toBeCloseTo(0, 3)
    // The receivable of the sale is zero: the sale is paid.
    expect(debitOf(rows, ACC_RECEIVABLE) - creditOf(rows, ACC_RECEIVABLE)).toBeCloseTo(0, 3)
  })

  it('credits the tax of the sale and keeps the advance balanced (R06)', async () => {
    await db.insert(schema.layaways).values({
      id: TAXED_LAYAWAY_ID,
      tenantId: TENANT_ID,
      layawayNo: TAXED_LAYAWAY_NO,
      customerId: CUSTOMER_ID,
      subtotal: '10.000',
      taxAmount: '1.000',
      total: '11.000',
      depositAmount: '0.000',
      paidAmount: '0.000',
      balanceDue: '11.000',
      status: 'active',
      createdBy: USER_ID,
    })
    await db.insert(schema.layawayItems).values({
      tenantId: TENANT_ID,
      layawayId: TAXED_LAYAWAY_ID,
      itemId: TAXED_ITEM_ID,
      itemName: 'Taxed Item',
      quantity: '1.000',
      unitPrice: '10.000',
      total: '10.000',
    })

    for (const amount of ['4.000', '7.000']) {
      const answer = await readAnswer(
        await addLayawayPayment(
          postRequest(`http://localhost/api/layaways/${TAXED_LAYAWAY_ID}/payments`, {
            amount,
            paymentMethod: 'cash',
          }),
          idParams(TAXED_LAYAWAY_ID),
        ),
      )
      expect(answer.status).toBe(200)
    }

    const completed = await readAnswer(
      await completeLayaway(
        postRequest(`http://localhost/api/layaways/${TAXED_LAYAWAY_ID}/complete`, {
          warehouseId: WAREHOUSE_ID,
        }),
        idParams(TAXED_LAYAWAY_ID),
      ),
    )
    expect(completed.status).toBe(200)
    const saleId = (completed.body as { sale: { id: string } }).sale.id

    const saleVoucher = await voucherRows('sale', saleId)
    const debits = saleVoucher.reduce((total, row) => total + Number(row.debit), 0)
    const credits = saleVoucher.reduce((total, row) => total + Number(row.credit), 0)
    expect(debits).toBeCloseTo(credits, 3)

    // The advance of the customer settles the whole total, the revenue of the
    // sale is the price and the VAT is credited to its own account.
    const advanceDebit = saleVoucher
      .filter((row) => row.accountId === ACC_ADVANCE)
      .reduce((total, row) => total + Number(row.debit), 0)
    expect(advanceDebit).toBeCloseTo(11, 3)

    const revenueCredit = saleVoucher
      .filter((row) => row.accountId === ACC_INCOME)
      .reduce((total, row) => total + Number(row.credit), 0)
    expect(revenueCredit).toBeCloseTo(10, 3)

    const taxCredit = saleVoucher
      .filter((row) => row.accountId === ACC_TAX)
      .reduce((total, row) => total + Number(row.credit), 0)
    expect(taxCredit).toBeCloseTo(1, 3)

    // No money moves at the completion.
    expect(saleVoucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
    expect(saleVoucher.some((row) => row.accountId === ACC_BANK)).toBe(false)

    const rows = await glRows()
    // The advance of the customer is back to zero for this layaway.
    expect(creditOf(rows, ACC_ADVANCE) - debitOf(rows, ACC_ADVANCE)).toBeCloseTo(0, 3)
    // The receivable of the sale is zero.
    expect(debitOf(rows, ACC_RECEIVABLE) - creditOf(rows, ACC_RECEIVABLE)).toBeCloseTo(0, 3)
  })

  it('writes one summary row that is not a tender, and counts the instalments once (R08)', async () => {
    await seedLayaway()
    await payTwoInstalments()

    const completed = await readAnswer(
      await completeLayaway(
        postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/complete`, { warehouseId: WAREHOUSE_ID }),
        idParams(LAYAWAY_ID),
      ),
    )
    expect(completed.status).toBe(200)
    const saleId = (completed.body as { sale: { id: string } }).sale.id

    // Exactly one payment row, and it is marked as the summary of the
    // layaway: the money of the layaway came in through the receipts.
    const paymentRows = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, saleId))
    expect(paymentRows).toHaveLength(1)
    expect(paymentRows[0].reference).toBe(layawaySummaryReference(LAYAWAY_NO))
    expect(paymentRows[0].amount).toBe(TOTAL)

    // The report of the tenders counts the receipts of the layaway, once, and
    // the summary nothing.
    const tenders = await getTenderAmountsByMethod(db, TENANT_ID, {}, CURRENCY)
    const cash = tenders.filter((row) => row.method === 'cash')
    const card = tenders.filter((row) => row.method === 'card')
    expect(cash.reduce((total, row) => total + Number(row.amount), 0)).toBeCloseTo(4, 3)
    expect(card.reduce((total, row) => total + Number(row.amount), 0)).toBeCloseTo(6, 3)
    // The whole money of the layaway is counted once: 4.000 + 6.000.
    const total = tenders.reduce((sum, row) => sum + Number(row.amount), 0)
    expect(total).toBeCloseTo(10, 3)

    // The breakdown of the payment methods of the workspace shows the same
    // money, once.
    const chart = await fetchChartData(
      COMPANY_SCOPE,
      db as never,
      'sales_by_payment_method',
      TENANT_ID,
    )
    expect(chart).not.toBeNull()
    const labels = chart!.labels as string[]
    const data = chart!.datasets[0].data as number[]
    const cashIndex = labels.indexOf('Cash')
    const cardIndex = labels.indexOf('Card')
    expect(cashIndex).toBeGreaterThanOrEqual(0)
    expect(cardIndex).toBeGreaterThanOrEqual(0)
    expect(data[cashIndex]).toBeCloseTo(4, 3)
    expect(data[cardIndex]).toBeCloseTo(6, 3)

    // The drawer of a shift never counts the summary: the completion takes no
    // money, so no drawer holds it.
    const kept = computeShiftKeptByMethod({
      currency: CURRENCY,
      sales: [
        {
          status: 'completed',
          isReturn: false,
          total: TOTAL,
          paidAmount: TOTAL,
          paymentMethod: 'card',
          payments: [
            {
              method: 'card',
              amount: TOTAL,
              appliedAmount: TOTAL,
              reference: layawaySummaryReference(LAYAWAY_NO),
              receivedBy: null,
            },
          ],
        },
      ],
    })
    expect(kept.keptByMethod.cash).toBe('0.000')
    expect(kept.keptByMethod.card).toBe('0.000')
  })

  it('keeps the ledger of the receipts when the layaway is cancelled, and pays the money back as store credit (R07, R18)', async () => {
    await seedLayaway()
    await payTwoInstalments()

    const before = await glRows()
    expect(before.length).toBe(4)

    const cancelled = await readAnswer(
      await updateLayaway(
        putRequest(`http://localhost/api/layaways/${LAYAWAY_ID}`, {
          status: 'cancelled',
          cancellationReason: 'The customer changed their mind',
        }),
        idParams(LAYAWAY_ID),
      ),
    )
    expect(cancelled.status).toBe(200)

    const after = await glRows()
    // Nothing was written to the ledger: the cancellation consumes no journal
    // balance and needs no new posting.
    expect(after.length).toBe(before.length)
    expect(after.some((row) => row.remarks?.startsWith('Reversal:'))).toBe(false)

    // The cash of the store is still in the store.
    expect(debitOf(after, ACC_CASH)).toBeCloseTo(4, 3)
    expect(debitOf(after, ACC_BANK)).toBeCloseTo(6, 3)
    // The advance of the customer is untouched: it is the store credit now.
    expect(creditOf(after, ACC_ADVANCE) - debitOf(after, ACC_ADVANCE)).toBeCloseTo(10, 3)

    // The money went back to the credit of the customer, exactly once.
    const credits = await db
      .select()
      .from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.referenceId, LAYAWAY_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].type).toBe('refund')
    expect(credits[0].amount).toBe(TOTAL)
    expect(credits[0].referenceType).toBe('layaway')

    const [customer] = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe(TOTAL)
  })

  it('refuses a payout of the money of a cancelled layaway (R07)', async () => {
    await seedLayaway()
    await payTwoInstalments()

    const before = await glRows()

    for (const body of [
      { status: 'cancelled', refundToCredit: false },
      { status: 'cancelled', refundAmount: 5 },
      { status: 'cancelled', refundMethod: 'cash' },
    ]) {
      const answer = await readAnswer(
        await updateLayaway(
          putRequest(`http://localhost/api/layaways/${LAYAWAY_ID}`, body),
          idParams(LAYAWAY_ID),
        ),
      )
      expect(answer.status).toBe(400)
      expect((answer.body as { code?: string }).code).toBe('LAYAWAY_PAYOUT_REFUSED')
    }

    // Nothing changed: the layaway is still open and the ledger is untouched.
    const [layaway] = await db
      .select()
      .from(schema.layaways)
      .where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('fully_paid')

    const credits = await db
      .select()
      .from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.referenceId, LAYAWAY_ID))
    expect(credits).toHaveLength(0)
    expect((await glRows()).length).toBe(before.length)
  })

  it('refuses a payout of the money of a forfeited layaway (R07)', async () => {
    await seedLayaway()
    await payTwoInstalments()

    const before = await glRows()

    for (const body of [{ refundToCredit: false }, { refundMethod: 'cash' }]) {
      const answer = await readAnswer(
        await forfeitLayaway(
          postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/forfeit`, {
            refundPercentage: 30,
            reason: 'The customer did not come back',
            ...body,
          }),
          idParams(LAYAWAY_ID),
        ),
      )
      expect(answer.status).toBe(400)
      expect((answer.body as { code?: string }).code).toBe('LAYAWAY_PAYOUT_REFUSED')
    }

    // Nothing changed: the layaway is still open and the ledger is untouched.
    const [layaway] = await db
      .select()
      .from(schema.layaways)
      .where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('fully_paid')
    expect((await glRows()).length).toBe(before.length)
  })
})
