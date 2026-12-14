/** @jest-environment node */

/**
 * R07: the forfeiture of a layaway posts against the accounts the receipts
 * credited (station layaway cash, R07; spec rows 423 and 426).
 *
 * The money of a forfeited layaway never leaves the store. The forfeiture
 * keeps the journals of the receipts as they are, debits the forfeited part F
 * from the advance accounts the instalments credited (never the default of
 * today), and credits the income account with F. The part R that goes back to
 * the customer stays in those advance accounts, behind the store credit.
 *
 * These tests are written first: they fail on the route of main, which
 * reverses the receipts and debits the default advance account.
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
import { createGLEntries, GLAccountInvalidError, reverseGLEntries } from '@/lib/accounting/gl'
import { POST as addLayawayPayment } from '@/app/api/layaways/[id]/payments/route'
import { POST as forfeitLayaway } from '@/app/api/layaways/[id]/forfeit/route'
const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const ACTIVITY_ID = '22222222-2222-4222-8222-2222222222c1'
const BRANCH_ID = '33333333-3333-4333-8333-3333333333c1'
const WAREHOUSE_ID = '44444444-4444-4444-8444-4444444444c1'
const USER_ID = '55555555-5555-4555-8555-5555555555c1'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666c1'
const ITEM_ID = '77777777-7777-4777-8777-7777777777c1'
const LAYAWAY_ID = '88888888-8888-4888-8888-8888888888c1'
const LAYAWAY_NO = 'LAY-000001'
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


/** Two more advance accounts, for a change of the default between receipts. */
const ACC_ADVANCE_B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac9'
const ACC_BANK_GROUP = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaacf'
const ACC_ADVANCE_C = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaca'
/** An income account that is not active: it cannot carry a voucher. */
const ACC_INCOME_INACTIVE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaacb'
/** An income account that is a group of accounts: it cannot carry a voucher. */
const ACC_INCOME_GROUP = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaacc'
/**
 * An INCOME account the company also uses as the account of the advance of
 * today. The money of a forfeited layaway must never land on it: it is the
 * account the money of the customers rests in.
 */
const ACC_INCOME_AS_ADVANCE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaacd'
/** The layaway of these tests costs 20.000: 10.000 paid keeps it open. */
const CONTRACT_TOTAL = '20.000'

/** Net credit (credit minus debit) of one account across the tenant. */
function netCredit(rows: GlRow[], accountId: string): number {
  return Math.round((creditOf(rows, accountId) - debitOf(rows, accountId)) * 1000) / 1000
}

/** A layaway of 20.000 KWD that owes its whole total. */
async function seedOpenLayaway(): Promise<void> {
  await db.insert(schema.layaways).values({
    id: LAYAWAY_ID,
    tenantId: TENANT_ID,
    layawayNo: LAYAWAY_NO,
    customerId: CUSTOMER_ID,
    subtotal: CONTRACT_TOTAL,
    taxAmount: '0.000',
    total: CONTRACT_TOTAL,
    depositAmount: '0.000',
    paidAmount: '0.000',
    balanceDue: CONTRACT_TOTAL,
    status: 'active',
    createdBy: USER_ID,
  })
  await db.insert(schema.layawayItems).values({
    tenantId: TENANT_ID,
    layawayId: LAYAWAY_ID,
    itemId: ITEM_ID,
    itemName: 'Layaway Item',
    quantity: '1.000',
    unitPrice: CONTRACT_TOTAL,
    total: CONTRACT_TOTAL,
  })
}

async function pay(amount: string, paymentMethod: 'cash' | 'card' = 'cash'): Promise<void> {
  const answer = await readAnswer(
    await addLayawayPayment(
      postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/payments`, { amount, paymentMethod }),
      idParams(LAYAWAY_ID),
    ),
  )
  expect(answer.status).toBe(200)
}

async function setSettings(values: Partial<typeof schema.accountingSettings.$inferInsert>): Promise<void> {
  await db.update(schema.accountingSettings).set(values).where(eq(schema.accountingSettings.tenantId, TENANT_ID))
}

async function forfeit(body: Record<string, unknown>): Promise<RouteAnswer> {
  return readAnswer(
    await forfeitLayaway(
      postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/forfeit`, { reason: 'No show', ...body }),
      idParams(LAYAWAY_ID),
    ),
  )
}

async function customerBalance(): Promise<string> {
  const [row] = await db.select({ balance: schema.customers.balance }).from(schema.customers)
    .where(eq(schema.customers.id, CUSTOMER_ID))
  return row.balance
}

/**
 * One more advance credit of the layaway: what a second write of the same
 * receipt would leave in the ledger.
 */
async function insertAdvanceCredit(accountId: string, amount: string): Promise<void> {
  await db.insert(schema.glEntries).values({
    tenantId: TENANT_ID,
    postingDate: '2026-01-15',
    accountId,
    debit: '0.000',
    credit: amount,
    partyType: 'customer',
    partyId: CUSTOMER_ID,
    voucherType: 'layaway_payment',
    voucherId: LAYAWAY_ID,
    voucherNumber: LAYAWAY_NO,
    fiscalYearId: FY_ID,
    remarks: 'Customer layaway deposit',
  })
}

/**
 * A debit leg of the advance of the layaway: the mirror of a receipt, the way
 * `reverseGLEntries` writes it, with the party of the customer kept on the
 * leg. The account it lands on then carries LESS than nothing.
 */
async function insertAdvanceDebit(accountId: string, amount: string): Promise<void> {
  await db.insert(schema.glEntries).values({
    tenantId: TENANT_ID,
    postingDate: '2026-02-20',
    accountId,
    debit: amount,
    credit: '0.000',
    partyType: 'customer',
    partyId: CUSTOMER_ID,
    voucherType: 'layaway_payment',
    voucherId: LAYAWAY_ID,
    voucherNumber: 'REV-' + LAYAWAY_NO,
    fiscalYearId: FY_ID,
    remarks: 'Reversal: Customer layaway deposit',
  })
}

/**
 * The mirror rows of a reversal of a receipt: the legs `reverseGLEntries`
 * writes, with the party of the customer kept on the leg of the advance.
 */
async function reverseReceipt(
  advanceAccountId: string,
  cashAccountId: string,
  amount: string,
): Promise<void> {
  await db.insert(schema.glEntries).values([
    {
      tenantId: TENANT_ID,
      postingDate: '2026-02-20',
      accountId: cashAccountId,
      debit: '0.000',
      credit: amount,
      voucherType: 'layaway_payment',
      voucherId: LAYAWAY_ID,
      voucherNumber: 'REV-' + LAYAWAY_NO,
      fiscalYearId: FY_ID,
      remarks: 'Reversal: Layaway deposit received (cash)',
    },
    {
      tenantId: TENANT_ID,
      postingDate: '2026-02-20',
      accountId: advanceAccountId,
      debit: amount,
      credit: '0.000',
      partyType: 'customer',
      partyId: CUSTOMER_ID,
      voucherType: 'layaway_payment',
      voucherId: LAYAWAY_ID,
      voucherNumber: 'REV-' + LAYAWAY_NO,
      fiscalYearId: FY_ID,
      remarks: 'Reversal: Customer layaway deposit',
    },
  ])
}

describe('R07: the forfeit of a layaway and the ledger (PGlite)', () => {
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
      { id: ACC_ADVANCE_B, tenantId: TENANT_ID, currency: CURRENCY, name: 'Customer Advances B', accountNumber: '2301', rootType: 'liability', accountType: 'current_liability' },
      { id: ACC_ADVANCE_C, tenantId: TENANT_ID, currency: CURRENCY, name: 'Customer Advances C', accountNumber: '2302', rootType: 'liability', accountType: 'current_liability' },
      { id: ACC_INCOME_AS_ADVANCE, tenantId: TENANT_ID, currency: CURRENCY, name: 'Sales Revenue (used as the advance)', accountNumber: '4103', rootType: 'income', accountType: 'income_account' },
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
    await setSettings({ autoPostSales: true, defaultAdvanceReceivedAccountId: ACC_ADVANCE, defaultIncomeAccountId: ACC_INCOME })
  })

  it('keeps the receipts and debits the forfeited part from their advance account, 30% refunded (row 426)', async () => {
    await seedOpenLayaway()
    await pay('4.000', 'cash')
    await pay('6.000', 'card')
    const before = await glRows()

    const answer = await forfeit({ refundPercentage: 30 })
    expect(answer.status).toBe(200)

    const after = await glRows()
    // The receipts are not reversed: the cash and the bank keep the money.
    expect(netCredit(after, ACC_CASH)).toBe(netCredit(before, ACC_CASH))
    expect(netCredit(after, ACC_BANK)).toBe(netCredit(before, ACC_BANK))
    expect(await voucherRows('layaway_payment', LAYAWAY_ID)).toEqual(
      expect.arrayContaining(before.filter((r) => r.voucherType === 'layaway_payment')),
    )
    expect(after.filter((r) => r.voucherType === 'layaway_payment').length)
      .toBe(before.filter((r) => r.voucherType === 'layaway_payment').length)

    // F = 7.000: Dr advance 7.000, Cr income 7.000. The advance keeps R = 3.000.
    const forfeitRows = await voucherRows('layaway_forfeit', LAYAWAY_ID)
    expect(debitOf(forfeitRows, ACC_ADVANCE)).toBe(7)
    expect(creditOf(forfeitRows, ACC_INCOME)).toBe(7)
    expect(netCredit(after, ACC_ADVANCE)).toBe(3)

    // One store credit of 3.000.
    expect(await customerBalance()).toBe('3.000')
    const credits = await db.select().from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.customerId, CUSTOMER_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].amount).toBe('3.000')
    expect(credits[0].referenceType).toBe('layaway')
    expect(credits[0].referenceId).toBe(LAYAWAY_ID)
  })

  it('the advance never goes negative and the cash never goes down when everything is forfeited', async () => {
    await seedOpenLayaway()
    await pay('10.000', 'cash')
    const before = await glRows()

    const answer = await forfeit({ refundPercentage: 0 })
    expect(answer.status).toBe(200)

    const after = await glRows()
    expect(netCredit(after, ACC_CASH)).toBe(netCredit(before, ACC_CASH))
    expect(netCredit(after, ACC_ADVANCE)).toBe(0)
    expect(netCredit(after, ACC_INCOME) - netCredit(before, ACC_INCOME)).toBe(10)
    expect(await customerBalance()).toBe('0.000')
  })

  it('posts no forfeit voucher when the whole paid amount goes back as credit', async () => {
    await seedOpenLayaway()
    await pay('10.000', 'cash')

    const answer = await forfeit({ refundPercentage: 100 })
    expect(answer.status).toBe(200)
    expect(await voucherRows('layaway_forfeit', LAYAWAY_ID)).toHaveLength(0)
    const after = await glRows()
    expect(netCredit(after, ACC_ADVANCE)).toBe(10)
    expect(await customerBalance()).toBe('10.000')
  })

  it('debits the accounts the receipts credited, not the default of today (row 423)', async () => {
    await seedOpenLayaway()
    await pay('4.000')                                       // credits A
    await setSettings({ defaultAdvanceReceivedAccountId: ACC_ADVANCE_B })
    await pay('6.000')                                       // credits B
    await setSettings({ defaultAdvanceReceivedAccountId: ACC_ADVANCE_C })

    const answer = await forfeit({ refundAmount: 3 })        // F = 7.000
    expect(answer.status).toBe(200)

    const forfeitRows = await voucherRows('layaway_forfeit', LAYAWAY_ID)
    expect(debitOf(forfeitRows, ACC_ADVANCE)).toBe(2.8)
    expect(debitOf(forfeitRows, ACC_ADVANCE_B)).toBe(4.2)
    expect(debitOf(forfeitRows, ACC_ADVANCE_C)).toBe(0)
    expect(creditOf(forfeitRows, ACC_INCOME)).toBe(7)

    const after = await glRows()
    expect(netCredit(after, ACC_ADVANCE)).toBe(1.2)
    expect(netCredit(after, ACC_ADVANCE_B)).toBe(1.8)
    expect(netCredit(after, ACC_ADVANCE_C)).toBe(0)
  })

  it('a full forfeit after a change of the default consumes each receipt account in full (row 423)', async () => {
    await seedOpenLayaway()
    await pay('4.000')
    await setSettings({ defaultAdvanceReceivedAccountId: ACC_ADVANCE_B })
    await pay('6.000')
    await setSettings({ defaultAdvanceReceivedAccountId: ACC_ADVANCE_C })

    expect((await forfeit({ refundPercentage: 0 })).status).toBe(200)

    const forfeitRows = await voucherRows('layaway_forfeit', LAYAWAY_ID)
    expect(debitOf(forfeitRows, ACC_ADVANCE)).toBe(4)
    expect(debitOf(forfeitRows, ACC_ADVANCE_B)).toBe(6)
    expect(debitOf(forfeitRows, ACC_ADVANCE_C)).toBe(0)
  })

  it('shares a forfeited part that does not divide evenly by largest remainder, ties in receipt order', async () => {
    await seedOpenLayaway()
    await pay('1.000')                                       // A
    await setSettings({ defaultAdvanceReceivedAccountId: ACC_ADVANCE_B })
    await pay('1.000')                                       // B
    await setSettings({ defaultAdvanceReceivedAccountId: ACC_ADVANCE_C })
    await pay('1.000')                                       // C

    expect((await forfeit({ refundAmount: 2.999 })).status).toBe(200) // F = 0.001

    const forfeitRows = await voucherRows('layaway_forfeit', LAYAWAY_ID)
    expect(debitOf(forfeitRows, ACC_ADVANCE)).toBe(0.001)
    expect(debitOf(forfeitRows, ACC_ADVANCE_B)).toBe(0)
    expect(debitOf(forfeitRows, ACC_ADVANCE_C)).toBe(0)
    expect(creditOf(forfeitRows, ACC_INCOME)).toBe(0.001)
  })

  it('refuses the forfeit with zero changes when a receipt was never posted while posting is on', async () => {
    await seedOpenLayaway()
    await setSettings({ autoPostSales: false })
    await pay('4.000')                                       // not posted
    await setSettings({ autoPostSales: true })
    await pay('6.000')                                       // posted
    const before = await glRows()

    const answer = await forfeit({ refundPercentage: 0 })
    expect(answer.status).toBe(409)
    expect((answer.body as { code?: string }).code).toBe('LAYAWAY_ADVANCE_MISMATCH')

    expect((await glRows()).length).toBe(before.length)
    const [layaway] = await db.select().from(schema.layaways).where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('active')
    expect(await customerBalance()).toBe('0.000')
  })

  it('refuses the forfeit and rolls back when the income account is missing while posting is on', async () => {
    await seedOpenLayaway()
    await pay('10.000')
    await setSettings({ defaultIncomeAccountId: null })
    const before = await glRows()

    const answer = await forfeit({ refundPercentage: 30 })
    expect(answer.status).toBe(400)
    expect((answer.body as { code?: string }).code).toBe('GL_ACCOUNTS_MISSING')

    expect((await glRows()).length).toBe(before.length)
    const [layaway] = await db.select().from(schema.layaways).where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('active')
    expect(await customerBalance()).toBe('0.000')
  })

  it('writes no ledger rows when posting is off, and still gives the store credit', async () => {
    await seedOpenLayaway()
    await setSettings({ autoPostSales: false })
    await pay('10.000')
    const before = await glRows()

    expect((await forfeit({ refundPercentage: 30 })).status).toBe(200)
    expect((await glRows()).length).toBe(before.length)
    expect(await customerBalance()).toBe('3.000')
  })

  it('refuses a second forfeit of the same layaway', async () => {
    await seedOpenLayaway()
    await pay('10.000')
    expect((await forfeit({ refundPercentage: 30 })).status).toBe(200)
    const before = await glRows()

    expect((await forfeit({ refundPercentage: 30 })).status).toBe(400)
    expect((await glRows()).length).toBe(before.length)
    expect(await customerBalance()).toBe('3.000')
  })

  it('refuses the forfeit with zero changes when the ledger was written twice', async () => {
    await seedOpenLayaway()
    await pay('10.000')
    // The same credit of the advance, written a second time.
    await insertAdvanceCredit(ACC_ADVANCE, '10.000')
    const before = await glRows()

    const answer = await forfeit({ refundPercentage: 30 })
    expect(answer.status).toBe(409)
    expect((answer.body as { code?: string }).code).toBe('LAYAWAY_ADVANCE_MISMATCH')

    // Nothing moved: the ledger, the money of the customer and the layaway.
    expect((await glRows()).length).toBe(before.length)
    expect(await customerBalance()).toBe('0.000')
    const credits = await db.select().from(schema.customerCreditTransactions)
    expect(credits).toHaveLength(0)
    const [layaway] = await db.select().from(schema.layaways).where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('active')
  })

  it('refuses the forfeit with zero changes when a receipt was reversed', async () => {
    await seedOpenLayaway()
    await pay('10.000')
    // The receipt was reversed: the advance carries nothing any more.
    await reverseReceipt(ACC_ADVANCE, ACC_CASH, '10.000')
    const before = await glRows()

    const answer = await forfeit({ refundPercentage: 30 })
    expect(answer.status).toBe(409)
    expect((answer.body as { code?: string }).code).toBe('LAYAWAY_ADVANCE_MISMATCH')

    expect((await glRows()).length).toBe(before.length)
    expect(await customerBalance()).toBe('0.000')
    const credits = await db.select().from(schema.customerCreditTransactions)
    expect(credits).toHaveLength(0)
    const [layaway] = await db.select().from(schema.layaways).where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('active')
  })

  it('refuses the forfeit even when there is nothing to post, when a receipt was never posted', async () => {
    await seedOpenLayaway()
    await setSettings({ autoPostSales: false })
    await pay('4.000')                                       // never posted
    await setSettings({ autoPostSales: true })
    const before = await glRows()

    // The whole paid amount goes back as credit, so there is nothing to post.
    const answer = await forfeit({ refundPercentage: 100 })
    expect(answer.status).toBe(409)
    expect((answer.body as { code?: string }).code).toBe('LAYAWAY_ADVANCE_MISMATCH')

    // No store credit, no ledger row, no closed layaway.
    expect((await glRows()).length).toBe(before.length)
    expect(await customerBalance()).toBe('0.000')
    const credits = await db.select().from(schema.customerCreditTransactions)
    expect(credits).toHaveLength(0)
    const [layaway] = await db.select().from(schema.layaways).where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('active')
  })

  it('writes no ledger rows when posting is switched off after the receipts were posted', async () => {
    await seedOpenLayaway()
    await pay('10.000')                                      // posted
    const before = await glRows()
    await setSettings({ autoPostSales: false })

    const answer = await forfeit({ refundPercentage: 30 })
    expect(answer.status).toBe(200)

    // The receipts of the layaway stay as they are, and nothing is posted.
    const after = await glRows()
    expect(after.length).toBe(before.length)
    expect(after.filter((row) => row.voucherType === 'layaway_payment')).toEqual(
      before.filter((row) => row.voucherType === 'layaway_payment'),
    )
    expect(await voucherRows('layaway_forfeit', LAYAWAY_ID)).toHaveLength(0)

    // The store credit of 3.000 is still given.
    expect(await customerBalance()).toBe('3.000')
    const credits = await db.select().from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.customerId, CUSTOMER_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].amount).toBe('3.000')
    expect(credits[0].referenceType).toBe('layaway')
    expect(credits[0].referenceId).toBe(LAYAWAY_ID)
  })

  it('refuses the forfeit when the income account is one of the advance accounts', async () => {
    await seedOpenLayaway()
    await pay('10.000')
    // The income account is the very account the receipts credited.
    await setSettings({ defaultIncomeAccountId: ACC_ADVANCE })
    const before = await glRows()

    const answer = await forfeit({ refundPercentage: 30 })
    expect(answer.status).toBe(400)
    expect((answer.body as { code?: string }).code).toBe('GL_ACCOUNT_INVALID')

    expect((await glRows()).length).toBe(before.length)
    expect(await customerBalance()).toBe('0.000')
    const [layaway] = await db.select().from(schema.layaways).where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('active')
  })

  it('refuses the forfeit when the income account is inactive or a group of accounts', async () => {
    await seedOpenLayaway()
    await pay('10.000')
    await db.insert(schema.chartOfAccounts).values([
      {
        id: ACC_INCOME_INACTIVE,
        tenantId: TENANT_ID,
        currency: CURRENCY,
        name: 'Sales Revenue (inactive)',
        accountNumber: '4101',
        rootType: 'income',
        accountType: 'income_account',
        isActive: false,
      },
      {
        id: ACC_INCOME_GROUP,
        tenantId: TENANT_ID,
        currency: CURRENCY,
        name: 'Sales Revenue (group)',
        accountNumber: '4102',
        rootType: 'income',
        accountType: 'income_account',
        isGroup: true,
      },
    ])
    const before = await glRows()

    await setSettings({ defaultIncomeAccountId: ACC_INCOME_INACTIVE })
    const inactive = await forfeit({ refundPercentage: 30 })
    expect(inactive.status).toBe(400)
    expect((inactive.body as { code?: string }).code).toBe('GL_ACCOUNT_INVALID')

    await setSettings({ defaultIncomeAccountId: ACC_INCOME_GROUP })
    const group = await forfeit({ refundPercentage: 30 })
    expect(group.status).toBe(400)
    expect((group.body as { code?: string }).code).toBe('GL_ACCOUNT_INVALID')

    expect((await glRows()).length).toBe(before.length)
    expect(await customerBalance()).toBe('0.000')
    const [layaway] = await db.select().from(schema.layaways).where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('active')
  })

  it('refuses the forfeit with zero changes when an advance account carries less than nothing', async () => {
    await seedOpenLayaway()
    await pay('10.000')                                   // A carries +10.000
    // Another account of the layaway: a receipt credited it and a reversal
    // debited it, so it carries LESS than nothing. The accounts that carry a
    // positive amount still add up to the money the customer paid: only the
    // negative account proves that the ledger and the receipts disagree.
    await insertAdvanceDebit(ACC_ADVANCE_B, '4.000')
    const before = await glRows()

    const answer = await forfeit({ refundPercentage: 30 })
    expect(answer.status).toBe(409)
    expect((answer.body as { code?: string }).code).toBe('LAYAWAY_ADVANCE_MISMATCH')

    // Nothing moved: the ledger, the money of the customer and the layaway.
    expect((await glRows()).length).toBe(before.length)
    expect(await customerBalance()).toBe('0.000')
    const credits = await db.select().from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.customerId, CUSTOMER_ID))
    expect(credits).toHaveLength(0)
    const [layaway] = await db.select().from(schema.layaways).where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('active')
  })

  it('refuses the forfeit when the income account is the account of the advance of today', async () => {
    await seedOpenLayaway()
    await pay('10.000')                                   // credited A
    // The account of the advance of today is a liability account that took no
    // part in the receipts of this layaway, and it is set as the income
    // account as well: the money of the layaway would land on the account of
    // the advances, and the ledger would show nothing.
    await setSettings({
      defaultAdvanceReceivedAccountId: ACC_ADVANCE_C,
      defaultIncomeAccountId: ACC_ADVANCE_C,
    })
    const before = await glRows()

    const answer = await forfeit({ refundPercentage: 30 })
    expect(answer.status).toBe(400)
    expect((answer.body as { code?: string }).code).toBe('GL_ACCOUNT_INVALID')

    // Nothing moved: the ledger, the money of the customer and the layaway.
    expect((await glRows()).length).toBe(before.length)
    expect(await customerBalance()).toBe('0.000')
    const credits = await db.select().from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.customerId, CUSTOMER_ID))
    expect(credits).toHaveLength(0)
    const [layaway] = await db.select().from(schema.layaways).where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('active')
  })

  it('refuses the forfeit when the income account is the account of the advance of today, even when it is an income account', async () => {
    await seedOpenLayaway()
    await pay('10.000')                                   // credited A
    // The account of the advance of today is an INCOME account here, so the
    // type of the account is right and only the rule of the advance refuses
    // it: the money of the customers would land on the income of the store.
    await setSettings({
      defaultAdvanceReceivedAccountId: ACC_INCOME_AS_ADVANCE,
      defaultIncomeAccountId: ACC_INCOME_AS_ADVANCE,
    })
    const before = await glRows()

    const answer = await forfeit({ refundPercentage: 30 })
    expect(answer.status).toBe(400)
    expect((answer.body as { code?: string }).code).toBe('GL_ACCOUNT_INVALID')

    expect((await glRows()).length).toBe(before.length)
    expect(await customerBalance()).toBe('0.000')
    const credits = await db.select().from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.customerId, CUSTOMER_ID))
    expect(credits).toHaveLength(0)
    const [layaway] = await db.select().from(schema.layaways).where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('active')
  })

  it('refuses the forfeit when the income account is not an income account', async () => {
    await seedOpenLayaway()
    await pay('10.000')
    // A liability account that took no part in the receipts: the money the
    // store keeps is revenue, and a liability account is the wrong side of
    // the ledger for it.
    await setSettings({ defaultIncomeAccountId: ACC_ADVANCE_B })
    const before = await glRows()

    const answer = await forfeit({ refundPercentage: 30 })
    expect(answer.status).toBe(400)
    expect((answer.body as { code?: string }).code).toBe('GL_ACCOUNT_INVALID')

    expect((await glRows()).length).toBe(before.length)
    expect(await customerBalance()).toBe('0.000')
    const credits = await db.select().from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.customerId, CUSTOMER_ID))
    expect(credits).toHaveLength(0)
    const [layaway] = await db.select().from(schema.layaways).where(eq(schema.layaways.id, LAYAWAY_ID))
    expect(layaway.status).toBe('active')
  })

  it('still posts and reverses a card sale on a group bank account (regression of R07 round 3, P1-a/b)', async () => {
    // The onboarding maps card, bank transfer and KNET to the bank GROUP
    // account (1120). The R07 check of the income account is scoped to the
    // voucher of the forfeiture: every other posting, and the reversal of an
    // old posting on that group, still goes through.
    await db.insert(schema.chartOfAccounts).values({
      id: ACC_BANK_GROUP,
      tenantId: TENANT_ID,
      currency: CURRENCY,
      name: 'Banks (group)',
      accountNumber: '1120',
      rootType: 'asset',
      accountType: 'bank',
      isGroup: true,
    }).onConflictDoNothing()
    const voucherId = '99999999-9999-4999-8999-99999999aa01'

    await db.transaction(async (tx) => {
      await createGLEntries(tx, {
        tenantId: TENANT_ID,
        postingDate: '2026-01-15',
        voucherType: 'sale',
        voucherId,
        fiscalYearId: FY_ID,
        currency: CURRENCY,
        entries: [
          { accountId: ACC_BANK_GROUP, debit: '5.000' },
          { accountId: ACC_INCOME, credit: '5.000' },
        ],
      })
    })
    expect((await voucherRows('sale', voucherId)).length).toBe(2)

    await db.transaction(async (tx) => {
      await reverseGLEntries(tx, TENANT_ID, 'sale', voucherId)
    })
    const rows = await glRows()
    expect(netCredit(rows.filter((r) => r.voucherId === voucherId), ACC_BANK_GROUP)).toBe(0)
    expect(netCredit(rows.filter((r) => r.voucherId === voucherId), ACC_INCOME)).toBe(0)
  })

  it('refuses a voucher whose income account is not an income account on the locked row', async () => {
    const before = await glRows()

    // The check the forfeit of a layaway declares for its income account: it
    // runs on the row the writer LOCKED, so an account that changed while the
    // route was reading it is refused at the instant of the write.
    await expect(db.transaction(async (tx) => {
      await createGLEntries(tx, {
        tenantId: TENANT_ID,
        postingDate: '2026-01-15',
        voucherType: 'layaway_forfeit',
        voucherId: LAYAWAY_ID,
        fiscalYearId: FY_ID,
        currency: CURRENCY,
        entries: [
          { accountId: ACC_CASH, debit: '1.000' },
          { accountId: ACC_ADVANCE, credit: '1.000' },
        ],
        accountChecks: [{
          accountId: ACC_ADVANCE,
          check: (row) => {
            if (!row || row.rootType !== 'income') {
              throw new GLAccountInvalidError('The Sales Revenue account is not an income account.')
            }
          },
        }],
      })
    })).rejects.toBeInstanceOf(GLAccountInvalidError)

    expect((await glRows()).length).toBe(before.length)
  })
})
