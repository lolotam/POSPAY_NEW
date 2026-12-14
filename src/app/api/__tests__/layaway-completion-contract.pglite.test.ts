/** @jest-environment node */

/**
 * The contract of a layaway at the completion (station layaway cash, R06,
 * fix round 1: items 1 and 2).
 *
 * Three things are proved here, on the real route and the real posting code:
 *
 * - A company that posts its sales and has no Customer Advances account is
 *   refused BEFORE the first write of the completion: no invoice, no line, no
 *   summary, no stock movement, no invoice number and no journal. The
 *   completion used to write all of it and only then refuse, so half of a
 *   completion was committed.
 *
 * - The price of the sale is the price of the CONTRACT: the subtotal, the
 *   tax, the total and the breakdown of the tax are the ones the contract
 *   carries. The completion used to recompute the tax of the live template
 *   and to add the subtotal and the tax together, so a tax that is already
 *   inside the prices was counted twice and the receivable of the sale never
 *   reached zero.
 *
 * - The completion works with the automatic posting OFF as well: the
 *   operational writes are done and nothing is written to the ledger.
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
import { getTenderAmountsByMethod } from '@/lib/reports/tender-amounts'
import { POST as addLayawayPayment } from '@/app/api/layaways/[id]/payments/route'
import { POST as completeLayaway } from '@/app/api/layaways/[id]/complete/route'

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const ACTIVITY_ID = '22222222-2222-4222-8222-2222222222c1'
const BRANCH_ID = '33333333-3333-4333-8333-3333333333c1'
const WAREHOUSE_ID = '44444444-4444-4444-8444-4444444444c1'
const USER_ID = '55555555-5555-4555-8555-5555555555c1'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666c1'
const ITEM_ID = '77777777-7777-4777-8777-7777777777c1'
const TRACKED_ITEM_ID = '77777777-7777-4777-8777-7777777777c2'
const TAXED_ITEM_ID = '77777777-7777-4777-8777-7777777777c3'
const TAX_TEMPLATE_ID = '77777777-7777-4777-8777-7777777777c4'
const LAYAWAY_ID = '88888888-8888-4888-8888-8888888888c1'
const LAYAWAY_NO = 'LAY-000001'
const TAXED_LAYAWAY_ID = '88888888-8888-4888-8888-8888888888c2'
const TAXED_LAYAWAY_NO = 'LAY-000002'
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
  return db.select().from(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_ID))
}

async function voucherRows(voucherType: string, voucherId: string): Promise<GlRow[]> {
  const rows = await glRows()
  return rows.filter((row) => row.voucherType === voucherType && row.voucherId === voucherId)
}

function debitOf(rows: GlRow[], accountId: string): number {
  return rows
    .filter((row) => row.accountId === accountId)
    .reduce((total, row) => total + Number(row.debit), 0)
}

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

async function payInstalments(
  layawayId: string,
  parts: Array<[string, string]>,
): Promise<void> {
  for (const [amount, paymentMethod] of parts) {
    const answer = await readAnswer(
      await addLayawayPayment(
        postRequest(`http://localhost/api/layaways/${layawayId}/payments`, { amount, paymentMethod }),
        idParams(layawayId),
      ),
    )
    expect(answer.status).toBe(200)
  }
}

describe('the contract of a layaway at the completion (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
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
    await db.insert(schema.items).values([
      {
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Layaway Item',
        kind: 'product',
        trackStock: false,
        sellingPrice: TOTAL,
        costPrice: '4.000',
      },
      {
        id: TRACKED_ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Tracked Item',
        kind: 'product',
        trackStock: true,
        sellingPrice: TOTAL,
        costPrice: '4.000',
      },
    ])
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
    // The tax template and the item that carries it. The tax is INSIDE the
    // price: a piece priced 11.000 carries a VAT of 1.000.
    await db.insert(schema.taxTemplates).values({
      id: TAX_TEMPLATE_ID,
      tenantId: TENANT_ID,
      name: 'VAT 10% inclusive',
      isActive: true,
    })
    await db.insert(schema.taxTemplateItems).values({
      tenantId: TENANT_ID,
      taxTemplateId: TAX_TEMPLATE_ID,
      taxName: 'VAT',
      rate: '10.00',
      accountId: ACC_TAX,
      includedInPrice: true,
    })
    await db.insert(schema.items).values({
      id: TAXED_ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Taxed Item',
      kind: 'product',
      trackStock: false,
      sellingPrice: '11.000',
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
    await db.delete(schema.layawayPayments)
    await db.delete(schema.layawayItems)
    await db.delete(schema.layaways)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.delete(schema.stockMovements)
    await db.delete(schema.warehouseStock)
    await db.update(schema.accountingSettings)
      .set({ autoPostSales: true, defaultAdvanceReceivedAccountId: ACC_ADVANCE })
      .where(eq(schema.accountingSettings.tenantId, TENANT_ID))
  })

  it('refuses a company without the Customer Advances account before it writes anything (fix round 1, item 1)', async () => {
    await db.update(schema.accountingSettings)
      .set({ defaultAdvanceReceivedAccountId: null })
      .where(eq(schema.accountingSettings.tenantId, TENANT_ID))

    await seedLayaway()

    // Station R34: with the automatic posting ON the instalment itself is
    // refused when the advance account is missing, because the voucher of the
    // money cannot be written. The instalments of this contract are therefore
    // taken with the posting OFF, and what this contract is about is the
    // refusal of the COMPLETION, which is checked with the posting ON.
    await db.update(schema.accountingSettings)
      .set({ autoPostSales: false })
      .where(eq(schema.accountingSettings.tenantId, TENANT_ID))
    await payInstalments(LAYAWAY_ID, [['4.000', 'cash'], ['6.000', 'card']])
    await db.update(schema.accountingSettings)
      .set({ autoPostSales: true })
      .where(eq(schema.accountingSettings.tenantId, TENANT_ID))

    const completed = await readAnswer(
      await completeLayaway(
        postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/complete`, { warehouseId: WAREHOUSE_ID }),
        idParams(LAYAWAY_ID),
      ),
    )

    // The refusal carries the code of the missing account.
    expect(completed.status).toBe(400)
    expect((completed.body as { code?: string }).code).toBe('GL_ACCOUNTS_MISSING')

    // Nothing was written: no invoice, no line, no summary, no stock, no
    // invoice number and no journal.
    expect(await db.select().from(schema.sales)).toHaveLength(0)
    expect(await db.select().from(schema.saleItems)).toHaveLength(0)
    expect(await db.select().from(schema.payments)).toHaveLength(0)
    expect(await db.select().from(schema.stockMovements)).toHaveLength(0)
    expect(await db.select().from(schema.documentCounters)).toHaveLength(0)
    expect(await glRows()).toHaveLength(0)

    // The contract is untouched: it is still open and still paid in full.
    const [layaway] = await db
      .select()
      .from(schema.layaways)
      .where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('fully_paid')
    expect(layaway.paidAmount).toBe(TOTAL)
  })

  it('writes the sale at the prices of the contract, and the receivable nets to zero (fix round 1, item 2)', async () => {
    // The contract: 11.000 in total, a VAT of 1.000 that is already inside
    // the price, and a net revenue of 10.000.
    await db.insert(schema.layaways).values({
      id: TAXED_LAYAWAY_ID,
      tenantId: TENANT_ID,
      layawayNo: TAXED_LAYAWAY_NO,
      customerId: CUSTOMER_ID,
      subtotal: '10.000',
      taxAmount: '1.000',
      taxBreakdown: [
        { taxName: 'VAT', rate: 10, amount: '1.000', accountId: ACC_TAX, includedInPrice: true },
      ],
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
      unitPrice: '11.000',
      taxRate: '10.00',
      taxAmount: '1.000',
      taxBreakdown: [
        { taxName: 'VAT', rate: 10, amount: '1.000', accountId: ACC_TAX, includedInPrice: true },
      ],
      total: '11.000',
    })

    await payInstalments(TAXED_LAYAWAY_ID, [['4.000', 'cash'], ['7.000', 'card']])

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

    // The invoice carries the amounts of the contract: the tax that is
    // already inside the prices is not added a second time.
    const [sale] = await db.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(sale.total).toBe('11.000')
    expect(sale.subtotal).toBe('10.000')
    expect(sale.taxAmount).toBe('1.000')

    const saleVoucher = await voucherRows('sale', saleId)
    const debits = saleVoucher.reduce((total, row) => total + Number(row.debit), 0)
    const credits = saleVoucher.reduce((total, row) => total + Number(row.credit), 0)
    expect(debits).toBeCloseTo(credits, 3)

    // The revenue is the net of the contract and the VAT is credited to its
    // own account.
    expect(creditOf(saleVoucher, ACC_INCOME)).toBeCloseTo(10, 3)
    expect(creditOf(saleVoucher, ACC_TAX)).toBeCloseTo(1, 3)
    // The advance of the customer settles the whole total.
    expect(debitOf(saleVoucher, ACC_ADVANCE)).toBeCloseTo(11, 3)

    // The receivable of the sale nets to zero: the invoice is paid with the
    // advance of the customer.
    const rows = await glRows()
    expect(debitOf(rows, ACC_RECEIVABLE) - creditOf(rows, ACC_RECEIVABLE)).toBeCloseTo(0, 3)
    // And the advance of the customer is back to zero for this layaway.
    expect(creditOf(rows, ACC_ADVANCE) - debitOf(rows, ACC_ADVANCE)).toBeCloseTo(0, 3)

    // The tenders of the layaway are the instalments, once.
    const tenders = await getTenderAmountsByMethod(db, TENANT_ID, {}, CURRENCY)
    const cash = tenders.filter((row) => row.method === 'cash')
    const card = tenders.filter((row) => row.method === 'card')
    expect(cash.reduce((total, row) => total + Number(row.amount), 0)).toBeCloseTo(4, 3)
    expect(card.reduce((total, row) => total + Number(row.amount), 0)).toBeCloseTo(7, 3)
  })

  it('completes the layaway with the automatic posting OFF, and writes nothing to the ledger', async () => {
    await db.update(schema.accountingSettings)
      .set({ autoPostSales: false })
      .where(eq(schema.accountingSettings.tenantId, TENANT_ID))

    await seedLayaway()
    await payInstalments(LAYAWAY_ID, [['4.000', 'cash'], ['6.000', 'card']])

    const completed = await readAnswer(
      await completeLayaway(
        postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/complete`, { warehouseId: WAREHOUSE_ID }),
        idParams(LAYAWAY_ID),
      ),
    )
    expect(completed.status).toBe(200)
    const saleId = (completed.body as { sale: { id: string } }).sale.id

    // The operational writes are done.
    expect(await db.select().from(schema.sales)).toHaveLength(1)
    expect(await db.select().from(schema.saleItems)).toHaveLength(1)
    const summaryRows = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, saleId))
    expect(summaryRows).toHaveLength(1)
    expect(summaryRows[0].amount).toBe(TOTAL)

    // Nothing was written to the ledger.
    expect(await glRows()).toHaveLength(0)

    // The contract is closed.
    const [layaway] = await db
      .select()
      .from(schema.layaways)
      .where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('completed')
  })

  it('posts the cost of the goods and the stock of the items it sells', async () => {
    await db.insert(schema.warehouseStock).values({
      tenantId: TENANT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: TRACKED_ITEM_ID,
      currentStock: '10.000',
    })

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
      itemId: TRACKED_ITEM_ID,
      itemName: 'Tracked Item',
      quantity: '1.000',
      unitPrice: TOTAL,
      total: TOTAL,
    })

    await payInstalments(LAYAWAY_ID, [['10.000', 'cash']])

    const completed = await readAnswer(
      await completeLayaway(
        postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/complete`, { warehouseId: WAREHOUSE_ID }),
        idParams(LAYAWAY_ID),
      ),
    )
    expect(completed.status).toBe(200)
    const saleId = (completed.body as { sale: { id: string } }).sale.id

    // The stock of the item went down and the movement was written.
    const [stock] = await db
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.itemId, TRACKED_ITEM_ID))
    expect(Number(stock.currentStock)).toBeCloseTo(9, 3)
    const movements = await db
      .select()
      .from(schema.stockMovements)
      .where(eq(schema.stockMovements.referenceId, saleId))
    expect(movements).toHaveLength(1)
    expect(movements[0].type).toBe('out')

    // The voucher carries the cost of the goods and the stock of the items.
    const saleVoucher = await voucherRows('sale', saleId)
    expect(debitOf(saleVoucher, ACC_COGS)).toBeCloseTo(4, 3)
    expect(creditOf(saleVoucher, ACC_STOCK)).toBeCloseTo(4, 3)
  })
})
