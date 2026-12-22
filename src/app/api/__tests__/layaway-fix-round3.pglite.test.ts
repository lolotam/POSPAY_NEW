/** @jest-environment node */

/**
 * The third round of the review of the layaway ledger (station layaway cash,
 * R18 and R19).
 *
 * Four things are proved here, on the real route handlers and the real
 * posting code:
 *
 * - P1-a: the invoice of a completed layaway carries the tax of its lines.
 *   A contract that keeps the tax on its header only (the contracts that
 *   were created before the tax was stored with the lines) is completed with
 *   a split that is proven against the header, and the return of a line
 *   gives the customer back the tax they paid.
 *
 * - P1-b: the completion settles the advance with the accounts the
 *   instalments credited, not with the account of today: the setting may
 *   have changed between the instalment and the completion.
 *
 * - P1-c: the refund of an invoice of a layaway is capped by the instalments
 *   that brought the money in, even when the invoice carries the old free
 *   text, and a return of an invoice whose tenders cannot be proven is
 *   refused before anything is written.
 *
 * - P2-1 and P2-2: two summary rows on one invoice never count the money
 *   twice, and a request that asks for a payout the route does not know is
 *   refused.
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

// The checks that run after the commit of a sale are fire-and-forget: they
// read the ledger in their own transaction. The pool of this harness is one
// PGlite session, so the commit of such a check would end the transaction of
// the request that follows it. They are not part of what this suite proves.
// The anomaly detector runs fire-and-forget after the refund commits, outside
// the money path. On the shared PGlite session its own transaction ends the
// next request's transaction (SAVEPOINT error), so it is stubbed here like the
// other route suites. Real coverage is ticket R28.
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(async () => undefined),
  checkRefundAnomalies: jest.fn(async () => undefined),
  checkDuplicateTransaction: jest.fn(async () => undefined),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(async () => undefined),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(async () => undefined),
}))

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { getTenderAmountsByMethod } from '@/lib/reports/tender-amounts'
import { saleAuditModule } from '@/lib/audit/sale-audit'
import { layawaySummaryReference } from '@/lib/layaways/summary-reference'
import { POST as createLayaway } from '@/app/api/layaways/route'
import { POST as addLayawayPayment } from '@/app/api/layaways/[id]/payments/route'
import { POST as completeLayaway } from '@/app/api/layaways/[id]/complete/route'
import { PUT as updateLayaway } from '@/app/api/layaways/[id]/route'
import { GET as getSale } from '@/app/api/sales/[id]/route'
import { POST as createSale } from '@/app/api/sales/route'

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const ACTIVITY_ID = '22222222-2222-4222-8222-2222222222c1'
const BRANCH_ID = '33333333-3333-4333-8333-3333333333c1'
const WAREHOUSE_ID = '44444444-4444-4444-8444-4444444444c1'
const USER_ID = '55555555-5555-4555-8555-5555555555c1'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666c1'
const OTHER_CUSTOMER_ID = '66666666-6666-4666-8666-6666666666c2'

/** An item without any tax template: the tax of a contract is what the request says. */
const PLAIN_ITEM_ID = '77777777-7777-4777-8777-7777777777c1'
/** An item whose tax is added to the price. */
const EXCLUSIVE_ITEM_ID = '77777777-7777-4777-8777-7777777777c2'
/** An item whose tax is already inside the price. */
const INCLUSIVE_ITEM_ID = '77777777-7777-4777-8777-7777777777c3'

const EXCLUSIVE_TEMPLATE_ID = '88888888-8888-4888-8888-8888888888c1'
const INCLUSIVE_TEMPLATE_ID = '88888888-8888-4888-8888-8888888888c2'

const FY_ID = '99999999-9999-4999-8999-9999999999c1'

const ACC_CASH = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac1'
const ACC_BANK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac2'
const ACC_RECEIVABLE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac3'
const ACC_INCOME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac4'
/** The Customer Advances account of the instalments. */
const ACC_ADVANCE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac5'
/** A second Customer Advances account: the setting may point to it later. */
const ACC_ADVANCE_OTHER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac9'
const ACC_COGS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac6'
const ACC_STOCK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac7'
const ACC_TAX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac8'

const CURRENCY = 'KWD'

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

function postRequest(url: string, body?: unknown, idempotencyKey?: string): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: body !== undefined ? { 'content-type': 'application/json', ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}) } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function getRequest(url: string): NextRequest {
  return new NextRequest(url)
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

/** The net of an account: a credit is a liability, a debit is the other way round. */
function netOf(rows: GlRow[], accountId: string): number {
  return creditOf(rows, accountId) - debitOf(rows, accountId)
}

/**
 * A contract of the company, seeded the way a company wrote it before the
 * tax was stored with its lines.
 */
async function seedLayaway(input: {
  id: string
  layawayNo: string
  subtotal: string
  taxAmount?: string
  total: string
  lineTotal: string
  status?: 'active' | 'fully_paid' | 'completed'
  taxBreakdown?: unknown
}): Promise<void> {
  await db.insert(schema.layaways).values({
    id: input.id,
    tenantId: TENANT_ID,
    layawayNo: input.layawayNo,
    customerId: CUSTOMER_ID,
    subtotal: input.subtotal,
    taxAmount: input.taxAmount ?? '0.000',
    taxBreakdown: (input.taxBreakdown ?? null) as never,
    total: input.total,
    depositAmount: '0.000',
    paidAmount: '0.000',
    balanceDue: input.total,
    status: input.status ?? 'active',
    createdBy: USER_ID,
  })
  await db.insert(schema.layawayItems).values({
    tenantId: TENANT_ID,
    layawayId: input.id,
    itemId: PLAIN_ITEM_ID,
    itemName: 'Plain Item',
    quantity: '1.000',
    unitPrice: input.lineTotal,
    total: input.lineTotal,
  })
}

/** An instalment of a contract, taken through the real route. */
async function payInstalment(
  layawayId: string,
  amount: number,
  paymentMethod: string,
): Promise<void> {
  const answer = await readAnswer(
    await addLayawayPayment(
      postRequest(`http://localhost/api/layaways/${layawayId}/payments`, {
        amount,
        paymentMethod,
      }),
      idParams(layawayId),
    ),
  )
  expect(answer.status).toBe(200)
}

/** A contract of the company, created through the real route. */
async function createLayawayThroughTheRoute(body: {
  items: Array<{ itemId: string; itemName: string; quantity: number; unitPrice: number }>
  depositAmount: number
  taxAmount?: number
}): Promise<{ id: string; layawayNo: string }> {
  const answer = await readAnswer(
    await createLayaway(
      postRequest('http://localhost/api/layaways', {
        customerId: CUSTOMER_ID,
        items: body.items,
        depositAmount: body.depositAmount,
        taxAmount: body.taxAmount ?? 0,
      }),
    ),
  )
  if (answer.status !== 200) {
    throw new Error(`The layaway was not created: ${answer.status} ${JSON.stringify(answer.body)}`)
  }
  return answer.body as { id: string; layawayNo: string }
}

/** The invoice of a completed contract. */
async function completeThroughTheRoute(layawayId: string): Promise<string> {
  const answer = await readAnswer(
    await completeLayaway(
      postRequest(`http://localhost/api/layaways/${layawayId}/complete`, { warehouseId: WAREHOUSE_ID }),
      idParams(layawayId),
    ),
  )
  if (answer.status !== 200) {
    throw new Error(`The layaway was not completed: ${answer.status} ${JSON.stringify(answer.body)}`)
  }
  return (answer.body as { sale: { id: string } }).sale.id
}

/** A return of the lines of an invoice. */
function returnRequest(
  saleId: string,
  cartItems: Array<{ itemId: string; name: string; quantity: number; unitPrice: number }>, idempotencyKey: string,
  extra: Record<string, unknown> = {},
): NextRequest {
  return postRequest('http://localhost/api/sales', {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems,
    subtotal: 0,
    discount: 0,
    tax: 0,
    total: 0,
    isReturn: true,
    returnAgainst: saleId,
    ...extra,
  }, idempotencyKey)
}

/** The lines of an invoice, as the database holds them. */
async function saleLinesOf(saleId: string) {
  return db
    .select()
    .from(schema.saleItems)
    .where(eq(schema.saleItems.saleId, saleId))
}

describe('the third round of the review of the layaway ledger (PGlite)', () => {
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
    await db.insert(schema.customers).values([
      {
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Layaway Customer',
        balance: '0.000',
      },
      {
        id: OTHER_CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Another Customer',
        balance: '0.000',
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
      { id: ACC_ADVANCE_OTHER, tenantId: TENANT_ID, currency: CURRENCY, name: 'Customer Advances (other)', accountNumber: '2301', rootType: 'liability', accountType: 'current_liability' },
      { id: ACC_COGS, tenantId: TENANT_ID, currency: CURRENCY, name: 'Cost of Goods Sold', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
      { id: ACC_STOCK, tenantId: TENANT_ID, currency: CURRENCY, name: 'Stock / Inventory', accountNumber: '1300', rootType: 'asset', accountType: 'stock' },
      { id: ACC_TAX, tenantId: TENANT_ID, currency: CURRENCY, name: 'VAT Payable', accountNumber: '4500', rootType: 'liability', accountType: 'tax' },
    ])
    // The two templates of the tax of the company: one that is added to the
    // price and one that is already inside it.
    await db.insert(schema.taxTemplates).values([
      { id: EXCLUSIVE_TEMPLATE_ID, tenantId: TENANT_ID, name: 'VAT 10% (added)', isActive: true },
      { id: INCLUSIVE_TEMPLATE_ID, tenantId: TENANT_ID, name: 'VAT 10% (inside)', isActive: true },
    ])
    await db.insert(schema.taxTemplateItems).values([
      {
        tenantId: TENANT_ID,
        taxTemplateId: EXCLUSIVE_TEMPLATE_ID,
        taxName: 'VAT',
        rate: '10.00',
        accountId: ACC_TAX,
        includedInPrice: false,
      },
      {
        tenantId: TENANT_ID,
        taxTemplateId: INCLUSIVE_TEMPLATE_ID,
        taxName: 'VAT',
        rate: '10.00',
        accountId: ACC_TAX,
        includedInPrice: true,
      },
    ])
    await db.insert(schema.items).values([
      {
        id: PLAIN_ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Plain Item',
        kind: 'product',
        trackStock: false,
        sellingPrice: '10.000',
        costPrice: '4.000',
      },
      {
        id: EXCLUSIVE_ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Taxed Item',
        kind: 'product',
        trackStock: false,
        sellingPrice: '10.000',
        costPrice: '4.000',
        taxTemplateId: EXCLUSIVE_TEMPLATE_ID,
      },
      {
        id: INCLUSIVE_ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Taxed Item (inside)',
        kind: 'product',
        trackStock: false,
        sellingPrice: '11.000',
        costPrice: '4.000',
        taxTemplateId: INCLUSIVE_TEMPLATE_ID,
      },
    ])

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
    await db.delete(schema.refunds)
    await db.delete(schema.layawayPayments)
    await db.delete(schema.layawayItems)
    await db.delete(schema.layaways)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.delete(schema.stockMovements)
    await db.update(schema.customers).set({ balance: '0.000' })
    await db
      .update(schema.accountingSettings)
      .set({ defaultAdvanceReceivedAccountId: ACC_ADVANCE })
      .where(eq(schema.accountingSettings.tenantId, TENANT_ID))
  })

  it('carries the tax of the lines of a taxed contract into the invoice (P1-a)', async () => {
    // Two pieces of a taxed item: the tax is added to the price, so the
    // contract is 22.000 (20.000 of goods and 2.000 of VAT).
    const layaway = await createLayawayThroughTheRoute({
      items: [{ itemId: EXCLUSIVE_ITEM_ID, itemName: 'Taxed Item', quantity: 2, unitPrice: 10 }],
      depositAmount: 22,
    })
    const saleId = await completeThroughTheRoute(layaway.id)

    // The invoice carries the tax of its line.
    const lines = await saleLinesOf(saleId)
    expect(lines).toHaveLength(1)
    expect(Number(lines[0].taxAmount)).toBeCloseTo(2, 3)
    expect(lines[0].taxTemplateId).toBe(EXCLUSIVE_TEMPLATE_ID)

    // Half of the invoice comes back: the tax comes back with it.
    const partial = await readAnswer(
      await createSale(
        returnRequest(saleId, [
          { itemId: EXCLUSIVE_ITEM_ID, name: 'Taxed Item', quantity: -1, unitPrice: 10 },
        ], crypto.randomUUID()),
      ),
    )
    if (partial.status !== 200) {
      throw new Error(`The return was refused: ${partial.status} ${JSON.stringify(partial.body)}`)
    }
    const partialReturn = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.returnAgainst, saleId))
    expect(partialReturn).toHaveLength(1)
    expect(Number(partialReturn[0].total)).toBeCloseTo(11, 3)
    expect(Number(partialReturn[0].taxAmount)).toBeCloseTo(1, 3)

    // The rest comes back: the invoice is settled.
    const full = await readAnswer(
      await createSale(
        returnRequest(saleId, [
          { itemId: EXCLUSIVE_ITEM_ID, name: 'Taxed Item', quantity: -1, unitPrice: 10 },
        ], crypto.randomUUID()),
      ),
    )
    if (full.status !== 200) {
      throw new Error(`The second return was refused: ${full.status} ${JSON.stringify(full.body)}`)
    }

    const returns = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.returnAgainst, saleId))
    expect(returns).toHaveLength(2)

    // The completion credited the VAT of the invoice, and every return
    // reversed the VAT of the lines it returned.
    const saleVoucher = await voucherRows('sale', saleId)
    expect(creditOf(saleVoucher, ACC_TAX)).toBeCloseTo(2, 3)
    for (const returned of returns) {
      const refundVoucher = await voucherRows('refund', returned.id)
      expect(debitOf(refundVoucher, ACC_TAX)).toBeCloseTo(1, 3)
    }

    // The VAT of the ledger is back to zero.
    const rows = await glRows()
    expect(netOf(rows, ACC_TAX)).toBeCloseTo(0, 3)
  })

  it('carries the tax of a contract that keeps it on its header only (P1-a)', async () => {
    // The contract of a company that has no template of the tax: the tax is
    // what the request says, and it is on the header of the contract only.
    const layaway = await createLayawayThroughTheRoute({
      items: [{ itemId: PLAIN_ITEM_ID, itemName: 'Plain Item', quantity: 1, unitPrice: 10 }],
      depositAmount: 15,
      taxAmount: 5,
    })

    const [contract] = await db
      .select()
      .from(schema.layaways)
      .where(eq(schema.layaways.id, layaway.id))
    expect(Number(contract.taxAmount)).toBeCloseTo(5, 3)
    expect(Number(contract.total)).toBeCloseTo(15, 3)

    const saleId = await completeThroughTheRoute(layaway.id)

    // The invoice carries the tax of the line, rebuilt from the header.
    const lines = await saleLinesOf(saleId)
    expect(lines).toHaveLength(1)
    expect(Number(lines[0].taxAmount)).toBeCloseTo(5, 3)

    // The whole invoice comes back: the customer gets the tax they paid.
    const returned = await readAnswer(
      await createSale(
        returnRequest(saleId, [
          { itemId: PLAIN_ITEM_ID, name: 'Plain Item', quantity: -1, unitPrice: 10 },
        ], crypto.randomUUID()),
      ),
    )
    expect(returned.status).toBe(200)
    const [returnSale] = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.returnAgainst, saleId))
    expect(Number(returnSale.total)).toBeCloseTo(15, 3)
    expect(Number(returnSale.taxAmount)).toBeCloseTo(5, 3)

    // The VAT of the ledger is back to zero: it was credited at the
    // completion and reversed at the return.
    const rows = await glRows()
    expect(netOf(rows, ACC_TAX)).toBeCloseTo(0, 3)
  })

  it('refuses a contract whose tax cannot be proven against its header (P1-a)', async () => {
    // A contract of an old company: the lines add up to 12.000 while the
    // header says 10.000. Nothing can be proven, so nothing is written.
    await db.insert(schema.layaways).values({
      id: '88888888-8888-4888-8888-8888888888d1',
      tenantId: TENANT_ID,
      layawayNo: 'LAY-000101',
      customerId: CUSTOMER_ID,
      subtotal: '10.000',
      taxAmount: '1.000',
      total: '11.000',
      depositAmount: '0.000',
      paidAmount: '11.000',
      balanceDue: '0.000',
      status: 'fully_paid',
      createdBy: USER_ID,
    })
    await db.insert(schema.layawayItems).values({
      tenantId: TENANT_ID,
      layawayId: '88888888-8888-4888-8888-8888888888d1',
      itemId: PLAIN_ITEM_ID,
      itemName: 'Plain Item',
      quantity: '1.000',
      unitPrice: '12.000',
      total: '12.000',
    })
    await db.insert(schema.layawayPayments).values({
      tenantId: TENANT_ID,
      layawayId: '88888888-8888-4888-8888-8888888888d1',
      amount: '11.000',
      paymentMethod: 'cash',
      receivedBy: USER_ID,
    })

    const answer = await readAnswer(
      await completeLayaway(
        postRequest('http://localhost/api/layaways/88888888-8888-4888-8888-8888888888d1/complete', {
          warehouseId: WAREHOUSE_ID,
        }),
        idParams('88888888-8888-4888-8888-8888888888d1'),
      ),
    )
    expect(answer.status).toBe(400)
    expect((answer.body as { code?: string }).code).toBe('LAYAWAY_TAX_SPLIT_UNPROVEN')

    // Nothing was written: no invoice, no counter, no ledger.
    const sales = await db.select().from(schema.sales)
    expect(sales).toHaveLength(0)
    expect(await glRows()).toHaveLength(0)
  })

  it('settles the advance with the account the instalments credited (P1-b)', async () => {
    const layawayId = '88888888-8888-4888-8888-8888888888e1'
    await seedLayaway({
      id: layawayId,
      layawayNo: 'LAY-000201',
      subtotal: '10.000',
      total: '10.000',
      lineTotal: '10.000',
    })

    // The instalment is collected and credited to the account of the advance
    // of the day.
    await payInstalment(layawayId, 10, 'cash')

    const afterInstalment = await glRows()
    expect(netOf(afterInstalment, ACC_ADVANCE)).toBeCloseTo(10, 3)

    // The setting of the company changes before the completion.
    await db
      .update(schema.accountingSettings)
      .set({ defaultAdvanceReceivedAccountId: ACC_ADVANCE_OTHER })
      .where(eq(schema.accountingSettings.tenantId, TENANT_ID))

    const saleId = await completeThroughTheRoute(layawayId)

    const rows = await glRows()
    // The account the instalments credited is settled: it is back to zero.
    expect(netOf(rows, ACC_ADVANCE)).toBeCloseTo(0, 3)
    // The account of today was never touched.
    expect(netOf(rows, ACC_ADVANCE_OTHER)).toBeCloseTo(0, 3)
    // The receivable of the invoice nets to zero.
    expect(debitOf(rows, ACC_RECEIVABLE) - creditOf(rows, ACC_RECEIVABLE)).toBeCloseTo(0, 3)
    // The voucher of the sale is balanced.
    const voucher = await voucherRows('sale', saleId)
    const debits = voucher.reduce((total, row) => total + Number(row.debit), 0)
    const credits = voucher.reduce((total, row) => total + Number(row.credit), 0)
    expect(debits).toBeCloseTo(credits, 3)
  })

  it('caps the refund of a legacy invoice by the instalments of the contract (P1-c)', async () => {
    // A contract of an old company, completed by the old completion: the
    // invoice carries the free text and looks like a receipt of cash.
    const layawayId = '88888888-8888-4888-8888-8888888888e2'
    await seedLayaway({
      id: layawayId,
      layawayNo: 'LAY-000202',
      subtotal: '10.000',
      total: '10.000',
      lineTotal: '10.000',
    })
    await payInstalment(layawayId, 6, 'card')
    await payInstalment(layawayId, 4, 'cash')
    await db
      .update(schema.layaways)
      .set({ status: 'completed', paidAmount: '10.000', balanceDue: '0.000' })
      .where(eq(schema.layaways.id, layawayId))

    const saleId = '44444444-4444-4444-8444-4444444444d2'
    await db.insert(schema.sales).values({
      id: saleId,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-000201',
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      subtotal: '10.000',
      taxAmount: '0.000',
      total: '10.000',
      paidAmount: '10.000',
      paymentMethod: 'cash',
      status: 'completed',
      createdBy: USER_ID,
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId,
      branchId: BRANCH_ID,
      amount: '10.000',
      appliedAmount: '10.000',
      method: 'cash',
      reference: 'Layaway payments from LAY-000202',
      receivedBy: USER_ID,
    })

    const detail = await readAnswer(
      await getSale(getRequest(`http://localhost/api/sales/${saleId}`), idParams(saleId)),
    )
    expect(detail.status).toBe(200)
    const answer = detail.body as {
      refundableTenders: Array<{ method: string; refundable: string }>
      refundableMoneyTotal: string
      tendersUnverified?: boolean
    }
    // The invoice looks like a receipt of cash, but the money came in with a
    // card and with cash: the refund follows the instalments.
    expect(answer.tendersUnverified).toBe(false)
    const card = answer.refundableTenders.find((tender) => tender.method === 'card')
    const cash = answer.refundableTenders.find((tender) => tender.method === 'cash')
    expect(card?.refundable).toBe('6.000')
    expect(cash?.refundable).toBe('4.000')
    expect(answer.refundableMoneyTotal).toBe('10.000')
  })

  it('refuses a return of an invoice whose tenders cannot be proven (P1-c)', async () => {
    const layawayId = '88888888-8888-4888-8888-8888888888e3'
    await seedLayaway({
      id: layawayId,
      layawayNo: 'LAY-000203',
      subtotal: '10.000',
      total: '10.000',
      lineTotal: '10.000',
    })
    await payInstalment(layawayId, 10, 'cash')
    await db
      .update(schema.layaways)
      .set({ status: 'completed', paidAmount: '10.000', balanceDue: '0.000' })
      .where(eq(schema.layaways.id, layawayId))

    const saleId = '44444444-4444-4444-8444-4444444444d3'
    await db.insert(schema.sales).values({
      id: saleId,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-000202',
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      subtotal: '10.000',
      taxAmount: '0.000',
      total: '10.000',
      paidAmount: '10.000',
      paymentMethod: 'cash',
      status: 'completed',
      createdBy: USER_ID,
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId,
      branchId: BRANCH_ID,
      amount: '10.000',
      appliedAmount: '10.000',
      method: 'cash',
      reference: layawaySummaryReference('LAY-000203'),
      receivedBy: null,
    })

    // The contract no longer belongs to the customer of the invoice: the
    // summary proves nothing any more.
    await db
      .update(schema.layaways)
      .set({ customerId: OTHER_CUSTOMER_ID })
      .where(eq(schema.layaways.id, layawayId))

    const detail = await readAnswer(
      await getSale(getRequest(`http://localhost/api/sales/${saleId}`), idParams(saleId)),
    )
    expect(detail.status).toBe(200)
    const answer = detail.body as {
      refundableTenders: Array<{ method: string }>
      refundableMoneyTotal: string
      tendersUnverified?: boolean
    }
    expect(answer.refundableTenders).toHaveLength(0)
    expect(answer.refundableMoneyTotal).toBe('0.000')
    expect(answer.tendersUnverified).toBe(true)

    // The return is refused before anything is written.
    const refused = await readAnswer(
      await createSale(
        returnRequest(saleId, [
          { itemId: PLAIN_ITEM_ID, name: 'Plain Item', quantity: -1, unitPrice: 10 },
        ], crypto.randomUUID()),
      ),
    )
    expect(refused.status).toBe(400)
    expect((refused.body as { code?: string }).code).toBe('SALE_TENDERS_UNVERIFIED')

    const returns = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.returnAgainst, saleId))
    expect(returns).toHaveLength(0)
    const credits = await db.select().from(schema.customerCreditTransactions)
    expect(credits).toHaveLength(0)
  })

  it('never counts the money of an invoice twice (P2-1)', async () => {
    const layawayId = '88888888-8888-4888-8888-8888888888e4'
    await seedLayaway({
      id: layawayId,
      layawayNo: 'LAY-000204',
      subtotal: '10.000',
      total: '10.000',
      lineTotal: '10.000',
    })
    await payInstalment(layawayId, 10, 'cash')
    await db
      .update(schema.layaways)
      .set({ status: 'completed', paidAmount: '10.000', balanceDue: '0.000' })
      .where(eq(schema.layaways.id, layawayId))

    const saleId = '44444444-4444-4444-8444-4444444444d4'
    await db.insert(schema.sales).values({
      id: saleId,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-000203',
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      subtotal: '10.000',
      taxAmount: '0.000',
      total: '10.000',
      paidAmount: '10.000',
      paymentMethod: 'cash',
      status: 'completed',
      createdBy: USER_ID,
    })
    // Two summary rows on the same invoice: the link is ambiguous, so it
    // proves nothing, and the money of the invoice is never counted twice.
    for (const id of ['d5', 'd6']) {
      await db.insert(schema.payments).values({
        id: `44444444-4444-4444-8444-4444444444${id}`,
        tenantId: TENANT_ID,
        saleId,
        branchId: BRANCH_ID,
        amount: '10.000',
        appliedAmount: '10.000',
        method: 'cash',
        reference: layawaySummaryReference('LAY-000204'),
        receivedBy: null,
      })
    }

    const tenders = await getTenderAmountsByMethod(db, TENANT_ID, {}, CURRENCY)
    const total = tenders.reduce((sum, row) => sum + Number(row.amount), 0)
    expect(total).not.toBeCloseTo(20, 3)
    expect(total).toBeCloseTo(0, 3)
  })

  it('refuses a cancel that asks for a payout the route does not know (P2-2)', async () => {
    const layawayId = '88888888-8888-4888-8888-8888888888e5'
    await seedLayaway({
      id: layawayId,
      layawayNo: 'LAY-000205',
      subtotal: '10.000',
      total: '10.000',
      lineTotal: '10.000',
    })
    await payInstalment(layawayId, 10, 'cash')

    const refused = await readAnswer(
      await updateLayaway(
        putRequest(`http://localhost/api/layaways/${layawayId}`, {
          status: 'cancelled',
          cancellationReason: 'The customer changed their mind',
          payoutMethod: 'cash',
        }),
        idParams(layawayId),
      ),
    )
    expect(refused.status).toBe(400)
    expect((refused.body as { code?: string }).code).toBe('LAYAWAY_PAYOUT_REFUSED')

    // Nothing changed: the contract is still open and the money is untouched.
    const [contract] = await db
      .select()
      .from(schema.layaways)
      .where(eq(schema.layaways.id, layawayId))
    expect(contract.status).toBe('fully_paid')
    const credits = await db.select().from(schema.customerCreditTransactions)
    expect(credits).toHaveLength(0)
  })

  it('writes the method of the largest single instalment on the invoice (P3)', async () => {
    const layawayId = '88888888-8888-4888-8888-8888888888e6'
    await seedLayaway({
      id: layawayId,
      layawayNo: 'LAY-000206',
      subtotal: '11.000',
      total: '11.000',
      lineTotal: '11.000',
    })
    await payInstalment(layawayId, 3, 'cash')
    await payInstalment(layawayId, 3, 'cash')
    await payInstalment(layawayId, 5, 'card')

    const saleId = await completeThroughTheRoute(layawayId)

    // The card carries the largest single instalment, so the invoice is a
    // card invoice, even though the cash adds up to more over two
    // instalments.
    const [sale] = await db.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(sale.paymentMethod).toBe('card')

    const summary = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, saleId))
    expect(summary).toHaveLength(1)
    expect(summary[0].method).toBe('card')
  })

  it('asks for the credit of a receipt that carries the marker of a layaway (P2-4)', async () => {
    // A receipt of a cashier that carries the very same words as the summary
    // of a layaway is a real receipt: a credit of the customer was taken for
    // it, so the audit has to ask for the credit transaction.
    const withReceiver = '44444444-4444-4444-8444-4444444444d7'
    const withoutReceiver = '44444444-4444-4444-8444-4444444444d8'
    for (const [saleId, invoiceNo] of [
      [withReceiver, 'INV-000207'],
      [withoutReceiver, 'INV-000208'],
    ] as Array<[string, string]>) {
      await db.insert(schema.sales).values({
        id: saleId,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        invoiceNo,
        warehouseId: WAREHOUSE_ID,
        customerId: CUSTOMER_ID,
        subtotal: '10.000',
        taxAmount: '0.000',
        total: '10.000',
        paidAmount: '10.000',
        paymentMethod: 'credit',
        status: 'completed',
        createdBy: USER_ID,
      })
    }
    await db.insert(schema.payments).values({
      id: '44444444-4444-4444-8444-4444444444e1',
      tenantId: TENANT_ID,
      saleId: withReceiver,
      branchId: BRANCH_ID,
      amount: '10.000',
      appliedAmount: '10.000',
      method: 'credit',
      reference: layawaySummaryReference('LAY-000207'),
      receivedBy: USER_ID,
    })
    await db.insert(schema.payments).values({
      id: '44444444-4444-4444-8444-4444444444e2',
      tenantId: TENANT_ID,
      saleId: withoutReceiver,
      branchId: BRANCH_ID,
      amount: '10.000',
      appliedAmount: '10.000',
      method: 'credit',
      reference: layawaySummaryReference('LAY-000208'),
      receivedBy: null,
    })

    const findings = await saleAuditModule.run(TENANT_ID)
    const missing = findings.filter((finding) => finding.title.startsWith('Missing credit transaction'))

    // The receipt of the cashier is a real tender: the audit asks for the
    // credit transaction that belongs to it.
    expect(missing.map((finding) => finding.entityId)).toContain(withReceiver)
    // The summary of a layaway is not a tender: no credit was taken for it,
    // so the audit stays quiet.
    expect(missing.map((finding) => finding.entityId)).not.toContain(withoutReceiver)
  })
})
