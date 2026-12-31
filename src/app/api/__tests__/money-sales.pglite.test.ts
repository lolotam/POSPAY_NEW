/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

/**
 * PR 5: a sale, its lines and its payments keep every fil (FR-001, FR-010..FR-015,
 * FR-017, FR-019, SC-002, SC-003).
 *
 * The amounts are the ones two decimals cannot hold: 0.005, 1.235 and 10.999 KWD.
 * Everything is read back from the database, because that is where a digit is lost or
 * a fil is invented.
 */

import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'


type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

const KWD_TENANT_ID = '11111111-1111-4111-8111-111111111111'
const SAR_TENANT_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '33333333-3333-4333-8333-333333333333'
const KWD_WAREHOUSE_ID = '44444444-4444-4444-8444-444444444444'
const SAR_WAREHOUSE_ID = '55555555-5555-4555-8555-555555555555'
const KWD_ITEM_IDS = [
  '66666666-6666-4666-8666-666666666666',
  '66666666-6666-4666-8666-666666666667',
  '66666666-6666-4666-8666-666666666668',
]
const SAR_ITEM_IDS = [
  '77777777-7777-4777-8777-777777777777',
  '77777777-7777-4777-8777-777777777778',
  '77777777-7777-4777-8777-777777777779',
]
const GIFT_CARD_ITEM_ID = '77777777-7777-4777-8777-777777777770'
const CUSTOMER_ID = '88888888-8888-4888-8888-888888888888'
const SAR_CUSTOMER_ID = '88888888-8888-4888-8888-888888888889'
const INITIAL_CREDIT = '15.000'

// Owner decision A of 2026-12-11: the register and the shift the cashier
// works in. The session of the suite resolves the same cashier for both
// tenants, so every tenant gets a shift of its own for that cashier.
const KWD_POS_PROFILE_ID = '84848484-8484-4484-8484-848484848484'
const SAR_POS_PROFILE_ID = '84848484-8484-4484-8484-848484848485'
const KWD_SHIFT_ID = '94949494-9494-4494-8494-949494949494'
const SAR_SHIFT_ID = '94949494-9494-4494-8494-949494949495'

/** The ledger of one tenant: a fiscal year, its accounts and the settings that post to them. */
interface LedgerFixture {
  tenantId: string
  currency: 'KWD' | 'SAR'
  settingsId: string
  fiscalYearId: string
  accounts: Record<'receivable' | 'income' | 'cash' | 'payable' | 'advance' | 'giftCard', string>
}

const KWD_LEDGER: LedgerFixture = {
  tenantId: KWD_TENANT_ID,
  currency: 'KWD',
  settingsId: '99999999-9999-4999-8999-999999999990',
  fiscalYearId: '99999999-9999-4999-8999-999999999991',
  accounts: {
    receivable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    income: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    cash: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
    payable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
    advance: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
    giftCard: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
  },
}

const SAR_LEDGER: LedgerFixture = {
  tenantId: SAR_TENANT_ID,
  currency: 'SAR',
  settingsId: '99999999-9999-4999-8999-999999999992',
  fiscalYearId: '99999999-9999-4999-8999-999999999993',
  accounts: {
    receivable: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
    income: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
    cash: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
    payable: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4',
    advance: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5',
    giftCard: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6',
  },
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
  const { setRequestScope, COMPANY_SCOPE } = jest.requireActual<
    typeof import('@/lib/branches/scope')
  >('@/lib/branches/scope')
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (session: object, cb: (tx: unknown) => Promise<unknown>) => {
      setRequestScope(session, COMPANY_SCOPE)
      return cb(getTestDb())
    }),
    withTenantTransaction: jest.fn(
      async (session: object, cb: (tx: unknown) => Promise<unknown>) => {
        setRequestScope(session, COMPANY_SCOPE)
        return getTestDb().transaction((tx) => cb(tx) as never)
      }
    ),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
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

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { subMoney, sumMoney } from '@/lib/money'
import { GET as getCreditHistory } from '@/app/api/customers/[id]/credit/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
import { POST as createSale } from '@/app/api/sales/route'
import { GET as getSalePayments, POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'

// Station 1.8: the branch of the company that the fixtures below use.
const KWD_BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const SAR_BRANCH_ID = 'b0000000-0000-4000-8000-000000000002'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

function buildSession(tenantId: string) {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId,
      tenantSlug: 'money-store',
      tenantName: 'Money Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

/**
 * Seeds the ledger of a tenant, so the route posts every sale and payment with the
 * real posting code. No mode of payment is seeded, so cash goes to the cash account.
 */
async function seedLedger(ledger: LedgerFixture) {
  await testDb.insert(schema.fiscalYears).values({
    id: ledger.fiscalYearId,
    tenantId: ledger.tenantId,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
    isClosed: false,
  })

  const { receivable, income, cash, payable, advance, giftCard } = ledger.accounts
  const accounts: Omit<typeof schema.chartOfAccounts.$inferInsert, 'tenantId'>[] = [
    { id: receivable, name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
    { id: income, name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
    { id: cash, name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
    { id: payable, name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
    { id: advance, name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
    { id: giftCard, name: 'Gift Card Liability', accountNumber: '2400', rootType: 'liability', accountType: 'current_liability' },
  ]
  await testDb
    .insert(schema.chartOfAccounts)
    .values(accounts.map((account) => ({ ...account, tenantId: ledger.tenantId, currency: ledger.currency })))

  await testDb.insert(schema.accountingSettings).values({
    id: ledger.settingsId,
    tenantId: ledger.tenantId,
    defaultReceivableAccountId: receivable,
    defaultIncomeAccountId: income,
    defaultCashAccountId: cash,
    defaultPayableAccountId: payable,
    defaultAdvanceReceivedAccountId: advance,
    defaultGiftCardLiabilityAccountId: giftCard,
    currentFiscalYearId: ledger.fiscalYearId,
    autoPostSales: true,
  })
}

/**
 * The open shift of the cashier (owner decision A of 2026-12-11): a sale that
 * takes cash needs an open shift of the cashier, and a later cash collection
 * needs one too (owner decision B).
 *
 * The helper opens the register of the branch and the shift the cashier works
 * in, with the cash the drawer holds when the shift opens.
 */
async function openShiftForCashier(input: {
  tenantId: string
  branchId: string
  warehouseId: string
  posProfileId: string
  shiftId: string
}) {
  await testDb.insert(schema.posProfiles).values({
    id: input.posProfileId,
    tenantId: input.tenantId,
    branchId: input.branchId,
    name: 'Main POS',
    warehouseId: input.warehouseId,
  })
  await testDb.insert(schema.posProfileUsers).values({
    tenantId: input.tenantId,
    posProfileId: input.posProfileId,
    userId: USER_ID,
  })
  await testDb.insert(schema.posOpeningEntries).values({
    id: input.shiftId,
    tenantId: input.tenantId,
    branchId: input.branchId,
    entryNumber: 'OPEN-000001',
    posProfileId: input.posProfileId,
    userId: USER_ID,
    warehouseId: input.warehouseId,
    status: 'open',
    openingTime: new Date(),
  })
  await testDb.insert(schema.posOpeningBalances).values({
    tenantId: input.tenantId,
    openingEntryId: input.shiftId,
    paymentMethod: 'cash',
    openingAmount: '100.000',
  })
}

/**
 * The ledger rows one voucher wrote, as "account debit/credit" with the stored text
 * of both columns. Sorted, so the order the rows come back in never decides the outcome.
 */
async function ledgerRowsOf(
  ledger: LedgerFixture,
  voucherType: 'sale' | 'payment' | 'gift_card_sale' | 'credit_payment',
  voucherId: string,
) {
  const accountNames = new Map(
    Object.entries(ledger.accounts).map(([name, id]) => [id, name] as const),
  )
  const rows = await testDb
    .select()
    .from(schema.glEntries)
    .where(
      and(
        eq(schema.glEntries.voucherType, voucherType),
        eq(schema.glEntries.voucherId, voucherId),
      ),
    )
  return rows.map((row) => `${accountNames.get(row.accountId)} ${row.debit}/${row.credit}`).sort()
}

function saleRequest(body: Record<string, unknown>, idempotencyKey?: string): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: JSON.stringify(body),
  })
}

function requestCustomerSale(total: number, payment: Record<string, unknown>, ledger = KWD_LEDGER) {
  const isKwd = ledger.currency === 'KWD'
  return createSale(saleRequest({
    customerId: isKwd ? CUSTOMER_ID : SAR_CUSTOMER_ID,
    warehouseId: isKwd ? KWD_WAREHOUSE_ID : SAR_WAREHOUSE_ID,
    cartItems: [{ itemId: isKwd ? KWD_ITEM_IDS[2] : SAR_ITEM_IDS[2], name: 'Sale item', quantity: 1, unitPrice: total }],
    subtotal: total,
    tax: 0,
    total,
    paymentMethod: 'cash',
    ...payment,
  }))
}

async function createCustomerSale(total: number, payment: Record<string, unknown>, ledger = KWD_LEDGER) {
  const response = await requestCustomerSale(total, payment, ledger)
  expect(response.status).toBe(200)
  return ((await response.json()) as { id: string }).id
}

function requestSalePayment(saleId: string, payment: Record<string, unknown>) {
  return addSalePayment(new NextRequest('http://localhost/api/sales/payments', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'cash', ...payment }),
  }), { params: Promise.resolve({ id: saleId }) })
}

async function payCustomerSale(saleId: string, payment: Record<string, unknown>) {
  const response = await requestSalePayment(saleId, payment)
  expect(response.status).toBe(200)
}

function requestSaleVoid(saleId: string) {
  return voidSale(new NextRequest('http://localhost/api/sales', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ voidReason: 'Test void' }),
  }), { params: Promise.resolve({ id: saleId }) })
}

async function voidCustomerSale(saleId: string) {
  const response = await requestSaleVoid(saleId)
  expect(response.status).toBe(200)
}

async function persistedSaleState() {
  return {
    sales: await testDb.select().from(schema.sales).orderBy(schema.sales.id),
    items: await testDb.select().from(schema.saleItems).orderBy(schema.saleItems.id),
    payments: await testDb.select().from(schema.payments).orderBy(schema.payments.id),
    customers: await testDb.select().from(schema.customers).orderBy(schema.customers.id),
    credits: await testDb.select().from(schema.customerCreditTransactions).orderBy(schema.customerCreditTransactions.id),
    gl: await testDb.select().from(schema.glEntries).orderBy(schema.glEntries.id),
    accounts: await testDb.select().from(schema.chartOfAccounts).orderBy(schema.chartOfAccounts.id),
    stock: await testDb.select().from(schema.warehouseStock).orderBy(schema.warehouseStock.id),
    movements: await testDb.select().from(schema.stockMovements).orderBy(schema.stockMovements.id),
  }
}

async function customerBalance(customerId = CUSTOMER_ID) {
  const [customer] = await testDb.select().from(schema.customers).where(eq(schema.customers.id, customerId))
  return customer.balance
}

async function expectVoucherReversed(voucherType: Parameters<typeof ledgerRowsOf>[1], voucherId: string) {
  const rows = await testDb.select().from(schema.glEntries)
    .where(and(eq(schema.glEntries.voucherType, voucherType), eq(schema.glEntries.voucherId, voucherId)))
  expect(rows.filter((row) => row.remarks?.startsWith('Reversal:')).length).toBeGreaterThan(0)
  for (const accountId of new Set(rows.map((row) => row.accountId))) {
    const accountRows = rows.filter((row) => row.accountId === accountId)
    expect(sumMoney(accountRows.map((row) => subMoney(row.debit, row.credit, 'KWD')), 'KWD')).toBe('0.000')
  }
}

/** The three lines of the worked example: 0.005, 1.235 and 10.999. */
const FIL_LINE_PRICES = [0.005, 1.235, 10.999]

function filCart(itemIds: string[]) {
  return FIL_LINE_PRICES.map((unitPrice, index) => ({
    itemId: itemIds[index],
    name: `Line ${index + 1}`,
    quantity: 1,
    unitPrice,
  }))
}

function postFilSale(overrides: Record<string, unknown> = {}, idempotencyKey?: string) {
  return createSale(saleRequest({
    warehouseId: KWD_WAREHOUSE_ID,
    cartItems: filCart(KWD_ITEM_IDS),
    paymentMethod: 'cash',
    subtotal: 12.239,
    tax: 0,
    total: 12.239,
    amountPaid: 12.239,
    ...overrides,
  }, idempotencyKey))
}

async function expectNoSaleWrites() {
  expect(await testDb.select().from(schema.sales)).toHaveLength(0)
  expect(await testDb.select().from(schema.saleItems)).toHaveLength(0)
  expect(await testDb.select().from(schema.payments)).toHaveLength(0)
  expect(await testDb.select().from(schema.glEntries)).toHaveLength(0)
}

async function seedLoyalty(
  conversionFactor = '0.3333',
  redeemRate = '1.50',
  collectionFactor = '0',
  earnRate = '1',
) {
  await testDb.insert(schema.loyaltyPrograms).values({
    tenantId: KWD_TENANT_ID,
    name: 'Fil rewards',
    minRedemptionPoints: 0,
    conversionFactor,
    collectionFactor,
    status: 'active',
  })
  await testDb.insert(schema.loyaltyTiers).values({
    tenantId: KWD_TENANT_ID,
    name: 'Silver',
    tier: 'silver',
    earnRate,
    redeemRate,
  })
  await testDb.update(schema.customers).set({ loyaltyPoints: 100, loyaltyTier: 'silver' })
    .where(eq(schema.customers.id, CUSTOMER_ID))
}

describe('a sale of amounts two decimals cannot hold (PGlite)', () => {
  beforeAll(async () => {
    pglite = createReplayPglite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined
        )

        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.tenants).values([
      {
        id: KWD_TENANT_ID,
        name: 'Money Store KWD',
        slug: 'money-store-kwd',
        email: 'money-kwd@example.com',
        currency: 'KWD',
      },
      {
        id: SAR_TENANT_ID,
        name: 'Money Store SAR',
        slug: 'money-store-sar',
        email: 'money-sar@example.com',
        currency: 'SAR',
      },
    ])
    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await testDb.insert(schema.activities).values({
      id: KWD_BRANCH_ID,
      tenantId: KWD_TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: KWD_BRANCH_ID,
      tenantId: KWD_TENANT_ID,
      activityId: KWD_BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await testDb.insert(schema.activities).values({
      id: SAR_BRANCH_ID,
      tenantId: SAR_TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: SAR_BRANCH_ID,
      tenantId: SAR_TENANT_ID,
      activityId: SAR_BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    await testDb.insert(schema.users).values({
      id: USER_ID,
      tenantId: KWD_TENANT_ID,
      email: 'cashier@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Cashier',
      role: 'owner',
    })

    await testDb.insert(schema.warehouses).values([
      {
        id: KWD_WAREHOUSE_ID,
        tenantId: KWD_TENANT_ID,
        branchId: KWD_BRANCH_ID,
        name: 'Main KWD',
        code: 'MAIN-KWD',
        isDefault: true,
      },
      {
        id: SAR_WAREHOUSE_ID,
        tenantId: SAR_TENANT_ID,
        branchId: SAR_BRANCH_ID,
        name: 'Main SAR',
        code: 'MAIN-SAR',
        isDefault: true,
      },
    ])

    await testDb.insert(schema.items).values([
      {
        id: GIFT_CARD_ITEM_ID,
        tenantId: KWD_TENANT_ID,
        name: 'Gift card',
        sku: 'GIFT',
        sellingPrice: '10.999',
        isGiftCard: true,
        trackStock: false,
      },
      ...KWD_ITEM_IDS.map((id, index) => ({
        id,
        tenantId: KWD_TENANT_ID,
        name: `KWD Item ${index + 1}`,
        sku: `KWD-${index + 1}`,
        sellingPrice: FIL_LINE_PRICES[index].toFixed(3),
        costPrice: '0.001',
        trackStock: false,
        trackSerialNumbers: false,
      })),
      ...SAR_ITEM_IDS.map((id, index) => ({
        id,
        tenantId: SAR_TENANT_ID,
        name: `SAR Item ${index + 1}`,
        sku: `SAR-${index + 1}`,
        sellingPrice: FIL_LINE_PRICES[index].toFixed(3),
        costPrice: '0.001',
        trackStock: false,
        trackSerialNumbers: false,
      })),
    ])

    await testDb.insert(schema.customers).values([
      { id: CUSTOMER_ID, tenantId: KWD_TENANT_ID, name: 'KWD Credit Customer', balance: '5.000' },
      { id: SAR_CUSTOMER_ID, tenantId: SAR_TENANT_ID, name: 'SAR Credit Customer', balance: INITIAL_CREDIT },
    ])

    await seedLedger(KWD_LEDGER)
    await seedLedger(SAR_LEDGER)

    // The cashier works in an open shift of every tenant: a sale that takes
    // cash needs one, and so does a later cash collection (owner decisions A
    // and B of 2026-12-11).
    await openShiftForCashier({
      tenantId: KWD_TENANT_ID,
      branchId: KWD_BRANCH_ID,
      warehouseId: KWD_WAREHOUSE_ID,
      posProfileId: KWD_POS_PROFILE_ID,
      shiftId: KWD_SHIFT_ID,
    })
    await openShiftForCashier({
      tenantId: SAR_TENANT_ID,
      branchId: SAR_BRANCH_ID,
      warehouseId: SAR_WAREHOUSE_ID,
      posProfileId: SAR_POS_PROFILE_ID,
      shiftId: SAR_SHIFT_ID,
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession(KWD_TENANT_ID))
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)

    await testDb.delete(schema.stockMovements)
    await testDb.delete(schema.warehouseStock)
    await testDb.update(schema.items).set({ trackStock: false })
    for (const ledger of [KWD_LEDGER, SAR_LEDGER]) {
      await testDb.update(schema.accountingSettings)
        .set({ autoPostSales: true, defaultAdvanceReceivedAccountId: ledger.accounts.advance })
        .where(eq(schema.accountingSettings.id, ledger.settingsId))
    }
    await testDb.update(schema.customers).set({ balance: INITIAL_CREDIT }).where(eq(schema.customers.id, SAR_CUSTOMER_ID))
    await testDb.delete(schema.glEntries)
    await testDb.update(schema.chartOfAccounts).set({ balance: '0.000' })
    await testDb.delete(schema.refunds)
    await testDb.delete(schema.customerCreditTransactions)
    await testDb.delete(schema.payments)
    await testDb.delete(schema.saleItems)
    await testDb.delete(schema.giftCards)
    await testDb.delete(schema.loyaltyTransactions)
    await testDb.delete(schema.sales)
    await testDb.delete(schema.loyaltyTiers)
    await testDb.delete(schema.loyaltyPrograms)
    await testDb.update(schema.accountingSettings).set({ defaultTaxTemplateId: null })
    await testDb.delete(schema.taxTemplateItems)
    await testDb.delete(schema.taxTemplates)
    await testDb
      .update(schema.customers)
      .set({ balance: '5.000', loyaltyPoints: 0, loyaltyTier: 'bronze', taxExempt: false })
      .where(eq(schema.customers.id, CUSTOMER_ID))
  })

  it('refuses a client total of 12.240 for KWD lines summing to 12.239 and writes nothing (F1)', async () => {
    const response = await postFilSale({ subtotal: 12.24, total: 12.24, amountPaid: 12.24 })
    expect(response.status).toBe(400)
    const refusalBody = await response.json()
    expect(refusalBody.error).toBe('Cart total mismatch. Please refresh and try again.')
    expect(refusalBody.code).toBe('SALE_TOTAL_MISMATCH')
    await expectNoSaleWrites()
  })

  it('stores and posts every fil when the KWD total equals its lines (F1)', async () => {
    const response = await postFilSale()

    expect(response.status).toBe(200)

    const [storedSale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.tenantId, KWD_TENANT_ID))

    expect(storedSale.subtotal).toBe('12.239')
    expect(storedSale.total).toBe('12.239')
    expect(storedSale.discountAmount).toBe('0.000')
    expect(storedSale.taxAmount).toBe('0.000')
    expect(storedSale.paidAmount).toBe('12.239')
    expect(storedSale.status).toBe('completed')

    const storedLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, storedSale.id))
      .orderBy(schema.saleItems.itemId)

    // The item ids are in the order of the cart, so the lines come back in that order.
    expect(storedLines.map((line) => line.total)).toEqual(['0.005', '1.235', '10.999'])
    expect(storedLines.map((line) => line.unitPrice)).toEqual(['0.005', '1.235', '10.999'])

    // The real posting code writes the server total to the ledger to the fil: the
    // receivable is raised and settled by the cash that was paid.
    expect(await ledgerRowsOf(KWD_LEDGER, 'sale', storedSale.id)).toEqual([
      'cash 12.239/0.000',
      'income 0.000/12.239',
      'receivable 0.000/12.239',
      'receivable 12.239/0.000',
    ])
  })

  it.each([
    { scenario: 'document discount and exclusive tax', mixed: false, tax: '0.550', total: '11.550', revenue: '11.000' },
    { scenario: 'mixed inclusive and exclusive taxes', mixed: true, tax: '0.755', total: '11.539', revenue: '10.784' },
  ])('computes the total with $scenario (F1)', async ({ mixed, tax, total, revenue }) => {
    const [template] = await testDb.insert(schema.taxTemplates).values({ tenantId: KWD_TENANT_ID, name: 'Default VAT' }).returning()
    const component = { tenantId: KWD_TENANT_ID, taxTemplateId: template.id, accountId: KWD_LEDGER.accounts.payable }
    await testDb.insert(schema.taxTemplateItems).values([
      { ...component, taxName: 'Exclusive', rate: '5', includedInPrice: false },
      ...(mixed ? [{ ...component, taxName: 'Inclusive', rate: '2', includedInPrice: true }] : []),
    ])
    await testDb.update(schema.accountingSettings).set({ defaultTaxTemplateId: template.id })
      .where(eq(schema.accountingSettings.id, KWD_LEDGER.settingsId))

    const response = await postFilSale({ discount: 1.239, tax, total, amountPaid: total })
    expect(response.status).toBe(200)
    const [sale] = await testDb.select().from(schema.sales)
    expect(sale.subtotal).toBe('12.239')
    expect(sale.discountAmount).toBe('1.239')
    expect(sale.taxAmount).toBe(tax)
    expect(sale.total).toBe(total)
    expect(sale.taxBreakdown).toEqual([
      ...(mixed ? [{ taxName: 'Inclusive', rate: 2, amount: '0.216', includedInPrice: true, accountId: KWD_LEDGER.accounts.payable }] : []),
      { taxName: 'Exclusive', rate: 5, amount: mixed ? '0.539' : '0.55', includedInPrice: false, accountId: KWD_LEDGER.accounts.payable },
    ])
    expect(await ledgerRowsOf(KWD_LEDGER, 'sale', sale.id)).toEqual([
      `cash ${total}/0.000`,
      `income 0.000/${revenue}`,
      `payable 0.000/${tax}`,
      `receivable 0.000/${total}`,
      `receivable ${total}/0.000`,
    ])
  })

  it.each([
    { scenario: 'tier redemption rate', factor: '0.3333', rate: '1.50', points: 3, total: '10.740', tier: 'silver' as const, active: true },
    { scenario: 'flooring a final product below one fil', factor: '0.0001', rate: '1.00', points: 5, total: '12.239', tier: 'silver' as const, active: true },
    { scenario: 'missing tier defaults to one', factor: '0.1000', rate: '2.00', points: 3, total: '11.939', tier: 'bronze' as const, active: true },
    { scenario: 'inactive tier defaults to one', factor: '0.1000', rate: '2.00', points: 3, total: '11.939', tier: 'silver' as const, active: false },
  ])('computes loyalty with $scenario (F1)', async ({ factor, rate, points, total, tier, active }) => {
    await seedLoyalty(factor, rate)
    await testDb.update(schema.customers).set({ loyaltyTier: tier }).where(eq(schema.customers.id, CUSTOMER_ID))
    await testDb.update(schema.loyaltyTiers).set({ isActive: active })
    const response = await postFilSale({ customerId: CUSTOMER_ID, customerName: 'Sent name', loyaltyPointsRedeemed: points, total, amountPaid: total })
    expect(response.status).toBe(200)
    const [sale] = await testDb.select().from(schema.sales)
    expect(sale.subtotal).toBe('12.239')
    expect(sale.discountAmount).toBe('0.000')
    expect(sale.taxAmount).toBe('0.000')
    expect(sale.total).toBe(total)
    expect(sale.paidAmount).toBe(total)
    expect(sale.status).toBe('completed')
    const [customer] = await testDb.select().from(schema.customers).where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.loyaltyPoints).toBe(100 - points)
    expect(await ledgerRowsOf(KWD_LEDGER, 'sale', sale.id)).toEqual(total === '0.000' ? [] : [
      `cash ${total}/0.000`,
      `income 0.000/${total}`,
      `receivable 0.000/${total}`,
      `receivable ${total}/0.000`,
    ])
  })

  it('refuses a redemption above the pre-tip payable and writes nothing (F1)', async () => {
    await seedLoyalty('1.0000', '2.00')
    const response = await postFilSale({
      customerId: CUSTOMER_ID, loyaltyPointsRedeemed: 10, total: '0.000', amountPaid: '0.000',
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'LOYALTY_OVER_PRE_TIP_CAP' })
    await expectNoSaleWrites()
  })

  it('earns loyalty points from the server total when collectionFactor > 0 (F1)', async () => {
    await seedLoyalty('0.3333', '1.50', '1', '2')
    const response = await postFilSale({
      customerId: CUSTOMER_ID,
      loyaltyPointsRedeemed: 3,
      total: 10.740,
      amountPaid: 10.740,
    })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { id: string; total: string }
    expect(body.total).toBe('10.740')

    const [payment] = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, body.id))
    expect(payment.amount).toBe('10.740')

    // 10.740 * collectionFactor (1) * earnRate (2) = 21.480 -> floor = 21 earned; 100 - 3 + 21 = 118
    const [customer] = await testDb.select().from(schema.customers).where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.loyaltyPoints).toBe(118)

    const loyaltyTxns = await testDb
      .select()
      .from(schema.loyaltyTransactions)
      .where(eq(schema.loyaltyTransactions.saleId, body.id))
    expect(loyaltyTxns.map((t) => `${t.type}:${t.points}`).sort()).toEqual(['earn:21', 'redeem:-3'])
  })

  it('earns loyalty points on a cash sale without redemption and reverses them on a linked return (F6, F7)', async () => {
    await seedLoyalty('0.3333', '1.50', '1', '2')

    const saleResponse = await postFilSale({ customerId: CUSTOMER_ID })
    expect(saleResponse.status).toBe(200)
    const saleBody = (await saleResponse.json()) as { id: string }

    // 12.239 * collectionFactor (1) * earnRate (2) = 24.478 -> floor = 24 earned; 100 + 24 = 124
    const [afterEarnCustomer] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(afterEarnCustomer.loyaltyPoints).toBe(124)

    const earnTxns = await testDb
      .select()
      .from(schema.loyaltyTransactions)
      .where(eq(schema.loyaltyTransactions.saleId, saleBody.id))
    expect(earnTxns.map((t) => `${t.type}:${t.points}`)).toEqual(['earn:24'])

    const returnResponse = await postFilSale({
      customerId: CUSTOMER_ID,
      cartItems: FIL_LINE_PRICES.map((unitPrice, index) => ({
        itemId: KWD_ITEM_IDS[index],
        name: `Line ${index + 1}`,
        quantity: -1,
        unitPrice,
        total: -unitPrice,
      })),
      subtotal: -12.239,
      total: -12.239,
      amountPaid: 0,
      isReturn: true,
      returnAgainst: saleBody.id,
      refundAmount: 12.239,
      refundMethod: 'cash',
    }, randomUUID())
    expect(returnResponse.status).toBe(200)
    const returnBody = (await returnResponse.json()) as { id: string; isReturn: boolean; returnAgainst: string }
    expect(returnBody.isReturn).toBe(true)
    expect(returnBody.returnAgainst).toBe(saleBody.id)

    const [afterReturnCustomer] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(afterReturnCustomer.loyaltyPoints).toBe(100)

    const reversalTxns = await testDb
      .select()
      .from(schema.loyaltyTransactions)
      .where(eq(schema.loyaltyTransactions.saleId, returnBody.id))
    expect(reversalTxns.map((t) => `${t.type}:${t.points}`)).toEqual(['reversal:-24'])
  })

  it('refuses a negative header tax breakdown amount even when total is consistent and writes nothing (F1)', async () => {
    const response = await postFilSale({
      tax: 0,
      taxBreakdown: [
        { taxName: 'Exclusive', rate: 5, amount: -0.5, includedInPrice: false, accountId: KWD_LEDGER.accounts.payable },
        { taxName: 'Inclusive', rate: 5, amount: 0.5, includedInPrice: true, accountId: KWD_LEDGER.accounts.payable },
      ],
      total: 11.739,
      amountPaid: 11.739,
    })
    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('Tax breakdown amounts cannot be negative')
    await expectNoSaleWrites()
  })

  it('refuses a negative per-line tax breakdown amount even when total is consistent and writes nothing (F1)', async () => {
    const response = await postFilSale({
      cartItems: [
        {
          itemId: KWD_ITEM_IDS[0],
          name: 'Line 1',
          quantity: 1,
          unitPrice: 12.239,
          taxBreakdown: [
            { taxName: 'Exclusive', rate: 5, amount: -0.5, includedInPrice: false, accountId: KWD_LEDGER.accounts.payable },
          ],
        },
      ],
      tax: 0,
      subtotal: 12.239,
      total: 12.239,
      amountPaid: 12.239,
    })
    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('Tax breakdown amounts cannot be negative')
    await expectNoSaleWrites()
  })

  it('refuses non-zero tax with a tax-exempt customer and no breakdown (F1)', async () => {
    await testDb.update(schema.customers).set({ taxExempt: true }).where(eq(schema.customers.id, CUSTOMER_ID))
    const response = await postFilSale({ customerId: CUSTOMER_ID, tax: 50 })
    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.error).toBe('Tax calculation mismatch. Please refresh and try again.')
    expect(body.code).toBe('TAX_TOTAL_MISMATCH')
    await expectNoSaleWrites()
  })

  it.each([
    { scenario: 'a tip with 4 decimals', overrides: { tipAmount: 0.0001 } },
    { scenario: 'a tip with more than 6 decimals', overrides: { tipAmount: 0.0000001 } },
    { scenario: 'a discount with 4 decimals', overrides: { discount: 0.0001 } },
    {
      scenario: 'a line discount with 4 decimals',
      overrides: {
        cartItems: [
          { itemId: KWD_ITEM_IDS[0], name: 'Line 1', quantity: 1, unitPrice: 12.239, discount: 0.0001 },
        ],
      },
    },
    {
      scenario: 'a header breakdown amount with 4 decimals',
      overrides: {
        tax: 0.001,
        taxBreakdown: [
          { taxName: 'VAT', rate: 5, amount: 0.0001, includedInPrice: false, accountId: KWD_LEDGER.accounts.payable },
        ],
      },
    },
    {
      scenario: 'a line breakdown amount with 4 decimals',
      overrides: {
        cartItems: [
          {
            itemId: KWD_ITEM_IDS[0],
            name: 'Line 1',
            quantity: 1,
            unitPrice: 12.239,
            taxBreakdown: [
              { taxName: 'VAT', rate: 5, amount: 0.0001, includedInPrice: false, accountId: KWD_LEDGER.accounts.payable },
            ],
          },
        ],
      },
    },
  ])('refuses $scenario in KWD and writes nothing (F1)', async ({ overrides }) => {
    const response = await postFilSale(overrides)
    expect(response.status).toBe(400)
    expect((await response.json()).error).toContain('KWD')
    await expectNoSaleWrites()
  })

  it('refuses a sale line with no itemId and writes nothing (F1)', async () => {
    const response = await postFilSale({
      cartItems: [{ name: 'Missing item', quantity: 1, unitPrice: 12.239 }],
    })
    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('Invalid items in cart')
    await expectNoSaleWrites()
  })

  it('accepts a cart with two lines of the same item (F1)', async () => {
    const response = await postFilSale({
      cartItems: [
        { itemId: KWD_ITEM_IDS[0], name: 'Line 1a', quantity: 1, unitPrice: 0.005 },
        { itemId: KWD_ITEM_IDS[0], name: 'Line 1b', quantity: 2, unitPrice: 1.235 },
      ],
      subtotal: 2.475,
      total: 2.475,
      amountPaid: 2.475,
    })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { id: string; total: string }
    expect(body.total).toBe('2.475')

    const lines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, body.id))
      .orderBy(schema.saleItems.total)
    expect(lines.map((line) => line.total)).toEqual(['0.005', '2.470'])
  })

  it('ignores forged line taxes for duplicate items and refunds the authoritative tax of the second line (F1)', async () => {
    const [template] = await testDb.insert(schema.taxTemplates).values({ tenantId: KWD_TENANT_ID, name: 'Default 10%' }).returning()
    await testDb.insert(schema.taxTemplateItems).values({
      tenantId: KWD_TENANT_ID, taxTemplateId: template.id, taxName: 'VAT', rate: '10',
      includedInPrice: false, accountId: KWD_LEDGER.accounts.payable,
    })
    await testDb.update(schema.accountingSettings).set({ defaultTaxTemplateId: template.id })
      .where(eq(schema.accountingSettings.id, KWD_LEDGER.settingsId))
    const firstTax = [{ taxName: 'VAT 5%', rate: 5, amount: 0.05, includedInPrice: false, accountId: KWD_LEDGER.accounts.payable }]
    const secondTax = [{ taxName: 'VAT 10%', rate: 10, amount: 0.2, includedInPrice: false, accountId: KWD_LEDGER.accounts.payable }]
    const saleResponse = await postFilSale({
      customerId: CUSTOMER_ID,
      cartItems: [
        { itemId: KWD_ITEM_IDS[0], name: 'Line 1a', quantity: 1, unitPrice: 1, taxRate: 5, taxAmount: 0.05, taxBreakdown: firstTax },
        { itemId: KWD_ITEM_IDS[0], name: 'Line 1b', quantity: 1, unitPrice: 2, taxRate: 10, taxAmount: 0.2, taxBreakdown: secondTax },
      ],
      subtotal: 3,
      tax: 0.25,
      taxBreakdown: [...firstTax, ...secondTax],
      total: 3.3,
      amountPaid: 3.3,
    })
    expect(saleResponse.status).toBe(200)
    const sale = (await saleResponse.json()) as { id: string }

    const storedLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, sale.id))
      .orderBy(schema.saleItems.unitPrice)
    expect(storedLines.map((line) => line.taxAmount)).toEqual(['0.100', '0.200'])
    expect(storedLines.map((line) => line.taxRate)).toEqual(['10.00', '10.00'])

    const returnResponse = await postFilSale({
      customerId: CUSTOMER_ID,
      cartItems: [
        { itemId: KWD_ITEM_IDS[0], name: 'Line 1b', quantity: -1, unitPrice: 2 },
      ],
      subtotal: 2,
      tax: 0,
      total: 2,
      amountPaid: 0,
      isReturn: true,
      returnAgainst: sale.id,
      refundMethod: 'cash',
    }, randomUUID())
    expect(returnResponse.status).toBe(200)
    const returnBody = (await returnResponse.json()) as { id: string }

    const [returnSale] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, returnBody.id))
    expect(returnSale.taxAmount).toBe('0.200')
    expect(returnSale.total).toBe('2.200')

    const returnLines = await testDb.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, returnBody.id))
    expect(returnLines).toHaveLength(1)
    expect(returnLines[0].taxAmount).toBe('0.200')
  })

  it('stores server-recalculated per-line taxes by index for duplicate itemId lines and refunds the second line tax on return (F1)', async () => {
    const [template] = await testDb.insert(schema.taxTemplates).values({ tenantId: KWD_TENANT_ID, name: 'Default 10%' }).returning()
    await testDb.insert(schema.taxTemplateItems).values({
      tenantId: KWD_TENANT_ID, taxTemplateId: template.id, taxName: 'VAT', rate: '10',
      includedInPrice: false, accountId: KWD_LEDGER.accounts.payable,
    })
    await testDb.update(schema.accountingSettings).set({ defaultTaxTemplateId: template.id })
      .where(eq(schema.accountingSettings.id, KWD_LEDGER.settingsId))

    const saleResponse = await postFilSale({
      customerId: CUSTOMER_ID,
      cartItems: [
        { itemId: KWD_ITEM_IDS[0], name: 'Line 1a', quantity: 1, unitPrice: 1 },
        { itemId: KWD_ITEM_IDS[0], name: 'Line 1b', quantity: 1, unitPrice: 2 },
      ],
      subtotal: 3,
      tax: 0.3,
      total: 3.3,
      amountPaid: 3.3,
    })
    expect(saleResponse.status).toBe(200)
    const sale = (await saleResponse.json()) as { id: string }

    const storedLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, sale.id))
      .orderBy(schema.saleItems.unitPrice)
    expect(storedLines.map((line) => line.taxAmount)).toEqual(['0.100', '0.200'])

    const returnResponse = await postFilSale({
      customerId: CUSTOMER_ID,
      cartItems: [
        { itemId: KWD_ITEM_IDS[0], name: 'Line 1b', quantity: -1, unitPrice: 2 },
      ],
      subtotal: 2,
      tax: 0,
      total: 2,
      amountPaid: 0,
      isReturn: true,
      returnAgainst: sale.id,
      refundMethod: 'cash',
    }, randomUUID())
    expect(returnResponse.status).toBe(200)
    const returnBody = (await returnResponse.json()) as { id: string }

    const [returnSale] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, returnBody.id))
    expect(returnSale.taxAmount).toBe('0.200')
    expect(returnSale.total).toBe('2.200')
  })

  it('includes a tip in the stored total and GL (F1)', async () => {
    const response = await postFilSale({ tipAmount: 0.001, total: 12.24, amountPaid: 12.24 })
    expect(response.status).toBe(200)
    const [sale] = await testDb.select().from(schema.sales)
    expect(sale.subtotal).toBe('12.239')
    expect(sale.discountAmount).toBe('0.000')
    expect(sale.taxAmount).toBe('0.000')
    expect(sale.total).toBe('12.240')
    expect(await ledgerRowsOf(KWD_LEDGER, 'sale', sale.id)).toEqual([
      'cash 12.240/0.000',
      'income 0.000/12.240',
      'receivable 0.000/12.240',
      'receivable 12.240/0.000',
    ])
  })

  it.each([false, true])('uses the default exclusive tax template with taxExempt=%s and no breakdown (F1)', async (taxExempt) => {
    const [template] = await testDb.insert(schema.taxTemplates).values({ tenantId: KWD_TENANT_ID, name: 'Default sales tax' }).returning()
    await testDb.insert(schema.taxTemplateItems).values({
      tenantId: KWD_TENANT_ID, taxTemplateId: template.id, taxName: 'VAT', rate: '10',
      includedInPrice: false, accountId: KWD_LEDGER.accounts.payable,
    })
    await testDb.update(schema.accountingSettings).set({ defaultTaxTemplateId: template.id })
      .where(eq(schema.accountingSettings.id, KWD_LEDGER.settingsId))
    await testDb.update(schema.customers).set({ taxExempt }).where(eq(schema.customers.id, CUSTOMER_ID))
    const tax = taxExempt ? '0.000' : '1.225'
    const total = taxExempt ? '12.239' : '13.464'
    // An empty client breakdown must use the recalculated breakdown too.
    const response = await postFilSale({ customerId: CUSTOMER_ID, customerName: 'Sent name', tax, total, amountPaid: total, ...(taxExempt ? {} : { taxBreakdown: [] }) })
    expect(response.status).toBe(200)
    const [sale] = await testDb.select().from(schema.sales)
    expect(sale.subtotal).toBe('12.239')
    expect(sale.discountAmount).toBe('0.000')
    expect(sale.taxAmount).toBe(tax)
    expect(sale.total).toBe(total)
    expect(sale.taxBreakdown).toEqual(taxExempt ? null : [{
      taxName: 'VAT', rate: 10, amount: '1.225', includedInPrice: false, accountId: KWD_LEDGER.accounts.payable,
    }])
    const lines = await testDb.select().from(schema.saleItems).orderBy(schema.saleItems.itemId)
    expect(lines.map(line => line.taxAmount)).toEqual(taxExempt ? ['0.000', '0.000', '0.000'] : ['0.001', '0.124', '1.100'])
    expect(await ledgerRowsOf(KWD_LEDGER, 'sale', sale.id)).toEqual([
      `cash ${total}/0.000`,
      'income 0.000/12.239',
      ...(taxExempt ? [] : ['payable 0.000/1.225']),
      `receivable 0.000/${total}`,
      `receivable ${total}/0.000`,
    ])
  })

  it.each([
    { scenario: 'total one fil high', overrides: { total: 12.24 } },
    { scenario: 'total one fil low', overrides: { total: 12.238 } },
    { scenario: 'subtotal one fil high', overrides: { subtotal: 12.24 } },
    { scenario: 'subtotal one fil low', overrides: { subtotal: 12.238 } },
  ])('refuses $scenario and writes nothing (F1)', async ({ overrides }) => {
    const response = await postFilSale(overrides)
    expect(response.status).toBe(400)
    const refusalBody = await response.json()
    expect(refusalBody.error).toBe('Cart total mismatch. Please refresh and try again.')
    expect(refusalBody.code).toBe('SALE_TOTAL_MISMATCH')
    await expectNoSaleWrites()
  })

  it.each([
    { scenario: 'more points than held', customerId: CUSTOMER_ID, points: 101, status: 'active', error: 'Insufficient loyalty points' },
    { scenario: 'no active program', customerId: CUSTOMER_ID, points: 3, status: 'inactive', error: 'No active loyalty program' },
    { scenario: 'no customer', customerId: undefined, points: 3, status: 'active', error: 'A customer is required to redeem loyalty points' },
    { scenario: 'missing customer', customerId: '88888888-8888-4888-8888-888888888880', points: 3, status: 'active', error: 'A customer is required to redeem loyalty points' },
  ])('refuses loyalty with $scenario and writes nothing (F1)', async ({ customerId, points, status, error }) => {
    await seedLoyalty()
    await testDb.update(schema.loyaltyPrograms).set({ status })
    const response = await postFilSale({ customerId, loyaltyPointsRedeemed: points })
    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe(error)
    await expectNoSaleWrites()
    expect(await testDb.select().from(schema.loyaltyTransactions)).toHaveLength(0)
  })

  it('refuses loyalty when only another tenant has an active loyalty program and writes nothing (F1)', async () => {
    await testDb.insert(schema.loyaltyPrograms).values({
      tenantId: SAR_TENANT_ID,
      name: 'Other tenant rewards',
      conversionFactor: '0.5000',
      collectionFactor: '1',
      status: 'active',
    })
    await testDb.update(schema.customers).set({ loyaltyPoints: 100 }).where(eq(schema.customers.id, CUSTOMER_ID))

    const response = await postFilSale({ customerId: CUSTOMER_ID, loyaltyPointsRedeemed: 3 })
    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('No active loyalty program')
    await expectNoSaleWrites()
    expect(await testDb.select().from(schema.loyaltyTransactions)).toHaveLength(0)
  })

  it('rounds a two-decimal line half-up and stores a zero third decimal on every amount', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(SAR_TENANT_ID))

    // A two-decimal company cannot enter 0.005. Half a unit of 1.23 is 0.615, which
    // the server must round half-up to 0.62; a float would give 0.61.
    const response = await createSale(
      saleRequest({
        warehouseId: SAR_WAREHOUSE_ID,
        cartItems: [
          { itemId: SAR_ITEM_IDS[0], name: 'Line 1', quantity: 0.5, unitPrice: 1.23 },
          { itemId: SAR_ITEM_IDS[1], name: 'Line 2', quantity: 1, unitPrice: 1.24 },
          { itemId: SAR_ITEM_IDS[2], name: 'Line 3', quantity: 1, unitPrice: 11 },
        ],
        paymentMethod: 'cash',
        subtotal: 12.86,
        tax: 0,
        total: 12.86,
        amountPaid: 12.86,
      })
    )

    expect(response.status).toBe(200)

    const [storedSale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.tenantId, SAR_TENANT_ID))
    const storedLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, storedSale.id))
      .orderBy(schema.saleItems.itemId)

    // 0.5 x 1.23 is 0.615, rounded once at two decimals: 0.62, never 0.61.
    expect(storedLines.map((line) => line.total)).toEqual(['0.620', '1.240', '11.000'])
    expect(storedSale.subtotal).toBe('12.860')
    expect(storedSale.total).toBe('12.860')

    // The ledger of a two-decimal company is posted at its own decimals too.
    expect(await ledgerRowsOf(SAR_LEDGER, 'sale', storedSale.id)).toEqual([
      'cash 12.860/0.000',
      'income 0.000/12.860',
      'receivable 0.000/12.860',
      'receivable 12.860/0.000',
    ])
  })

  it('refuses a third decimal for a two-decimal currency and writes nothing', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(SAR_TENANT_ID))

    const response = await createSale(
      saleRequest({
        warehouseId: SAR_WAREHOUSE_ID,
        cartItems: [
          {
            itemId: SAR_ITEM_IDS[0],
            name: 'SAR Item 1',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
        paymentMethod: 'cash',
        subtotal: 1.235,
        tax: 0,
        total: 1.235,
        amountPaid: 1.235,
      })
    )

    expect(response.status).toBe(400)
    expect((await response.json()).error).toContain('SAR')

    const sales = await testDb.select().from(schema.sales)
    expect(sales).toHaveLength(0)
  })

  it('splits a payment into parts that add up to the total of the sale', async () => {
    const created = await createSale(
      saleRequest({
        warehouseId: KWD_WAREHOUSE_ID,
        cartItems: [
          {
            itemId: KWD_ITEM_IDS[2],
            name: 'Line 3',
            quantity: 1,
            unitPrice: 10.999,
          },
        ],
        paymentMethod: 'cash',
        subtotal: 10.999,
        tax: 0,
        total: 10.999,
        amountPaid: 4,
      })
    )

    expect(created.status).toBe(200)
    const saleId = ((await created.json()) as { id: string }).id

    const [partiallyPaid] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.id, saleId))
    expect(partiallyPaid.status).toBe('partial')
    expect(partiallyPaid.paidAmount).toBe('4.000')

    const secondPart = await addSalePayment(
      new NextRequest(`http://localhost/api/sales/${saleId}/payments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 6.999, method: 'card' }),
      }),
      { params: Promise.resolve({ id: saleId }) }
    )

    expect(secondPart.status).toBe(200)
    const paymentBody = (await secondPart.json()) as {
      totalPaid: number
      balanceDue: number
      status: string
    }
    expect(paymentBody.totalPaid).toBe(10.999)
    expect(paymentBody.balanceDue).toBe(0)
    expect(paymentBody.status).toBe('completed')

    const paymentRows = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, saleId))
      .orderBy(schema.payments.amount)

    // 4.000 + 6.999 is 10.999, the total of the sale.
    expect(paymentRows.map((payment) => payment.amount)).toEqual(['4.000', '6.999'])

    // The sale posts the first part and the second part is posted as a payment of its
    // own (keyed by the payment row id), each to the fil.
    expect(await ledgerRowsOf(KWD_LEDGER, 'sale', saleId)).toEqual([
      'cash 4.000/0.000',
      'income 0.000/10.999',
      'receivable 0.000/4.000',
      'receivable 10.999/0.000',
    ])
    const secondPayment = paymentRows.find((payment) => payment.amount === '6.999')
    expect(secondPayment).toBeDefined()
    expect(await ledgerRowsOf(KWD_LEDGER, 'payment', secondPayment!.id)).toEqual([
      'cash 6.999/0.000',
      'receivable 0.000/6.999',
    ])
    expect(await ledgerRowsOf(KWD_LEDGER, 'payment', saleId)).toEqual([])

    const [paidSale] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(paidSale.total).toBe('10.999')
    expect(paidSale.paidAmount).toBe('10.999')
    expect(paidSale.status).toBe('completed')
  })

  it('gives two later payments on one sale separate payment vouchers in the GL', async () => {
    const created = await createSale(
      saleRequest({
        warehouseId: KWD_WAREHOUSE_ID,
        cartItems: [
          {
            itemId: KWD_ITEM_IDS[2],
            name: 'Line 3',
            quantity: 1,
            unitPrice: 10.999,
          },
        ],
        paymentMethod: 'cash',
        subtotal: 10.999,
        tax: 0,
        total: 10.999,
        amountPaid: 1,
      })
    )

    expect(created.status).toBe(200)
    const saleId = ((await created.json()) as { id: string }).id

    const firstLater = await addSalePayment(
      new NextRequest(`http://localhost/api/sales/${saleId}/payments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 4, method: 'cash' }),
      }),
      { params: Promise.resolve({ id: saleId }) }
    )
    expect(firstLater.status).toBe(200)

    const secondLater = await addSalePayment(
      new NextRequest(`http://localhost/api/sales/${saleId}/payments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 5.999, method: 'card' }),
      }),
      { params: Promise.resolve({ id: saleId }) }
    )
    expect(secondLater.status).toBe(200)

    const paymentRows = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, saleId))
      .orderBy(schema.payments.amount)

    expect(paymentRows.map((p) => p.amount)).toEqual(['1.000', '4.000', '5.999'])
    const paymentOne = paymentRows.find((p) => p.amount === '4.000')!
    const paymentTwo = paymentRows.find((p) => p.amount === '5.999')!
    expect(paymentOne.id).not.toBe(paymentTwo.id)

    expect(await ledgerRowsOf(KWD_LEDGER, 'payment', paymentOne.id)).toEqual([
      'cash 4.000/0.000',
      'receivable 0.000/4.000',
    ])
    expect(await ledgerRowsOf(KWD_LEDGER, 'payment', paymentTwo.id)).toEqual([
      'cash 5.999/0.000',
      'receivable 0.000/5.999',
    ])
    expect(await ledgerRowsOf(KWD_LEDGER, 'payment', saleId)).toEqual([])
  })

  it('leaves one fil outstanding when the payment is one fil short', async () => {
    const created = await createSale(
      saleRequest({
        warehouseId: KWD_WAREHOUSE_ID,
        cartItems: [
          {
            itemId: KWD_ITEM_IDS[2],
            name: 'Line 3',
            quantity: 1,
            unitPrice: 10.999,
          },
        ],
        paymentMethod: 'cash',
        subtotal: 10.999,
        tax: 0,
        total: 10.999,
        amountPaid: 10.998,
      })
    )

    expect(created.status).toBe(200)
    const saleId = ((await created.json()) as { id: string }).id

    const [storedSale] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(storedSale.status).toBe('partial')
    expect(storedSale.paidAmount).toBe('10.998')

    const outstanding = await getSalePayments(
      new NextRequest(`http://localhost/api/sales/${saleId}/payments`),
      { params: Promise.resolve({ id: saleId }) }
    )

    expect(outstanding.status).toBe(200)
    const outstandingBody = (await outstanding.json()) as { totalPaid: string; balanceDue: string }
    expect(outstandingBody.totalPaid).toBe('10.998')
    expect(outstandingBody.balanceDue).toBe('0.001')
  })

  it('takes the store credit of a customer and records it to the fil', async () => {
    const response = await createSale(
      saleRequest({
        customerId: CUSTOMER_ID,
        warehouseId: KWD_WAREHOUSE_ID,
        cartItems: [
          {
            itemId: KWD_ITEM_IDS[1],
            name: 'Line 2',
            quantity: 1,
            unitPrice: 1.235,
          },
        ],
        paymentMethod: 'credit',
        subtotal: 1.235,
        tax: 0,
        total: 1.235,
        amountPaid: 0,
        creditAmount: 1.235,
      })
    )

    expect(response.status).toBe(200)

    // The credit that is taken keeps its third decimal: 1.235, not the 1.240 a
    // two-decimal rounding would leave behind.
    const creditRows = await testDb.select().from(schema.customerCreditTransactions)
    expect(creditRows).toHaveLength(1)
    expect(creditRows[0].type).toBe('use')
    expect(creditRows[0].amount).toBe('1.235')
    expect(creditRows[0].balanceAfter).toBe('3.765')

    const [customer] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe('3.765')

    // The ledger settles the receivable from the advance of the customer, to the fil.
    const saleId = ((await response.json()) as { id: string }).id
    expect(await ledgerRowsOf(KWD_LEDGER, 'sale', saleId)).toEqual([
      'advance 1.235/0.000',
      'income 0.000/1.235',
      'receivable 0.000/1.235',
      'receivable 1.235/0.000',
    ])
  })

  it('turns an overpayment into the credit of the customer, to the fil', async () => {
    const response = await createSale(
      saleRequest({
        customerId: CUSTOMER_ID,
        warehouseId: KWD_WAREHOUSE_ID,
        cartItems: [
          {
            itemId: KWD_ITEM_IDS[2],
            name: 'Line 3',
            quantity: 1,
            unitPrice: 10.999,
          },
        ],
        paymentMethod: 'cash',
        subtotal: 10.999,
        tax: 0,
        total: 10.999,
        amountPaid: 12.235,
        addOverpaymentToCredit: true,
      })
    )

    expect(response.status).toBe(200)

    // 12.235 - 10.999 is 1.236: the overpayment keeps its third decimal.
    const creditRows = await testDb.select().from(schema.customerCreditTransactions)
    expect(creditRows).toHaveLength(1)
    expect(creditRows[0].type).toBe('overpayment')
    expect(creditRows[0].amount).toBe('1.236')
    expect(creditRows[0].balanceAfter).toBe('6.236')

    const [customer] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe('6.236')

    // The whole 12.235 is posted as cash; 10.999 settles the receivable and the 1.236
    // overpayment goes to Customer Advances.
    const saleId = ((await response.json()) as { id: string }).id
    expect(await ledgerRowsOf(KWD_LEDGER, 'sale', saleId)).toEqual([
      'advance 0.000/1.236',
      'cash 12.235/0.000',
      'income 0.000/10.999',
      'receivable 0.000/10.999',
      'receivable 10.999/0.000',
    ])
  })

  it.each(['1.235', '-1.235'])('A restores a voided KWD sale with a stored use amount of %s', async (storedAmount) => {
    const saleId = await createCustomerSale(5.235, { amountPaid: 0, creditAmount: 1.235 })
    const [usedCredit] = await testDb.select().from(schema.customerCreditTransactions)
    expect(usedCredit.amount).toBe('1.235')
    if (storedAmount.startsWith('-')) {
      await testDb.update(schema.customerCreditTransactions)
        .set({ amount: storedAmount })
        .where(eq(schema.customerCreditTransactions.id, usedCredit.id))
    }

    const history = await getCreditHistory(new NextRequest('http://localhost/api/customers/credit'), {
      params: Promise.resolve({ id: CUSTOMER_ID }),
    })
    expect(history.status).toBe(200)
    expect((await history.json()).transactions).toMatchObject([{ type: 'use', amount: '1.235' }])

    await payCustomerSale(saleId, { amount: 4 })
    const [laterPayment] = await testDb.select().from(schema.payments)
      .where(and(eq(schema.payments.saleId, saleId), eq(schema.payments.method, 'cash')))
    expect(await customerBalance()).toBe('3.765')

    await voidCustomerSale(saleId)

    expect(await customerBalance()).toBe('5.000')
    await expectVoucherReversed('sale', saleId)
    await expectVoucherReversed('payment', laterPayment.id)
  })

  it.each([
    { currency: 'KWD', ledger: KWD_LEDGER, customerId: CUSTOMER_ID, warehouseId: KWD_WAREHOUSE_ID,
      itemId: KWD_ITEM_IDS[2], credit: 0, cash: 11.236, spent: 0.001, short: '1.235', exact: '1.236' },
    { currency: 'SAR', ledger: SAR_LEDGER, customerId: SAR_CUSTOMER_ID, warehouseId: SAR_WAREHOUSE_ID,
      itemId: SAR_ITEM_IDS[2], credit: 1.20, cash: 10.80, spent: 1.21, short: '0.790', exact: '0.800' },
  ])('refuses a $currency sale void after credit is spent and allows the exact net take-back', async ({
    ledger, customerId, warehouseId, itemId, credit, cash, spent, short, exact,
  }) => {
    mockAuthWithCompany.mockResolvedValue(buildSession(ledger.tenantId))
    await testDb.update(schema.customers).set({ balance: String(credit) }).where(eq(schema.customers.id, customerId))
    await testDb.update(schema.items).set({ trackStock: true }).where(eq(schema.items.id, itemId))
    await testDb.insert(schema.warehouseStock).values({
      tenantId: ledger.tenantId, warehouseId, itemId, currentStock: '10.000',
    })

    const saleId = await createCustomerSale(10, {
      amountPaid: cash, creditAmount: credit, addOverpaymentToCredit: true,
    }, ledger)
    await createCustomerSale(spent, { amountPaid: 0, creditAmount: spent }, ledger)
    const before = await persistedSaleState()
    expect(await customerBalance(customerId)).toBe(short)
    expect(before.stock[0].currentStock).toBe('8.000')
    expect(before.gl.length).toBeGreaterThan(0)

    const refused = await requestSaleVoid(saleId)
    expect(refused.status).toBe(409)
    await expect(refused.json()).resolves.toMatchObject({ error: expect.stringContaining('already spent') })
    expect(await persistedSaleState()).toEqual(before)

    await testDb.update(schema.customers).set({ balance: exact }).where(eq(schema.customers.id, customerId))
    await voidCustomerSale(saleId)
    expect(await customerBalance(customerId)).toBe('0.000')
    expect((await persistedSaleState()).stock[0].currentStock).toBe('9.000')
    await expectVoucherReversed('sale', saleId)
  })

  it('voids a credit-only sale even when the customer balance is negative', async () => {
    const saleId = await createCustomerSale(5, { amountPaid: 0, creditAmount: 5 })
    await testDb.update(schema.customers).set({ balance: '-10.000' }).where(eq(schema.customers.id, CUSTOMER_ID))

    await voidCustomerSale(saleId)
    expect(await customerBalance()).toBe('-5.000')
    await expectVoucherReversed('sale', saleId)
  })

  it.each(['new sale', 'later payment'] as const)(
    '%s requires Customer Advances only for a credited overpayment with auto-posting on', async (entryPoint) => {
      const { settingsId, accounts } = KWD_LEDGER
      const saleId = entryPoint === 'later payment' ? await createCustomerSale(10, { amountPaid: 0 }) : null
      const attempt = (amount: number) => saleId
        ? requestSalePayment(saleId, { amount, addOverpaymentToCredit: true })
        : requestCustomerSale(10, { amountPaid: amount, addOverpaymentToCredit: true })
      const setAccounting = (autoPostSales: boolean, advanceId: string | null) => testDb
        .update(schema.accountingSettings)
        .set({ autoPostSales, defaultAdvanceReceivedAccountId: advanceId })
        .where(eq(schema.accountingSettings.id, settingsId))

      await setAccounting(true, null)
      const before = await persistedSaleState()
      const refused = await attempt(10.236)
      expect(refused.status).toBe(400)
      await expect(refused.json()).resolves.toMatchObject({
        error: expect.stringContaining('Customer Advances'),
        code: 'GL_ACCOUNTS_MISSING',
      })
      expect(await persistedSaleState()).toEqual(before)

      await setAccounting(false, null)
      expect((await attempt(10.236)).status).toBe(200)
      expect(await customerBalance()).toBe('5.236')
      const withoutAutoPost = await persistedSaleState()
      if (saleId) {
        expect(withoutAutoPost.payments).toContainEqual(expect.objectContaining({ saleId, amount: '10.236' }))
      }
      expect(withoutAutoPost.gl).toEqual(before.gl)

      const configuredSaleId = saleId ? await createCustomerSale(10, { amountPaid: 0 }) : null
      await setAccounting(true, accounts.advance)
      const accepted = configuredSaleId
        ? await requestSalePayment(configuredSaleId, { amount: 10.236, addOverpaymentToCredit: true })
        : await attempt(10.236)
      expect(accepted.status).toBe(200)
      expect(await customerBalance()).toBe('5.472')
      expect((await persistedSaleState()).gl).toContainEqual(expect.objectContaining({
        accountId: accounts.advance, credit: '0.236',
      }))

      await setAccounting(true, null)
      const exactSaleId = saleId ? await createCustomerSale(10, { amountPaid: 0 }) : null
      const exact = exactSaleId
        ? await requestSalePayment(exactSaleId, { amount: 10, addOverpaymentToCredit: true })
        : await attempt(10)
      expect(exact.status).toBe(200)
      expect(await customerBalance()).toBe('5.472')
    },
  )

  it('A deducts 1.236 KWD of credited overpayment when voiding a sale', async () => {
    const saleId = await createCustomerSale(10.999, { amountPaid: 12.235, addOverpaymentToCredit: true })
    expect(await customerBalance()).toBe('6.236')

    await voidCustomerSale(saleId)

    expect(await customerBalance()).toBe('5.000')
    await expectVoucherReversed('sale', saleId)
  })

  it.each([
    {
      cash: 1, credit: 12, balance: '6.000',
      rows: [
        'advance 9.000/0.000',
        'cash 1.000/0.000',
        'income 0.000/10.000',
        'receivable 0.000/1.000',
        'receivable 0.000/9.000',
        'receivable 10.000/0.000',
      ],
    },
    {
      cash: 0, credit: 13, balance: '5.000',
      rows: [
        'advance 10.000/0.000',
        'income 0.000/10.000',
        'receivable 0.000/10.000',
        'receivable 10.000/0.000',
      ],
    },
  ])('B caps store credit at the bill less cash and posts no new advance (cash $cash, credit $credit)', async ({ cash, credit, balance, rows }) => {
    await testDb.update(schema.customers).set({ balance: '15.000' }).where(eq(schema.customers.id, CUSTOMER_ID))
    const saleId = await createCustomerSale(10, { amountPaid: cash, creditAmount: credit, addOverpaymentToCredit: true })

    expect(await ledgerRowsOf(KWD_LEDGER, 'sale', saleId)).toEqual(rows)
    expect(await customerBalance()).toBe(balance)
  })

  it('refuses a mixed gift-card cart whose new gift card is not covered by real money', async () => {
    // 10.999 of a new gift card and 2.000 of a regular item, paid with 9.235
    // in cash and 4.000 of the store credit of the customer. The money that
    // comes in is 9.235, and the new gift card is 10.999: the store credit of
    // the customer would fund the liability the sale creates, so the sale is
    // refused. The refusal runs before the sale is written, so nothing at all
    // is posted.
    const total = 12.999
    const payment = {
      amountPaid: 9.235,
      creditAmount: 4,
      cartItems: [
        { itemId: GIFT_CARD_ITEM_ID, name: 'Gift card', quantity: 1, unitPrice: 10.999 },
        { itemId: KWD_ITEM_IDS[2], name: 'Regular item', quantity: 1, unitPrice: 2 },
      ],
    }
    await testDb.update(schema.customers).set({ balance: INITIAL_CREDIT }).where(eq(schema.customers.id, CUSTOMER_ID))
    const before = await persistedSaleState()

    const refused = await requestCustomerSale(total, payment)
    expect(refused.status).toBe(400)
    await expect(refused.json()).resolves.toMatchObject({ code: 'GIFT_CARD_TENDER_IS_LIABILITY' })

    expect(await persistedSaleState()).toEqual(before)
    expect(await customerBalance()).toBe(INITIAL_CREDIT)
  })

  it('posts the change of a mixed gift-card cart out of cash, and credits the retained overpayment on FR-013 without the FR-012 cap', async () => {
    // 10.999 of a new gift card and 2.000 of a regular item, paid with 11.235
    // in cash and 2.000 of the store credit of the customer: the money that
    // comes in (11.235) covers the whole of the new gift card (10.999) and
    // leaves 0.236, and the store credit pays the regular item alone. The
    // customer hands over 13.235 for 12.999, so 0.236 is an overpayment. The
    // change-only path (addOverpaymentToCredit false) gives it back as change;
    // the retained-excess path (FR-013, addOverpaymentToCredit true) credits it
    // to Customer Advances once, never applies the FR-012 cap (1.764), and keeps
    // the 2.000 credit use on an idempotent retry.
    const total = 12.999
    const payment = {
      amountPaid: 11.235,
      creditAmount: 2,
      cartItems: [
        { itemId: GIFT_CARD_ITEM_ID, name: 'Gift card', quantity: 1, unitPrice: 10.999 },
        { itemId: KWD_ITEM_IDS[2], name: 'Regular item', quantity: 1, unitPrice: 2 },
      ],
    }
    await testDb.update(schema.customers).set({ balance: INITIAL_CREDIT }).where(eq(schema.customers.id, CUSTOMER_ID))
    const withoutCredit = await createCustomerSale(total, payment)
    const balanceWithoutOverpayment = await customerBalance()
    const withCreditKey = randomUUID()
    const withCreditBody = {
      customerId: CUSTOMER_ID,
      warehouseId: KWD_WAREHOUSE_ID,
      subtotal: total,
      tax: 0,
      total,
      paymentMethod: 'cash',
      ...payment,
      addOverpaymentToCredit: true,
    }
    const withCreditResponse = await createSale(saleRequest(withCreditBody, withCreditKey))
    expect(withCreditResponse.status).toBe(200)
    const withCredit = ((await withCreditResponse.json()) as { id: string }).id
    // The same Idempotency-Key replays the sale instead of using the credit or
    // crediting the overpayment a second time.
    const replayedResponse = await createSale(saleRequest(withCreditBody, withCreditKey))
    expect(replayedResponse.status).toBe(200)
    const replayedBody = (await replayedResponse.json()) as { id: string }
    expect(replayedBody.id).toBe(withCredit)
    expect(await customerBalance()).toBe(sumMoney([balanceWithoutOverpayment, '-2.000', '0.236'], 'KWD'))

    const saleRows = await ledgerRowsOf(KWD_LEDGER, 'sale', withoutCredit)
    const giftCardRows = await ledgerRowsOf(KWD_LEDGER, 'gift_card_sale', withoutCredit)
    // The voucher of the change-only sale carries the regular item alone
    // (2.000): its receivable, the revenue and the 2.000 of store credit that
    // settles it. The 0.236 of cash that is left once the gift card is taken
    // off the money that was handed over is the change: it goes back out of
    // the cash (GL-CASH-CHANGE), so the drawer keeps 10.999 and the receivable
    // nets to zero. The new gift card is posted by its own voucher, funded by
    // the cash of the sale.
    expect(saleRows).toEqual([
      'advance 2.000/0.000',
      'cash 0.000/0.236',
      'cash 0.236/0.000',
      'income 0.000/2.000',
      'receivable 0.000/2.000',
      'receivable 2.000/0.000',
    ])
    expect(giftCardRows).toEqual([
      'cash 10.999/0.000',
      'giftCard 0.000/10.999',
    ])
    // FR-013: the retained 0.236 is credited to Customer Advances once
    // (advance 0.000/0.236) and the receivable nets to 0.000 instead of
    // carrying a 0.236 credit balance. The 2.000 of store credit stays in the
    // sale even on replay, so FR-012's 1.764 cap never applies here.
    const saleRowsWithCredit = await ledgerRowsOf(KWD_LEDGER, 'sale', withCredit)
    expect(saleRowsWithCredit).toEqual([
      'advance 0.000/0.236',
      'advance 2.000/0.000',
      'cash 0.236/0.000',
      'income 0.000/2.000',
      'receivable 0.000/2.000',
      'receivable 2.000/0.000',
    ])
    expect(await ledgerRowsOf(KWD_LEDGER, 'gift_card_sale', withCredit)).toEqual(giftCardRows)

    // T073 regression: the credit tender keeps the full 2.000 (never the FR-012
    // cap of 1.764), and the retry leaves exactly one advance credit and one
    // credit use, with the receivable still netting to zero.
    const creditPayments = await testDb.select().from(schema.payments)
      .where(and(
        eq(schema.payments.tenantId, KWD_LEDGER.tenantId),
        eq(schema.payments.saleId, withCredit),
        eq(schema.payments.method, 'credit'),
      ))
    expect(creditPayments).toHaveLength(1)
    expect(creditPayments[0].amount).toBe('2.000')
    expect(creditPayments[0].appliedAmount).toBe('2.000')
    expect(creditPayments[0].amount).not.toBe('1.764')

    const creditTransactions = await testDb.select().from(schema.customerCreditTransactions)
      .where(and(
        eq(schema.customerCreditTransactions.tenantId, KWD_LEDGER.tenantId),
        eq(schema.customerCreditTransactions.referenceId, withCredit),
      ))
      .orderBy(schema.customerCreditTransactions.type)
    expect(creditTransactions.map((row) => ({ type: row.type, amount: row.amount }))).toEqual([
      { type: 'overpayment', amount: '0.236' },
      { type: 'use', amount: '2.000' },
    ])

    const receivableRowsWithCredit = saleRowsWithCredit.filter((row) => row.startsWith('receivable '))
    expect(receivableRowsWithCredit).toEqual(['receivable 0.000/2.000', 'receivable 2.000/0.000'])
    expect(receivableRowsWithCredit).not.toContain('receivable 0.000/0.236')
  })

  it('D splits a later KWD payment between the receivable and Customer Advances', async () => {
    const saleId = await createCustomerSale(10, { amountPaid: 6 })
    await payCustomerSale(saleId, { amount: 5.001, addOverpaymentToCredit: true })
    const [payment] = await testDb.select().from(schema.payments)
      .where(and(eq(schema.payments.saleId, saleId), eq(schema.payments.amount, '5.001')))

    expect(await ledgerRowsOf(KWD_LEDGER, 'payment', payment.id)).toEqual([
      'advance 0.000/1.001',
      'cash 5.001/0.000',
      'receivable 0.000/4.000',
    ])
    expect(await customerBalance()).toBe('6.001')

    await voidCustomerSale(saleId)
    expect(await customerBalance()).toBe('5.000')
    await expectVoucherReversed('sale', saleId)
    await expectVoucherReversed('payment', payment.id)
  })
  it('D nets the portion of a later overpayment funded by store credit against the advance debit', async () => {
    const saleId = await createCustomerSale(10, { amountPaid: 6 })
    await payCustomerSale(saleId, { amount: 0.5, creditAmount: 5, addOverpaymentToCredit: true })
    const [payment] = await testDb.select().from(schema.payments)
      .where(and(eq(schema.payments.saleId, saleId), eq(schema.payments.amount, '0.500')))

    expect(await ledgerRowsOf(KWD_LEDGER, 'payment', payment.id)).toEqual([
      'advance 0.000/0.500',
      'cash 0.500/0.000',
    ])
    expect(await ledgerRowsOf(KWD_LEDGER, 'credit_payment', saleId)).toEqual([
      'advance 4.000/0.000',
      'receivable 0.000/4.000',
    ])
    expect(await customerBalance()).toBe('1.500')
  })

  const overpaymentCases = [
    { scenario: 'cash at sale', cashKwd: 12.001, cashSar: 12.01, creditAmount: 0, payLater: false },
    { scenario: 'store credit and cash at sale', cashKwd: 1.001, cashSar: 1.01, creditAmount: 11, payLater: false },
    { scenario: 'later cash payment', cashKwd: 6, cashSar: 6, creditAmount: 0, payLater: true },
  ]
  const overpaymentMatrix = [KWD_LEDGER, SAR_LEDGER].flatMap((ledger) =>
    overpaymentCases.flatMap((scenario) => ['settled', 'voided'].map((outcome) => ({
      ...scenario, ledger, currency: ledger.currency, outcome,
    }))),
  )

  it.each(overpaymentMatrix)('GL invariants in $currency for $scenario ($outcome)', async ({
    ledger, currency, outcome, cashKwd, cashSar, creditAmount, payLater,
  }) => {
    const customerId = currency === 'KWD' ? CUSTOMER_ID : SAR_CUSTOMER_ID
    mockAuthWithCompany.mockResolvedValue(buildSession(ledger.tenantId))
    await testDb.update(schema.customers).set({ balance: INITIAL_CREDIT }).where(eq(schema.customers.id, customerId))
    const startingBalance = await customerBalance(customerId)
    const total = '10.00'
    const cash = currency === 'KWD' ? cashKwd : cashSar
    const laterCash = payLater ? (currency === 'KWD' ? 6.001 : 6.01) : 0
    const saleId = await createCustomerSale(Number(total), {
      amountPaid: cash,
      creditAmount,
      addOverpaymentToCredit: true,
    }, ledger)
    if (laterCash > 0) {
      await payCustomerSale(saleId, { amount: laterCash, addOverpaymentToCredit: true })
    }
    if (outcome === 'voided') {
      await voidCustomerSale(saleId)
    }

    const [sale] = await testDb.select().from(schema.sales)
      .where(and(eq(schema.sales.tenantId, ledger.tenantId), eq(schema.sales.id, saleId)))
    expect(sale.status).toBe(outcome === 'voided' ? 'void' : 'completed')
    const zero = sumMoney([], currency)
    const cashReceived = sumMoney([cash, laterCash], currency)
    const balanceChange = subMoney(await customerBalance(customerId), startingBalance, currency)
    expect(balanceChange).toBe(outcome === 'voided' ? zero : subMoney(cashReceived, total, currency))

    const rows = await testDb.select().from(schema.glEntries).where(eq(schema.glEntries.tenantId, ledger.tenantId))
    const sumColumn = (entries: typeof rows, column: 'debit' | 'credit') =>
      sumMoney(entries.map((row) => row[column]), currency)
    const netDebit = (accountId: string) => {
      const entries = rows.filter((row) => row.accountId === accountId)
      return subMoney(sumColumn(entries, 'debit'), sumColumn(entries, 'credit'), currency)
    }
    const outstanding = outcome === 'voided' ? zero : subMoney(sale.total, sale.paidAmount, currency)
    expect(outstanding).toBe(zero)
    expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
    expect(netDebit(ledger.accounts.cash)).toBe(outcome === 'voided' ? zero : cashReceived)
    expect(subMoney(zero, netDebit(ledger.accounts.advance), currency)).toBe(balanceChange)
    expect(netDebit(ledger.accounts.receivable)).toBe(outstanding)
  })
  it('CLOSE-ORDINARY posts 5% exclusive VAT on discounted merchandise and zero on a free line', async () => {
    const [vat] = await testDb.insert(schema.chartOfAccounts).values({
      tenantId: KWD_TENANT_ID, name: 'Output VAT', accountNumber: '2150',
      rootType: 'liability', accountType: 'tax', currency: 'KWD',
    }).returning({ id: schema.chartOfAccounts.id })
    const [template] = await testDb.insert(schema.taxTemplates).values({
      tenantId: KWD_TENANT_ID, name: 'Exclusive VAT 5%',
    }).returning({ id: schema.taxTemplates.id })
    await testDb.insert(schema.taxTemplateItems).values({
      tenantId: KWD_TENANT_ID, taxTemplateId: template.id,
      taxName: 'VAT', rate: '5', includedInPrice: false, accountId: vat.id,
    })
    await testDb.update(schema.accountingSettings).set({ defaultTaxTemplateId: template.id })
      .where(eq(schema.accountingSettings.id, KWD_LEDGER.settingsId))
    const priced = { id: randomUUID(), name: 'Ordinary merchandise', unitPrice: '10.000' }
    const free = { id: randomUUID(), name: 'Free ordinary merchandise', unitPrice: '0.000' }
    await testDb.insert(schema.items).values([priced, free].map(item => ({
      id: item.id, name: item.name, tenantId: KWD_TENANT_ID, sellingPrice: item.unitPrice,
      isGiftCard: false, trackStock: false,
    })))
    await expectNoSaleWrites()

    const response = await createSale(saleRequest({
      warehouseId: KWD_WAREHOUSE_ID,
      posOpeningEntryId: KWD_SHIFT_ID,
      cartItems: [
        { itemId: priced.id, name: priced.name, quantity: '1', unitPrice: priced.unitPrice, discount: '1.000', discountType: 'fixed' },
        { itemId: free.id, name: free.name, quantity: '1', unitPrice: free.unitPrice, discount: '0.000' },
      ],
      subtotal: '9.000', discount: '0.000', tax: '0.450', total: '9.450', paymentMethod: 'cash', amountPaid: '9.450',
    }))
    const result = await response.json() as { id: string; total: string }
    const sales = await testDb.select().from(schema.sales).where(eq(schema.sales.tenantId, KWD_TENANT_ID))
    const lines = typeof result.id === 'string' ? await testDb.select().from(schema.saleItems).where(and(
      eq(schema.saleItems.tenantId, KWD_TENANT_ID), eq(schema.saleItems.saleId, result.id),
    )) : []
    const pricedLine = lines.find(line => line.itemId === priced.id)
    const freeLine = lines.find(line => line.itemId === free.id)
    console.info('CLOSE-ORDINARY raw line tax breakdown', JSON.stringify({
      priced: pricedLine?.taxBreakdown, free: freeLine?.taxBreakdown,
    }))
    expect({ status: response.status, result }).toMatchObject({
      status: 200, result: { id: expect.any(String), total: '9.450' },
    })

    const tax = { taxName: 'VAT', rate: 5, amount: '0.450', includedInPrice: false, accountId: vat.id }
    const canonicalTaxBreakdown = (breakdown: unknown) => {
      if (!Array.isArray(breakdown) || breakdown.length !== 1) {
        throw new Error('Expected exactly one persisted VAT component: ' + JSON.stringify(breakdown))
      }
      return breakdown.map((component: { amount: unknown }) => {
        expect(component.amount).toEqual(expect.stringMatching(/^\d+(?:\.\d{1,3})?$/))
        const [whole, fraction = ''] = String(component.amount).split('.')
        const amount = whole + '.' + fraction.padEnd(3, '0')
        expect(amount).toBe(tax.amount)
        return { ...component, amount }
      })
    }
    expect(sales.map(row => ({ ...row, taxBreakdown: canonicalTaxBreakdown(row.taxBreakdown) }))).toMatchObject([{
      id: result.id, warehouseId: KWD_WAREHOUSE_ID, branchId: KWD_BRANCH_ID, posOpeningEntryId: KWD_SHIFT_ID,
      isReturn: false, status: 'completed', subtotal: '9.000', discountAmount: '0.000',
      taxAmount: '0.450', taxBreakdown: [tax], total: '9.450', paidAmount: '9.450',
    }])
    const [sale] = sales
    expect(lines).toHaveLength(2)
    expect(pricedLine && { ...pricedLine, taxBreakdown: canonicalTaxBreakdown(pricedLine.taxBreakdown) }).toMatchObject({
      id: expect.any(String), quantity: '1.000', unitPrice: '10.000', discount: '1.000', total: '9.000',
      taxTemplateId: template.id, taxAmount: '0.450', taxBreakdown: [tax],
    })
    expect(freeLine).toMatchObject({
      id: expect.any(String), quantity: '1.000', unitPrice: '0.000', discount: '0.000', total: '0.000',
      taxAmount: '0.000', taxBreakdown: null,
    })
    const payments = await testDb.select().from(schema.payments).where(and(
      eq(schema.payments.tenantId, KWD_TENANT_ID), eq(schema.payments.saleId, sale.id),
    ))
    expect(payments).toMatchObject([{
      id: expect.any(String), method: 'cash', amount: '9.450', branchId: KWD_BRANCH_ID, posOpeningEntryId: KWD_SHIFT_ID,
    }])

    const accounts = KWD_LEDGER.accounts
    const gl = await testDb.select().from(schema.glEntries).where(eq(schema.glEntries.tenantId, KWD_TENANT_ID))
    const entry = (accountId: string, debit: string, credit: string) => expect.objectContaining({
      accountId, debit, credit, voucherType: 'sale', voucherId: sale.id,
      voucherNumber: sale.invoiceNo, fiscalYearId: KWD_LEDGER.fiscalYearId,
    })
    expect(gl).toHaveLength(5)
    expect(gl).toEqual(expect.arrayContaining([
      entry(accounts.cash, '9.450', '0.000'), entry(accounts.income, '0.000', '9.000'),
      entry(vat.id, '0.000', '0.450'), entry(accounts.receivable, '9.450', '0.000'),
      entry(accounts.receivable, '0.000', '9.450'),
    ]))
    const balances = await testDb.select({ id: schema.chartOfAccounts.id, balance: schema.chartOfAccounts.balance })
      .from(schema.chartOfAccounts).where(eq(schema.chartOfAccounts.tenantId, KWD_TENANT_ID))
    expect(balances).toEqual(expect.arrayContaining([
      { id: accounts.cash, balance: '9.450' }, { id: accounts.income, balance: '-9.000' },
      { id: vat.id, balance: '-0.450' }, { id: accounts.receivable, balance: '0.000' },
    ]))
  })

})
