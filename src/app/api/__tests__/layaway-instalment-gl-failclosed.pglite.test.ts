/** @jest-environment node */

/**
 * R34: a layaway instalment whose ledger posting fails is NOT saved.
 *
 * The instalment route caught every failure of `postLayawayPaymentToGL`,
 * logged it and went on: the instalment and the new paid amount were saved
 * without the voucher of the advance, and the forfeiture of the layaway later
 * refused it with LAYAWAY_ADVANCE_MISMATCH. With automatic posting ON the
 * posting is mandatory: a failure rolls the whole instalment back and the
 * route answers a clear code. With posting OFF nothing changes.
 *
 * These tests are written first: they fail on the route of main.
 */


import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq, inArray } from 'drizzle-orm'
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
import { GL_POSTING_FAILED_MESSAGE } from '@/lib/accounting/layaway-posting'
import { GLAccountInvalidError } from '@/lib/accounting/gl'
import * as gl from '@/lib/accounting/gl'
import { POST as addLayawayPayment } from '@/app/api/layaways/[id]/payments/route'
import { POST as createLayaway } from '@/app/api/layaways/route'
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


async function seedOpenLayaway(): Promise<void> {
  await db.insert(schema.layaways).values({
    id: LAYAWAY_ID, tenantId: TENANT_ID, layawayNo: LAYAWAY_NO, customerId: CUSTOMER_ID,
    subtotal: '20.000', taxAmount: '0.000', total: '20.000', depositAmount: '0.000',
    paidAmount: '0.000', balanceDue: '20.000', status: 'active', createdBy: USER_ID,
  })
  await db.insert(schema.layawayItems).values({
    tenantId: TENANT_ID, layawayId: LAYAWAY_ID, itemId: ITEM_ID, itemName: 'Layaway Item',
    quantity: '1.000', unitPrice: '20.000', total: '20.000',
  })
}

async function pay(amount: string, paymentMethod: 'cash' | 'card' | 'knet' = 'cash'): Promise<RouteAnswer> {
  return readAnswer(
    await addLayawayPayment(
      postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/payments`, { amount, paymentMethod }),
      idParams(LAYAWAY_ID),
    ),
  )
}

async function setSettings(values: Partial<typeof schema.accountingSettings.$inferInsert>): Promise<void> {
  await db.update(schema.accountingSettings).set(values).where(eq(schema.accountingSettings.tenantId, TENANT_ID))
}

/**
 * Creates a layaway with a deposit: the deposit is posted to the ledger in
 * the same transaction as the create.
 */
async function createLayawayWithDeposit(depositAmount: string): Promise<RouteAnswer> {
  return readAnswer(
    await createLayaway(
      postRequest('http://localhost/api/layaways', {
        customerId: CUSTOMER_ID,
        items: [{ itemId: ITEM_ID, itemName: 'Layaway Item', quantity: 1, unitPrice: 20 }],
        depositAmount: Number(depositAmount),
        taxAmount: 0,
      }),
    ),
  )
}

/** Nothing of the create was kept: no layaway, no line, no receipt, no ledger row. */
async function expectNothingCreated(glBefore: number): Promise<void> {
  const contracts = await db.select().from(schema.layaways).where(eq(schema.layaways.tenantId, TENANT_ID))
  expect(contracts).toHaveLength(0)
  const lines = await db.select().from(schema.layawayItems).where(eq(schema.layawayItems.tenantId, TENANT_ID))
  expect(lines).toHaveLength(0)
  const receipts = await db.select().from(schema.layawayPayments).where(eq(schema.layawayPayments.tenantId, TENANT_ID))
  expect(receipts).toHaveLength(0)
  expect((await glRows()).length).toBe(glBefore)
}

/** Nothing of the instalment was kept: no receipt, no paid amount, no ledger row. */
async function expectNothingSaved(glBefore: number): Promise<void> {
  const receipts = await db
    .select()
    .from(schema.layawayPayments)
    .where(and(
      eq(schema.layawayPayments.tenantId, TENANT_ID),
      eq(schema.layawayPayments.layawayId, LAYAWAY_ID),
    ))
  expect(receipts).toHaveLength(0)
  const [layaway] = await db
    .select()
    .from(schema.layaways)
    .where(and(
      eq(schema.layaways.tenantId, TENANT_ID),
      eq(schema.layaways.id, LAYAWAY_ID),
    ))
  expect(layaway.paidAmount).toBe('0.000')
  expect(layaway.balanceDue).toBe('20.000')
  expect(layaway.status).toBe('active')
  expect((await glRows()).length).toBe(glBefore)
}

/** The stored balance of accounts, as the ledger keeps it. */
async function storedBalances(accountIds: string[]): Promise<Record<string, string>> {
  const rows = await db
    .select({ id: schema.chartOfAccounts.id, balance: schema.chartOfAccounts.balance })
    .from(schema.chartOfAccounts)
    .where(and(
      eq(schema.chartOfAccounts.tenantId, TENANT_ID),
      inArray(schema.chartOfAccounts.id, accountIds),
    ))
  return Object.fromEntries(rows.map((row) => [row.id, row.balance]))
}

/**
 * A trigger of the database that refuses the second leg of a voucher: the
 * writer of the ledger writes the first leg and moves the balance of its
 * account, and the insert of the second leg fails.
 *
 * The refusal happens AFTER a row was written, so the test proves that the
 * transaction of the route rolls the first leg back and leaves the balance of
 * the account as it was.
 */
async function installFailingGlTrigger(accountId: string): Promise<void> {
  await pglite.exec(`
    CREATE SEQUENCE IF NOT EXISTS r34_gl_insert_seq;
    CREATE OR REPLACE FUNCTION r34_fail_gl_insert() RETURNS trigger AS $body$
    BEGIN
      -- The counter of the sequence is NOT rolled back with the transaction,
      -- so it tells how many inserts the writer of the ledger really tried.
      PERFORM nextval('r34_gl_insert_seq');
      IF NEW.account_id = '${accountId}'::uuid THEN
        RAISE EXCEPTION 'simulated failure of the writer of the ledger';
      END IF;
      RETURN NEW;
    END;
    $body$ LANGUAGE plpgsql;
    CREATE TRIGGER r34_fail_gl_insert_trigger
      BEFORE INSERT ON gl_entries
      FOR EACH ROW EXECUTE FUNCTION r34_fail_gl_insert();
  `)
}

/** How many inserts of the ledger the writer really tried. */
async function glInsertAttempts(): Promise<number> {
  const result = await pglite.query<{ last_value: number }>('SELECT last_value FROM r34_gl_insert_seq')
  return Number(result.rows[0]?.last_value ?? 0)
}

/** Takes the trigger of the writer of the ledger away. */
async function removeFailingGlTrigger(): Promise<void> {
  await pglite.exec(`
    DROP TRIGGER IF EXISTS r34_fail_gl_insert_trigger ON gl_entries;
    DROP FUNCTION IF EXISTS r34_fail_gl_insert();
    DROP SEQUENCE IF EXISTS r34_gl_insert_seq;
  `)
}

describe('R34: an instalment whose posting fails is not saved (PGlite)', () => {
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

    // The cleanup of the fixtures touches the rows of THIS company only.
    await db.delete(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_ID))
    await db.delete(schema.activityLogs).where(eq(schema.activityLogs.tenantId, TENANT_ID))
    await db.delete(schema.documentCounters).where(eq(schema.documentCounters.tenantId, TENANT_ID))
    await db.delete(schema.customerCreditTransactions).where(eq(schema.customerCreditTransactions.tenantId, TENANT_ID))
    await db.delete(schema.layawayPayments).where(eq(schema.layawayPayments.tenantId, TENANT_ID))
    await db.delete(schema.layawayItems).where(eq(schema.layawayItems.tenantId, TENANT_ID))
    await db.delete(schema.layaways).where(eq(schema.layaways.tenantId, TENANT_ID))
    await db.delete(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))
    await db.delete(schema.saleItems).where(eq(schema.saleItems.tenantId, TENANT_ID))
    await db.delete(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
    // The mode of payment of KNET is written by the first KNET tender of the
    // company, so the cleanup takes it away before every test.
    await db.delete(schema.modesOfPayment).where(eq(schema.modesOfPayment.tenantId, TENANT_ID))
    await db
      .update(schema.customers)
      .set({ balance: '0.000' })
      .where(and(
        eq(schema.customers.tenantId, TENANT_ID),
        eq(schema.customers.id, CUSTOMER_ID),
      ))
    await setSettings({
      autoPostSales: true,
      defaultAdvanceReceivedAccountId: ACC_ADVANCE,
      defaultCashAccountId: ACC_CASH,
      defaultBankAccountId: ACC_BANK,
      currentFiscalYearId: FY_ID,
    })
    await db.update(schema.chartOfAccounts).set({ isActive: true }).where(eq(schema.chartOfAccounts.tenantId, TENANT_ID))
  })

  it('saves an instalment with its advance voucher when posting is on (guard)', async () => {
    await seedOpenLayaway()
    const answer = await pay('4.000')
    expect(answer.status).toBe(200)
    expect((await voucherRows('layaway_payment', LAYAWAY_ID)).length).toBe(2)
  })

  it('saves an instalment without any ledger row when posting is off (guard)', async () => {
    await seedOpenLayaway()
    await setSettings({ autoPostSales: false })
    const answer = await pay('4.000')
    expect(answer.status).toBe(200)
    expect(await glRows()).toHaveLength(0)
  })

  it('refuses the instalment and keeps nothing when the ledger refuses the posting (inactive cash account)', async () => {
    await seedOpenLayaway()
    await db
      .update(schema.chartOfAccounts)
      .set({ isActive: false })
      .where(and(
        eq(schema.chartOfAccounts.tenantId, TENANT_ID),
        eq(schema.chartOfAccounts.id, ACC_CASH),
      ))
    const before = (await glRows()).length

    const answer = await pay('4.000')
    expect(answer.status).toBe(409)
    expect((answer.body as { code?: string }).code).toBe('GL_POSTING_FAILED')
    await expectNothingSaved(before)
  })

  it('refuses the instalment and keeps nothing when the advance account is not configured while posting is on', async () => {
    await seedOpenLayaway()
    await setSettings({ defaultAdvanceReceivedAccountId: null })
    const before = (await glRows()).length

    const answer = await pay('4.000')
    expect(answer.status).toBe(400)
    expect((answer.body as { code?: string }).code).toBe('GL_ACCOUNTS_MISSING')
    await expectNothingSaved(before)
  })

  it('refuses the instalment and keeps nothing when no fiscal year is current while posting is on', async () => {
    await seedOpenLayaway()
    await setSettings({ currentFiscalYearId: null })
    const before = (await glRows()).length

    const answer = await pay('4.000')
    expect(answer.status).toBe(409)
    expect((answer.body as { code?: string }).code).toBe('GL_POSTING_FAILED')
    await expectNothingSaved(before)
    await setSettings({ currentFiscalYearId: FY_ID })
  })

  // The deposit of a new layaway is posted to the ledger in the same
  // transaction as the create: a refusal of the ledger rolls the whole create
  // back, so no layaway, no line, no receipt and no ledger row are kept.
  it('refuses the layaway with a deposit and keeps nothing when the ledger refuses the posting (inactive cash account)', async () => {
    await db
      .update(schema.chartOfAccounts)
      .set({ isActive: false })
      .where(and(
        eq(schema.chartOfAccounts.tenantId, TENANT_ID),
        eq(schema.chartOfAccounts.id, ACC_CASH),
      ))
    const before = (await glRows()).length

    const answer = await createLayawayWithDeposit('5.000')
    expect(answer.status).toBe(409)
    expect((answer.body as { code?: string }).code).toBe('GL_POSTING_FAILED')
    await expectNothingCreated(before)
  })

  it('refuses the layaway with a deposit and keeps nothing when the advance account is not configured while posting is on', async () => {
    await setSettings({ defaultAdvanceReceivedAccountId: null })
    const before = (await glRows()).length

    const answer = await createLayawayWithDeposit('5.000')
    expect(answer.status).toBe(400)
    expect((answer.body as { code?: string }).code).toBe('GL_ACCOUNTS_MISSING')
    await expectNothingCreated(before)
  })

  it('creates the layaway with a deposit and without any ledger row when posting is off (guard)', async () => {
    await setSettings({ autoPostSales: false })
    const before = (await glRows()).length

    const answer = await createLayawayWithDeposit('5.000')
    expect(answer.status).toBe(200)
    expect((await glRows()).length).toBe(before)

    const contracts = await db.select().from(schema.layaways).where(eq(schema.layaways.tenantId, TENANT_ID))
    expect(contracts).toHaveLength(1)
    expect(contracts[0].paidAmount).toBe('5.000')
    const receipts = await db.select().from(schema.layawayPayments).where(eq(schema.layawayPayments.tenantId, TENANT_ID))
    expect(receipts).toHaveLength(1)
    expect(receipts[0].amount).toBe('5.000')
  })

  // Station R36 (fix round 2, P5): the refusals of the ledger itself travel
  // out of the posting of the layaway as they are. A missing account of the
  // company and an account that cannot carry the voucher are SETTINGS of the
  // company, so the route answers them with their code (a 400) and never with
  // the GL_POSTING_FAILED of a state of the books (a 409).
  it('answers the refusal of the account of the ledger with GL_ACCOUNT_INVALID and keeps nothing', async () => {
    await seedOpenLayaway()
    const before = (await glRows()).length

    // The writer of the ledger refuses the voucher: the account of the money
    // of the KNET payment cannot carry it.
    const spy = jest.spyOn(gl, 'createGLEntries').mockRejectedValue(
      new GLAccountInvalidError(
        'The money of a KNET payment cannot be posted to "Cash": the money of a KNET amount is money of the bank.',
      ),
    )
    try {
      const answer = await pay('4.000', 'knet')
      expect(answer.status).toBe(400)
      expect((answer.body as { code?: string }).code).toBe('GL_ACCOUNT_INVALID')
      await expectNothingSaved(before)
    } finally {
      spy.mockRestore()
    }
  })
  // The money of a KNET tender is money of the bank, never money of the
  // drawer (station 3.4, decision D1).
  it('posts a KNET instalment to the bank account of the company and never to its cash account', async () => {
    await seedOpenLayaway()

    const answer = await pay('4.000', 'knet')
    expect(answer.status).toBe(200)

    const voucher = await voucherRows('layaway_payment', LAYAWAY_ID)
    expect(voucher).toHaveLength(2)
    expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, debit: '4.000' }))
    expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_ADVANCE, credit: '4.000' }))
    expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
  })

  it('refuses a KNET instalment and keeps nothing when the company has no bank account', async () => {
    await seedOpenLayaway()
    // The company has no mode of payment for KNET and no bank account: the
    // money of a KNET instalment may never land in the cash account, so the
    // voucher is refused (a missing account of the company, 400).
    await setSettings({ defaultBankAccountId: null })
    await db
      .delete(schema.modesOfPayment)
      .where(and(
        eq(schema.modesOfPayment.tenantId, TENANT_ID),
        eq(schema.modesOfPayment.methodKey, 'knet'),
      ))
    // Station R36 (P2-b): the bank account of the company is looked for in
    // the whole chart of accounts, so the company of this case really has NO
    // active bank account at all.
    await db
      .update(schema.chartOfAccounts)
      .set({ isActive: false })
      .where(and(
        eq(schema.chartOfAccounts.tenantId, TENANT_ID),
        eq(schema.chartOfAccounts.accountType, 'bank'),
      ))
    const before = (await glRows()).length
    const balancesBefore = await storedBalances([ACC_CASH, ACC_BANK])

    const answer = await pay('4.000', 'knet')
    expect(answer.status).toBe(400)
    expect((answer.body as { code?: string }).code).toBe('GL_ACCOUNTS_MISSING')
    await expectNothingSaved(before)
    expect(await storedBalances([ACC_CASH, ACC_BANK])).toEqual(balancesBefore)
  })

  it('answers a refusal of the ledger with the fixed sentence of the registry and never with the reason of the server', async () => {
    await seedOpenLayaway()
    await db
      .update(schema.chartOfAccounts)
      .set({ isActive: false })
      .where(and(
        eq(schema.chartOfAccounts.tenantId, TENANT_ID),
        eq(schema.chartOfAccounts.id, ACC_CASH),
      ))

    const answer = await pay('4.000')
    expect(answer.status).toBe(409)
    const body = answer.body as { error?: string; code?: string }
    expect(body.code).toBe('GL_POSTING_FAILED')
    expect(body.error).toBe(GL_POSTING_FAILED_MESSAGE)
    // The reason of the server (here: the name of the inactive account) never
    // reaches the caller.
    expect(body.error).not.toContain('Cash')
  })

  // The writer of the ledger can fail AFTER the first leg was written: the
  // transaction of the route has to roll that leg back as well, and the
  // balance of the account it moved has to stay as it was.
  it('refuses the instalment and rolls the first leg back when the writer of the ledger fails after it', async () => {
    await seedOpenLayaway()
    const before = (await glRows()).length
    const balancesBefore = await storedBalances([ACC_CASH, ACC_ADVANCE])

    await installFailingGlTrigger(ACC_ADVANCE)
    let attempts = 0
    const answer = await (async () => {
      try {
        const result = await pay('4.000')
        // The counter is read before the trigger is taken away.
        attempts = await glInsertAttempts()
        return result
      } finally {
        await removeFailingGlTrigger()
      }
    })()

    expect(answer.status).toBe(409)
    expect((answer.body as { code?: string }).code).toBe('GL_POSTING_FAILED')
    // The writer tried TWO inserts: the first leg was written, and the second
    // one failed. The counter of the sequence is not rolled back with the
    // transaction, so it still says it.
    expect(attempts).toBe(2)
    // Nothing of the instalment was kept: no receipt, no paid amount, no row
    // of the ledger.
    await expectNothingSaved(before)
    expect(await voucherRows('layaway_payment', LAYAWAY_ID)).toHaveLength(0)
    // The balance of both accounts is as it was before the voucher.
    expect(await storedBalances([ACC_CASH, ACC_ADVANCE])).toEqual(balancesBefore)
  })
})
