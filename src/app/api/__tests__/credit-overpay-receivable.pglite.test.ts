/** @jest-environment node */

/**
 * Salon 033 T070 / FR-012 (SC-005): a legacy single-tender sale caps the
 * customer credit it applies at what is left of the bill after cash and the
 * appointment deposit.
 *
 * The cap runs before balance validation, persistence and posting, so excess
 * requested credit is never consumed and the sale receivable never turns
 * negative. This suite covers both FR-012 (the legacy single-tender credit
 * cap) and FR-013 (mixed gift-card retained excess).
 *
 * It also covers SAL-P06-GIFT (docs/pospay/handoff/04-SALON.md, "Gift-card-only
 * overpayment"): a sale of gift-card items alone has regularTotal === 0 and
 * must still post its retained cash excess to Customer Advances exactly once.
 */

import { randomUUID } from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' }

type GlRow = typeof schema.glEntries.$inferSelect

const KWD_TENANT_ID = '11111111-1111-4111-8111-111111111111'
const SAR_TENANT_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '33333333-3333-4333-8333-333333333333'
const TENANT_B_USER_ID = '33333333-3333-4333-8333-333333333334'
const KWD_WAREHOUSE_ID = '44444444-4444-4444-8444-444444444444'
const SAR_WAREHOUSE_ID = '55555555-5555-4555-8555-555555555555'
const KWD_ITEM_ID = '66666666-6666-4666-8666-666666666666'
const REGULAR_ITEM_ID = '66666666-6666-4666-8666-666666666667'
const GIFT_CARD_ITEM_ID = '77777777-7777-4777-8777-777777777770'
const SAR_ITEM_ID = '77777777-7777-4777-8777-777777777779'
const CUSTOMER_ID = '88888888-8888-4888-8888-888888888888'
const SAR_CUSTOMER_ID = '88888888-8888-4888-8888-888888888889'
const KWD_POS_PROFILE_ID = '84848484-8484-4484-8484-848484848484'
const SAR_POS_PROFILE_ID = '84848484-8484-4484-8484-848484848485'
const KWD_SHIFT_ID = '94949494-9494-4494-8494-949494949494'
const SAR_SHIFT_ID = '94949494-9494-4494-8494-949494949495'
const KWD_BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const SAR_BRANCH_ID = 'b0000000-0000-4000-8000-000000000002'
const GIFT_CARD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'
const INITIAL_CREDIT = '15.000'
const TENANT_B_BALANCE = '25.000'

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
let testPool: {
  connect: () => Promise<{
    query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
    release: () => void
  }>
  query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => {}),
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
import { withoutTenant, type TenantDb } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { compareMoney, subMoney, sumMoney } from '@/lib/money'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
import { POST as createSale } from '@/app/api/sales/route'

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
      tenantSlug: 'credit-store',
      tenantName: 'Credit Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

async function seedLedger(tx: TenantDb, ledger: LedgerFixture) {
  await tx.insert(schema.fiscalYears).values({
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
  await tx
    .insert(schema.chartOfAccounts)
    .values(accounts.map((account) => ({ ...account, tenantId: ledger.tenantId, currency: ledger.currency })))

  await tx.insert(schema.accountingSettings).values({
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

/** Opens the register of the branch and the open shift of the cashier. */
async function openShiftForCashier(tx: TenantDb, input: {
  tenantId: string
  branchId: string
  warehouseId: string
  posProfileId: string
  shiftId: string
  userId: string
}) {
  await tx.insert(schema.posProfiles).values({
    id: input.posProfileId,
    tenantId: input.tenantId,
    branchId: input.branchId,
    name: 'Main POS',
    warehouseId: input.warehouseId,
  })
  await tx.insert(schema.posProfileUsers).values({
    tenantId: input.tenantId,
    posProfileId: input.posProfileId,
    userId: input.userId,
  })
  await tx.insert(schema.posOpeningEntries).values({
    id: input.shiftId,
    tenantId: input.tenantId,
    branchId: input.branchId,
    entryNumber: 'OPEN-000001',
    posProfileId: input.posProfileId,
    userId: input.userId,
    warehouseId: input.warehouseId,
    status: 'open',
    openingTime: new Date(),
  })
  await tx.insert(schema.posOpeningBalances).values({
    tenantId: input.tenantId,
    openingEntryId: input.shiftId,
    paymentMethod: 'cash',
    openingAmount: '100.000',
  })
}

function saleRequest(body: Record<string, unknown>, idempotencyKey?: string): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
  })
}

function customerSaleBody(total: number, payment: Record<string, unknown> = {}) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: KWD_WAREHOUSE_ID,
    cartItems: [{ itemId: KWD_ITEM_ID, name: 'Regular item', quantity: 1, unitPrice: total }],
    subtotal: total,
    tax: 0,
    total,
    paymentMethod: 'cash',
    ...payment,
  }
}

function requestCustomerSale(
  total: number,
  payment: Record<string, unknown> = {},
  idempotencyKey?: string,
) {
  return createSale(saleRequest(customerSaleBody(total, payment), idempotencyKey))
}

async function customerBalanceOf(customerId = CUSTOMER_ID) {
  return withoutTenant(async (tx) => {
    const [customer] = await tx
      .select({ balance: schema.customers.balance })
      .from(schema.customers)
      .where(eq(schema.customers.id, customerId))
    return customer?.balance
  })
}

async function saleRecord(saleId: string) {
  return withoutTenant(async (tx) => {
    const [sale] = await tx
      .select({
        paymentMethod: schema.sales.paymentMethod,
        changeAmount: schema.sales.changeAmount,
        total: schema.sales.total,
        paidAmount: schema.sales.paidAmount,
      })
      .from(schema.sales)
      .where(and(eq(schema.sales.tenantId, KWD_TENANT_ID), eq(schema.sales.id, saleId)))
    return sale
  })
}

async function saleVoucherRows(saleId: string) {
  return withoutTenant((tx) => tx
    .select()
    .from(schema.glEntries)
    .where(and(
      eq(schema.glEntries.tenantId, KWD_TENANT_ID),
      eq(schema.glEntries.voucherType, 'sale'),
      eq(schema.glEntries.voucherId, saleId),
    )))
}

async function paymentsOfSale(saleId: string) {
  return withoutTenant((tx) => tx
    .select({
      method: schema.payments.method,
      amount: schema.payments.amount,
      appliedAmount: schema.payments.appliedAmount,
    })
    .from(schema.payments)
    .where(and(eq(schema.payments.tenantId, KWD_TENANT_ID), eq(schema.payments.saleId, saleId)))
    .orderBy(schema.payments.sortOrder))
}

async function creditPaymentRows(saleId: string) {
  return withoutTenant((tx) => tx
    .select({
      method: schema.payments.method,
      amount: schema.payments.amount,
      appliedAmount: schema.payments.appliedAmount,
    })
    .from(schema.payments)
    .where(and(
      eq(schema.payments.tenantId, KWD_TENANT_ID),
      eq(schema.payments.saleId, saleId),
      eq(schema.payments.method, 'credit'),
    )))
}

async function walletRowsOfSale(saleId: string) {
  const rows = await withoutTenant((tx) => tx
    .select({
      type: schema.customerCreditTransactions.type,
      amount: schema.customerCreditTransactions.amount,
      balanceAfter: schema.customerCreditTransactions.balanceAfter,
    })
    .from(schema.customerCreditTransactions)
    .where(and(
      eq(schema.customerCreditTransactions.tenantId, KWD_TENANT_ID),
      eq(schema.customerCreditTransactions.customerId, CUSTOMER_ID),
      eq(schema.customerCreditTransactions.referenceId, saleId),
    )))
  return rows.sort((left, right) => left.type.localeCompare(right.type))
}

async function tenantWrites(tenantId: string) {
  return withoutTenant(async (tx) => ({
    sales: await tx.select().from(schema.sales)
      .where(eq(schema.sales.tenantId, tenantId)).orderBy(schema.sales.id),
    payments: await tx.select().from(schema.payments)
      .where(eq(schema.payments.tenantId, tenantId)).orderBy(schema.payments.id),
    customerCreditTransactions: await tx.select().from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.tenantId, tenantId))
      .orderBy(schema.customerCreditTransactions.id),
    glEntries: await tx.select().from(schema.glEntries)
      .where(eq(schema.glEntries.tenantId, tenantId)).orderBy(schema.glEntries.id),
    idempotencyKeys: await tx.select().from(schema.idempotencyKeys)
      .where(eq(schema.idempotencyKeys.tenantId, tenantId)).orderBy(schema.idempotencyKeys.key),
  }))
}

function sortAmounts(amounts: string[]) {
  return [...amounts].sort((left, right) => compareMoney(left, right, 'KWD'))
}

function sumColumn(rows: GlRow[], column: 'debit' | 'credit') {
  return sumMoney(rows.map((row) => row[column]), 'KWD')
}

function rowsOfAccount(rows: GlRow[], accountId: string) {
  return rows.filter((row) => row.accountId === accountId)
}

function netOf(rows: GlRow[], accountId: string) {
  const accountRows = rowsOfAccount(rows, accountId)
  return subMoney(sumColumn(accountRows, 'debit'), sumColumn(accountRows, 'credit'), 'KWD')
}

function debitOf(rows: GlRow[], accountId: string) {
  return sumColumn(rowsOfAccount(rows, accountId), 'debit')
}

function creditOf(rows: GlRow[], accountId: string) {
  return sumColumn(rowsOfAccount(rows, accountId), 'credit')
}

function linesOf(
  rows: GlRow[],
  accountId: string,
  column: 'debit' | 'credit',
) {
  return sortAmounts(
    rowsOfAccount(rows, accountId)
      .filter((row) => compareMoney(row[column], '0', 'KWD') > 0)
      .map((row) => row[column]),
  )
}

/** The void reversal rows of a voucher are complete and leave every account at zero. */
async function expectVoucherReversed(voucherType: 'sale', voucherId: string) {
  const rows = await withoutTenant((tx) => tx.select().from(schema.glEntries).where(and(
    eq(schema.glEntries.tenantId, KWD_TENANT_ID),
    eq(schema.glEntries.voucherType, voucherType),
    eq(schema.glEntries.voucherId, voucherId),
  )))
  expect(rows.filter((row) => row.remarks?.startsWith('Reversal:')).length).toBeGreaterThan(0)
  for (const accountId of new Set(rows.map((row) => row.accountId))) {
    const accountRows = rows.filter((row) => row.accountId === accountId)
    expect(sumMoney(
      accountRows.map((row) => subMoney(row.debit, row.credit, 'KWD')),
      'KWD',
    )).toBe('0.000')
  }
}

describe('033 T070 / FR-012: a legacy single-tender sale caps applied store credit (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      connect: async () => {
        const client = await basePool.connect()
        return {
          release: () => client.release(),
          async query(queryOrText: QueryConfig, values?: unknown[]) {
            return client.query(queryOrText, values)
          },
        }
      },
      async query(queryOrText: QueryConfig, values?: unknown[]) {
        const client = await testPool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        {
          id: KWD_TENANT_ID,
          name: 'Credit Store KWD',
          slug: 'credit-store-kwd',
          email: 'credit-kwd@example.com',
          currency: 'KWD',
        },
        {
          id: SAR_TENANT_ID,
          name: 'Credit Store B',
          slug: 'credit-store-b',
          email: 'credit-b@example.com',
          currency: 'SAR',
        },
      ])

      await tx.insert(schema.activities).values([
        {
          id: KWD_BRANCH_ID,
          tenantId: KWD_TENANT_ID,
          name: 'retail',
          businessType: 'retail',
          isDefault: true,
          isActive: true,
        },
        {
          id: SAR_BRANCH_ID,
          tenantId: SAR_TENANT_ID,
          name: 'retail',
          businessType: 'retail',
          isDefault: true,
          isActive: true,
        },
      ])
      await tx.insert(schema.branches).values([
        {
          id: KWD_BRANCH_ID,
          tenantId: KWD_TENANT_ID,
          activityId: KWD_BRANCH_ID,
          name: 'Main',
          code: 'MAIN',
          isDefault: true,
          isActive: true,
        },
        {
          id: SAR_BRANCH_ID,
          tenantId: SAR_TENANT_ID,
          activityId: SAR_BRANCH_ID,
          name: 'Main',
          code: 'MAIN',
          isDefault: true,
          isActive: true,
        },
      ])

      await tx.insert(schema.users).values([
        {
          id: USER_ID,
          tenantId: KWD_TENANT_ID,
          email: 'cashier@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'Cashier',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: TENANT_B_USER_ID,
          tenantId: SAR_TENANT_ID,
          email: 'cashier-b@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'Cashier B',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
      ])

      await tx.insert(schema.warehouses).values([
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
          name: 'Main B',
          code: 'MAIN-B',
          isDefault: true,
        },
      ])

      await tx.insert(schema.items).values([
        {
          id: KWD_ITEM_ID,
          tenantId: KWD_TENANT_ID,
          name: 'Regular item',
          sku: 'REG-10',
          sellingPrice: '10.000',
          costPrice: '0.001',
          trackStock: false,
          trackSerialNumbers: false,
        },
        {
          id: REGULAR_ITEM_ID,
          tenantId: KWD_TENANT_ID,
          name: 'Regular item 2',
          sku: 'REG-2',
          sellingPrice: '2.000',
          costPrice: '0.001',
          trackStock: false,
          trackSerialNumbers: false,
        },
        {
          id: GIFT_CARD_ITEM_ID,
          tenantId: KWD_TENANT_ID,
          name: 'Gift card',
          sku: 'GIFT',
          sellingPrice: '10.999',
          isGiftCard: true,
          trackStock: false,
        },
        {
          id: SAR_ITEM_ID,
          tenantId: SAR_TENANT_ID,
          name: 'Tenant B item',
          sku: 'B-REG-10',
          sellingPrice: '10.000',
          costPrice: '0.001',
          trackStock: false,
          trackSerialNumbers: false,
        },
      ])

      await tx.insert(schema.customers).values([
        { id: CUSTOMER_ID, tenantId: KWD_TENANT_ID, name: 'KWD Credit Customer', balance: INITIAL_CREDIT },
        { id: SAR_CUSTOMER_ID, tenantId: SAR_TENANT_ID, name: 'Tenant B Credit Customer', balance: TENANT_B_BALANCE },
      ])

      await seedLedger(tx, KWD_LEDGER)
      await seedLedger(tx, SAR_LEDGER)

      await openShiftForCashier(tx, {
        tenantId: KWD_TENANT_ID,
        branchId: KWD_BRANCH_ID,
        warehouseId: KWD_WAREHOUSE_ID,
        posProfileId: KWD_POS_PROFILE_ID,
        shiftId: KWD_SHIFT_ID,
        userId: USER_ID,
      })
      await openShiftForCashier(tx, {
        tenantId: SAR_TENANT_ID,
        branchId: SAR_BRANCH_ID,
        warehouseId: SAR_WAREHOUSE_ID,
        posProfileId: SAR_POS_PROFILE_ID,
        shiftId: SAR_SHIFT_ID,
        userId: TENANT_B_USER_ID,
      })

      const seededUsers = await tx
        .select({
          tenantId: schema.users.tenantId,
          accessMode: schema.users.accessMode,
          isActive: schema.users.isActive,
        })
        .from(schema.users)
      expect(seededUsers).toHaveLength(2)
      expect(seededUsers).toEqual(expect.arrayContaining([
        { tenantId: KWD_TENANT_ID, accessMode: 'company', isActive: true },
        { tenantId: SAR_TENANT_ID, accessMode: 'company', isActive: true },
      ]))
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession(KWD_TENANT_ID))
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)

    await withoutTenant(async (tx) => {
      await tx.delete(schema.stockMovements)
      await tx.delete(schema.warehouseStock)
      await tx.update(schema.items).set({ trackStock: false })
      for (const ledger of [KWD_LEDGER, SAR_LEDGER]) {
        await tx.update(schema.accountingSettings)
          .set({ autoPostSales: true, defaultAdvanceReceivedAccountId: ledger.accounts.advance })
          .where(eq(schema.accountingSettings.id, ledger.settingsId))
      }
      await tx.update(schema.customers)
        .set({ balance: INITIAL_CREDIT })
        .where(eq(schema.customers.id, CUSTOMER_ID))
      await tx.update(schema.customers)
        .set({ balance: TENANT_B_BALANCE })
        .where(eq(schema.customers.id, SAR_CUSTOMER_ID))
      await tx.delete(schema.glEntries)
      await tx.update(schema.chartOfAccounts).set({ balance: '0.000' })
      await tx.delete(schema.posPaymentAttempts)
      await tx.delete(schema.refunds)
      await tx.delete(schema.loyaltyTransactions)
      await tx.delete(schema.customerCreditTransactions)
      await tx.delete(schema.payments)
      await tx.delete(schema.saleItems)
      await tx.delete(schema.giftCardTransactions)
      await tx.delete(schema.giftCards)
      await tx.delete(schema.sales)
      await tx.delete(schema.idempotencyKeys)
    })
  })

  it('caps 15.000 requested credit at 9.000 after 1.000 cash and posts two distinct AR credits', async () => {
    expect(await customerBalanceOf()).toBe('15.000')

    const response = await requestCustomerSale(10, { amountPaid: 1, creditAmount: 15 })
    expect(response.status).toBe(200)
    const { id: saleId } = (await response.json()) as { id: string }

    const rows = await saleVoucherRows(saleId)
    expect(rows.length).toBeGreaterThan(0)
    expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))

    const { receivable, cash, advance } = KWD_LEDGER.accounts
    const receivableCreditRows = rowsOfAccount(rows, receivable)
      .filter((row) => compareMoney(row.credit, '0', 'KWD') > 0)

    expect(netOf(rows, receivable)).toBe('0.000')
    expect(linesOf(rows, receivable, 'debit')).toEqual(['10.000'])
    expect(linesOf(rows, receivable, 'credit')).toEqual(['1.000', '9.000'])
    expect(receivableCreditRows).toHaveLength(2)
    expect(netOf(rows, cash)).toBe('1.000')
    expect(debitOf(rows, advance)).toBe('9.000')
    expect(creditOf(rows, advance)).toBe('0.000')

    expect(await saleRecord(saleId)).toMatchObject({ changeAmount: '0.000' })
    expect(await creditPaymentRows(saleId)).toEqual([
      { method: 'credit', amount: '9.000', appliedAmount: '9.000' },
    ])
    expect(await walletRowsOfSale(saleId)).toEqual([
      { type: 'use', amount: '9.000', balanceAfter: '6.000' },
    ])
    expect(await customerBalanceOf()).toBe('6.000')
  })

  it.each([false, true])(
    'caps 12.000 requested credit to 9.000 with 1.000 cash when addOverpaymentToCredit is %s',
    async (addOverpaymentToCredit) => {
      const response = await requestCustomerSale(10, {
        amountPaid: 1,
        creditAmount: 12,
        addOverpaymentToCredit,
      })
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }

      const rows = await saleVoucherRows(saleId)
      expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
      expect(netOf(rows, KWD_LEDGER.accounts.receivable)).toBe('0.000')
      expect(linesOf(rows, KWD_LEDGER.accounts.receivable, 'credit')).toEqual(['1.000', '9.000'])
      expect(debitOf(rows, KWD_LEDGER.accounts.advance)).toBe('9.000')
      expect(creditOf(rows, KWD_LEDGER.accounts.advance)).toBe('0.000')

      expect(await creditPaymentRows(saleId)).toEqual([
        { method: 'credit', amount: '9.000', appliedAmount: '9.000' },
      ])
      expect(await walletRowsOfSale(saleId)).toEqual([
        { type: 'use', amount: '9.000', balanceAfter: '6.000' },
      ])
      expect(await customerBalanceOf()).toBe('6.000')
    },
  )

  it('caps 12.000 requested credit to 10.000 with no cash and leaves 5.000', async () => {
    const response = await requestCustomerSale(10, { amountPaid: 0, creditAmount: 12 })
    expect(response.status).toBe(200)
    const { id: saleId } = (await response.json()) as { id: string }

    const rows = await saleVoucherRows(saleId)
    const { receivable, cash, advance } = KWD_LEDGER.accounts
    expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
    expect(netOf(rows, receivable)).toBe('0.000')
    expect(linesOf(rows, receivable, 'credit')).toEqual(['10.000'])
    expect(netOf(rows, cash)).toBe('0.000')
    expect(debitOf(rows, advance)).toBe('10.000')
    expect(creditOf(rows, advance)).toBe('0.000')

    expect(await saleRecord(saleId)).toMatchObject({
      paymentMethod: 'credit',
      changeAmount: '0.000',
    })
    expect(await creditPaymentRows(saleId)).toEqual([
      { method: 'credit', amount: '10.000', appliedAmount: '10.000' },
    ])
    expect(await walletRowsOfSale(saleId)).toEqual([
      { type: 'use', amount: '10.000', balanceAfter: '5.000' },
    ])
    expect(await customerBalanceOf()).toBe('5.000')
  })

  it('replays an idempotent capped sale with the same id and one set of effects', async () => {
    const key = randomUUID()
    const payment = { amountPaid: 1, creditAmount: 12 }

    const first = await requestCustomerSale(10, payment, key)
    expect(first.status).toBe(200)
    const firstBody = (await first.json()) as { id: string }

    const second = await requestCustomerSale(10, payment, key)
    expect(second.status).toBe(200)
    const secondBody = (await second.json()) as { id: string }
    expect(secondBody.id).toBe(firstBody.id)

    const sales = await withoutTenant((tx) => tx.select({ id: schema.sales.id }).from(schema.sales)
      .where(eq(schema.sales.tenantId, KWD_TENANT_ID)))
    expect(sales).toHaveLength(1)
    expect(await creditPaymentRows(firstBody.id)).toEqual([
      { method: 'credit', amount: '9.000', appliedAmount: '9.000' },
    ])
    expect(await walletRowsOfSale(firstBody.id)).toEqual([
      { type: 'use', amount: '9.000', balanceAfter: '6.000' },
    ])
    expect(await customerBalanceOf()).toBe('6.000')

    const glRows = await withoutTenant((tx) => tx.select().from(schema.glEntries)
      .where(eq(schema.glEntries.tenantId, KWD_TENANT_ID)))
    expect(glRows).toHaveLength(6)
    expect(sumColumn(glRows, 'debit')).toBe('20.000')
    expect(sumColumn(glRows, 'debit')).toBe(sumColumn(glRows, 'credit'))
    expect(new Set(glRows.map((row) => row.voucherId))).toEqual(new Set([firstBody.id]))
  })

  it('uses no credit when the cash covers the bill and the balance is zero', async () => {
    await withoutTenant((tx) => tx.update(schema.customers)
      .set({ balance: '0.000' })
      .where(eq(schema.customers.id, CUSTOMER_ID)))

    const response = await requestCustomerSale(10, { amountPaid: 10, creditAmount: 5 })
    expect(response.status).toBe(200)
    const { id: saleId } = (await response.json()) as { id: string }

    expect(await saleRecord(saleId)).toMatchObject({ changeAmount: '0.000' })
    expect(await creditPaymentRows(saleId)).toEqual([])
    expect(await walletRowsOfSale(saleId)).toEqual([])
    expect(await customerBalanceOf()).toBe('0.000')
    expect(await paymentsOfSale(saleId)).toEqual([
      { method: 'cash', amount: '10.000', appliedAmount: '10.000' },
    ])
  })

  it('gives the excess cash back as 2.000 change when no overpayment credit is elected', async () => {
    const response = await requestCustomerSale(10, {
      amountPaid: 12,
      creditAmount: 5,
      addOverpaymentToCredit: false,
    })
    expect(response.status).toBe(200)
    const { id: saleId } = (await response.json()) as { id: string }

    expect(await saleRecord(saleId)).toMatchObject({ changeAmount: '2.000' })
    expect(await creditPaymentRows(saleId)).toEqual([])
    expect(await walletRowsOfSale(saleId)).toEqual([])
    expect(await customerBalanceOf()).toBe('15.000')
    expect(await paymentsOfSale(saleId)).toEqual([
      { method: 'cash', amount: '12.000', appliedAmount: '10.000' },
    ])
  })

  it('credits the 2.000 overpayment as an advance and consumes no credit when elected', async () => {
    const response = await requestCustomerSale(10, {
      amountPaid: 12,
      creditAmount: 5,
      addOverpaymentToCredit: true,
    })
    expect(response.status).toBe(200)
    const { id: saleId } = (await response.json()) as { id: string }

    expect(await saleRecord(saleId)).toMatchObject({ changeAmount: '0.000' })
    const rows = await saleVoucherRows(saleId)
    expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
    expect(creditOf(rows, KWD_LEDGER.accounts.advance)).toBe('2.000')
    expect(await creditPaymentRows(saleId)).toEqual([])

    const wallet = await walletRowsOfSale(saleId)
    expect(wallet).toEqual([
      { type: 'overpayment', amount: '2.000', balanceAfter: '17.000' },
    ])
    expect(wallet.some((row) => row.type === 'use')).toBe(false)
    expect(await customerBalanceOf()).toBe('17.000')
  })

  it('consumes the exact 9.000 capped credit when the balance equals the cap', async () => {
    await withoutTenant((tx) => tx.update(schema.customers)
      .set({ balance: '9.000' })
      .where(eq(schema.customers.id, CUSTOMER_ID)))

    const response = await requestCustomerSale(10, { amountPaid: 1, creditAmount: 12 })
    expect(response.status).toBe(200)
    const { id: saleId } = (await response.json()) as { id: string }

    expect(await creditPaymentRows(saleId)).toEqual([
      { method: 'credit', amount: '9.000', appliedAmount: '9.000' },
    ])
    expect(await walletRowsOfSale(saleId)).toEqual([
      { type: 'use', amount: '9.000', balanceAfter: '0.000' },
    ])
    expect(await customerBalanceOf()).toBe('0.000')
  })

  it('refuses the sale when the balance is one fil short of the capped credit and writes nothing', async () => {
    await withoutTenant((tx) => tx.update(schema.customers)
      .set({ balance: '8.999' })
      .where(eq(schema.customers.id, CUSTOMER_ID)))
    const before = await tenantWrites(KWD_TENANT_ID)

    const response = await requestCustomerSale(10, { amountPaid: 1, creditAmount: 12 })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'Insufficient customer credit balance' })
    expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
    expect(await customerBalanceOf()).toBe('8.999')
  })

  it('refuses a walk-in sale that carries credit and writes nothing', async () => {
    const before = await tenantWrites(KWD_TENANT_ID)

    const response = await createSale(saleRequest({
      warehouseId: KWD_WAREHOUSE_ID,
      cartItems: [{ itemId: KWD_ITEM_ID, name: 'Regular item', quantity: 1, unitPrice: 10 }],
      subtotal: 10,
      tax: 0,
      total: 10,
      paymentMethod: 'cash',
      amountPaid: 10,
      creditAmount: 5,
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: 'A customer is required to use or add store credit',
    })
    expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
    expect(await customerBalanceOf()).toBe('15.000')
  })

  it('caps credit even when auto-posting is off and writes no ledger entries', async () => {
    await withoutTenant((tx) => tx.update(schema.accountingSettings)
      .set({ autoPostSales: false })
      .where(eq(schema.accountingSettings.id, KWD_LEDGER.settingsId)))

    const response = await requestCustomerSale(10, { amountPaid: 1, creditAmount: 12 })
    expect(response.status).toBe(200)
    const { id: saleId } = (await response.json()) as { id: string }

    expect(await creditPaymentRows(saleId)).toEqual([
      { method: 'credit', amount: '9.000', appliedAmount: '9.000' },
    ])
    expect(await walletRowsOfSale(saleId)).toEqual([
      { type: 'use', amount: '9.000', balanceAfter: '6.000' },
    ])
    expect(await customerBalanceOf()).toBe('6.000')
    const glRows = await withoutTenant((tx) => tx.select().from(schema.glEntries)
      .where(eq(schema.glEntries.tenantId, KWD_TENANT_ID)))
    expect(glRows).toHaveLength(0)
  })

  it('keeps a tenant A sale away from the sales, payments, credit and ledger of tenant B', async () => {
    const beforeB = await tenantWrites(SAR_TENANT_ID)
    expect(beforeB.sales).toHaveLength(0)
    expect(beforeB.payments).toHaveLength(0)
    expect(beforeB.customerCreditTransactions).toHaveLength(0)
    expect(beforeB.glEntries).toHaveLength(0)
    expect(await customerBalanceOf(SAR_CUSTOMER_ID)).toBe('25.000')

    const response = await requestCustomerSale(10, { amountPaid: 1, creditAmount: 12 })
    expect(response.status).toBe(200)
    const { id: saleId } = (await response.json()) as { id: string }

    expect(await creditPaymentRows(saleId)).toEqual([
      { method: 'credit', amount: '9.000', appliedAmount: '9.000' },
    ])
    expect(await customerBalanceOf()).toBe('6.000')
    expect((await tenantWrites(KWD_TENANT_ID)).sales).toHaveLength(1)

    expect(await tenantWrites(SAR_TENANT_ID)).toEqual(beforeB)
    expect(await customerBalanceOf(SAR_CUSTOMER_ID)).toBe('25.000')
  })

  it('refuses a tenant A sale that names a tenant B customer and writes nothing in either tenant', async () => {
    const beforeA = await tenantWrites(KWD_TENANT_ID)
    const beforeB = await tenantWrites(SAR_TENANT_ID)
    expect(beforeA).toEqual({
      sales: [],
      payments: [],
      customerCreditTransactions: [],
      glEntries: [],
      idempotencyKeys: [],
    })
    expect(beforeB).toEqual(beforeA)

    const response = await requestCustomerSale(10, {
      customerId: SAR_CUSTOMER_ID,
      amountPaid: 5,
      creditAmount: 5,
    }, randomUUID())

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'Invalid customer' })
    expect(await tenantWrites(KWD_TENANT_ID)).toEqual(beforeA)
    expect(await tenantWrites(SAR_TENANT_ID)).toEqual(beforeB)
    expect(await customerBalanceOf(CUSTOMER_ID)).toBe('15.000')
    expect(await customerBalanceOf(SAR_CUSTOMER_ID)).toBe('25.000')
  })

  it('restores the capped credit and reverses the sale voucher on void', async () => {
    const response = await requestCustomerSale(10, { amountPaid: 1, creditAmount: 12 })
    expect(response.status).toBe(200)
    const { id: saleId } = (await response.json()) as { id: string }
    expect(await customerBalanceOf()).toBe('6.000')

    const voidResponse = await voidSale(
      new NextRequest('http://localhost/api/sales', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voidReason: 'Test void' }),
      }),
      { params: Promise.resolve({ id: saleId }) },
    )
    expect(voidResponse.status).toBe(200)
    expect(await customerBalanceOf()).toBe('15.000')
    await expectVoucherReversed('sale', saleId)
  })

  it('does not silently cap a tender-list sale and refuses it with no side effects', async () => {
    const before = await tenantWrites(KWD_TENANT_ID)

    const response = await createSale(saleRequest({
      customerId: CUSTOMER_ID,
      warehouseId: KWD_WAREHOUSE_ID,
      cartItems: [{ itemId: KWD_ITEM_ID, name: 'Regular item', quantity: 1, unitPrice: 10 }],
      subtotal: 10,
      tax: 0,
      total: 10,
      creditAmount: 12,
      payments: [{ method: 'cash', amount: 1 }],
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'TENDERS_EXCEED_TOTAL' })
    expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
    expect(await customerBalanceOf()).toBe('15.000')
  })

  it('keeps the full 2.000 credit on a new gift-card cart and gives the 0.236 excess as change', async () => {
    const response = await requestCustomerSale(12.999, {
      amountPaid: 11.235,
      creditAmount: 2,
      addOverpaymentToCredit: false,
      cartItems: [
        { itemId: GIFT_CARD_ITEM_ID, name: 'Gift card', quantity: 1, unitPrice: 10.999 },
        { itemId: REGULAR_ITEM_ID, name: 'Regular item', quantity: 1, unitPrice: 2 },
      ],
    })
    expect(response.status).toBe(200)
    const { id: saleId } = (await response.json()) as { id: string }

    expect(await saleRecord(saleId)).toMatchObject({ changeAmount: '0.236' })
    expect(await creditPaymentRows(saleId)).toEqual([
      { method: 'credit', amount: '2.000', appliedAmount: '2.000' },
    ])
    expect(await walletRowsOfSale(saleId)).toEqual([
      { type: 'use', amount: '2.000', balanceAfter: '13.000' },
    ])
    expect(await customerBalanceOf()).toBe('13.000')

    const rows = await saleVoucherRows(saleId)
    expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
    expect(netOf(rows, KWD_LEDGER.accounts.receivable)).toBe('0.000')
    expect(debitOf(rows, KWD_LEDGER.accounts.advance)).toBe('2.000')
    expect(creditOf(rows, KWD_LEDGER.accounts.advance)).toBe('0.000')
  })

  it('does not cap credit on a gift_card tender and consumes the full 12.000', async () => {
    await withoutTenant((tx) => tx.insert(schema.giftCards).values({
      id: GIFT_CARD_ID,
      tenantId: KWD_TENANT_ID,
      cardNumber: 'GC-000001',
      initialBalance: '5.000',
      currentBalance: '5.000',
      status: 'active',
    }))

    const response = await requestCustomerSale(10, {
      paymentMethod: 'gift_card',
      giftCardId: GIFT_CARD_ID,
      amountPaid: 5,
      creditAmount: 12,
    })
    expect(response.status).toBe(200)
    const { id: saleId } = (await response.json()) as { id: string }

    expect(await creditPaymentRows(saleId)).toEqual([
      { method: 'credit', amount: '12.000', appliedAmount: '10.000' },
    ])
    expect(await walletRowsOfSale(saleId)).toEqual([
      { type: 'use', amount: '12.000', balanceAfter: '3.000' },
    ])
    expect(await customerBalanceOf()).toBe('3.000')

    const [card] = await withoutTenant((tx) => tx
      .select({ currentBalance: schema.giftCards.currentBalance, status: schema.giftCards.status })
      .from(schema.giftCards)
      .where(eq(schema.giftCards.id, GIFT_CARD_ID)))
    expect(card).toEqual({ currentBalance: '0.000', status: 'used' })

    const cardTransactions = await withoutTenant((tx) => tx
      .select({
        type: schema.giftCardTransactions.type,
        amount: schema.giftCardTransactions.amount,
        balanceAfter: schema.giftCardTransactions.balanceAfter,
      })
      .from(schema.giftCardTransactions)
      .where(and(
        eq(schema.giftCardTransactions.tenantId, KWD_TENANT_ID),
        eq(schema.giftCardTransactions.giftCardId, GIFT_CARD_ID),
      )))
    expect(cardTransactions).toEqual([
      { type: 'redemption', amount: '5.000', balanceAfter: '0.000' },
    ])

    const rows = await saleVoucherRows(saleId)
    expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
    expect(debitOf(rows, KWD_LEDGER.accounts.advance)).toBe('12.000')
    expect(linesOf(rows, KWD_LEDGER.accounts.receivable, 'credit')).toEqual(['5.000', '12.000'])
  })

  it('refuses a return that carries credit under a required idempotency key and writes nothing', async () => {
    const before = await tenantWrites(KWD_TENANT_ID)

    const response = await createSale(saleRequest({
      isReturn: true,
      customerId: CUSTOMER_ID,
      warehouseId: KWD_WAREHOUSE_ID,
      cartItems: [{ itemId: KWD_ITEM_ID, name: 'Regular item', quantity: -1, unitPrice: 10 }],
      subtotal: -10,
      tax: 0,
      total: -10,
      creditAmount: 1,
    }, randomUUID()))

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'A return cannot carry a payment' })
    expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
    expect(await customerBalanceOf()).toBe('15.000')
  })

  it('does not cap an attempt-backed sale and rejects a tampered creditAmount', async () => {
    // A protected attempt needs a physical terminal leg to reach 'approved'
    // in terminalState, so the 1.000 non-credit tender is carried on a card.
    const identity = { terminalId: 'POS-1', businessDate: '2026-12-18' }
    const attemptKey = randomUUID()
    const idempotencyKey = attemptKey
    await withoutTenant((tx) => tx.insert(schema.posPaymentAttempts).values({
      tenantId: KWD_TENANT_ID,
      branchId: KWD_BRANCH_ID,
      attemptKey,
      actor: USER_ID,
      terms: {
        action: 'protect_payment',
        operation: 'pos_sale',
        attemptKey,
        posOpeningEntryId: KWD_SHIFT_ID,
        currency: 'KWD',
        total: '10.000',
        depositApplied: '0',
        creditAmount: '9.000',
        loyaltyPointsRedeemed: 0,
        payments: [{ method: 'card', amount: '1.000', ...identity }],
      },
      amount: '10.000',
      currency: 'KWD',
      state: 'approved',
      results: {
        evidence: {
          0: {
            outcome: 'approved',
            reference: randomUUID(),
            actualAmount: '1.000',
            currency: 'KWD',
          },
        },
      },
    }))
    const before = await tenantWrites(KWD_TENANT_ID)

    const response = await requestCustomerSale(10, {
      paymentMethod: 'card',
      amountPaid: 1,
      creditAmount: 12,
      attemptKey,
      posOpeningEntryId: KWD_SHIFT_ID,
    }, idempotencyKey)

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'POS_ATTEMPT_TERMS' })
    expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
    expect(await customerBalanceOf()).toBe('15.000')

    await withoutTenant(async (tx) => {
      const keys = await tx.select().from(schema.idempotencyKeys).where(and(
        eq(schema.idempotencyKeys.tenantId, KWD_TENANT_ID),
        eq(schema.idempotencyKeys.key, idempotencyKey),
      ))
      expect(keys).toHaveLength(0)

      const sales = await tx.select().from(schema.sales)
        .where(eq(schema.sales.tenantId, KWD_TENANT_ID))
      expect(sales).toHaveLength(0)
      const payments = await tx.select().from(schema.payments)
        .where(eq(schema.payments.tenantId, KWD_TENANT_ID))
      expect(payments).toHaveLength(0)
      const creditTransactions = await tx.select().from(schema.customerCreditTransactions)
        .where(eq(schema.customerCreditTransactions.tenantId, KWD_TENANT_ID))
      expect(creditTransactions).toHaveLength(0)
      const glEntries = await tx.select().from(schema.glEntries)
        .where(eq(schema.glEntries.tenantId, KWD_TENANT_ID))
      expect(glEntries).toHaveLength(0)

      const [attempt] = await tx
        .select({ state: schema.posPaymentAttempts.state, saleId: schema.posPaymentAttempts.saleId })
        .from(schema.posPaymentAttempts)
        .where(eq(schema.posPaymentAttempts.attemptKey, attemptKey))
      expect(attempt).toEqual({ state: 'approved', saleId: null })
    })
  })

  describe('FR-013 mixed gift-card retained excess', () => {
    const mixedCartItems = [
      { itemId: GIFT_CARD_ITEM_ID, name: 'Gift card', quantity: 1, unitPrice: 10.999 },
      { itemId: REGULAR_ITEM_ID, name: 'Regular item', quantity: 1, unitPrice: 2 },
    ]

    function requestCoreMixedSale(idempotencyKey?: string) {
      return requestCustomerSale(12.999, {
        amountPaid: 11.235,
        creditAmount: 2,
        addOverpaymentToCredit: true,
        cartItems: mixedCartItems,
      }, idempotencyKey)
    }

    async function issuedGiftCardsOfSale(saleId: string) {
      return withoutTenant((tx) => tx
        .select({
          id: schema.giftCards.id,
          initialBalance: schema.giftCards.initialBalance,
          currentBalance: schema.giftCards.currentBalance,
          status: schema.giftCards.status,
        })
        .from(schema.giftCards)
        .where(and(
          eq(schema.giftCards.tenantId, KWD_TENANT_ID),
          eq(schema.giftCards.purchaseSaleId, saleId),
        )))
    }

    async function giftCardSaleVoucherRows(saleId: string) {
      return withoutTenant((tx) => tx
        .select()
        .from(schema.glEntries)
        .where(and(
          eq(schema.glEntries.tenantId, KWD_TENANT_ID),
          eq(schema.glEntries.voucherType, 'gift_card_sale'),
          eq(schema.glEntries.voucherId, saleId),
        )))
    }

    async function tenantSnapshot(tenantId: string) {
      const writes = await tenantWrites(tenantId)
      const giftCards = await withoutTenant((tx) => tx
        .select()
        .from(schema.giftCards)
        .where(eq(schema.giftCards.tenantId, tenantId))
        .orderBy(schema.giftCards.id))
      return { ...writes, giftCards }
    }

    async function expectVoucherNetZero(
      voucherType: 'sale' | 'gift_card_sale',
      voucherId: string,
    ) {
      const rows = await withoutTenant((tx) => tx
        .select()
        .from(schema.glEntries)
        .where(and(
          eq(schema.glEntries.tenantId, KWD_TENANT_ID),
          eq(schema.glEntries.voucherType, voucherType),
          eq(schema.glEntries.voucherId, voucherId),
        )))
      expect(rows.length).toBeGreaterThan(0)
      expect(rows.filter((row) => row.remarks?.startsWith('Reversal:')).length).toBeGreaterThan(0)
      for (const accountId of new Set(rows.map((row) => row.accountId))) {
        expect(netOf(rows, accountId)).toBe('0.000')
      }
    }

    it('books the 0.236 mixed gift-card excess once and replays idempotently', async () => {
      const idempotencyKey = randomUUID()
      const first = await requestCoreMixedSale(idempotencyKey)
      expect(first.status).toBe(200)
      const { id: saleId } = (await first.json()) as { id: string }

      const replayed = await requestCoreMixedSale(idempotencyKey)
      expect(replayed.status).toBe(200)
      const replayedBody = (await replayed.json()) as { id: string }
      expect(replayedBody.id).toBe(saleId)

      const creditRows = await creditPaymentRows(saleId)
      expect(creditRows).toHaveLength(1)
      expect(creditRows).toEqual([
        { method: 'credit', amount: '2.000', appliedAmount: '2.000' },
      ])
      expect(creditRows[0].amount).not.toBe('1.764')
      expect(creditRows[0].appliedAmount).not.toBe('1.764')

      expect(await saleRecord(saleId)).toMatchObject({ changeAmount: '0.000' })
      expect(await walletRowsOfSale(saleId)).toEqual([
        { type: 'overpayment', amount: '0.236', balanceAfter: '13.236' },
        { type: 'use', amount: '2.000', balanceAfter: '13.000' },
      ])
      expect(await customerBalanceOf()).toBe('13.236')

      const cards = await issuedGiftCardsOfSale(saleId)
      expect(cards).toHaveLength(1)
      expect(cards[0]).toMatchObject({
        initialBalance: '10.999',
        currentBalance: '10.999',
        status: 'active',
      })

      const rows = await saleVoucherRows(saleId)
      const { receivable, advance, cash, giftCard } = KWD_LEDGER.accounts
      expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
      expect(netOf(rows, receivable)).toBe('0.000')
      expect(linesOf(rows, receivable, 'debit')).toEqual(['2.000'])
      expect(linesOf(rows, receivable, 'credit')).toEqual(['2.000'])
      expect(debitOf(rows, advance)).toBe('2.000')
      expect(linesOf(rows, advance, 'debit')).toEqual(['2.000'])
      expect(creditOf(rows, advance)).toBe('0.236')
      expect(linesOf(rows, advance, 'credit')).toEqual(['0.236'])
      expect(linesOf(rows, cash, 'debit')).toEqual(['0.236'])
      expect(linesOf(rows, cash, 'credit')).toEqual([])
      expect(debitOf(rows, giftCard)).toBe('0.000')
      expect(creditOf(rows, giftCard)).toBe('0.000')

      const giftCardRows = await giftCardSaleVoucherRows(saleId)
      expect(giftCardRows.length).toBeGreaterThan(0)
      expect(sumColumn(giftCardRows, 'debit')).toBe(sumColumn(giftCardRows, 'credit'))
      expect(linesOf(giftCardRows, cash, 'debit')).toEqual(['10.999'])
      expect(linesOf(giftCardRows, cash, 'credit')).toEqual([])
      expect(linesOf(giftCardRows, giftCard, 'debit')).toEqual([])
      expect(linesOf(giftCardRows, giftCard, 'credit')).toEqual(['10.999'])
      expect(sumMoney([
        debitOf(rows, cash),
        debitOf(giftCardRows, cash),
      ], 'KWD')).toBe('11.235')
    })

    it('retains the 0.236 cash-only overpayment on a mixed gift-card sale', async () => {
      const response = await requestCustomerSale(12.999, {
        amountPaid: 13.235,
        creditAmount: 0,
        addOverpaymentToCredit: true,
        cartItems: mixedCartItems,
      })
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }

      expect(await saleRecord(saleId)).toMatchObject({ changeAmount: '0.000' })
      const rows = await saleVoucherRows(saleId)
      const { receivable, advance, cash, giftCard } = KWD_LEDGER.accounts
      expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
      expect(netOf(rows, receivable)).toBe('0.000')
      expect(debitOf(rows, advance)).toBe('0.000')
      expect(linesOf(rows, advance, 'credit')).toEqual(['0.236'])
      expect(linesOf(rows, cash, 'debit')).toEqual(['2.236'])
      expect(linesOf(rows, cash, 'credit')).toEqual([])

      const giftCardRows = await giftCardSaleVoucherRows(saleId)
      expect(giftCardRows.length).toBeGreaterThan(0)
      expect(sumColumn(giftCardRows, 'debit')).toBe(sumColumn(giftCardRows, 'credit'))
      expect(linesOf(giftCardRows, cash, 'debit')).toEqual(['10.999'])
      expect(linesOf(giftCardRows, cash, 'credit')).toEqual([])
      expect(linesOf(giftCardRows, giftCard, 'debit')).toEqual([])
      expect(linesOf(giftCardRows, giftCard, 'credit')).toEqual(['10.999'])
      expect(sumMoney([
        debitOf(rows, cash),
        debitOf(giftCardRows, cash),
      ], 'KWD')).toBe('13.235')

      expect(await creditPaymentRows(saleId)).toEqual([])
      const wallet = await walletRowsOfSale(saleId)
      expect(wallet.filter((row) => row.type === 'use')).toEqual([])
      expect(wallet).toEqual([
        { type: 'overpayment', amount: '0.236', balanceAfter: '15.236' },
      ])
      expect(await customerBalanceOf()).toBe('15.236')

      const cards = await issuedGiftCardsOfSale(saleId)
      expect(cards).toHaveLength(1)
      expect(cards[0]).toMatchObject({
        initialBalance: '10.999',
        currentBalance: '10.999',
      })
    })

    it('retains the mixed gift-card excess when auto-posting is off and writes no ledger entries', async () => {
      await withoutTenant((tx) => tx.update(schema.accountingSettings)
        .set({ autoPostSales: false })
        .where(eq(schema.accountingSettings.id, KWD_LEDGER.settingsId)))

      const response = await requestCoreMixedSale()
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }

      expect(await creditPaymentRows(saleId)).toEqual([
        { method: 'credit', amount: '2.000', appliedAmount: '2.000' },
      ])
      expect(await customerBalanceOf()).toBe('13.236')

      const cards = await issuedGiftCardsOfSale(saleId)
      expect(cards).toHaveLength(1)
      expect(cards[0]).toMatchObject({
        initialBalance: '10.999',
        currentBalance: '10.999',
      })

      const glRows = await withoutTenant((tx) => tx
        .select()
        .from(schema.glEntries)
        .where(eq(schema.glEntries.tenantId, KWD_TENANT_ID)))
      expect(glRows).toHaveLength(0)
    })

    it('rolls back the mixed gift-card sale when the Customer Advances account is missing', async () => {
      await withoutTenant((tx) => tx.update(schema.accountingSettings)
        .set({ autoPostSales: true, defaultAdvanceReceivedAccountId: null })
        .where(eq(schema.accountingSettings.id, KWD_LEDGER.settingsId)))

      const before = await tenantSnapshot(KWD_TENANT_ID)
      expect(before.sales).toHaveLength(0)
      expect(before.payments).toHaveLength(0)
      expect(before.customerCreditTransactions).toHaveLength(0)
      expect(before.giftCards).toHaveLength(0)
      expect(before.glEntries).toHaveLength(0)
      expect(before.idempotencyKeys).toHaveLength(0)

      const response = await requestCustomerSale(12.999, {
        amountPaid: 13.235,
        creditAmount: 0,
        addOverpaymentToCredit: true,
        cartItems: mixedCartItems,
      }, randomUUID())
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNTS_MISSING' })
      expect(await tenantSnapshot(KWD_TENANT_ID)).toEqual(before)
      expect(await customerBalanceOf()).toBe('15.000')
    })

    it('keeps a tenant A mixed gift-card sale away from every tenant B row', async () => {
      const beforeB = await tenantSnapshot(SAR_TENANT_ID)
      expect(beforeB.sales).toHaveLength(0)
      expect(beforeB.payments).toHaveLength(0)
      expect(beforeB.customerCreditTransactions).toHaveLength(0)
      expect(beforeB.giftCards).toHaveLength(0)
      expect(beforeB.glEntries).toHaveLength(0)
      expect(beforeB.idempotencyKeys).toHaveLength(0)
      expect(await customerBalanceOf(SAR_CUSTOMER_ID)).toBe('25.000')

      const response = await requestCoreMixedSale(randomUUID())
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }

      expect(await creditPaymentRows(saleId)).toEqual([
        { method: 'credit', amount: '2.000', appliedAmount: '2.000' },
      ])
      expect(await customerBalanceOf()).toBe('13.236')
      expect(await customerBalanceOf(SAR_CUSTOMER_ID)).toBe('25.000')
      expect(await tenantSnapshot(SAR_TENANT_ID)).toEqual(beforeB)
    })

    it('voids the mixed gift-card sale: restores credit, closes the card and reverses both vouchers', async () => {
      const response = await requestCoreMixedSale()
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }
      expect(await customerBalanceOf()).toBe('13.236')

      const voidResponse = await voidSale(
        new NextRequest('http://localhost/api/sales', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ voidReason: 'Test void' }),
        }),
        { params: Promise.resolve({ id: saleId }) },
      )
      expect(voidResponse.status).toBe(200)
      expect(await customerBalanceOf()).toBe('15.000')

      const cards = await issuedGiftCardsOfSale(saleId)
      expect(cards).toHaveLength(1)
      expect(cards[0].status).toBe('inactive')

      await expectVoucherNetZero('sale', saleId)
      await expectVoucherNetZero('gift_card_sale', saleId)
    })
  })

  describe('SAL-P06-GIFT: a gift-card-only sale posts its retained cash excess', () => {
    /** Every GL row of the sale, whatever voucher it was booked on. */
    function allVoucherRowsOfSale(saleId: string) {
      return withoutTenant((tx) => tx
        .select()
        .from(schema.glEntries)
        .where(and(
          eq(schema.glEntries.tenantId, KWD_TENANT_ID),
          eq(schema.glEntries.voucherId, saleId),
        )))
    }

    function requestGiftCardOnlySale(idempotencyKey?: string) {
      return requestCustomerSale(10.999, {
        amountPaid: 11.235,
        creditAmount: 0,
        addOverpaymentToCredit: true,
        cartItems: [
          { itemId: GIFT_CARD_ITEM_ID, name: 'Gift card', quantity: 1, unitPrice: 10.999 },
        ],
      }, idempotencyKey)
    }

    /**
     * SAL-P06-GIFT (docs/pospay/handoff/04-SALON.md, "Gift-card-only
     * overpayment"): on a sale whose cart is gift-card items alone,
     * regularTotal is 0, so the posting branch skipped postSaleToGL and the
     * wallet rose by the retained cash excess without the cash-to-Customer-
     * Advances entry both reviewers required on PR #449. FR-013 and the money
     * principle of the constitution (II) require the excess in the ledger
     * exactly once when auto-posting is on: the whole 11.235 of cash posted,
     * the gift-card liability kept at 10.999, a single 0.236 Customer
     * Advances credit, no receivable or income movement, and an idempotent
     * replay with no second posting. The excess may be booked on either
     * voucher of the sale, so the assertions are made over every GL row of
     * the sale instead of one voucher type.
     */
    it('books the 0.236 gift-card-only excess once and replays idempotently', async () => {
      // Fixture guard: the customer opens with exactly the seeded 15.000.
      expect(await customerBalanceOf()).toBe('15.000')

      const idempotencyKey = randomUUID()
      const first = await requestGiftCardOnlySale(idempotencyKey)
      expect(first.status).toBe(200)
      const { id: saleId } = (await first.json()) as { id: string }

      // The drawer kept the whole 11.235 and nothing came back as change.
      expect(await saleRecord(saleId)).toMatchObject({ changeAmount: '0.000' })
      expect(await paymentsOfSale(saleId)).toEqual([
        { method: 'cash', amount: '11.235', appliedAmount: '10.999' },
      ])

      // The wallet rose by the retained excess alone, exactly once.
      expect(await walletRowsOfSale(saleId)).toEqual([
        { type: 'overpayment', amount: '0.236', balanceAfter: '15.236' },
      ])
      expect(await customerBalanceOf()).toBe('15.236')

      // The issued card keeps its full 10.999 value.
      const cards = await withoutTenant((tx) => tx
        .select({
          initialBalance: schema.giftCards.initialBalance,
          currentBalance: schema.giftCards.currentBalance,
          status: schema.giftCards.status,
        })
        .from(schema.giftCards)
        .where(and(
          eq(schema.giftCards.tenantId, KWD_TENANT_ID),
          eq(schema.giftCards.purchaseSaleId, saleId),
        )))
      expect(cards).toHaveLength(1)
      expect(cards[0]).toMatchObject({
        initialBalance: '10.999',
        currentBalance: '10.999',
        status: 'active',
      })

      // The ledger: every voucher of the sale balances on its own, the whole
      // 11.235 of cash is posted once, the card liability stays at 10.999 and
      // the excess is a single 0.236 Customer Advances credit with no
      // receivable and no income on a cart of gift cards alone.
      const rows = await allVoucherRowsOfSale(saleId)
      expect(rows.length).toBeGreaterThan(0)
      for (const voucherType of new Set(rows.map((row) => row.voucherType))) {
        const voucherRows = rows.filter((row) => row.voucherType === voucherType)
        expect(sumColumn(voucherRows, 'debit')).toBe(sumColumn(voucherRows, 'credit'))
      }

      const { receivable, income, cash, advance, giftCard } = KWD_LEDGER.accounts
      expect(debitOf(rows, cash)).toBe('11.235')
      expect(creditOf(rows, cash)).toBe('0.000')
      expect(creditOf(rows, giftCard)).toBe('10.999')
      expect(debitOf(rows, giftCard)).toBe('0.000')
      expect(linesOf(rows, advance, 'credit')).toEqual(['0.236'])
      expect(debitOf(rows, advance)).toBe('0.000')
      expect(netOf(rows, receivable)).toBe('0.000')
      expect(linesOf(rows, receivable, 'debit')).toEqual([])
      expect(linesOf(rows, receivable, 'credit')).toEqual([])
      expect(netOf(rows, income)).toBe('0.000')

      // The replay of the same request is the same sale with no second
      // posting, wallet row or payment.
      const replayed = await requestGiftCardOnlySale(idempotencyKey)
      expect(replayed.status).toBe(200)
      const replayedBody = (await replayed.json()) as { id: string }
      expect(replayedBody.id).toBe(saleId)

      const firstSale = await withoutTenant((tx) => tx
        .select({ id: schema.sales.id })
        .from(schema.sales)
        .where(eq(schema.sales.tenantId, KWD_TENANT_ID)))
      expect(firstSale).toHaveLength(1)
      expect(firstSale[0]?.id).toBe(saleId)

      expect(await walletRowsOfSale(saleId)).toEqual([
        { type: 'overpayment', amount: '0.236', balanceAfter: '15.236' },
      ])
      expect(await paymentsOfSale(saleId)).toHaveLength(1)
      expect(await customerBalanceOf()).toBe('15.236')
      const replayedRows = await allVoucherRowsOfSale(saleId)
      expect(replayedRows).toHaveLength(rows.length)
      expect(linesOf(replayedRows, advance, 'credit')).toEqual(['0.236'])
    })

    /** The reversal of a voucher is complete and leaves every account at zero. */
    async function expectVoucherNetZero(voucherType: 'sale' | 'gift_card_sale', voucherId: string) {
      const rows = await withoutTenant((tx) => tx
        .select()
        .from(schema.glEntries)
        .where(and(
          eq(schema.glEntries.tenantId, KWD_TENANT_ID),
          eq(schema.glEntries.voucherType, voucherType),
          eq(schema.glEntries.voucherId, voucherId),
        )))
      expect(rows.length).toBeGreaterThan(0)
      expect(rows.filter((row) => row.remarks?.startsWith('Reversal:')).length).toBeGreaterThan(0)
      for (const accountId of new Set(rows.map((row) => row.accountId))) {
        expect(netOf(rows, accountId)).toBe('0.000')
      }
    }

    async function giftCardsOfSaleCount(saleId: string) {
      const cards = await withoutTenant((tx) => tx
        .select({ id: schema.giftCards.id })
        .from(schema.giftCards)
        .where(and(
          eq(schema.giftCards.tenantId, KWD_TENANT_ID),
          eq(schema.giftCards.purchaseSaleId, saleId),
        )))
      return cards.length
    }

    it('writes no ledger entries for the gift-card-only excess when auto-posting is off', async () => {
      await withoutTenant((tx) => tx.update(schema.accountingSettings)
        .set({ autoPostSales: false })
        .where(eq(schema.accountingSettings.id, KWD_LEDGER.settingsId)))

      const response = await requestGiftCardOnlySale()
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }

      // The wallet still keeps the retained excess; with auto-posting off the
      // tenant writes no voucher at all, not even the voucher of the gift
      // cards.
      expect(await walletRowsOfSale(saleId)).toEqual([
        { type: 'overpayment', amount: '0.236', balanceAfter: '15.236' },
      ])
      expect(await customerBalanceOf()).toBe('15.236')

      const glRows = await withoutTenant((tx) => tx.select().from(schema.glEntries)
        .where(eq(schema.glEntries.tenantId, KWD_TENANT_ID)))
      expect(glRows).toHaveLength(0)
    })

    it('rolls back the gift-card-only sale when the Customer Advances account is missing', async () => {
      await withoutTenant((tx) => tx.update(schema.accountingSettings)
        .set({ autoPostSales: true, defaultAdvanceReceivedAccountId: null })
        .where(eq(schema.accountingSettings.id, KWD_LEDGER.settingsId)))

      const before = await tenantWrites(KWD_TENANT_ID)

      const response = await requestGiftCardOnlySale(randomUUID())
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNTS_MISSING' })
      expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
      expect(await customerBalanceOf()).toBe('15.000')
      const cardsAfter = await withoutTenant((tx) => tx
        .select({ id: schema.giftCards.id })
        .from(schema.giftCards)
        .where(eq(schema.giftCards.tenantId, KWD_TENANT_ID)))
      expect(cardsAfter).toHaveLength(0)
    })

    it('gives the 0.236 gift-card-only excess back as change with no wallet or advance posting', async () => {
      const response = await requestCustomerSale(10.999, {
        amountPaid: 11.235,
        creditAmount: 0,
        addOverpaymentToCredit: false,
        cartItems: [
          { itemId: GIFT_CARD_ITEM_ID, name: 'Gift card', quantity: 1, unitPrice: 10.999 },
        ],
      })
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }

      expect(await saleRecord(saleId)).toMatchObject({ changeAmount: '0.236' })
      expect(await paymentsOfSale(saleId)).toEqual([
        { method: 'cash', amount: '11.235', appliedAmount: '10.999' },
      ])
      expect(await walletRowsOfSale(saleId)).toEqual([])
      expect(await customerBalanceOf()).toBe('15.000')

      // Nothing is booked as an advance and the card liability stays 10.999.
      // The cash of the ledger equals the cash of the drawer after the change
      // left it, whatever voucher carries the change line after the fix.
      const rows = await allVoucherRowsOfSale(saleId)
      expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
      const { receivable, cash, advance, giftCard } = KWD_LEDGER.accounts
      expect(creditOf(rows, giftCard)).toBe('10.999')
      expect(debitOf(rows, advance)).toBe('0.000')
      expect(creditOf(rows, advance)).toBe('0.000')
      expect(netOf(rows, receivable)).toBe('0.000')
      expect(subMoney(debitOf(rows, cash), creditOf(rows, cash), 'KWD')).toBe('10.999')
    })

    /**
     * Red on the unposted implementation for the same root cause as the
     * booking test: the sale voucher does not exist to be reversed, so the
     * reversal of both vouchers is only provable after the fix lands.
     */
    it('voids the gift-card-only sale: restores credit, closes the card and reverses both vouchers', async () => {
      const response = await requestGiftCardOnlySale()
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }
      expect(await customerBalanceOf()).toBe('15.236')

      const voidResponse = await voidSale(
        new NextRequest('http://localhost/api/sales', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ voidReason: 'Test void' }),
        }),
        { params: Promise.resolve({ id: saleId }) },
      )
      expect(voidResponse.status).toBe(200)
      expect(await customerBalanceOf()).toBe('15.000')
      expect(await giftCardsOfSaleCount(saleId)).toBe(1)

      const cards = await withoutTenant((tx) => tx
        .select({ status: schema.giftCards.status })
        .from(schema.giftCards)
        .where(and(
          eq(schema.giftCards.tenantId, KWD_TENANT_ID),
          eq(schema.giftCards.purchaseSaleId, saleId),
        )))
      expect(cards[0]).toMatchObject({ status: 'inactive' })

      await expectVoucherNetZero('sale', saleId)
      await expectVoucherNetZero('gift_card_sale', saleId)
    })
  })
})
