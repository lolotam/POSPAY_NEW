/** @jest-environment node */

/**
 * The tenders of a completed layaway, as the readers of the money see them
 * (station layaway cash, R06 and R08, fix round 1: items 3 and 4).
 *
 * The summary of a layaway is NOT a tender: the money of the layaway came in
 * through its instalments, and the completion took no money at all. The
 * readers therefore read the instalments:
 *
 * - the detail of the invoice caps the refund of every method by the tender
 *   that really brought the money in (6.000 of cash, 4.000 of a card);
 * - the list of the receipts of the invoice shows the instalments, and never
 *   the marker of the summary;
 * - the breakdown of the payment methods of the AI shows the instalments,
 *   once.
 *
 * A summary that cannot be proven pays nothing back at all: the tenders of
 * such a sale are unknown, so a return of it goes to the store credit of the
 * customer and the header of the sale may not stand in for the instalments.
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

import { closeAllPools, db, withTenant } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { chatTools } from '@/lib/ai/chat-tools'
import { POST as addLayawayPayment } from '@/app/api/layaways/[id]/payments/route'
import { POST as completeLayaway } from '@/app/api/layaways/[id]/complete/route'
import { GET as getSale } from '@/app/api/sales/[id]/route'
import { GET as getPayments } from '@/app/api/sales/[id]/payments/route'
import { POST as createSale } from '@/app/api/sales/route'

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const ACTIVITY_ID = '22222222-2222-4222-8222-2222222222c1'
const BRANCH_ID = '33333333-3333-4333-8333-3333333333c1'
const WAREHOUSE_ID = '44444444-4444-4444-8444-4444444444c1'
const USER_ID = '55555555-5555-4555-8555-5555555555c1'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666c1'
const OTHER_CUSTOMER_ID = '66666666-6666-4666-8666-6666666666c2'
const ITEM_ID = '77777777-7777-4777-8777-7777777777c1'
const LAYAWAY_ID = '88888888-8888-4888-8888-8888888888c1'
const LAYAWAY_NO = 'LAY-000001'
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
const CASH_PART = '6.000'
const CARD_PART = '4.000'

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

/** A layaway of 10.000 KWD, paid with 6.000 of cash and 4.000 of a card. */
async function seedCompletedLayaway(): Promise<string> {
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

  const completed = await readAnswer(
    await completeLayaway(
      postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/complete`, { warehouseId: WAREHOUSE_ID }),
      idParams(LAYAWAY_ID),
    ),
  )
  expect(completed.status).toBe(200)
  return (completed.body as { sale: { id: string } }).sale.id
}

/** A return of the whole invoice, paid back with a split of the refund. */
function returnRequest(
  saleId: string,
  refundAmount: number,
  shares: Array<{ method: string; amount: number }>, idempotencyKey: string,
): NextRequest {
  return postRequest('http://localhost/api/sales', {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Layaway Item',
        quantity: -1,
        unitPrice: 10,
      },
    ],
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    isReturn: true,
    returnAgainst: saleId,
    refundAmount,
    refundMethod: 'cash',
    refundTenders: shares,
  }, idempotencyKey)
}

describe('the tenders of a completed layaway (PGlite)', () => {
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
  })

  it('caps the refund of every method by the tender that really brought the money in (fix round 1, item 3)', async () => {
    const saleId = await seedCompletedLayaway()

    const detail = await readAnswer(
      await getSale(getRequest(`http://localhost/api/sales/${saleId}`), idParams(saleId)),
    )
    expect(detail.status).toBe(200)

    const answer = detail.body as {
      refundableTenders: Array<{ method: string; amount: string; refundable: string }>
      refundableMoneyTotal: string
      payments: Array<{ method: string; amount: string; reference: string | null }>
    }

    // The cash of the layaway is 6.000 and the card is 4.000: the refund of
    // every method is capped by what really came in.
    const cash = answer.refundableTenders.find((tender) => tender.method === 'cash')
    const card = answer.refundableTenders.find((tender) => tender.method === 'card')
    expect(cash?.refundable).toBe(CASH_PART)
    expect(card?.refundable).toBe(CARD_PART)
    expect(answer.refundableMoneyTotal).toBe(TOTAL)

    // The receipts of the invoice are the instalments, and the marker of the
    // summary is never shown.
    expect(answer.payments).toHaveLength(2)
    expect(answer.payments.map((payment) => payment.method).sort()).toEqual(['card', 'cash'])
    expect(answer.payments.every((payment) => !payment.reference)).toBe(true)
    expect(JSON.stringify(detail.body)).not.toContain('LAYAWAY_SUMMARY')
  })

  it('shows the instalments in the list of the receipts of the invoice (fix round 1, item 4)', async () => {
    const saleId = await seedCompletedLayaway()

    const answer = await readAnswer(
      await getPayments(
        getRequest(`http://localhost/api/sales/${saleId}/payments`),
        idParams(saleId),
      ),
    )
    expect(answer.status).toBe(200)

    const body = answer.body as {
      payments: Array<{ method: string; amount: string; reference: string | null }>
    }
    expect(body.payments).toHaveLength(2)
    const cash = body.payments.find((payment) => payment.method === 'cash')
    const card = body.payments.find((payment) => payment.method === 'card')
    expect(cash?.amount).toBe(CASH_PART)
    expect(card?.amount).toBe(CARD_PART)
    expect(JSON.stringify(answer.body)).not.toContain('LAYAWAY_SUMMARY')
  })

  it('shows the instalments in the breakdown of the payment methods of the AI (fix round 1, item 4)', async () => {
    await seedCompletedLayaway()

    const tool = chatTools.find((entry) => entry.name === 'get_payment_method_breakdown')
    expect(tool).toBeDefined()

    // The tool of the AI reads through the handle of the tenant of the
    // caller, exactly as the chat route does.
    const text = await withTenant(mockCompanySession as never, async (tenantDb) =>
      tool!.execute(COMPANY_SCOPE, tenantDb as never, { tenantId: TENANT_ID }),
    )

    expect(text).toContain(`cash: ${Number(CASH_PART).toLocaleString()}`)
    expect(text).toContain(`card: ${Number(CARD_PART).toLocaleString()}`)
    // The summary of the layaway is not a tender: it is not counted.
    expect(text).not.toContain(`card: ${Number(TOTAL).toLocaleString()}`)
  })

  it('refuses a refund of cash that the layaway never brought in (fix round 1, item 3)', async () => {
    const saleId = await seedCompletedLayaway()

    // The whole invoice comes back, and 7.000 of it in cash: the layaway
    // only brought 6.000 of cash in.
    const refused = await readAnswer(
      await createSale(
        returnRequest(saleId, 10, [
          { method: 'cash', amount: 7 },
          { method: 'card', amount: 3 },
        ], crypto.randomUUID()),
      ),
    )
    expect(refused.status).toBe(400)
    expect((refused.body as { code?: string }).code).toBe('REFUND_SPLIT_OVER_CAP')

    // Nothing was written: the invoice is still open for the rest.
    const returns = await db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.returnAgainst, saleId))
    expect(returns).toHaveLength(0)

    // The money of the layaway comes back on the tenders that brought it in.
    const accepted = await readAnswer(
      await createSale(
        returnRequest(saleId, 10, [
          { method: 'cash', amount: 6 },
          { method: 'card', amount: 4 },
        ], crypto.randomUUID()),
      ),
    )
    expect(accepted.status).toBe(200)
  })

  it('proves nothing when a second invoice carries the summary of the same layaway (fix round 1, item 6)', async () => {
    const saleId = await seedCompletedLayaway()

    // A second invoice of the company carries the summary of the same
    // contract: the reader cannot tell which invoice the instalments belong
    // to, so the summary proves nothing.
    await db.insert(schema.sales).values({
      id: '44444444-4444-4444-8444-4444444444c9',
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-000098',
      warehouseId: WAREHOUSE_ID,
      customerId: CUSTOMER_ID,
      subtotal: TOTAL,
      taxAmount: '0.000',
      total: TOTAL,
      paidAmount: TOTAL,
      paymentMethod: 'cash',
      status: 'completed',
      createdBy: USER_ID,
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: '44444444-4444-4444-8444-4444444444c9',
      branchId: BRANCH_ID,
      amount: TOTAL,
      appliedAmount: TOTAL,
      method: 'cash',
      reference: `LAYAWAY_SUMMARY:${LAYAWAY_NO}`,
      receivedBy: null,
    })

    const detail = await readAnswer(
      await getSale(getRequest(`http://localhost/api/sales/${saleId}`), idParams(saleId)),
    )
    expect(detail.status).toBe(200)
    const answer = detail.body as {
      refundableTenders: Array<{ method: string }>
      refundableMoneyTotal: string
    }
    expect(answer.refundableTenders).toHaveLength(0)
    expect(answer.refundableMoneyTotal).toBe('0.000')
  })

  it('pays nothing back on a layaway whose tenders cannot be proven (fix round 1, item 3)', async () => {
    const saleId = await seedCompletedLayaway()

    // The contract no longer belongs to the customer of the invoice: the
    // summary proves nothing any more.
    await db
      .update(schema.layaways)
      .set({ customerId: OTHER_CUSTOMER_ID })
      .where(eq(schema.layaways.id, LAYAWAY_ID))

    const detail = await readAnswer(
      await getSale(getRequest(`http://localhost/api/sales/${saleId}`), idParams(saleId)),
    )
    expect(detail.status).toBe(200)
    const answer = detail.body as {
      refundableTenders: Array<{ method: string }>
      refundableMoneyTotal: string
      tendersUnverified?: boolean
    }
    // No tender is known: no money may be paid back on this invoice.
    expect(answer.refundableTenders).toHaveLength(0)
    expect(answer.refundableMoneyTotal).toBe('0.000')
    expect(answer.tendersUnverified).toBe(true)

    // A refund in money is refused; the return goes to the store credit.
    const refused = await readAnswer(
      await createSale(
        returnRequest(saleId, 10, [
          { method: 'cash', amount: 6 },
          { method: 'card', amount: 4 },
        ], crypto.randomUUID()),
      ),
    )
    expect(refused.status).toBe(400)
  })
})
