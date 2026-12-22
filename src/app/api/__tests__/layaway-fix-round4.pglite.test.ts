/** @jest-environment node */

/**
 * The fourth round of the review of the layaway ledger (station layaway
 * cash, R18 and R19).
 *
 * Six things are proved here, on the real route handlers and the real
 * posting code:
 *
 * - P1-a: a contract that mixes a tax that is inside the price and a tax
 *   that is added to it is completed, and the invoice carries the tax of
 *   every line.
 *
 * - P1-b: the split of a contract that keeps its tax on its header only is
 *   rebuilt only when it can be proven: the lines that carry no tax are
 *   exempt and never carry a part of the tax, the parts add up EXACTLY to
 *   the tax of the contract, and a contract whose lines carry different
 *   taxes is refused before anything is written.
 *
 * - P1-c: a sale whose layaway link cannot be proven pays nothing back,
 *   even when an ordinary receipt sits beside the link, and a summary row
 *   that names no contract is a link that proves nothing (never an ordinary
 *   receipt).
 *
 * - P2: the audit of the sales reads the receipts of the company only.
 *
 * The only stubs are the pool, the session, the quota and the broadcasts.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq, sql } from 'drizzle-orm'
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
// read the ledger in their own transaction. On the shared PGlite session the
// commit of such a check would end the transaction of the request that
// follows it, so they are stubbed here like the other route suites.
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
import { sumMoney } from '@/lib/money'
import { saleAuditModule } from '@/lib/audit/sale-audit'
import { layawaySummaryReference } from '@/lib/layaways/summary-reference'
import { POST as createLayaway } from '@/app/api/layaways/route'
import { POST as addLayawayPayment } from '@/app/api/layaways/[id]/payments/route'
import { POST as completeLayaway } from '@/app/api/layaways/[id]/complete/route'
import { GET as getSale } from '@/app/api/sales/[id]/route'
import { GET as getSalePayments } from '@/app/api/sales/[id]/payments/route'
import { POST as createSale } from '@/app/api/sales/route'

const TENANT_ID = '11111111-1111-4111-8111-1111111111d1'
const OTHER_TENANT_ID = '11111111-1111-4111-8111-1111111111d2'
const ACTIVITY_ID = '22222222-2222-4222-8222-2222222222d1'
const OTHER_ACTIVITY_ID = '22222222-2222-4222-8222-2222222222d2'
const OTHER_BRANCH_ID = '33333333-3333-4333-8333-3333333333d2'
const BRANCH_ID = '33333333-3333-4333-8333-3333333333d1'
const WAREHOUSE_ID = '44444444-4444-4444-8444-4444444444d1'
const USER_ID = '55555555-5555-4555-8555-5555555555d1'
const SCOPED_USER_ID = '55555555-5555-4555-8555-5555555555d2'
const SCOPED_MANAGER_ID = '55555555-5555-4555-8555-5555555555d3'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666d1'
const OTHER_CUSTOMER_ID = '66666666-6666-4666-8666-6666666666d2'

/** An item without any tax template. */
const PLAIN_ITEM_ID = '77777777-7777-4777-8777-7777777777d1'
/** An item whose tax is added to the price. */
const EXCLUSIVE_ITEM_ID = '77777777-7777-4777-8777-7777777777d2'
/** An item whose tax is already inside the price. */
const INCLUSIVE_ITEM_ID = '77777777-7777-4777-8777-7777777777d3'

const EXCLUSIVE_TEMPLATE_ID = '88888888-8888-4888-8888-8888888888d1'
const INCLUSIVE_TEMPLATE_ID = '88888888-8888-4888-8888-8888888888d2'

const FY_ID = '99999999-9999-4999-8999-9999999999d1'

const ACC_CASH = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad1'
const ACC_BANK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad2'
const ACC_RECEIVABLE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad3'
const ACC_INCOME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad4'
const ACC_ADVANCE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad5'
const ACC_COGS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad6'
const ACC_STOCK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad7'
const ACC_TAX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad8'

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

function buildScopedSession(role: 'cashier' | 'manager' = 'cashier') {
  const session = buildSession()
  const id = role === 'cashier' ? SCOPED_USER_ID : SCOPED_MANAGER_ID
  return {
    user: {
      ...session.user,
      id,
      email: `${role}@layaway-gl.test`,
      name: role,
      role,
      isOwner: false,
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
    throw new Error('The layaway was not created: ' + answer.status + ' ' + JSON.stringify(answer.body))
  }
  return answer.body as { id: string; layawayNo: string }
}

/** An instalment of a contract, taken through the real route. */
async function payInstalment(
  layawayId: string,
  amount: number,
  paymentMethod: string,
): Promise<void> {
  const answer = await readAnswer(
    await addLayawayPayment(
      postRequest('http://localhost/api/layaways/' + layawayId + '/payments', {
        amount,
        paymentMethod,
      }),
      idParams(layawayId),
    ),
  )
  expect(answer.status).toBe(200)
}

/** The invoice of a completed contract. */
async function completeThroughTheRoute(layawayId: string): Promise<string> {
  const answer = await readAnswer(
    await completeLayaway(
      postRequest('http://localhost/api/layaways/' + layawayId + '/complete', { warehouseId: WAREHOUSE_ID }),
      idParams(layawayId),
    ),
  )
  if (answer.status !== 200) {
    throw new Error('The layaway was not completed: ' + answer.status + ' ' + JSON.stringify(answer.body))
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

/** The returns that were posted against an invoice. */
async function returnsOf(saleId: string) {
  return db
    .select()
    .from(schema.sales)
    .where(eq(schema.sales.returnAgainst, saleId))
}

/**
 * A contract of an old company: the tax of the contract is on its header
 * only, and the lines carry the rate they had but no tax at all.
 */
async function seedLegacyLayaway(input: {
  id: string
  layawayNo: string
  subtotal: string
  taxAmount: string
  total: string
  taxBreakdown: unknown
  lines: Array<{
    itemId: string
    itemName: string
    total: string
    taxRate: string
    taxTemplateId?: string | null
  }>
}): Promise<void> {
  await db.insert(schema.layaways).values({
    id: input.id,
    tenantId: TENANT_ID,
    layawayNo: input.layawayNo,
    customerId: CUSTOMER_ID,
    subtotal: input.subtotal,
    taxAmount: input.taxAmount,
    taxBreakdown: input.taxBreakdown as never,
    total: input.total,
    depositAmount: '0.000',
    paidAmount: '0.000',
    balanceDue: input.total,
    status: 'active',
    createdBy: USER_ID,
  })
  await db.insert(schema.layawayItems).values(
    input.lines.map((line) => ({
      tenantId: TENANT_ID,
      layawayId: input.id,
      itemId: line.itemId,
      itemName: line.itemName,
      quantity: '1.000',
      unitPrice: line.total,
      total: line.total,
      taxRate: line.taxRate,
      taxAmount: '0.000',
      taxTemplateId: line.taxTemplateId ?? null,
    })),
  )
}

describe('the fourth round of the review of the layaway ledger (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    delete process.env.DATABASE_APP_ROLE
    mockCompanySession = buildSession()

    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values([
      {
        id: TENANT_ID,
        name: 'Layaway GL',
        slug: 'layaway-gl',
        email: 'owner@layaway-gl.test',
        businessType: 'retail',
        currency: CURRENCY,
        timezone: 'UTC',
      },
      {
        id: OTHER_TENANT_ID,
        name: 'Other Company',
        slug: 'other-company',
        email: 'owner@other-company.test',
        businessType: 'retail',
        currency: CURRENCY,
        timezone: 'UTC',
      },
    ])
    await db.insert(schema.activities).values([
      {
        id: ACTIVITY_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      },
      {
        id: OTHER_ACTIVITY_ID,
        tenantId: OTHER_TENANT_ID,
        name: 'Main',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      },
    ])
    await db.insert(schema.branches).values([
      {
        id: BRANCH_ID,
        tenantId: TENANT_ID,
        activityId: ACTIVITY_ID,
        name: 'Main Branch',
        code: 'BR-1',
        isDefault: true,
        isActive: true,
      },
      {
        id: OTHER_BRANCH_ID,
        tenantId: OTHER_TENANT_ID,
        activityId: OTHER_ACTIVITY_ID,
        name: 'Main Branch',
        code: 'BR-1',
        isDefault: true,
        isActive: true,
      },
    ])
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
  })

  it('completes a contract that mixes a tax inside the price and a tax added to it (P1-a)', async () => {
    const layaway = await createLayawayThroughTheRoute({
      items: [
        { itemId: INCLUSIVE_ITEM_ID, itemName: 'Taxed Item (inside)', quantity: 1, unitPrice: 11 },
        { itemId: EXCLUSIVE_ITEM_ID, itemName: 'Taxed Item', quantity: 1, unitPrice: 10 },
      ],
      depositAmount: 22,
    })

    const [contract] = await db
      .select()
      .from(schema.layaways)
      .where(eq(schema.layaways.id, layaway.id))
    // The prices of the goods are 21.000, the tax of the contract is 2.000
    // (1.000 inside the price of the first piece and 1.000 added to the
    // second one), and the total is the subtotal plus the tax that is not
    // inside the prices: 22.000.
    expect(contract.subtotal).toBe('21.000')
    expect(contract.taxAmount).toBe('2.000')
    expect(contract.total).toBe('22.000')

    const saleId = await completeThroughTheRoute(layaway.id)

    const [sale] = await db.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(sale.taxAmount).toBe('2.000')
    expect(sale.total).toBe('22.000')

    // The invoice carries the tax of every line.
    const lines = await saleLinesOf(saleId)
    expect(lines).toHaveLength(2)
    const inside = lines.find((line) => line.itemId === INCLUSIVE_ITEM_ID)
    const added = lines.find((line) => line.itemId === EXCLUSIVE_ITEM_ID)
    expect(inside?.taxAmount).toBe('1.000')
    expect(added?.taxAmount).toBe('1.000')

    // The return of the piece whose tax was added to the price gives the
    // customer back the price and the tax.
    const partialAdded = await readAnswer(
      await createSale(
        returnRequest(saleId, [
          { itemId: EXCLUSIVE_ITEM_ID, name: 'Taxed Item', quantity: -1, unitPrice: 10 },
        ], crypto.randomUUID()),
      ),
    )
    expect(partialAdded.status).toBe(200)
    const returns = await returnsOf(saleId)
    expect(returns).toHaveLength(1)
    expect(returns[0].total).toBe('11.000')
    expect(returns[0].taxAmount).toBe('1.000')

    // The return of the piece whose tax was inside the price gives the
    // customer back the price, the tax included.
    const partialInside = await readAnswer(
      await createSale(
        returnRequest(saleId, [
          { itemId: INCLUSIVE_ITEM_ID, name: 'Taxed Item (inside)', quantity: -1, unitPrice: 11 },
        ], crypto.randomUUID()),
      ),
    )
    expect(partialInside.status).toBe(200)
    const bothReturns = await returnsOf(saleId)
    expect(bothReturns).toHaveLength(2)
    const insideReturn = bothReturns.find((row) => row.id !== returns[0].id)
    expect(insideReturn?.total).toBe('11.000')
    expect(insideReturn?.taxAmount).toBe('1.000')
  })

  it('gives the exempt line of a legacy contract no tax and refunds the taxed line with its tax (P1-b)', async () => {
    const layawayId = '88888888-8888-4888-8888-8888888888e1'
    await seedLegacyLayaway({
      id: layawayId,
      layawayNo: 'LAY-000301',
      subtotal: '20.000',
      taxAmount: '1.000',
      total: '21.000',
      taxBreakdown: [
        { taxName: 'VAT', rate: 10, amount: '1.000', accountId: ACC_TAX, includedInPrice: false },
      ],
      lines: [
        {
          itemId: EXCLUSIVE_ITEM_ID,
          itemName: 'Taxed Item',
          total: '10.000',
          taxRate: '10.00',
          taxTemplateId: EXCLUSIVE_TEMPLATE_ID,
        },
        { itemId: PLAIN_ITEM_ID, itemName: 'Plain Item', total: '10.000', taxRate: '0.00' },
      ],
    })
    await payInstalment(layawayId, 21, 'cash')

    const saleId = await completeThroughTheRoute(layawayId)

    const lines = await saleLinesOf(saleId)
    const taxed = lines.find((line) => line.itemId === EXCLUSIVE_ITEM_ID)
    const exempt = lines.find((line) => line.itemId === PLAIN_ITEM_ID)
    // The tax of the contract is the tax of the taxed line: the exempt line
    // carries none of it.
    expect(taxed?.taxAmount).toBe('1.000')
    expect(exempt?.taxAmount).toBe('0.000')

    // The return of the taxed line gives the customer back the price and
    // the tax they paid.
    const answer = await readAnswer(
      await createSale(
        returnRequest(saleId, [
          { itemId: EXCLUSIVE_ITEM_ID, name: 'Taxed Item', quantity: -1, unitPrice: 10 },
        ], crypto.randomUUID()),
      ),
    )
    expect(answer.status).toBe(200)
    const returns = await returnsOf(saleId)
    expect(returns).toHaveLength(1)
    expect(returns[0].total).toBe('11.000')
    expect(returns[0].taxAmount).toBe('1.000')
  })

  it('refuses a legacy contract whose lines carry different taxes (P1-b)', async () => {
    const layawayId = '88888888-8888-4888-8888-8888888888e2'
    await seedLegacyLayaway({
      id: layawayId,
      layawayNo: 'LAY-000302',
      subtotal: '20.000',
      taxAmount: '3.000',
      total: '23.000',
      taxBreakdown: [
        { taxName: 'VAT', rate: 10, amount: '3.000', accountId: ACC_TAX, includedInPrice: false },
      ],
      lines: [
        {
          itemId: EXCLUSIVE_ITEM_ID,
          itemName: 'Taxed Item',
          total: '10.000',
          taxRate: '10.00',
          taxTemplateId: EXCLUSIVE_TEMPLATE_ID,
        },
        {
          itemId: PLAIN_ITEM_ID,
          itemName: 'Another Item',
          total: '10.000',
          taxRate: '20.00',
          taxTemplateId: EXCLUSIVE_TEMPLATE_ID,
        },
      ],
    })
    await payInstalment(layawayId, 23, 'cash')

    const answer = await readAnswer(
      await completeLayaway(
        postRequest('http://localhost/api/layaways/' + layawayId + '/complete', {
          warehouseId: WAREHOUSE_ID,
        }),
        idParams(layawayId),
      ),
    )
    expect(answer.status).toBe(400)
    expect((answer.body as { code?: string }).code).toBe('LAYAWAY_TAX_SPLIT_UNPROVEN')

    // Nothing of the completion was written: no invoice, and no voucher
    // of a sale (the instalment posted its own voucher before).
    expect(await db.select().from(schema.sales)).toHaveLength(0)
    const vouchers = await db.select().from(schema.glEntries)
    expect(vouchers.filter((row) => row.voucherType === 'sale')).toHaveLength(0)
  })

  it('splits the tax of a legacy contract exactly and never puts it on an exempt line (P1-b)', async () => {
    const layawayId = '88888888-8888-4888-8888-8888888888e3'
    await seedLegacyLayaway({
      id: layawayId,
      layawayNo: 'LAY-000303',
      subtotal: '1.105',
      taxAmount: '0.010',
      total: '1.115',
      taxBreakdown: [
        { taxName: 'VAT', rate: 10, amount: '0.010', accountId: ACC_TAX, includedInPrice: false },
      ],
      lines: [
        { itemId: EXCLUSIVE_ITEM_ID, itemName: 'Taxed Item', total: '0.035', taxRate: '10.00', taxTemplateId: EXCLUSIVE_TEMPLATE_ID },
        { itemId: EXCLUSIVE_ITEM_ID, itemName: 'Taxed Item', total: '0.035', taxRate: '10.00', taxTemplateId: EXCLUSIVE_TEMPLATE_ID },
        { itemId: EXCLUSIVE_ITEM_ID, itemName: 'Taxed Item', total: '0.035', taxRate: '10.00', taxTemplateId: EXCLUSIVE_TEMPLATE_ID },
        { itemId: PLAIN_ITEM_ID, itemName: 'Plain Item', total: '1.000', taxRate: '0.00' },
      ],
    })
    await payInstalment(layawayId, 1.115, 'cash')

    const saleId = await completeThroughTheRoute(layawayId)

    const lines = await saleLinesOf(saleId)
    const taxes = lines.map((line) => line.taxAmount)
    // The parts add up EXACTLY to the tax of the contract: a split of
    // floats would leave one fil behind (0.003 + 0.003 + 0.003 is 0.009).
    expect(sumMoney(taxes, CURRENCY)).toBe('0.010')
    expect([...taxes].sort()).toEqual(['0.000', '0.003', '0.003', '0.004'])
  })

  it('pays nothing back on a sale whose layaway link cannot be proven (P1-c)', async () => {
    const layawayId = '88888888-8888-4888-8888-8888888888e4'
    await seedLegacyLayaway({
      id: layawayId,
      layawayNo: 'LAY-000304',
      subtotal: '10.000',
      taxAmount: '0.000',
      total: '10.000',
      taxBreakdown: null,
      lines: [{ itemId: PLAIN_ITEM_ID, itemName: 'Plain Item', total: '10.000', taxRate: '0.00' }],
    })
    await payInstalment(layawayId, 10, 'cash')
    await db
      .update(schema.layaways)
      .set({ status: 'completed', paidAmount: '10.000', balanceDue: '0.000' })
      .where(eq(schema.layaways.id, layawayId))

    const saleId = '44444444-4444-4444-8444-4444444444e1'
    await db.insert(schema.sales).values({
      id: saleId,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-000301',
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
    // The summary of the contract and an ordinary receipt of the cashier
    // beside it.
    await db.insert(schema.payments).values([
      {
        id: '44444444-4444-4444-8444-4444444444e2',
        tenantId: TENANT_ID,
        saleId,
        branchId: BRANCH_ID,
        amount: '10.000',
        appliedAmount: '10.000',
        method: 'cash',
        reference: layawaySummaryReference('LAY-000304'),
        receivedBy: null,
      },
      {
        id: '44444444-4444-4444-8444-4444444444e3',
        tenantId: TENANT_ID,
        saleId,
        branchId: BRANCH_ID,
        amount: '5.000',
        appliedAmount: '5.000',
        method: 'card',
        reference: 'Receipt 55',
        receivedBy: USER_ID,
      },
    ])

    // The contract no longer belongs to the customer of the invoice: the
    // summary proves nothing any more.
    await db
      .update(schema.layaways)
      .set({ customerId: OTHER_CUSTOMER_ID })
      .where(eq(schema.layaways.id, layawayId))

    const detail = await readAnswer(
      await getSale(getRequest('http://localhost/api/sales/' + saleId), idParams(saleId)),
    )
    expect(detail.status).toBe(200)
    const answer = detail.body as {
      refundableTenders: Array<{ method: string; refundable: string }>
      refundableMoneyTotal: string
      tendersUnverified?: boolean
    }
    expect(answer.tendersUnverified).toBe(true)
    // The tenders of the sale are unknown, so no money is paid back on it:
    // not the money of the summary, and not the money of the ordinary
    // receipt that sits beside it.
    expect(answer.refundableTenders).toHaveLength(0)
    expect(answer.refundableMoneyTotal).toBe('0.000')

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
    expect(await returnsOf(saleId)).toHaveLength(0)
  })

  // A row that carries the reserved reference of the summary but names no
  // valid contract is a broken summary row, never an ordinary receipt: with
  // no number at all (round 4), or with garbage after the prefix on a row
  // that carries a receiver (round 5, Codex P1-c).
  it.each([
    { reference: 'LAYAWAY_SUMMARY:', receivedBy: null, saleSuffix: 'e4', paymentSuffix: 'e5', invoiceNo: 'INV-000302' },
    { reference: 'LAYAWAY_SUMMARY:garbage', receivedBy: USER_ID, saleSuffix: 'e6', paymentSuffix: 'e7', invoiceNo: 'INV-000303' },
  ])('refuses a return of a sale whose summary row is $reference (P1-c)', async ({ reference, receivedBy, saleSuffix, paymentSuffix, invoiceNo }) => {
    const saleId = `44444444-4444-4444-8444-4444444444${saleSuffix}`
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
      paymentMethod: 'cash',
      status: 'completed',
      createdBy: USER_ID,
    })
    await db.insert(schema.payments).values({
      id: `44444444-4444-4444-8444-4444444444${paymentSuffix}`,
      tenantId: TENANT_ID,
      saleId,
      branchId: BRANCH_ID,
      amount: '10.000',
      appliedAmount: '10.000',
      method: 'cash',
      reference,
      receivedBy,
    })

    const detail = await readAnswer(
      await getSale(getRequest('http://localhost/api/sales/' + saleId), idParams(saleId)),
    )
    expect(detail.status).toBe(200)
    const answer = detail.body as {
      refundableTenders: Array<{ method: string; refundable: string }>
      refundableMoneyTotal: string
      tendersUnverified?: boolean
    }
    expect(answer.tendersUnverified).toBe(true)
    expect(answer.refundableTenders).toHaveLength(0)
    expect(answer.refundableMoneyTotal).toBe('0.000')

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
    expect(await returnsOf(saleId)).toHaveLength(0)
  })

  // Codex bot on PR #240 (P1): the receipts of a layaway are read with the
  // scope lifted for the balance only. Their details are a company screen
  // (/api/layaways/[id]/payments refuses a scoped person), so a branch-scoped
  // person gets the balance and no receipt rows; a company person is
  // unchanged.
  describe('the receipts of a layaway behind a sale', () => {
    let saleId = ''

    beforeAll(async () => {
      await db.insert(schema.users).values([
        { id: SCOPED_USER_ID, tenantId: TENANT_ID, email: 'cashier@layaway-gl.test', passwordHash: 'h', fullName: 'Cashier', role: 'cashier', accessMode: 'scoped', isActive: true },
        { id: SCOPED_MANAGER_ID, tenantId: TENANT_ID, email: 'manager@layaway-gl.test', passwordHash: 'h', fullName: 'Manager', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await db.insert(schema.userScopes).values([
        { tenantId: TENANT_ID, userId: SCOPED_USER_ID, branchId: BRANCH_ID, createdBy: USER_ID },
        { tenantId: TENANT_ID, userId: SCOPED_MANAGER_ID, branchId: BRANCH_ID, createdBy: USER_ID },
      ])
    })

    beforeEach(async () => {
      mockCompanySession = buildSession()
      const layaway = await createLayawayThroughTheRoute({
        items: [{ itemId: PLAIN_ITEM_ID, itemName: 'Plain Item', quantity: 1, unitPrice: 10 }],
        depositAmount: 4,
      })
      await payInstalment(layaway.id, 6, 'cash')
      saleId = await completeThroughTheRoute(layaway.id)
    })

    afterEach(() => {
      mockCompanySession = buildSession()
    })

    it.each([
      { route: 'GET /api/sales/[id]', read: () => getSale(getRequest('http://localhost/api/sales/' + saleId), idParams(saleId)) },
      { route: 'GET /api/sales/[id]/payments', read: () => getSalePayments(getRequest('http://localhost/api/sales/' + saleId + '/payments'), idParams(saleId)) },
    ])('$route gives a scoped person the balance and no receipt rows', async ({ read }) => {
      const company = await readAnswer(await read())
      expect(company.status).toBe(200)
      const companyBody = company.body as { payments: unknown[]; balanceDue?: string }
      expect(companyBody.payments).toHaveLength(2)

      mockCompanySession = buildScopedSession()
      const scoped = await readAnswer(await read())
      expect(scoped.status).toBe(200)
      const body = scoped.body as { payments: unknown[]; balanceDue?: string; layawayReceiptsHidden?: boolean }
      expect(body.payments).toHaveLength(0)
      expect(body.layawayReceiptsHidden).toBe(true)
      expect(body.balanceDue).toBe('0.000')
    })

    it('gives a scoped person who may refund the money per method, never the instalments', async () => {
      const read = () => getSale(getRequest('http://localhost/api/sales/' + saleId), idParams(saleId))
      type Body = {
        refundBasis?: { rows: Array<{ method: string; amount: string }> }
        refundableMoneyTotal?: string
      }
      const company = (await readAnswer(await read())).body as Body
      expect(company.refundBasis?.rows).toHaveLength(2)

      mockCompanySession = buildScopedSession('manager')
      const scoped = await readAnswer(await read())
      expect(scoped.status).toBe(200)
      const body = scoped.body as Body
      expect(body.refundBasis?.rows).toEqual([{ method: 'cash', amount: '10.000', appliedAmount: '10.000' }])
      expect(body.refundableMoneyTotal).toBe(company.refundableMoneyTotal)
    })
  })

  it('reads the receipts of the company only in the audit of the sales (P2)', async () => {
    const saleId = '44444444-4444-4444-8444-4444444444e6'
    await db.insert(schema.sales).values({
      id: saleId,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-000303',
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
    // A receipt of ANOTHER company that points at the invoice of this one:
    // it is not a tender of this invoice. The keys of the database hold such
    // a row back, so the check of the keys is put aside for the time of the
    // write: the audit has to keep the rows of the other companies out on
    // its own.
    await db.execute(sql`SET session_replication_role = replica`)
    await db.insert(schema.payments).values({
      id: '44444444-4444-4444-8444-4444444444e7',
      tenantId: OTHER_TENANT_ID,
      saleId,
      branchId: OTHER_BRANCH_ID,
      amount: '10.000',
      appliedAmount: '10.000',
      method: 'credit',
      reference: null,
      receivedBy: USER_ID,
    })
    await db.execute(sql`SET session_replication_role = origin`)

    const findings = await saleAuditModule.run(TENANT_ID)
    const missing = findings.filter((finding) =>
      finding.title.startsWith('Missing credit transaction'),
    )
    // The receipt of the other company is not a tender of this invoice: the
    // audit does not ask for a credit of the customer that was never taken.
    expect(missing.map((finding) => finding.entityId)).not.toContain(saleId)
  })
})
