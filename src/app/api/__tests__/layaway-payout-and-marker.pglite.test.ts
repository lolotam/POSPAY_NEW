/** @jest-environment node */

/**
 * The money of a cancelled or forfeited layaway, and the marker of the
 * summary of a layaway (station layaway cash, R07, fix round 1: items 5, 6
 * and 7).
 *
 * - A request that asks for a payout of the money of a layaway is refused
 *   with a code, and the refusal is read from the RAW body of the request:
 *   the validation strips the fields it does not know and drops the empty
 *   values, so a field that asks for a payout must never be read after the
 *   validation. Only the store credit is allowed: every other method is a
 *   payout, and a method nobody knows is a payout too.
 *
 * - The marker of the summary is matched LITERALLY and needs the receiver the
 *   row of the system does not have: a receipt of a cashier that carries the
 *   very same words is a real receipt, and no cashier may write a receipt
 *   that pretends to be a summary.
 *
 * - The audit of the sales does not report a missing credit transaction for
 *   the summary of a layaway: the summary is not a tender.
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
import { saleAuditModule } from '@/lib/audit/sale-audit'
import { layawaySummaryReference } from '@/lib/layaways/summary-reference'
import { POST as addLayawayPayment } from '@/app/api/layaways/[id]/payments/route'
import { POST as completeLayaway } from '@/app/api/layaways/[id]/complete/route'
import { POST as forfeitLayaway } from '@/app/api/layaways/[id]/forfeit/route'
import { PUT as updateLayaway } from '@/app/api/layaways/[id]/route'
import { POST as createSale } from '@/app/api/sales/route'

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const ACTIVITY_ID = '22222222-2222-4222-8222-2222222222c1'
const BRANCH_ID = '33333333-3333-4333-8333-3333333333c1'
const WAREHOUSE_ID = '44444444-4444-4444-8444-4444444444c1'
const USER_ID = '55555555-5555-4555-8555-5555555555c1'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666c1'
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

/**
 * A layaway of 10.000 KWD. The amount that is paid decides what the
 * layaway is: a layaway that is paid in full can be cancelled, a layaway
 * that is not can be forfeited.
 */
async function seedLayaway(paid: string): Promise<void> {
  await db.insert(schema.layaways).values({
    id: LAYAWAY_ID,
    tenantId: TENANT_ID,
    layawayNo: LAYAWAY_NO,
    customerId: CUSTOMER_ID,
    subtotal: TOTAL,
    taxAmount: '0.000',
    total: TOTAL,
    depositAmount: '0.000',
    paidAmount: paid,
    balanceDue: '0.000',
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

async function payInstalment(amount: string, paymentMethod: string): Promise<void> {
  const answer = await readAnswer(
    await addLayawayPayment(
      postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/payments`, { amount, paymentMethod }),
      idParams(LAYAWAY_ID),
    ),
  )
  expect(answer.status).toBe(200)
}

describe('the payout of a layaway and the marker of its summary (PGlite)', () => {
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
    await db.update(schema.customers).set({ balance: '0.000' }).where(eq(schema.customers.id, CUSTOMER_ID))
  })

  it('refuses every payout of a cancelled layaway, and only allows the store credit (fix round 1, item 5)', async () => {
    await seedLayaway('0.000')
    await payInstalment('4.000', 'cash')

    for (const body of [
      { status: 'cancelled', refundToCredit: false },
      { status: 'cancelled', refundAmount: 5 },
      { status: 'cancelled', refundAmount: 0 },
      { status: 'cancelled', refundMethod: 'cash' },
      { status: 'cancelled', refundMethod: 'card' },
      { status: 'cancelled', refundMethod: 'bank_transfer' },
      // A method nobody knows is a payout too: the refusal is an allow list.
      { status: 'cancelled', refundMethod: 'cheque' },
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

    // Nothing changed: the layaway is open and the customer has no credit.
    const [layaway] = await db
      .select()
      .from(schema.layaways)
      .where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('active')
    const credits = await db
      .select()
      .from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.referenceId, LAYAWAY_ID))
    expect(credits).toHaveLength(0)

    // The store credit is the one way out.
    const accepted = await readAnswer(
      await updateLayaway(
        putRequest(`http://localhost/api/layaways/${LAYAWAY_ID}`, {
          status: 'cancelled',
          cancellationReason: 'The customer changed their mind',
        }),
        idParams(LAYAWAY_ID),
      ),
    )
    expect(accepted.status).toBe(200)
  })

  it('refuses every payout of a forfeited layaway, and only allows the store credit (fix round 1, item 5)', async () => {
    await seedLayaway('0.000')
    await payInstalment('4.000', 'cash')

    // The ledger of the instalment is there: the refusal writes nothing.
    const before = await db.select().from(schema.glEntries)

    for (const body of [
      { refundPercentage: 30, refundToCredit: false },
      { refundPercentage: 30, refundMethod: 'cash' },
      { refundPercentage: 30, refundMethod: 'cheque' },
    ]) {
      const answer = await readAnswer(
        await forfeitLayaway(
          postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/forfeit`, {
            reason: 'The customer did not come back',
            ...body,
          }),
          idParams(LAYAWAY_ID),
        ),
      )
      expect(answer.status).toBe(400)
      expect((answer.body as { code?: string }).code).toBe('LAYAWAY_PAYOUT_REFUSED')
    }

    // Nothing changed: the layaway is open and the ledger is untouched.
    const [layaway] = await db
      .select()
      .from(schema.layaways)
      .where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('active')
    expect(await db.select().from(schema.glEntries)).toHaveLength(before.length)
  })

  it('cancels a layaway once: the second cancellation is refused and the credit is written once', async () => {
    await seedLayaway('0.000')
    await payInstalment('4.000', 'cash')

    const first = await readAnswer(
      await updateLayaway(
        putRequest(`http://localhost/api/layaways/${LAYAWAY_ID}`, {
          status: 'cancelled',
          cancellationReason: 'The customer changed their mind',
        }),
        idParams(LAYAWAY_ID),
      ),
    )
    expect(first.status).toBe(200)

    const second = await readAnswer(
      await updateLayaway(
        putRequest(`http://localhost/api/layaways/${LAYAWAY_ID}`, {
          status: 'cancelled',
          cancellationReason: 'The customer changed their mind',
        }),
        idParams(LAYAWAY_ID),
      ),
    )
    expect(second.status).toBe(400)

    // The money went back to the credit of the customer, exactly once.
    const credits = await db
      .select()
      .from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.referenceId, LAYAWAY_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].amount).toBe('4.000')
    const [customer] = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe('4.000')
  })

  it('refuses a receipt that pretends to be the summary of a layaway (fix round 1, item 6)', async () => {
    const answer = await readAnswer(
      await createSale(
        postRequest('http://localhost/api/sales', {
          customerId: CUSTOMER_ID,
          warehouseId: WAREHOUSE_ID,
          cartItems: [
            {
              itemId: ITEM_ID,
              name: 'Layaway Item',
              quantity: 1,
              unitPrice: 10,
            },
          ],
          subtotal: 10,
          discount: 0,
          tax: 0,
          total: 10,
          payments: [
            {
              method: 'cash',
              amount: 10,
              reference: layawaySummaryReference(LAYAWAY_NO),
            },
          ],
        }),
      ),
    )

    expect(answer.status).toBe(400)
    // Nothing was written: the invoice does not exist.
    expect(await db.select().from(schema.sales)).toHaveLength(0)
    expect(await db.select().from(schema.payments)).toHaveLength(0)
  })

  it('reads the marker of the summary literally, and only for a row of the system (fix round 1, item 6)', async () => {
    // An ordinary sale with two receipts: one of them carries the very same
    // words as the marker of a summary, but it was received by a cashier, and
    // the other one carries a word that only looks like the marker.
    await db.insert(schema.sales).values({
      id: '33333333-3333-4333-8333-3333333333c9',
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-000099',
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
    await db.insert(schema.payments).values([
      {
        tenantId: TENANT_ID,
        saleId: '33333333-3333-4333-8333-3333333333c9',
        branchId: BRANCH_ID,
        amount: '4.000',
        appliedAmount: '4.000',
        method: 'cash',
        reference: layawaySummaryReference(LAYAWAY_NO),
        // A receipt of a cashier: it is money of the drawer like any other.
        receivedBy: USER_ID,
      },
      {
        tenantId: TENANT_ID,
        saleId: '33333333-3333-4333-8333-3333333333c9',
        branchId: BRANCH_ID,
        amount: '6.000',
        appliedAmount: '6.000',
        method: 'card',
        // The marker is matched LITERALLY: the underscore of the marker is not
        // a wildcard.
        reference: 'LAYAWAYXSUMMARY:LAY-000001',
        receivedBy: USER_ID,
      },
    ])

    const tenders = await getTenderAmountsByMethod(db, TENANT_ID, {}, CURRENCY)
    const cash = tenders.filter((row) => row.method === 'cash')
    const card = tenders.filter((row) => row.method === 'card')
    // Both receipts are counted: neither of them is a summary.
    expect(cash.reduce((total, row) => total + Number(row.amount), 0)).toBeCloseTo(4, 3)
    expect(card.reduce((total, row) => total + Number(row.amount), 0)).toBeCloseTo(6, 3)
  })

  it('does not report a missing credit transaction for the summary of a layaway (fix round 1, item 7)', async () => {
    // A layaway that was paid with the store credit of the customer: the
    // summary of the completion carries the method of the receipts.
    await seedLayaway('0.000')
    await payInstalment('10.000', 'credit')

    const completed = await readAnswer(
      await completeLayaway(
        postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/complete`, { warehouseId: WAREHOUSE_ID }),
        idParams(LAYAWAY_ID),
      ),
    )
    expect(completed.status).toBe(200)
    const saleId = (completed.body as { sale: { id: string } }).sale.id

    const summaryRows = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, saleId))
    expect(summaryRows).toHaveLength(1)
    expect(summaryRows[0].method).toBe('credit')

    // The audit does not report the summary of the layaway as a credit
    // payment without a credit transaction.
    const findings = await saleAuditModule.run(TENANT_ID)
    const missingCredit = findings.filter((finding) =>
      finding.title.includes('Missing credit transaction'),
    )
    expect(missingCredit).toHaveLength(0)
  })
})
