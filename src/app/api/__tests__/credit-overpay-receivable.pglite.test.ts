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
import { storedInvoiceDiscountShares } from '@/lib/pos/gift-discount'
import { parseSaleReturnPreviewRequest, previewSaleReturn } from '@/lib/uom/returns'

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

jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual('@/lib/utils/activity-log'),
  logActivity: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant, withTenant, type TenantDb } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { compareMoney, subMoney, sumMoney } from '@/lib/money'
import { postSaleToGL } from '@/lib/accounting/auto-post'
import { appendDepositEvent } from '@/lib/appointments/deposits/posting'
import { reserveFixture } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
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

  /**
   * The fixtures of the deposit tests (SAL-P06-GIFT): their collected deposits
   * carry the id of the sale that applied them, so the shared reset deletes
   * their rows before it deletes the sales.
   */
  const depositFixture: {
    company?: Awaited<ReturnType<typeof seedDepositCompany>>
    warehouseId?: string
    giftItemId?: string
    regularItemId?: string
    giftAppointmentId?: string
    mixedAppointmentId?: string
    incomeAccountId?: string
    receivableAccountId?: string
    giftLiabilityAccountId?: string
  } = {}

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
      // The deposits of the deposit tests name their sale and their events
      // name it too: their rows go first, so the reset of the sales never
      // meets a live reference. The events themselves are never edited.
      if (depositFixture.company) {
        await tx.delete(schema.serviceDepositEvents)
          .where(eq(schema.serviceDepositEvents.tenantId, depositFixture.company.tenantId))
        await tx.delete(schema.serviceDeposits)
          .where(eq(schema.serviceDeposits.tenantId, depositFixture.company.tenantId))
      }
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
      // The commission ledger of the salon fixtures points at the lines of
      // the sale: its rows go before the lines, or the reset of a suite that
      // ends after a salon sale fails on the foreign key of the entries.
      await tx.delete(schema.salonCommissionEntries)
      await tx.delete(schema.saleItemPerformers)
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
    function allVoucherRowsOfSale(saleId: string, tenantId: string = KWD_TENANT_ID) {
      return withoutTenant((tx) => tx
        .select()
        .from(schema.glEntries)
        .where(and(
          eq(schema.glEntries.tenantId, tenantId),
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

    // ─── Review round 1 of PR #553 (SAL-P06-GIFT): funding and isolation ───

    const TAXED_GIFT_ITEM_ID = '77777777-7777-4777-8777-777777777771'

    /** Raw SQL over the disposable PGlite instance, for the appointment fixtures. */
    function depositQuery(text: string, params?: unknown[]) {
      return pglite.query(text, params as never[]) as unknown as Promise<{ rows: Record<string, unknown>[] }>
    }

    beforeAll(async () => {
      const company = await seedDepositCompany(depositQuery as never, { country: 'KW', currency: 'KWD', autoPost: true })
      const [incomeAccountId, receivableAccountId, giftLiabilityAccountId] =
        [randomUUID(), randomUUID(), randomUUID()]
      const [giftItemId, regularItemId] = [randomUUID(), randomUUID()]
      await depositQuery(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
        VALUES ($2,$1,'4000','Sales','income','income_account',$5),($3,$1,'1100','Receivable','asset','receivable',$5),
          ($4,$1,'2400','Gift Card Liability','liability','current_liability',$5)`,
      [company.tenantId, incomeAccountId, receivableAccountId, giftLiabilityAccountId, 'KWD'])
      await depositQuery(`UPDATE accounting_settings SET default_income_account_id=$2, default_receivable_account_id=$3,
        default_gift_card_liability_account_id=$4 WHERE tenant_id=$1`,
      [company.tenantId, incomeAccountId, receivableAccountId, giftLiabilityAccountId])
      const fiscalYearId = randomUUID()
      // The same wide 2020-2035 range the main fixture uses: a checkout that
      // settles on any simulated day of that range posts inside it.
      await depositQuery(`INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
        VALUES ($1,$2,'2020-2035','2020-01-01'::date,'2035-12-31'::date,false)`, [fiscalYearId, company.tenantId])
      await depositQuery('UPDATE accounting_settings SET current_fiscal_year_id=$2 WHERE tenant_id=$1',
        [company.tenantId, fiscalYearId])
      await depositQuery(`INSERT INTO items (id, tenant_id, name, sku, kind, duration_minutes, selling_price, cost_price, is_gift_card, track_stock)
        VALUES ($1,$2,'Gift card','DG-GIFT','service',30,10.999,0,true,false),($3,$2,'Regular item','DG-REG','service',30,2.000,0.001,false,false)`,
      [giftItemId, company.tenantId, regularItemId])
      await depositQuery(`INSERT INTO salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)
        VALUES ($1, 1, now(), 'salon-4-5/1', 'UTC')`, [company.tenantId])
      for (const itemId of [giftItemId, regularItemId]) {
        await depositQuery(`INSERT INTO commission_service_overrides (id,tenant_id,user_id,service_id,rule_kind,effective_from,created_by)
          VALUES ($1,$2,$3,$4,'ZERO','2026-01-01'::date,$5)`,
        [randomUUID(), company.tenantId, company.staff, itemId, company.actor])
      }

      const warehouseRows = await depositQuery('SELECT id FROM warehouses WHERE tenant_id=$1 AND branch_id=$2',
        [company.tenantId, company.east])
      const warehouseId = warehouseRows.rows[0].id as string

      /** An appointment of the company whose booked lines carry the given items. */
      const seedAppointmentWithLines = async (appointmentId: string, lineItemIds: string[], day: string) => {
        await reserveFixture(depositQuery as never, company, { id: appointmentId, day })
        await depositQuery(`INSERT INTO service_appointment_events
          (tenant_id,appointment_id,version,actor_id,branch_id,staff_user_id,status,starts_at,blocked_until,kind)
          SELECT tenant_id, id, version, created_by, branch_id, staff_user_id, status, starts_at, blocked_until, 'created'
          FROM service_appointments WHERE tenant_id = $1 AND id = $2`, [company.tenantId, appointmentId])
        await depositQuery("UPDATE service_appointments SET status='arrived' WHERE id=$1", [appointmentId])
        for (const [index, itemId] of lineItemIds.entries()) {
          await depositQuery(`INSERT INTO service_appointment_lines
            (tenant_id,appointment_id,item_id,position,service_name,duration_minutes,buffer_minutes)
            VALUES ($1,$2,$3,$4,'Fixture service',30,10)`, [company.tenantId, appointmentId, itemId, index + 1])
        }
      }
      const giftAppointmentId = randomUUID()
      const mixedAppointmentId = randomUUID()
      await seedAppointmentWithLines(giftAppointmentId, [giftItemId], '2099-05-01')
      await seedAppointmentWithLines(mixedAppointmentId, [giftItemId, regularItemId], '2099-05-02')

      depositFixture.company = company
      depositFixture.warehouseId = warehouseId
      depositFixture.giftItemId = giftItemId
      depositFixture.regularItemId = regularItemId
      depositFixture.giftAppointmentId = giftAppointmentId
      depositFixture.mixedAppointmentId = mixedAppointmentId
      depositFixture.incomeAccountId = incomeAccountId
      depositFixture.receivableAccountId = receivableAccountId
      depositFixture.giftLiabilityAccountId = giftLiabilityAccountId
    }, 120_000)

    /**
     * A collected 2.000 deposit of one appointment, built the way the salon
     * builds it. Every deposit test seeds its own deposit, because the shared
     * reset of the suite clears the deposit rows of the tenant between tests
     * so the sales delete never meets a live reference.
     */
    async function seedCollectedDepositOf(depositId: string, appointmentId: string, receiptReference: string) {
      const company = depositFixture.company!
      await depositQuery(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
        agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',$5,$5,$6,'awaiting',$7)`,
      [depositId, company.tenantId, appointmentId, company.customer, '2.000', 'KWD', company.actor])
      await withTenant({ user: { id: company.actor, tenantId: company.tenantId } } as never, async tx => {
        await appendDepositEvent(tx, {
          id: randomUUID(), tenantId: company.tenantId, depositId, sequence: 1,
          operationId: randomUUID(), kind: 'collect', amount: '2.000',
          currency: 'KWD', branchId: company.east, actorId: company.actor, actorKind: 'staff',
          method: 'bank_transfer', tenderAccountId: company.bank, transferReference: receiptReference,
          postingState: 'posted', advanceAccountId: company.advance, occurredAt: new Date(),
        }, {
          appointmentId, customerId: company.customer, collectingBranchId: company.east,
          currentBookingBranchId: company.east, initiatorId: company.actor, purpose: 'collection',
          status: 'collected', beforeLiability: '0.000', afterLiability: '2.000',
        }, { date: '2026-12-20', tenderAccountId: company.bank, originalAdvanceAccountId: company.advance })
        await tx.update(schema.serviceDeposits)
          .set({ collected: '2.000', state: 'held', collectingBranchId: company.east })
          .where(and(
            eq(schema.serviceDeposits.tenantId, company.tenantId),
            eq(schema.serviceDeposits.id, depositId),
          ))
      })
    }

    /** The row counts of one tenant, read back as plain numbers for snapshots. */
    async function depositTenantCounts(tenantId: string) {
      const result = await depositQuery(`SELECT
        (SELECT count(*) FROM sales WHERE tenant_id=$1) AS sales,
        (SELECT count(*) FROM payments WHERE tenant_id=$1) AS payments,
        (SELECT count(*) FROM gl_entries WHERE tenant_id=$1) AS gl_entries,
        (SELECT count(*) FROM gift_cards WHERE tenant_id=$1) AS gift_cards,
        (SELECT count(*) FROM customer_credit_transactions WHERE tenant_id=$1) AS credit_transactions`, [tenantId])
      const row = result.rows[0]
      return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)]))
    }

    async function depositRowOf(depositId: string) {
      const result = await depositQuery(
        'SELECT state, collected, applied, sale_id, version FROM service_deposits WHERE id=$1', [depositId])
      return result.rows[0]
    }

    function depositSession() {
      const company = depositFixture.company!
      return {
        user: {
          id: company.actor,
          tenantId: company.tenantId,
          tenantSlug: company.tenantId,
          role: 'manager',
          businessType: 'salon',
        },
      }
    }

    it('keeps the inclusive 5% tax of the gift face off the excess voucher', async () => {
      // The template is attached to its own gift item, so no other test of this
      // suite posts with tax.
      const taxAccountId = randomUUID()
      const templateId = randomUUID()
      await withoutTenant(async (tx) => {
        await tx.insert(schema.chartOfAccounts).values({
          id: taxAccountId,
          tenantId: KWD_TENANT_ID,
          name: 'Tax Payable',
          accountNumber: '2200',
          rootType: 'liability',
          accountType: 'payable',
          currency: 'KWD',
        })
        await tx.insert(schema.taxTemplates).values({ id: templateId, tenantId: KWD_TENANT_ID, name: 'VAT 5 inclusive' })
        await tx.insert(schema.taxTemplateItems).values({
          tenantId: KWD_TENANT_ID,
          taxTemplateId: templateId,
          taxName: 'VAT',
          rate: '5.00',
          accountId: taxAccountId,
          includedInPrice: true,
        })
        await tx.insert(schema.items).values({
          id: TAXED_GIFT_ITEM_ID,
          tenantId: KWD_TENANT_ID,
          name: 'Taxed gift card',
          sku: 'GIFT-VAT',
          sellingPrice: '10.999',
          isGiftCard: true,
          trackStock: false,
          taxTemplateId: templateId,
        })
      })

      // 10.999 gross carries 0.524 of inclusive VAT; the retained excess is 0.236.
      const response = await requestCustomerSale(10.999, {
        amountPaid: 11.235,
        creditAmount: 0,
        addOverpaymentToCredit: true,
        tax: 0.524,
        cartItems: [
          { itemId: TAXED_GIFT_ITEM_ID, name: 'Taxed gift card', quantity: 1, unitPrice: 10.999 },
        ],
      })
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }

      expect(await walletRowsOfSale(saleId)).toEqual([
        { type: 'overpayment', amount: '0.236', balanceAfter: '15.236' },
      ])
      expect(await customerBalanceOf()).toBe('15.236')

      const rows = await allVoucherRowsOfSale(saleId)
      expect(rows.length).toBeGreaterThan(0)
      for (const voucherType of new Set(rows.map((row) => row.voucherType))) {
        const voucherRows = rows.filter((row) => row.voucherType === voucherType)
        expect(sumColumn(voucherRows, 'debit')).toBe(sumColumn(voucherRows, 'credit'))
      }

      const { receivable, income, cash, advance, giftCard } = KWD_LEDGER.accounts
      expect(debitOf(rows, cash)).toBe('11.235')
      expect(creditOf(rows, cash)).toBe('0.000')
      // The face keeps its full gross value, tax included.
      expect(creditOf(rows, giftCard)).toBe('10.999')
      expect(debitOf(rows, giftCard)).toBe('0.000')
      // The excess voucher carries no tax, no revenue and no receivable: the
      // whole face, its tax included, is the liability of the gift card.
      expect(netOf(rows, taxAccountId)).toBe('0.000')
      expect(linesOf(rows, taxAccountId, 'credit')).toEqual([])
      expect(netOf(rows, income)).toBe('0.000')
      expect(linesOf(rows, income, 'credit')).toEqual([])
      expect(netOf(rows, receivable)).toBe('0.000')
      expect(linesOf(rows, receivable, 'debit')).toEqual([])
      expect(linesOf(rows, receivable, 'credit')).toEqual([])
      expect(linesOf(rows, advance, 'credit')).toEqual(['0.236'])
      expect(debitOf(rows, advance)).toBe('0.000')
    })

    /**
     * A free regular line rides along the taxed gift face: it adds no money,
     * so regularTotal stays 0 and the settlement is excess-only. The embedded
     * VAT of the face belongs inside the gift-card liability and no revenue
     * exists for a line that was given away — the settlement voucher carries
     * neither a tax nor a revenue movement, whatever the shape of the cart.
     */
    it('keeps the settlement clean when a free regular line rides the taxed gift face', async () => {
      const taxAccountId = randomUUID()
      const templateId = randomUUID()
      const taxedGiftItemId = randomUUID()
      const freeItemId = randomUUID()
      await withoutTenant(async (tx) => {
        await tx.insert(schema.chartOfAccounts).values({
          id: taxAccountId,
          tenantId: KWD_TENANT_ID,
          name: 'Tax Payable',
          accountNumber: '2200',
          rootType: 'liability',
          accountType: 'payable',
          currency: 'KWD',
        })
        await tx.insert(schema.taxTemplates).values({ id: templateId, tenantId: KWD_TENANT_ID, name: 'VAT 5 inclusive' })
        await tx.insert(schema.taxTemplateItems).values({
          tenantId: KWD_TENANT_ID,
          taxTemplateId: templateId,
          taxName: 'VAT',
          rate: '5.00',
          accountId: taxAccountId,
          includedInPrice: true,
        })
        await tx.insert(schema.items).values([
          {
            id: taxedGiftItemId,
            tenantId: KWD_TENANT_ID,
            name: 'Taxed gift card',
            sku: 'GIFT-VAT-FREE',
            sellingPrice: '10.999',
            isGiftCard: true,
            trackStock: false,
            taxTemplateId: templateId,
          },
          {
            id: freeItemId,
            tenantId: KWD_TENANT_ID,
            name: 'Free regular line',
            sku: 'FREE-0',
            sellingPrice: '0.000',
            costPrice: '0.000',
            trackStock: false,
          },
        ])
      })

      const response = await requestCustomerSale(10.999, {
        amountPaid: 11.235,
        creditAmount: 0,
        addOverpaymentToCredit: true,
        tax: 0.524,
        cartItems: [
          { itemId: taxedGiftItemId, name: 'Taxed gift card', quantity: 1, unitPrice: 10.999 },
          { itemId: freeItemId, name: 'Free regular line', quantity: 1, unitPrice: 0 },
        ],
      })
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }

      expect(await walletRowsOfSale(saleId)).toEqual([
        { type: 'overpayment', amount: '0.236', balanceAfter: '15.236' },
      ])
      expect(await customerBalanceOf()).toBe('15.236')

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
      // The embedded VAT of the face is not a tax of the company and the free
      // line books no revenue: no tax and no revenue movement at all.
      expect(netOf(rows, taxAccountId)).toBe('0.000')
      expect(linesOf(rows, taxAccountId, 'credit')).toEqual([])
      expect(netOf(rows, income)).toBe('0.000')
      expect(linesOf(rows, income, 'credit')).toEqual([])
      expect(netOf(rows, receivable)).toBe('0.000')
      expect(linesOf(rows, receivable, 'debit')).toEqual([])
      expect(linesOf(rows, receivable, 'credit')).toEqual([])
      expect(linesOf(rows, advance, 'credit')).toEqual(['0.236'])
      expect(debitOf(rows, advance)).toBe('0.000')
    })

    /**
     * A priced regular line taxed on the same VAT account carries REAL tax of
     * the company: its exclusive VAT posts once on the shared account while
     * the embedded VAT of the gift face stays inside its liability.
     */
    it('posts the real VAT of a priced regular line while the taxed gift face stays a liability', async () => {
      const taxAccountId = randomUUID()
      const inclusiveTemplateId = randomUUID()
      const exclusiveTemplateId = randomUUID()
      const taxedGiftItemId = randomUUID()
      const taxedRegularItemId = randomUUID()
      await withoutTenant(async (tx) => {
        await tx.insert(schema.chartOfAccounts).values({
          id: taxAccountId,
          tenantId: KWD_TENANT_ID,
          name: 'Tax Payable',
          accountNumber: '2200',
          rootType: 'liability',
          accountType: 'payable',
          currency: 'KWD',
        })
        await tx.insert(schema.taxTemplates).values([
          { id: inclusiveTemplateId, tenantId: KWD_TENANT_ID, name: 'VAT 5 inclusive' },
          { id: exclusiveTemplateId, tenantId: KWD_TENANT_ID, name: 'VAT 5 exclusive' },
        ])
        await tx.insert(schema.taxTemplateItems).values([
          {
            tenantId: KWD_TENANT_ID,
            taxTemplateId: inclusiveTemplateId,
            taxName: 'VAT',
            rate: '5.00',
            accountId: taxAccountId,
            includedInPrice: true,
          },
          {
            tenantId: KWD_TENANT_ID,
            taxTemplateId: exclusiveTemplateId,
            taxName: 'VAT',
            rate: '5.00',
            accountId: taxAccountId,
            includedInPrice: false,
          },
        ])
        await tx.insert(schema.items).values([
          {
            id: taxedGiftItemId,
            tenantId: KWD_TENANT_ID,
            name: 'Taxed gift card',
            sku: 'GIFT-VAT-MIXED',
            sellingPrice: '10.999',
            isGiftCard: true,
            trackStock: false,
            taxTemplateId: inclusiveTemplateId,
          },
          {
            id: taxedRegularItemId,
            tenantId: KWD_TENANT_ID,
            name: 'Taxed regular line',
            sku: 'REG-VAT',
            sellingPrice: '2.000',
            costPrice: '0.100',
            trackStock: false,
            taxTemplateId: exclusiveTemplateId,
          },
        ])
      })

      // 10.999 of face (its 0.524 VAT embedded) plus 2.000 of regular goods
      // plus 0.100 of exclusive VAT: the subtotal is the line totals, the total
      // adds the exclusive VAT, and 13.099 is paid in full, nothing retained.
      const response = await requestCustomerSale(13.099, {
        subtotal: 12.999,
        amountPaid: 13.099,
        creditAmount: 0,
        tax: 0.624,
        total: 13.099,
        cartItems: [
          { itemId: taxedGiftItemId, name: 'Taxed gift card', quantity: 1, unitPrice: 10.999 },
          { itemId: taxedRegularItemId, name: 'Taxed regular line', quantity: 1, unitPrice: 2 },
        ],
      })
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }

      expect(await walletRowsOfSale(saleId)).toEqual([])

      const rows = await allVoucherRowsOfSale(saleId)
      const { receivable, income, cash, advance, giftCard } = KWD_LEDGER.accounts
      expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
      // The real VAT of the regular line survives on the shared VAT account,
      // and only that VAT: the embedded VAT of the face never leaves it.
      expect(creditOf(rows, taxAccountId)).toBe('0.100')
      expect(debitOf(rows, taxAccountId)).toBe('0.000')
      // The regular revenue is the regular line net of its own VAT.
      expect(creditOf(rows, income)).toBe('2.000')
      // The face keeps its full gross value inside the liability.
      expect(creditOf(rows, giftCard)).toBe('10.999')
      expect(debitOf(rows, giftCard)).toBe('0.000')
      // The drawer took the whole 13.099 and no receivable is left open.
      expect(debitOf(rows, cash)).toBe('13.099')
      expect(creditOf(rows, cash)).toBe('0.000')
      expect(netOf(rows, receivable)).toBe('0.000')
      expect(netOf(rows, advance)).toBe('0.000')
    })

    /**
     * The two vouchers of one settlement are one money event of one day: the
     * settlement date is resolved once, so a clock that passes UTC midnight
     * after the first voucher cannot date the second one differently.
     */
    it('posts both vouchers of a retained gift-only settlement on one date across midnight', async () => {
      const preMidnight = new Date('2026-12-31T23:59:59.500Z')
      const postMidnight = new Date('2027-01-01T00:00:00.500Z')
      jest.useFakeTimers({
        now: preMidnight.getTime(),
        doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'performance', 'hrtime'],
      })
      const realConnect = testPool.connect
      let glInserts = 0
      let clockAdvanced = false
      testPool.connect = async () => {
        const client = await realConnect()
        return {
          release: () => client.release(),
          async query(queryOrText: QueryConfig, values?: unknown[]) {
            const result = await client.query(queryOrText, values)
            const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            if (text.trim().toLowerCase().startsWith('insert into "gl_entries"')) {
              glInserts += 1
              if (glInserts === 1) {
                // The clock passes UTC midnight right after the first voucher
                // wrote: the second voucher must still date the settlement
                // with the one date the request settled on.
                jest.setSystemTime(postMidnight.getTime())
                clockAdvanced = true
              }
            }
            return result
          },
        }
      }
      try {
        const response = await requestGiftCardOnlySale()
        expect(response.status).toBe(200)
        const { id: saleId } = (await response.json()) as { id: string }

        // The control fired mid-request: the clock really moved past midnight
        // between the two vouchers, so a one-date answer is never vacuous.
        expect(clockAdvanced).toBe(true)

        const rows = await allVoucherRowsOfSale(saleId)
        const saleRows = rows.filter((row) => row.voucherType === 'sale')
        const giftRows = rows.filter((row) => row.voucherType === 'gift_card_sale')
        expect(saleRows.length).toBeGreaterThan(0)
        expect(giftRows.length).toBeGreaterThan(0)
        const settlementDates = new Set(rows.map((row) => String(row.postingDate)))
        expect(settlementDates).toEqual(new Set(['2026-12-31']))
        expect(String(saleRows[0].postingDate)).toBe('2026-12-31')
        expect(String(giftRows[0].postingDate)).toBe('2026-12-31')
      } finally {
        testPool.connect = realConnect
        jest.useRealTimers()
      }
    })

    /**
     * R4 P1: a retained mixed sale on a custom bank_transfer mapping settles
     * both vouchers on the mapped bank account — the account the request
     * resolved once and prepared for both vouchers.
     */
    let customBankMappings = 0
    /** The custom bank_transfer mapping of one test: a fresh bank account per
     * call — the accounts survive the shared reset of the suite, so every call
     * takes its own account number — mapped on the mode of payment of bank
     * transfers. Returns the mapped account id. */
    async function seedCustomBankMapping() {
      const bankAccountId = randomUUID()
      const accountNumber = `13${String(++customBankMappings).padStart(2, '0')}`
      await withoutTenant(async (tx) => {
        await tx.insert(schema.chartOfAccounts).values({
          id: bankAccountId,
          tenantId: KWD_TENANT_ID,
          name: 'Delivery Bank',
          accountNumber,
          rootType: 'asset',
          accountType: 'bank',
          currency: 'KWD',
        })
        await tx.insert(schema.modesOfPayment).values({
          tenantId: KWD_TENANT_ID,
          name: 'Bank transfer',
          type: 'bank',
          methodKey: 'bank_transfer',
          defaultAccountId: bankAccountId,
          isEnabled: true,
        })
      })
      return bankAccountId
    }

    it('settles a retained mixed sale on its custom bank_transfer mapping', async () => {
      const bankAccountId = await seedCustomBankMapping()
      try {
        const response = await requestCustomerSale(12.999, {
          amountPaid: 13.235,
          creditAmount: 0,
          addOverpaymentToCredit: true,
          paymentMethod: 'bank_transfer',
          cartItems: [
            { itemId: GIFT_CARD_ITEM_ID, name: 'Gift card', quantity: 1, unitPrice: 10.999 },
            { itemId: REGULAR_ITEM_ID, name: 'Regular item', quantity: 1, unitPrice: 2 },
          ],
        })
        expect(response.status).toBe(200)
        const { id: saleId } = (await response.json()) as { id: string }

        // The drawer took the whole 13.235 and nothing came back as change.
        expect(await paymentsOfSale(saleId)).toEqual([
          { method: 'bank_transfer', amount: '13.235', appliedAmount: '12.999' },
        ])
        const { giftCard, advance, income, receivable } = KWD_LEDGER.accounts
        expect(await walletRowsOfSale(saleId)).toEqual([
          { type: 'overpayment', amount: '0.236', balanceAfter: '15.236' },
        ])
        expect(await customerBalanceOf()).toBe('15.236')

        const rows = await allVoucherRowsOfSale(saleId)
        const saleRows = rows.filter((row) => row.voucherType === 'sale')
        const giftRows = rows.filter((row) => row.voucherType === 'gift_card_sale')
        expect(saleRows.length).toBeGreaterThan(0)
        expect(giftRows.length).toBeGreaterThan(0)
        for (const voucherRows of [saleRows, giftRows]) {
          expect(sumColumn(voucherRows, 'debit')).toBe(sumColumn(voucherRows, 'credit'))
        }
        // Both vouchers settle on the mapped bank account: the face 10.999 on
        // the voucher of the gift cards and the regular part plus the retained
        // excess 2.236 on the voucher of the sale.
        expect(debitOf(giftRows, bankAccountId)).toBe('10.999')
        expect(creditOf(giftRows, giftCard)).toBe('10.999')
        expect(debitOf(saleRows, bankAccountId)).toBe('2.236')
        expect(creditOf(saleRows, advance)).toBe('0.236')
        expect(debitOf(saleRows, advance)).toBe('0.000')
        expect(creditOf(saleRows, income)).toBe('2.000')
        expect(netOf(saleRows, receivable)).toBe('0.000')
        expect(debitOf(rows, bankAccountId)).toBe('13.235')
      } finally {
        await withoutTenant((tx) => tx.delete(schema.modesOfPayment)
          .where(eq(schema.modesOfPayment.tenantId, KWD_TENANT_ID)))
      }
    })

    /**
     * R4 P1: the prepared payment account is validated when it is read, but
     * the row can change between that valid read and the ledger lock. The
     * writer must judge the account it debits on the LOCKED row: a mapping
     * reclassified after its valid non-locking read refuses the settlement
     * with GL_ACCOUNT_INVALID and leaves nothing behind.
     */
    it('rejects the settlement when the mapped bank account is reclassified after its valid read', async () => {
      const bankAccountId = await seedCustomBankMapping()

      const before = await tenantWrites(KWD_TENANT_ID)

      // Test-only instrumentation at the pool boundary: the FIRST read of the
      // mapped account inside the request is the valid non-locking check of
      // the gift tender resolution. The reclassification lands right after it
      // and before the ledger lock, inside the transaction of the sale, so the
      // writer judges the account on the row its lock holds.
      const realConnect = testPool.connect
      let reclassified = false
      /** The id the guarded repointing returned: proof a row really changed. */
      const flipReturned: string[] = []
      testPool.connect = async () => {
        const client = await realConnect()
        return {
          release: () => client.release(),
          async query(queryOrText: QueryConfig, values?: unknown[]) {
            const result = await client.query(queryOrText, values)
            const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            const configValues = typeof queryOrText === 'object' && queryOrText !== null && 'values' in queryOrText
              ? ((queryOrText as { values?: unknown[] }).values ?? [])
              : []
            // The triggered query must be the VALID NON-LOCKING read of the
            // mapped account: it selects account_type and carries no row lock.
            // The ledger lock itself reads account_type FOR NO KEY UPDATE and
            // must never trigger the reclassification.
            const lowerText = text.toLowerCase()
            const isNonLockingAccountRead = text.includes('chart_of_accounts')
              && text.includes('account_type')
              && !lowerText.includes('for update')
              && !lowerText.includes('for no key update')
              && !lowerText.includes('for key share')
              && [...(values ?? []), ...configValues].includes(bankAccountId)
            if (!reclassified && isNonLockingAccountRead) {
              reclassified = true
              const repointed = await pglite.query(
                "UPDATE chart_of_accounts SET account_type='current_asset' WHERE tenant_id=$1 AND id=$2 AND account_type='bank' RETURNING id",
                [KWD_TENANT_ID, bankAccountId],
              )
              for (const row of ((repointed as { rows?: Array<{ id?: string }> }).rows) ?? []) {
                if (row.id !== undefined) flipReturned.push(String(row.id))
              }
            }
            return result
          },
        }
      }
      try {
        const response = await requestCustomerSale(12.999, {
          amountPaid: 13.235,
          creditAmount: 0,
          addOverpaymentToCredit: true,
          paymentMethod: 'bank_transfer',
          cartItems: [
            { itemId: GIFT_CARD_ITEM_ID, name: 'Gift card', quantity: 1, unitPrice: 10.999 },
            { itemId: REGULAR_ITEM_ID, name: 'Regular item', quantity: 1, unitPrice: 2 },
          ],
        })

        // The reclassification fired after the valid read and before the lock.
        expect(reclassified).toBe(true)
        // The repointing provably matched the mapped row and moved it.
        expect(flipReturned).toEqual([bankAccountId])
        // The writer judged the account on its locked row: an account that is
        // no longer an active bank account of this company refuses the
        // settlement with the typed code of the registry.
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })

        // Nothing of the refused settlement is kept, and the account itself is
        // what the rollback of the transaction restored.
        expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
        // The wallet of the customer is what the rollback restored.
        expect(await customerBalanceOf()).toBe('15.000')
        const [account] = await withoutTenant((tx) => tx
          .select({ accountType: schema.chartOfAccounts.accountType })
          .from(schema.chartOfAccounts)
          .where(and(
            eq(schema.chartOfAccounts.tenantId, KWD_TENANT_ID),
            eq(schema.chartOfAccounts.id, bankAccountId),
          )))
        expect(account).toMatchObject({ accountType: 'bank' })
        const cards = await withoutTenant((tx) => tx
          .select({ id: schema.giftCards.id })
          .from(schema.giftCards)
          .where(eq(schema.giftCards.tenantId, KWD_TENANT_ID)))
        expect(cards).toHaveLength(0)
      } finally {
        testPool.connect = realConnect
        await withoutTenant((tx) => tx.delete(schema.modesOfPayment)
          .where(eq(schema.modesOfPayment.tenantId, KWD_TENANT_ID)))
      }
    })

    // ─── Owner decision 2026-12-28: discounts never touch gift-card issuance ───

    it('rejects a discount on the gift line whatever the client names it', async () => {
      const before = await tenantWrites(KWD_TENANT_ID)
      const response = await requestCustomerSale(9.999, {
        amountPaid: 9.999,
        creditAmount: 0,
        cartItems: [
          { itemId: GIFT_CARD_ITEM_ID, name: 'Ordinary item', quantity: 1, unitPrice: 10.999, discount: 1 },
        ],
      })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'GIFT_LINE_DISCOUNT' })
      expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
      expect(await customerBalanceOf()).toBe('15.000')
    })

    it('rejects an invoice discount above the ordinary net of a mixed sale', async () => {
      const before = await tenantWrites(KWD_TENANT_ID)
      const response = await requestCustomerSale(10.499, {
        subtotal: 12.999,
        amountPaid: 10.499,
        creditAmount: 0,
        discount: 2.500,
        cartItems: [
          { itemId: GIFT_CARD_ITEM_ID, name: 'Gift card', quantity: 1, unitPrice: 10.999 },
          { itemId: REGULAR_ITEM_ID, name: 'Regular item', quantity: 1, unitPrice: 2 },
        ],
      })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'DISCOUNT_EXCEEDS_REGULAR_NET' })
      expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
      expect(await customerBalanceOf()).toBe('15.000')
    })

    it('rejects an invoice discount on a sale of gift cards alone', async () => {
      const before = await tenantWrites(KWD_TENANT_ID)
      const response = await requestCustomerSale(10.499, {
        subtotal: 10.999,
        amountPaid: 10.499,
        creditAmount: 0,
        discount: 0.500,
        cartItems: [
          { itemId: GIFT_CARD_ITEM_ID, name: 'Gift card', quantity: 1, unitPrice: 10.999 },
        ],
      })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'DISCOUNT_EXCEEDS_REGULAR_NET' })
      expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
      expect(await customerBalanceOf()).toBe('15.000')
    })

    /**
     * The ordinary line is discounted and the face is not: the proration lands
     * the whole discount on the ordinary base (its own VAT follows it), the
     * embedded VAT of the face stays stripped from the voucher and the
     * liability carries the full face.
     */
    it('discounts only the ordinary line and keeps the taxed face whole', async () => {
      const taxAccountId = randomUUID()
      const inclusiveTemplateId = randomUUID()
      const exclusiveTemplateId = randomUUID()
      const taxedGiftItemId = randomUUID()
      const taxedRegularItemId = randomUUID()
      await withoutTenant(async (tx) => {
        await tx.insert(schema.chartOfAccounts).values({
          id: taxAccountId,
          tenantId: KWD_TENANT_ID,
          name: 'Tax Payable',
          accountNumber: '2200',
          rootType: 'liability',
          accountType: 'payable',
          currency: 'KWD',
        })
        await tx.insert(schema.taxTemplates).values([
          { id: inclusiveTemplateId, tenantId: KWD_TENANT_ID, name: 'VAT 5 inclusive' },
          { id: exclusiveTemplateId, tenantId: KWD_TENANT_ID, name: 'VAT 5 exclusive' },
        ])
        await tx.insert(schema.taxTemplateItems).values([
          {
            tenantId: KWD_TENANT_ID,
            taxTemplateId: inclusiveTemplateId,
            taxName: 'VAT',
            rate: '5.00',
            accountId: taxAccountId,
            includedInPrice: true,
          },
          {
            tenantId: KWD_TENANT_ID,
            taxTemplateId: exclusiveTemplateId,
            taxName: 'VAT',
            rate: '5.00',
            accountId: taxAccountId,
            includedInPrice: false,
          },
        ])
        await tx.insert(schema.items).values([
          {
            id: taxedGiftItemId,
            tenantId: KWD_TENANT_ID,
            name: 'Taxed gift card',
            sku: 'GIFT-VAT-DISC',
            sellingPrice: '10.999',
            isGiftCard: true,
            trackStock: false,
            taxTemplateId: inclusiveTemplateId,
          },
          {
            id: taxedRegularItemId,
            tenantId: KWD_TENANT_ID,
            name: 'Taxed regular line',
            sku: 'REG-VAT-DISC',
            sellingPrice: '2.000',
            costPrice: '0.100',
            trackStock: false,
            taxTemplateId: exclusiveTemplateId,
          },
        ])
      })

      // 10.999 of taxed face plus 2.000 of ordinary goods: the 1.000 discount
      // lands on the ordinary line alone (its VAT follows to 0.050) and
      // 12.049 is paid in full.
      const response = await requestCustomerSale(12.049, {
        subtotal: 12.999,
        amountPaid: 12.049,
        creditAmount: 0,
        tax: 0.574,
        discount: 1,
        total: 12.049,
        cartItems: [
          { itemId: taxedGiftItemId, name: 'Taxed gift card', quantity: 1, unitPrice: 10.999 },
          { itemId: taxedRegularItemId, name: 'Taxed regular line', quantity: 1, unitPrice: 2 },
        ],
      })
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }

      expect(await walletRowsOfSale(saleId)).toEqual([])

      const rows = await allVoucherRowsOfSale(saleId)
      const { receivable, income, cash, advance, giftCard } = KWD_LEDGER.accounts
      expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
      // The proration lands the whole discount on the ordinary line: its VAT
      // follows to 0.050 on the shared account and only that VAT posts.
      expect(creditOf(rows, taxAccountId)).toBe('0.050')
      expect(debitOf(rows, taxAccountId)).toBe('0.000')
      // The ordinary revenue is the discounted ordinary line net of its VAT.
      expect(creditOf(rows, income)).toBe('1.000')
      // The face keeps its full gross value inside the liability.
      expect(creditOf(rows, giftCard)).toBe('10.999')
      expect(debitOf(rows, giftCard)).toBe('0.000')
      // The drawer took the whole 12.049 and no receivable is left open.
      expect(debitOf(rows, cash)).toBe('12.049')
      expect(creditOf(rows, cash)).toBe('0.000')
      expect(netOf(rows, receivable)).toBe('0.000')
      expect(netOf(rows, advance)).toBe('0.000')
    })

    it('resolves one payment account for the gift voucher and the sale voucher', async () => {
      const modeAccountId = randomUUID()
      const alternateAccountId = randomUUID()
      await withoutTenant(async (tx) => {
        await tx.insert(schema.chartOfAccounts).values([
          {
            id: modeAccountId,
            tenantId: KWD_TENANT_ID,
            name: 'Main Drawer B',
            accountNumber: '1205',
            rootType: 'asset',
            accountType: 'cash',
            currency: 'KWD',
          },
          {
            id: alternateAccountId,
            tenantId: KWD_TENANT_ID,
            name: 'Alternate Drawer',
            accountNumber: '1206',
            rootType: 'asset',
            accountType: 'cash',
            currency: 'KWD',
          },
        ])
        await tx.insert(schema.modesOfPayment).values({
          tenantId: KWD_TENANT_ID,
          name: 'Cash',
          type: 'cash',
          methodKey: 'cash',
          defaultAccountId: modeAccountId,
          isEnabled: true,
        })
      })

      // Test-only instrumentation at the pool boundary: after the FIRST read
      // of the mode of payment inside the request, the row is repointed at the
      // alternate account. Any second read — a voucher that resolved the
      // account again instead of reusing the prepared one — would settle on
      // the alternate account and fail the assertions below. The proxy is
      // removed and the mode row deleted even when the test fails.
      const realConnect = testPool.connect
      let modeReads = 0
      const instrumentation = {
        /** The account ids the FIRST mode read of the request resolved. */
        firstReadAccounts: [] as string[],
        /** The row the repointing returned: proof the alternate mapping took effect. */
        flipReturned: [] as string[],
      }
      /** The account ids of a query result, whatever row mode answered it: the
       * drizzle session of the pool reads arrays, a direct pglite query reads
       * named objects. */
      function accountIdsOf(result: unknown) {
        const values: string[] = []
        for (const row of ((result as { rows?: unknown[] }).rows) ?? []) {
          if (Array.isArray(row)) {
            if (row[0] !== null && row[0] !== undefined) values.push(String(row[0]))
          } else if (row && typeof row === 'object' &&
            (row as { default_account_id?: unknown }).default_account_id !== undefined) {
            values.push(String((row as { default_account_id: unknown }).default_account_id))
          }
        }
        return values
      }
      testPool.connect = async () => {
        const client = await realConnect()
        return {
          release: () => client.release(),
          async query(queryOrText: QueryConfig, values?: unknown[]) {
            const result = await client.query(queryOrText, values)
            const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            if (text.includes('modes_of_payment')) {
              modeReads += 1
              if (modeReads === 1) {
                instrumentation.firstReadAccounts.push(...accountIdsOf(result))
                const repointed = await pglite.query(
                  'UPDATE modes_of_payment SET default_account_id=$2 WHERE tenant_id=$1 AND method_key=$3 RETURNING default_account_id',
                  [KWD_TENANT_ID, alternateAccountId, 'cash'],
                )
                instrumentation.flipReturned.push(...accountIdsOf(repointed))
              }
            }
            return result
          },
        }
      }
      try {
        const response = await requestGiftCardOnlySale()
        expect(response.status).toBe(200)
        const { id: saleId } = (await response.json()) as { id: string }

        const rows = await allVoucherRowsOfSale(saleId)
        const giftRows = rows.filter((row) => row.voucherType === 'gift_card_sale')
        const saleRows = rows.filter((row) => row.voucherType === 'sale')
        const { cash, advance, giftCard } = KWD_LEDGER.accounts
        // Both vouchers settle the cash on the account the request resolved
        // once: the face carries 10.999 and the retained excess 0.236, each on
        // its own voucher, and neither the alternate account the mode was
        // repointed at nor the default cash account is ever touched.
        expect(debitOf(giftRows, modeAccountId)).toBe('10.999')
        expect(debitOf(saleRows, modeAccountId)).toBe('0.236')
        expect(debitOf(rows, alternateAccountId)).toBe('0.000')
        expect(debitOf(rows, cash)).toBe('0.000')
        expect(creditOf(rows, giftCard)).toBe('10.999')
        expect(linesOf(rows, advance, 'credit')).toEqual(['0.236'])
        expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
        expect(await walletRowsOfSale(saleId)).toEqual([
          { type: 'overpayment', amount: '0.236', balanceAfter: '15.236' },
        ])
        expect(await customerBalanceOf()).toBe('15.236')
        // The instrumentation is not vacuous: exactly one read of the mode of
        // payment happened inside the request, that single read resolved the
        // prepared account, and the repointing provably matched its row and
        // moved it to the alternate account.
        expect(modeReads).toBe(1)
        expect(instrumentation.firstReadAccounts).toEqual([modeAccountId])
        expect(instrumentation.flipReturned).toEqual([alternateAccountId])
      } finally {
        testPool.connect = realConnect
        await withoutTenant((tx) => tx.delete(schema.modesOfPayment)
          .where(eq(schema.modesOfPayment.tenantId, KWD_TENANT_ID)))
      }
    })

    it('keeps a tenant A gift-card-only sale away from every tenant B row', async () => {
      const beforeB = await tenantWrites(SAR_TENANT_ID)
      const sarGiftCards = await withoutTenant((tx) => tx
        .select({ id: schema.giftCards.id })
        .from(schema.giftCards)
        .where(eq(schema.giftCards.tenantId, SAR_TENANT_ID)))
      expect(sarGiftCards).toHaveLength(0)
      expect(await customerBalanceOf(SAR_CUSTOMER_ID)).toBe('25.000')

      const response = await requestGiftCardOnlySale(randomUUID())
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }

      expect(await customerBalanceOf()).toBe('15.236')
      expect(linesOf(await allVoucherRowsOfSale(saleId), KWD_LEDGER.accounts.advance, 'credit')).toEqual(['0.236'])
      expect((await tenantWrites(KWD_TENANT_ID)).sales).toHaveLength(1)

      expect(await tenantWrites(SAR_TENANT_ID)).toEqual(beforeB)
      expect(await customerBalanceOf(SAR_CUSTOMER_ID)).toBe('25.000')
      expect(await depositTenantCounts(SAR_TENANT_ID)).toMatchObject({ gift_cards: 0 })
    })

    it('refuses the direct posting without the advances account and posts once with it', async () => {
      const saleId = randomUUID()
      const postingInput = {
        saleId,
        invoiceNumber: 'GIFT-ONLY-EXCESS-01',
        saleDate: '2026-12-28',
        subtotal: '0',
        tax: '0',
        discount: '0',
        total: '0',
        amountPaid: '0.236',
        creditAmount: '0',
        overpaymentCredit: '0.236',
        costOfGoodsSold: '0',
        paymentMethod: 'cash',
      }
      const { cash, advance, income, receivable } = KWD_LEDGER.accounts

      // Enabled auto-posting, no Customer Advances account: the direct posting
      // fails closed before a line is written. The refusal carries the typed
      // code of the registry (GLAccountsMissingError), never the sentence.
      await withoutTenant((tx) => tx.update(schema.accountingSettings)
        .set({ autoPostSales: true, defaultAdvanceReceivedAccountId: null })
        .where(eq(schema.accountingSettings.id, KWD_LEDGER.settingsId)))
      await expect(withoutTenant((tx) => postSaleToGL(tx, KWD_TENANT_ID, postingInput)))
        .rejects.toMatchObject({ code: 'GL_ACCOUNTS_MISSING' })
      expect(await allVoucherRowsOfSale(saleId)).toHaveLength(0)

      // With the account the retained excess posts once: cash in, advance out,
      // no receivable and no revenue on a cart of gift cards alone.
      await withoutTenant((tx) => tx.update(schema.accountingSettings)
        .set({ defaultAdvanceReceivedAccountId: advance })
        .where(eq(schema.accountingSettings.id, KWD_LEDGER.settingsId)))
      await withoutTenant((tx) => postSaleToGL(tx, KWD_TENANT_ID, postingInput))
      const rows = await allVoucherRowsOfSale(saleId)
      expect(debitOf(rows, cash)).toBe('0.236')
      expect(creditOf(rows, cash)).toBe('0.000')
      expect(linesOf(rows, advance, 'credit')).toEqual(['0.236'])
      expect(debitOf(rows, advance)).toBe('0.000')
      expect(netOf(rows, receivable)).toBe('0.000')
      expect(netOf(rows, income)).toBe('0.000')
      expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
    })

    it('refuses an appointment deposit that would fund the face of the new gift card', async () => {
      const company = depositFixture.company!
      mockAuthWithCompany.mockResolvedValue(depositSession())
      mockResolveUserIdRequired.mockResolvedValue(company.actor)

      const giftDepositId = randomUUID()
      const mixedDepositId = randomUUID()
      await seedCollectedDepositOf(giftDepositId, depositFixture.giftAppointmentId!, 'receipt-gift-0')
      await seedCollectedDepositOf(mixedDepositId, depositFixture.mixedAppointmentId!, 'receipt-mixed-0')

      const before = {
        counts: await depositTenantCounts(company.tenantId),
        giftDeposit: await depositRowOf(giftDepositId),
        mixedDeposit: await depositRowOf(mixedDepositId),
      }
      expect(before.giftDeposit).toMatchObject({ state: 'held', sale_id: null })

      const response = await createSale(saleRequest({
        appointment: { id: depositFixture.giftAppointmentId!, version: 1, depositVersion: 1 },
        customerId: company.customer,
        warehouseId: depositFixture.warehouseId!,
        posOpeningEntryId: company.register.openingId,
        cartItems: [
          { itemId: depositFixture.giftItemId!, name: 'Gift card', quantity: 1, unitPrice: 10.999,
            performers: [{ userId: company.staff, shareBps: 10000 }] },
        ],
        subtotal: 10.999,
        discount: 0,
        tax: 0,
        total: 10.999,
        paymentMethod: 'cash',
        amountPaid: 8.999,
      }, randomUUID()))

      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'GIFT_CARD_TENDER_IS_LIABILITY' })
      expect(await depositTenantCounts(company.tenantId)).toEqual(before.counts)
      expect(await depositRowOf(giftDepositId)).toEqual(before.giftDeposit)
      expect(await depositRowOf(mixedDepositId)).toEqual(before.mixedDeposit)
    })

    it('lets the appointment deposit settle only the regular items of a mixed gift-card cart', async () => {
      const company = depositFixture.company!
      mockAuthWithCompany.mockResolvedValue(depositSession())
      mockResolveUserIdRequired.mockResolvedValue(company.actor)

      const mixedDepositId = randomUUID()
      await seedCollectedDepositOf(mixedDepositId, depositFixture.mixedAppointmentId!, 'receipt-mixed-0')

      const response = await createSale(saleRequest({
        appointment: { id: depositFixture.mixedAppointmentId!, version: 1, depositVersion: 1 },
        customerId: company.customer,
        warehouseId: depositFixture.warehouseId!,
        posOpeningEntryId: company.register.openingId,
        cartItems: [
          { itemId: depositFixture.giftItemId!, name: 'Gift card', quantity: 1, unitPrice: 10.999,
            performers: [{ userId: company.staff, shareBps: 10000 }] },
          { itemId: depositFixture.regularItemId!, name: 'Regular item', quantity: 1, unitPrice: 2,
            performers: [{ userId: company.staff, shareBps: 10000 }] },
        ],
        subtotal: 12.999,
        discount: 0,
        tax: 0,
        total: 12.999,
        paymentMethod: 'cash',
        amountPaid: 10.999,
      }, randomUUID()))
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }

      const rows = await allVoucherRowsOfSale(saleId, company.tenantId)
      const {
        cash: cashAccountId,
        advance: advanceAccountId,
        income: incomeAccountId,
        receivable: receivableAccountId,
        giftCard: giftLiabilityAccountId,
      } = {
        cash: company.cash,
        advance: company.advance,
        income: depositFixture.incomeAccountId!,
        receivable: depositFixture.receivableAccountId!,
        giftCard: depositFixture.giftLiabilityAccountId!,
      }
      expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
      // The face is funded by the cash tender, never by the deposit.
      expect(creditOf(rows, giftLiabilityAccountId)).toBe('10.999')
      expect(debitOf(rows, giftLiabilityAccountId)).toBe('0.000')
      expect(debitOf(rows, cashAccountId)).toBe('10.999')
      // The deposit settles the regular 2.000 exactly once, on the advance.
      expect(debitOf(rows, advanceAccountId)).toBe('2.000')
      expect(creditOf(rows, advanceAccountId)).toBe('0.000')
      expect(linesOf(rows, incomeAccountId, 'credit')).toEqual(['2.000'])
      expect(netOf(rows, receivableAccountId)).toBe('0.000')

      const paymentRows = await depositQuery(
        'SELECT method, amount, applied_amount FROM payments WHERE tenant_id=$1 AND sale_id=$2 ORDER BY sort_order',
        [company.tenantId, saleId])
      expect(paymentRows.rows).toEqual([
        { method: 'cash', amount: '10.999', applied_amount: '10.999' },
      ])
      const walletRows = await depositQuery(
        'SELECT count(*) AS n FROM customer_credit_transactions WHERE tenant_id=$1 AND customer_id=$2',
        [company.tenantId, company.customer])
      expect(Number(walletRows.rows[0].n)).toBe(0)

      // The deposit was applied to this sale once and nothing else took it.
      // Its rows keep the reference to the sale: the shared reset of the suite
      // clears the deposit rows before it clears the sales, and the immutable
      // events are never edited.
      const appliedDepositRow = await depositRowOf(mixedDepositId)
      expect(appliedDepositRow).toMatchObject({ state: 'settled', sale_id: saleId })
      expect(Number(appliedDepositRow.applied)).toBe(2)
    })

    // ─── SAL-P06-GIFT R5 regression: the mixed money of one invoice ───

    /**
     * The taxed mixed cart of the owner decision: the face 10.999 carries its
     * 5% VAT inside the price, the ordinary line 2.000 carries 5% on top, and
     * an invoice discount of 1.000 can reach the ordinary line alone. The
     * tenders carry the exact 12.049 with no excess, and one voucher books the
     * tax 0.050, the revenue 1.000 and the liability 10.999 of the face.
     */
    async function seedTaxedMixedCartItems(skuSuffix: string) {
      const taxAccountId = randomUUID()
      const inclusiveTemplateId = randomUUID()
      const exclusiveTemplateId = randomUUID()
      const taxedGiftItemId = randomUUID()
      const taxedRegularItemId = randomUUID()
      await withoutTenant(async (tx) => {
        await tx.insert(schema.chartOfAccounts).values({
          id: taxAccountId,
          tenantId: KWD_TENANT_ID,
          name: 'Tax Payable',
          accountNumber: '2200',
          rootType: 'liability',
          accountType: 'payable',
          currency: 'KWD',
        })
        await tx.insert(schema.taxTemplates).values([
          { id: inclusiveTemplateId, tenantId: KWD_TENANT_ID, name: 'VAT 5 inclusive' },
          { id: exclusiveTemplateId, tenantId: KWD_TENANT_ID, name: 'VAT 5 exclusive' },
        ])
        await tx.insert(schema.taxTemplateItems).values([
          {
            tenantId: KWD_TENANT_ID,
            taxTemplateId: inclusiveTemplateId,
            taxName: 'VAT',
            rate: '5.00',
            accountId: taxAccountId,
            includedInPrice: true,
          },
          {
            tenantId: KWD_TENANT_ID,
            taxTemplateId: exclusiveTemplateId,
            taxName: 'VAT',
            rate: '5.00',
            accountId: taxAccountId,
            includedInPrice: false,
          },
        ])
        await tx.insert(schema.items).values([
          {
            id: taxedGiftItemId,
            tenantId: KWD_TENANT_ID,
            name: 'Taxed gift card',
            sku: `GIFT-VAT-${skuSuffix}`,
            sellingPrice: '10.999',
            isGiftCard: true,
            trackStock: false,
            taxTemplateId: inclusiveTemplateId,
          },
          {
            id: taxedRegularItemId,
            tenantId: KWD_TENANT_ID,
            name: 'Taxed regular line',
            sku: `REG-VAT-${skuSuffix}`,
            sellingPrice: '2.000',
            costPrice: '0.100',
            trackStock: false,
            taxTemplateId: exclusiveTemplateId,
          },
        ])
      })
      return { taxAccountId, taxedGiftItemId, taxedRegularItemId }
    }

    it('books the discounted taxed mixed cart of an exact tender list on one balanced voucher', async () => {
      const bankAccountId = await seedCustomBankMapping()
      const { taxAccountId, taxedGiftItemId, taxedRegularItemId } = await seedTaxedMixedCartItems('TENDERS')
      try {
        const response = await createSale(saleRequest({
          customerId: CUSTOMER_ID,
          warehouseId: KWD_WAREHOUSE_ID,
          subtotal: 12.999,
          discount: 1,
          tax: 0.574,
          total: 12.049,
          cartItems: [
            { itemId: taxedGiftItemId, name: 'Taxed gift card', quantity: 1, unitPrice: 10.999 },
            { itemId: taxedRegularItemId, name: 'Taxed regular line', quantity: 1, unitPrice: 2 },
          ],
          payments: [
            { method: 'cash', amount: '1.050' },
            { method: 'bank_transfer', amount: '10.999' },
          ],
        }))
        expect(response.status).toBe(200)
        const { id: saleId } = (await response.json()) as { id: string }

        // The tenders settle the invoice exactly once, with no excess and no
        // credit of the customer touched.
        expect(await paymentsOfSale(saleId)).toEqual([
          { method: 'cash', amount: '1.050', appliedAmount: '1.050' },
          { method: 'bank_transfer', amount: '10.999', appliedAmount: '10.999' },
        ])
        expect(await walletRowsOfSale(saleId)).toEqual([])
        expect(await customerBalanceOf()).toBe('15.000')

        const rows = await allVoucherRowsOfSale(saleId)
        // One voucher carries the whole invoice: a list of tenders never
        // splits the face into its own gift voucher.
        expect(new Set(rows.map((row) => row.voucherType))).toEqual(new Set(['sale']))
        const { cash, income, receivable, advance, giftCard } = KWD_LEDGER.accounts
        expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
        // Every tender lands on the account of its own method: the drawer for
        // the cash and the mapped bank account for the bank transfer.
        expect(debitOf(rows, cash)).toBe('1.050')
        expect(creditOf(rows, cash)).toBe('0.000')
        expect(debitOf(rows, bankAccountId)).toBe('10.999')
        expect(creditOf(rows, bankAccountId)).toBe('0.000')
        // The discount lands on the ordinary line alone: its exclusive VAT
        // posts at 0.050, the revenue is the discounted 1.000, and the
        // embedded VAT of the face stays inside the liability.
        expect(creditOf(rows, taxAccountId)).toBe('0.050')
        expect(debitOf(rows, taxAccountId)).toBe('0.000')
        expect(creditOf(rows, income)).toBe('1.000')
        expect(debitOf(rows, income)).toBe('0.000')
        expect(creditOf(rows, giftCard)).toBe('10.999')
        expect(debitOf(rows, giftCard)).toBe('0.000')
        expect(netOf(rows, receivable)).toBe('0.000')
        expect(netOf(rows, advance)).toBe('0.000')
      } finally {
        await withoutTenant((tx) => tx.delete(schema.modesOfPayment)
          .where(eq(schema.modesOfPayment.tenantId, KWD_TENANT_ID)))
      }
    })

    /**
     * A 100% invoice discount on the merchandise: the ordinary line goes to
     * zero and books no revenue, but the goods still left the company, so the
     * voucher carries their cost of goods sold on the tender-list path.
     */
    it('accounts the cost of goods sold of merchandise discounted at 100 percent', async () => {
      const cogsAccountId = randomUUID()
      const stockAccountId = randomUUID()
      const untaxedGiftItemId = randomUUID()
      const untaxedRegularItemId = randomUUID()
      await withoutTenant(async (tx) => {
        await tx.insert(schema.chartOfAccounts).values([
          {
            id: cogsAccountId,
            tenantId: KWD_TENANT_ID,
            currency: 'KWD',
            name: 'Cost of Goods Sold',
            accountNumber: '5100',
            rootType: 'expense',
            accountType: 'cost_of_goods_sold',
          },
          {
            id: stockAccountId,
            tenantId: KWD_TENANT_ID,
            currency: 'KWD',
            name: 'Stock / Inventory',
            accountNumber: '1300',
            rootType: 'asset',
            accountType: 'stock',
          },
        ])
        await tx.update(schema.accountingSettings)
          .set({ defaultCOGSAccountId: cogsAccountId, defaultStockAccountId: stockAccountId })
          .where(eq(schema.accountingSettings.tenantId, KWD_TENANT_ID))
        await tx.insert(schema.items).values([
          {
            id: untaxedGiftItemId,
            tenantId: KWD_TENANT_ID,
            name: 'Gift card',
            sku: 'GIFT-FREE-COGS',
            sellingPrice: '10.999',
            isGiftCard: true,
            trackStock: false,
          },
          {
            id: untaxedRegularItemId,
            tenantId: KWD_TENANT_ID,
            name: 'Regular line',
            sku: 'REG-FREE-COGS',
            sellingPrice: '2.000',
            costPrice: '0.400',
            trackStock: true,
          },
        ])
        await tx.insert(schema.warehouseStock).values({
          tenantId: KWD_TENANT_ID,
          warehouseId: KWD_WAREHOUSE_ID,
          itemId: untaxedRegularItemId,
          currentStock: '10.000',
        })
      })

      try {
        const response = await createSale(saleRequest({
          customerId: CUSTOMER_ID,
          warehouseId: KWD_WAREHOUSE_ID,
          subtotal: 12.999,
          discount: 2,
          tax: 0,
          total: 10.999,
          cartItems: [
            { itemId: untaxedGiftItemId, name: 'Gift card', quantity: 1, unitPrice: 10.999 },
            { itemId: untaxedRegularItemId, name: 'Regular line', quantity: 1, unitPrice: 2 },
          ],
          payments: [{ method: 'cash', amount: '10.999' }],
        }))
        expect(response.status).toBe(200)
        const { id: saleId } = (await response.json()) as { id: string }

        const rows = await allVoucherRowsOfSale(saleId)
        const { cash, income, receivable, advance, giftCard } = KWD_LEDGER.accounts
        expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
        // The given-away merchandise still costs the company its cost, and
        // the stock that left carries it.
        expect(debitOf(rows, cogsAccountId)).toBe('0.400')
        expect(creditOf(rows, cogsAccountId)).toBe('0.000')
        expect(creditOf(rows, stockAccountId)).toBe('0.400')
        expect(debitOf(rows, stockAccountId)).toBe('0.000')
        // No revenue and no tax: the discount consumed the whole ordinary
        // line, and the face is the liability of the gift card alone.
        expect(creditOf(rows, income)).toBe('0.000')
        expect(debitOf(rows, income)).toBe('0.000')
        expect(creditOf(rows, giftCard)).toBe('10.999')
        expect(debitOf(rows, giftCard)).toBe('0.000')
        expect(debitOf(rows, cash)).toBe('10.999')
        expect(creditOf(rows, cash)).toBe('0.000')
        expect(netOf(rows, receivable)).toBe('0.000')
        expect(netOf(rows, advance)).toBe('0.000')
      } finally {
        await withoutTenant((tx) => tx.update(schema.accountingSettings)
          .set({ defaultCOGSAccountId: null, defaultStockAccountId: null })
          .where(eq(schema.accountingSettings.tenantId, KWD_TENANT_ID)))
      }
    })

    /**
     * The same 100% discount paid as one legacy cash tender: the voucher of
     * the sale must still carry the cost of the merchandise it gave away.
     * R5 gap probe: the posting gate at the route keeps the sale voucher for
     * a positive regular total, so this pins the cost line on the legacy
     * path too.
     */
    it('accounts the cost of goods sold of a 100 percent discount paid as one legacy tender', async () => {
      const cogsAccountId = randomUUID()
      const stockAccountId = randomUUID()
      const untaxedGiftItemId = randomUUID()
      const untaxedRegularItemId = randomUUID()
      await withoutTenant(async (tx) => {
        await tx.insert(schema.chartOfAccounts).values([
          {
            id: cogsAccountId,
            tenantId: KWD_TENANT_ID,
            currency: 'KWD',
            name: 'Cost of Goods Sold',
            accountNumber: '5101',
            rootType: 'expense',
            accountType: 'cost_of_goods_sold',
          },
          {
            id: stockAccountId,
            tenantId: KWD_TENANT_ID,
            currency: 'KWD',
            name: 'Stock / Inventory',
            accountNumber: '1301',
            rootType: 'asset',
            accountType: 'stock',
          },
        ])
        await tx.update(schema.accountingSettings)
          .set({ defaultCOGSAccountId: cogsAccountId, defaultStockAccountId: stockAccountId })
          .where(eq(schema.accountingSettings.tenantId, KWD_TENANT_ID))
        await tx.insert(schema.items).values([
          {
            id: untaxedGiftItemId,
            tenantId: KWD_TENANT_ID,
            name: 'Gift card',
            sku: 'GIFT-FREE-COGS-L',
            sellingPrice: '10.999',
            isGiftCard: true,
            trackStock: false,
          },
          {
            id: untaxedRegularItemId,
            tenantId: KWD_TENANT_ID,
            name: 'Regular line',
            sku: 'REG-FREE-COGS-L',
            sellingPrice: '2.000',
            costPrice: '0.400',
            trackStock: true,
          },
        ])
        await tx.insert(schema.warehouseStock).values({
          tenantId: KWD_TENANT_ID,
          warehouseId: KWD_WAREHOUSE_ID,
          itemId: untaxedRegularItemId,
          currentStock: '10.000',
        })
      })

      try {
        const response = await requestCustomerSale(10.999, {
          subtotal: 12.999,
          amountPaid: 10.999,
          creditAmount: 0,
          tax: 0,
          discount: 2,
          total: 10.999,
          cartItems: [
            { itemId: untaxedGiftItemId, name: 'Gift card', quantity: 1, unitPrice: 10.999 },
            { itemId: untaxedRegularItemId, name: 'Regular line', quantity: 1, unitPrice: 2 },
          ],
        })
        expect(response.status).toBe(200)
        const { id: saleId } = (await response.json()) as { id: string }

        const rows = await allVoucherRowsOfSale(saleId)
        const { cash, giftCard } = KWD_LEDGER.accounts
        expect(sumColumn(rows, 'debit')).toBe(sumColumn(rows, 'credit'))
        // The cost of the given-away merchandise posts on the legacy path too.
        expect(debitOf(rows, cogsAccountId)).toBe('0.400')
        expect(creditOf(rows, cogsAccountId)).toBe('0.000')
        expect(creditOf(rows, stockAccountId)).toBe('0.400')
        expect(debitOf(rows, stockAccountId)).toBe('0.000')
        expect(creditOf(rows, giftCard)).toBe('10.999')
        expect(debitOf(rows, cash)).toBe('10.999')
      } finally {
        await withoutTenant((tx) => tx.update(schema.accountingSettings)
          .set({ defaultCOGSAccountId: null, defaultStockAccountId: null })
          .where(eq(schema.accountingSettings.tenantId, KWD_TENANT_ID)))
      }
    })

    /**
     * The legacy single-tender settlement of the same mixed invoice without
     * any excess: the bank_transfer tender lands on its mapped bank account
     * across both vouchers, the face on the voucher of the gift cards and the
     * discounted ordinary part on the voucher of the sale.
     */
    it('settles an exact legacy bank_transfer sale of the taxed mixed cart on the mapped bank account', async () => {
      const bankAccountId = await seedCustomBankMapping()
      const { taxAccountId, taxedGiftItemId, taxedRegularItemId } = await seedTaxedMixedCartItems('LEGACY')
      try {
        const response = await createSale(saleRequest({
          customerId: CUSTOMER_ID,
          warehouseId: KWD_WAREHOUSE_ID,
          subtotal: 12.999,
          discount: 1,
          tax: 0.574,
          total: 12.049,
          cartItems: [
            { itemId: taxedGiftItemId, name: 'Taxed gift card', quantity: 1, unitPrice: 10.999 },
            { itemId: taxedRegularItemId, name: 'Taxed regular line', quantity: 1, unitPrice: 2 },
          ],
          paymentMethod: 'bank_transfer',
          amountPaid: 12.049,
          creditAmount: 0,
        }))
        expect(response.status).toBe(200)
        const { id: saleId } = (await response.json()) as { id: string }
        expect(await walletRowsOfSale(saleId)).toEqual([])

        const rows = await allVoucherRowsOfSale(saleId)
        const saleRows = rows.filter((row) => row.voucherType === 'sale')
        const giftRows = rows.filter((row) => row.voucherType === 'gift_card_sale')
        expect(saleRows.length).toBeGreaterThan(0)
        expect(giftRows.length).toBeGreaterThan(0)
        for (const voucherRows of [saleRows, giftRows]) {
          expect(sumColumn(voucherRows, 'debit')).toBe(sumColumn(voucherRows, 'credit'))
        }
        // The face 10.999 settles on the voucher of the gift cards and the
        // discounted ordinary part 1.050 (its VAT included) on the voucher of
        // the sale: both on the mapped bank account, 12.049 in total.
        expect(debitOf(giftRows, bankAccountId)).toBe('10.999')
        expect(creditOf(giftRows, KWD_LEDGER.accounts.giftCard)).toBe('10.999')
        expect(debitOf(giftRows, KWD_LEDGER.accounts.giftCard)).toBe('0.000')
        expect(debitOf(saleRows, bankAccountId)).toBe('1.050')
        expect(creditOf(saleRows, taxAccountId)).toBe('0.050')
        expect(debitOf(saleRows, taxAccountId)).toBe('0.000')
        expect(creditOf(saleRows, KWD_LEDGER.accounts.income)).toBe('1.000')
        expect(debitOf(saleRows, KWD_LEDGER.accounts.income)).toBe('0.000')
        expect(debitOf(rows, bankAccountId)).toBe('12.049')
        expect(netOf(rows, KWD_LEDGER.accounts.receivable)).toBe('0.000')
        expect(netOf(rows, KWD_LEDGER.accounts.advance)).toBe('0.000')
      } finally {
        await withoutTenant((tx) => tx.delete(schema.modesOfPayment)
          .where(eq(schema.modesOfPayment.tenantId, KWD_TENANT_ID)))
      }
    })

    /**
     * R5: the mapped bank account of a settlement without excess is judged
     * again at posting time. A mapping that is repointed at an account that is
     * not an active bank account of the company between the mode read and the
     * posting refuses the sale with GL_ACCOUNT_INVALID and writes nothing —
     * on the tender list the same way the retained excess already does.
     */
    it('rejects an exact tender-list sale whose mapped bank account stops being a bank account', async () => {
      const bankAccountId = await seedCustomBankMapping()
      const { taxedGiftItemId, taxedRegularItemId } = await seedTaxedMixedCartItems('RECLASS')
      const before = await tenantWrites(KWD_TENANT_ID)

      const realConnect = testPool.connect
      let reclassified = false
      /** The id the guarded repointing returned: proof a row really changed. */
      const flipReturned: string[] = []
      testPool.connect = async () => {
        const client = await realConnect()
        return {
          release: () => client.release(),
          async query(queryOrText: QueryConfig, values?: unknown[]) {
            const result = await client.query(queryOrText, values)
            const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            const configValues = typeof queryOrText === 'object' && queryOrText !== null && 'values' in queryOrText
              ? ((queryOrText as { values?: unknown[] }).values ?? [])
              : []
            // The trigger is the read of the mode of payment of the bank
            // transfer, the read that resolves the mapped account before its
            // validity is judged. The flip lands after it and before the
            // account row itself is judged.
            const lowerText = text.toLowerCase()
            const isModeRead = text.includes('modes_of_payment')
              && !lowerText.includes('for update')
              && !lowerText.includes('for no key update')
              && [...(values ?? []), ...configValues].includes('bank_transfer')
            if (!reclassified && isModeRead) {
              reclassified = true
              const repointed = await pglite.query(
                "UPDATE chart_of_accounts SET account_type='current_asset' WHERE tenant_id=$1 AND id=$2 AND account_type='bank' RETURNING id",
                [KWD_TENANT_ID, bankAccountId],
              )
              for (const row of ((repointed as { rows?: Array<{ id?: string }> }).rows) ?? []) {
                if (row.id !== undefined) flipReturned.push(String(row.id))
              }
            }
            return result
          },
        }
      }
      try {
        const response = await createSale(saleRequest({
          customerId: CUSTOMER_ID,
          warehouseId: KWD_WAREHOUSE_ID,
          subtotal: 12.999,
          discount: 1,
          tax: 0.574,
          total: 12.049,
          cartItems: [
            { itemId: taxedGiftItemId, name: 'Taxed gift card', quantity: 1, unitPrice: 10.999 },
            { itemId: taxedRegularItemId, name: 'Taxed regular line', quantity: 1, unitPrice: 2 },
          ],
          payments: [
            { method: 'cash', amount: '1.050' },
            { method: 'bank_transfer', amount: '10.999' },
          ],
        }))

        // The reclassification provably matched the mapped row and moved it.
        expect(reclassified).toBe(true)
        expect(flipReturned).toEqual([bankAccountId])
        // The posting judged the account it was about to debit: an account
        // that is not an active bank account of this company refuses the
        // settlement with the typed code of the registry.
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })

        // Nothing of the refused sale is kept, and the rollback of the
        // transaction restored the account itself.
        expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
        expect(await customerBalanceOf()).toBe('15.000')
        const [account] = await withoutTenant((tx) => tx
          .select({ accountType: schema.chartOfAccounts.accountType })
          .from(schema.chartOfAccounts)
          .where(and(
            eq(schema.chartOfAccounts.tenantId, KWD_TENANT_ID),
            eq(schema.chartOfAccounts.id, bankAccountId),
          )))
        expect(account).toMatchObject({ accountType: 'bank' })
        const cards = await withoutTenant((tx) => tx
          .select({ id: schema.giftCards.id })
          .from(schema.giftCards)
          .where(eq(schema.giftCards.tenantId, KWD_TENANT_ID)))
        expect(cards).toHaveLength(0)
      } finally {
        testPool.connect = realConnect
        await withoutTenant((tx) => tx.delete(schema.modesOfPayment)
          .where(eq(schema.modesOfPayment.tenantId, KWD_TENANT_ID)))
      }
    })

    /**
     * R5: the same refusal on the legacy single-tender settlement without
     * excess. The voucher of the sale and the voucher of the gift cards share
     * one mapped bank account; a mapping that stops pointing at an active
     * bank account of the company refuses both.
     */
    it('rejects an exact legacy bank_transfer sale whose mapped account stops being a bank account', async () => {
      const bankAccountId = await seedCustomBankMapping()
      const before = await tenantWrites(KWD_TENANT_ID)

      const realConnect = testPool.connect
      let reclassified = false
      testPool.connect = async () => {
        const client = await realConnect()
        return {
          release: () => client.release(),
          async query(queryOrText: QueryConfig, values?: unknown[]) {
            const result = await client.query(queryOrText, values)
            const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            const configValues = typeof queryOrText === 'object' && queryOrText !== null && 'values' in queryOrText
              ? ((queryOrText as { values?: unknown[] }).values ?? [])
              : []
            const lowerText = text.toLowerCase()
            const isModeRead = text.includes('modes_of_payment')
              && !lowerText.includes('for update')
              && !lowerText.includes('for no key update')
              && [...(values ?? []), ...configValues].includes('bank_transfer')
            if (!reclassified && isModeRead) {
              reclassified = true
              await pglite.query(
                "UPDATE chart_of_accounts SET account_type='current_asset' WHERE tenant_id=$1 AND id=$2 AND account_type='bank'",
                [KWD_TENANT_ID, bankAccountId],
              )
            }
            return result
          },
        }
      }
      try {
        const response = await requestCustomerSale(11.999, {
          subtotal: 12.999,
          amountPaid: 11.999,
          creditAmount: 0,
          tax: 0,
          discount: 1,
          total: 11.999,
          paymentMethod: 'bank_transfer',
          cartItems: [
            { itemId: GIFT_CARD_ITEM_ID, name: 'Gift card', quantity: 1, unitPrice: 10.999 },
            { itemId: REGULAR_ITEM_ID, name: 'Regular item', quantity: 1, unitPrice: 2 },
          ],
        })

        expect(reclassified).toBe(true)
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })
        expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
        expect(await customerBalanceOf()).toBe('15.000')
        const [account] = await withoutTenant((tx) => tx
          .select({ accountType: schema.chartOfAccounts.accountType })
          .from(schema.chartOfAccounts)
          .where(and(
            eq(schema.chartOfAccounts.tenantId, KWD_TENANT_ID),
            eq(schema.chartOfAccounts.id, bankAccountId),
          )))
        expect(account).toMatchObject({ accountType: 'bank' })
      } finally {
        testPool.connect = realConnect
        await withoutTenant((tx) => tx.delete(schema.modesOfPayment)
          .where(eq(schema.modesOfPayment.tenantId, KWD_TENANT_ID)))
      }
    })

    /**
     * R5: the item the catalogue reclassified into a gift card after its
     * issuance cannot be refunded. The classification of the return is read
     * from the catalogue of the transaction, so a row that flipped after the
     * invoice left blocks the return of its line with
     * GIFT_CARD_NOT_RETURNABLE and writes nothing.
     */
    it('refuses the return of an item the catalogue reclassified into a gift card after its issuance', async () => {
      const reclassifiedItemId = randomUUID()
      await withoutTenant(async (tx) => {
        await tx.insert(schema.items).values({
          id: reclassifiedItemId,
          tenantId: KWD_TENANT_ID,
          name: 'Later gift card',
          sku: 'LATER-GIFT',
          sellingPrice: '2.000',
          costPrice: '0.000',
          trackStock: false,
          isGiftCard: false,
        })
      })
      try {
        const issued = await requestCustomerSale(2, {
          cartItems: [{ itemId: reclassifiedItemId, name: 'Later gift card', quantity: 1, unitPrice: 2 }],
        }, randomUUID())
        expect(issued.status).toBe(200)
        const { id: saleId } = (await issued.json()) as { id: string }
        const [line] = await withoutTenant((tx) => tx.select({ id: schema.saleItems.id })
          .from(schema.saleItems)
          .where(and(
            eq(schema.saleItems.tenantId, KWD_TENANT_ID),
            eq(schema.saleItems.saleId, saleId),
          )))

        // The catalogue flips the item into a gift card after the invoice.
        await withoutTenant((tx) => tx.update(schema.items).set({ isGiftCard: true })
          .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, reclassifiedItemId))))

        const before = await tenantWrites(KWD_TENANT_ID)
        const returnResponse = await createSale(saleRequest({
          customerId: CUSTOMER_ID,
          warehouseId: KWD_WAREHOUSE_ID,
          isReturn: true,
          returnAgainst: saleId,
          refundMethod: 'cash',
          refundAmount: 2,
          subtotal: -2,
          discount: 0,
          tax: 0,
          total: -2,
          cartItems: [{
            itemId: reclassifiedItemId,
            name: 'Later gift card',
            quantity: -1,
            unitPrice: 2,
            discount: 0,
            originalSaleItemId: line.id,
          }],
        }, randomUUID()))

        expect(returnResponse.status).toBe(400)
        expect(await returnResponse.json()).toMatchObject({ code: 'GIFT_CARD_NOT_RETURNABLE' })
        // The refusal writes nothing: the money and the ledger stay as they were.
        expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
      } finally {
        await withoutTenant((tx) => tx.update(schema.items).set({ isGiftCard: false })
          .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, reclassifiedItemId))))
      }
    })

    /**
     * Sol R5 P1 #3 (reverse direction): the gift card that was ISSUED cannot
     * be refunded by reclassifying its catalogue item afterwards. The sale
     * issues a real gift_cards row pointing at the sale; flipping
     * items.is_gift_card to false must not turn the issued line refundable —
     * the refusal binds to the persisted issuance evidence, so the return of
     * the issued gift line still refuses with GIFT_CARD_NOT_RETURNABLE and
     * writes nothing.
     */
    it('refuses the return of an issued gift card whose item the catalogue reclassified into an ordinary item', async () => {
      const issued = await requestCustomerSale(10.999, {
        amountPaid: 10.999,
        creditAmount: 0,
        cartItems: [{ itemId: GIFT_CARD_ITEM_ID, name: 'Gift card', quantity: 1, unitPrice: 10.999 }],
      }, randomUUID())
      expect(issued.status).toBe(200)
      const { id: saleId } = (await issued.json()) as { id: string }
      const [line] = await withoutTenant((tx) => tx.select({ id: schema.saleItems.id, itemId: schema.saleItems.itemId })
        .from(schema.saleItems)
        .where(and(
          eq(schema.saleItems.tenantId, KWD_TENANT_ID),
          eq(schema.saleItems.saleId, saleId),
        )))
      // The sale really issued the card: the persisted evidence exists before
      // the catalogue row changes.
      const cards = await withoutTenant((tx) => tx
        .select({ initialBalance: schema.giftCards.initialBalance, purchaseSaleId: schema.giftCards.purchaseSaleId })
        .from(schema.giftCards)
        .where(and(
          eq(schema.giftCards.tenantId, KWD_TENANT_ID),
          eq(schema.giftCards.purchaseSaleId, saleId),
        )))
      expect(cards).toEqual([{ initialBalance: '10.999', purchaseSaleId: saleId }])

      // The catalogue reclassifies the item into an ordinary item AFTER the
      // issuance, so the current classification alone can no longer name the
      // line a gift card.
      await withoutTenant((tx) => tx.update(schema.items).set({ isGiftCard: false })
        .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, GIFT_CARD_ITEM_ID))))

      const before = await tenantWrites(KWD_TENANT_ID)
      try {
        const returnResponse = await createSale(saleRequest({
          customerId: CUSTOMER_ID,
          warehouseId: KWD_WAREHOUSE_ID,
          isReturn: true,
          returnAgainst: saleId,
          refundMethod: 'cash',
          refundAmount: 10.999,
          subtotal: -10.999,
          discount: 0,
          tax: 0,
          total: -10.999,
          cartItems: [{
            itemId: GIFT_CARD_ITEM_ID,
            name: 'Gift card',
            quantity: -1,
            unitPrice: 10.999,
            discount: 0,
            originalSaleItemId: line.id,
          }],
        }, randomUUID()))

        expect(returnResponse.status).toBe(400)
        expect(await returnResponse.json()).toMatchObject({ code: 'GIFT_CARD_NOT_RETURNABLE' })
        // The refusal writes nothing: the money and the ledger stay as they were.
        expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
      } finally {
        await withoutTenant((tx) => tx.update(schema.items).set({ isGiftCard: true })
          .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, GIFT_CARD_ITEM_ID))))
      }
    })

    // ─── Sol R6 P1 / Neon R6 P1: the issuance evidence is fail-closed ───

    /**
     * Seeds the historical mixed invoice of the finding: the named lines at
     * the same 10.000 face, the issued gift_cards row of the sale and the
     * cash the sale received. The lines are stored exactly as the route
     * stores them, with the line cost of every line under test.
     */
    async function seedIssuedInvoice(lines: Array<{
      itemId: string
      unitPrice: string
      discount?: string
      lineCogs: string | null
    }>, options: { cardBalance?: string } = {}) {
      const saleId = randomUUID()
      const subtotal = lines.reduce((sum, line) => sum + Number(line.unitPrice), 0)
      const total = subtotal - lines.reduce((sum, line) => sum + Number(line.discount ?? 0), 0)
      await withoutTenant(async (tx) => {
        await tx.insert(schema.sales).values({
          id: saleId,
          tenantId: KWD_TENANT_ID,
          branchId: KWD_BRANCH_ID,
          warehouseId: KWD_WAREHOUSE_ID,
          invoiceNo: `INV-GC-R6-${saleId.slice(0, 8)}`,
          subtotal: subtotal.toFixed(3),
          discountAmount: '0.000',
          taxAmount: '0.000',
          total: total.toFixed(3),
          paidAmount: total.toFixed(3),
          paymentMethod: 'cash',
          status: 'completed',
        })
        for (const line of lines) {
          await tx.insert(schema.saleItems).values({
            tenantId: KWD_TENANT_ID,
            saleId,
            itemId: line.itemId,
            itemName: 'Fixture line',
            quantity: '1.000',
            unitPrice: line.unitPrice,
            total: (Number(line.unitPrice) - Number(line.discount ?? 0)).toFixed(3),
            discount: line.discount ?? '0.000',
            taxAmount: '0.000',
            ...(line.lineCogs !== null ? { lineCogs: line.lineCogs } : {}),
          })
        }
        await tx.insert(schema.payments).values({
          tenantId: KWD_TENANT_ID,
          saleId,
          branchId: KWD_BRANCH_ID,
          amount: total.toFixed(3),
          appliedAmount: total.toFixed(3),
          method: 'cash',
          posOpeningEntryId: KWD_SHIFT_ID,
          sortOrder: 0,
        })
        await tx.insert(schema.giftCards).values({
          tenantId: KWD_TENANT_ID,
          cardNumber: `GC-R6-${saleId.slice(0, 10)}`,
          initialBalance: options.cardBalance ?? '10.000',
          currentBalance: options.cardBalance ?? '10.000',
          status: 'active',
          purchaseSaleId: saleId,
        })
      })
      const linesWithIds = await withoutTenant((tx) => tx
        .select({ id: schema.saleItems.id, itemId: schema.saleItems.itemId })
        .from(schema.saleItems)
        .where(and(eq(schema.saleItems.tenantId, KWD_TENANT_ID), eq(schema.saleItems.saleId, saleId))))
      const lineFor = (itemId: string) => {
        const line = linesWithIds.find((entry) => entry.itemId === itemId)
        if (!line || !line.itemId) throw new Error(`Missing sale line for fixture item ${itemId}`)
        return { id: line.id, itemId: line.itemId }
      }
      return { saleId, lineFor }
    }

    async function attemptReturn(saleId: string, line: { id: string; itemId: string }, refund: number) {
      return createSale(saleRequest({
        customerId: CUSTOMER_ID,
        warehouseId: KWD_WAREHOUSE_ID,
        isReturn: true,
        returnAgainst: saleId,
        refundMethod: 'cash',
        refundAmount: refund,
        subtotal: -refund,
        discount: 0,
        tax: 0,
        total: -refund,
        cartItems: [{
          itemId: line.itemId,
          name: 'Fixture line',
          quantity: -1,
          unitPrice: '10.000',
          discount: 0,
          originalSaleItemId: line.id,
        }],
      }, randomUUID()))
    }

    it('refuses the issued gift card of a mixed invoice whose same-price ordinary line cannot steal the evidence', async () => {
      // The invoice carries an ordinary non-tracked service (line cost 0.000)
      // at the same 10.000 face as the issued gift card beside it. With the
      // catalogue flag of the gift item gone, both zero-cost lines are
      // candidates for the one issued card: the evidence is ambiguous and is
      // resolved fail-closed — every candidate is treated as issued, so the
      // ordinary first line cannot absorb the evidence and let the issued
      // gift card be refunded.
      const { saleId, lineFor } = await seedIssuedInvoice([
        { itemId: KWD_ITEM_ID, unitPrice: '10.000', lineCogs: '0.000' },
        { itemId: GIFT_CARD_ITEM_ID, unitPrice: '10.000', lineCogs: '0.000' },
      ])
      const giftLine = lineFor(GIFT_CARD_ITEM_ID)

      await withoutTenant((tx) => tx.update(schema.items).set({ isGiftCard: false })
        .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, GIFT_CARD_ITEM_ID))))

      const before = await tenantWrites(KWD_TENANT_ID)
      try {
        const response = await attemptReturn(saleId, giftLine, 10)
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ code: 'GIFT_CARD_NOT_RETURNABLE' })
        expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
      } finally {
        await withoutTenant((tx) => tx.update(schema.items).set({ isGiftCard: true })
          .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, GIFT_CARD_ITEM_ID))))
      }
    })

    it('keeps a discounted ordinary line refundable while the issued gift card stays refused', async () => {
      // A line that carries a discount at the same face is never a candidate
      // for the issuance evidence: a card is sold at its face without a
      // discount. The discounted ordinary line stays refundable while the
      // issued gift card line beside it refuses as a gift card.
      const { saleId, lineFor } = await seedIssuedInvoice([
        { itemId: KWD_ITEM_ID, unitPrice: '10.000', lineCogs: '0.000' },
        { itemId: REGULAR_ITEM_ID, unitPrice: '10.000', discount: '1.000', lineCogs: '0.000' },
        { itemId: GIFT_CARD_ITEM_ID, unitPrice: '10.000', lineCogs: '0.000' },
      ])
      const discountedLine = lineFor(REGULAR_ITEM_ID)
      const giftLine = lineFor(GIFT_CARD_ITEM_ID)

      await withoutTenant((tx) => tx.update(schema.items).set({ isGiftCard: false })
        .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, GIFT_CARD_ITEM_ID))))

      try {
        const giftResponse = await attemptReturn(saleId, giftLine, 10)
        expect(giftResponse.status).toBe(400)
        expect(await giftResponse.json()).toMatchObject({ code: 'GIFT_CARD_NOT_RETURNABLE' })

        // The discounted line keeps its ordinary refund: the evidence of the
        // issued card was never stolen by it.
        const discountedResponse = await attemptReturn(saleId, discountedLine, 9)
        expect({ status: discountedResponse.status, body: await discountedResponse.json() })
          .toMatchObject({ status: 200 })
        const refunds = await withoutTenant((tx) => tx
          .select({ amount: schema.refunds.amount })
          .from(schema.refunds)
          .where(and(eq(schema.refunds.tenantId, KWD_TENANT_ID), eq(schema.refunds.originalSaleId, saleId))))
        expect(refunds).toEqual([{ amount: '9.000' }])
      } finally {
        await withoutTenant((tx) => tx.update(schema.items).set({ isGiftCard: true })
          .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, GIFT_CARD_ITEM_ID))))
      }
    })

    it('reads a missing line cost as a zero cost when the evidence of the issued card is matched', async () => {
      // Restaurant lines are stored with line_cogs NULL. The evidence
      // matcher treats the missing cost as a zero cost (the first tier), so
      // the same-price ordinary line beside the issued card cannot steal the
      // evidence here either: the issued gift line refuses.
      const { saleId, lineFor } = await seedIssuedInvoice([
        { itemId: KWD_ITEM_ID, unitPrice: '10.000', lineCogs: null },
        { itemId: GIFT_CARD_ITEM_ID, unitPrice: '10.000', lineCogs: null },
      ])
      const giftLine = lineFor(GIFT_CARD_ITEM_ID)

      await withoutTenant((tx) => tx.update(schema.items).set({ isGiftCard: false })
        .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, GIFT_CARD_ITEM_ID))))

      const before = await tenantWrites(KWD_TENANT_ID)
      try {
        const response = await attemptReturn(saleId, giftLine, 10)
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ code: 'GIFT_CARD_NOT_RETURNABLE' })
        expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
      } finally {
        await withoutTenant((tx) => tx.update(schema.items).set({ isGiftCard: true })
          .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, GIFT_CARD_ITEM_ID))))
      }
    })

    // ─── Sol R7 P1/P2 red baseline: the three findings at head 9f3512be ───

    /**
     * Sol R7 P1 — RED baseline. The invoice carries the issued gift card and
     * a same-face ordinary line. Moving the catalogue flag from the gift item
     * to the ordinary item makes the ordinary line absorb the issuance
     * evidence (step 1 of the evidence matcher marks and consumes it before
     * the issued gift line is ever examined), so the issued card becomes
     * refundable and its balance stays live. The desired behavior: the
     * return of the issued gift line still refuses with
     * GIFT_CARD_NOT_RETURNABLE, nothing is written, and the card keeps its
     * balance.
     */
    it('red: refuses the issued gift card when the flag moves to the same-face ordinary line', async () => {
      const { saleId, lineFor } = await seedIssuedInvoice([
        { itemId: KWD_ITEM_ID, unitPrice: '10.000', lineCogs: '0.000' },
        { itemId: GIFT_CARD_ITEM_ID, unitPrice: '10.000', lineCogs: '0.000' },
      ])
      const giftLine = lineFor(GIFT_CARD_ITEM_ID)

      await withoutTenant(async (tx) => {
        await tx.update(schema.items).set({ isGiftCard: false })
          .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, GIFT_CARD_ITEM_ID)))
        await tx.update(schema.items).set({ isGiftCard: true })
          .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, KWD_ITEM_ID)))
      })

      const before = await tenantWrites(KWD_TENANT_ID)
      try {
        const response = await attemptReturn(saleId, giftLine, 10)
        const body = await response.json()
        const [card] = await withoutTenant((tx) => tx
          .select({ currentBalance: schema.giftCards.currentBalance })
          .from(schema.giftCards)
          .where(and(eq(schema.giftCards.tenantId, KWD_TENANT_ID), eq(schema.giftCards.purchaseSaleId, saleId))))

        // Desired (post-fix) behavior:
        expect(response.status).toBe(400)
        expect(body).toMatchObject({ code: 'GIFT_CARD_NOT_RETURNABLE' })
        expect(await tenantWrites(KWD_TENANT_ID)).toEqual(before)
        expect(String(card?.currentBalance ?? '')).toBe('10.000')
      } finally {
        await withoutTenant(async (tx) => {
          await tx.update(schema.items).set({ isGiftCard: true })
            .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, GIFT_CARD_ITEM_ID)))
          await tx.update(schema.items).set({ isGiftCard: false })
            .where(and(eq(schema.items.tenantId, KWD_TENANT_ID), eq(schema.items.id, KWD_ITEM_ID)))
        })
      }
    })

    /**
     * Sol R7 P2 — RED baseline (execution + preview identity). Lines A (2 x
     * 0.006, share 0.001) and B (2 x 0.010, share 0.002) under a 0.003
     * invoice discount, with line C left open. The executed refunds are the
     * correct 0.005 / 0.015 / 0.009 — but the preview of B's last unit
     * recomputes the prior attribution from zero, loses the fil the earlier
     * return consumed on A, and previews 0.008. Desired: the preview reads
     * the same 0.009 the execution writes (sale -> preview -> write
     * identity).
     */
    async function seedReturnSequenceInvoice() {
      const saleId = randomUUID()
      const itemCId = randomUUID()
      const baseMapIdFor = async (tx: TenantDb, itemId: string): Promise<string> => {
        // The company may already keep a base mapping for the item (earlier
        // tests of this suite create one through the routes): reuse it.
        const [existing] = await tx.select({ id: schema.itemUnits.id })
          .from(schema.itemUnits)
          .where(and(eq(schema.itemUnits.tenantId, KWD_TENANT_ID), eq(schema.itemUnits.itemId, itemId)))
          .limit(1)
        if (existing) return existing.id
        const code = `pcs-${itemId.slice(0, 8)}`
        await tx.insert(schema.unitsOfMeasure).values({
          id: randomUUID(), tenantId: KWD_TENANT_ID, code, nameEn: 'pcs', nameAr: 'pcs',
        }).onConflictDoNothing()
        const [unit] = await tx.select({ id: schema.unitsOfMeasure.id })
          .from(schema.unitsOfMeasure)
          .where(and(eq(schema.unitsOfMeasure.tenantId, KWD_TENANT_ID), eq(schema.unitsOfMeasure.code, code)))
          .limit(1)
        const mapId = randomUUID()
        await tx.insert(schema.itemUnits).values({
          id: mapId, tenantId: KWD_TENANT_ID, itemId, unitId: unit.id,
          conversionFactor: '1', quantityIncrement: '1.0000', isBase: true, allowPurchase: true,
          allowSale: true, allowConsumption: true, isDefaultPurchase: false, isDefaultSale: true,
          isActive: true, version: 1,
        })
        return mapId
      }
      await withoutTenant(async (tx) => {
        await tx.insert(schema.items).values({
          id: itemCId,
          tenantId: KWD_TENANT_ID,
          name: 'Line C item',
          sku: `R7-C-${saleId.slice(0, 8)}`,
          sellingPrice: '0.001',
          costPrice: '0.000',
          trackStock: false,
          trackSerialNumbers: false,
        })
        const kwdMapId = await baseMapIdFor(tx, KWD_ITEM_ID)
        const regMapId = await baseMapIdFor(tx, REGULAR_ITEM_ID)
        const cMapId = await baseMapIdFor(tx, itemCId)
        await tx.insert(schema.sales).values({
          id: saleId,
          tenantId: KWD_TENANT_ID,
          branchId: KWD_BRANCH_ID,
          warehouseId: KWD_WAREHOUSE_ID,
          invoiceNo: `INV-R7-${saleId.slice(0, 8)}`,
          subtotal: '0.033',
          discountAmount: '0.003',
          taxAmount: '0.000',
          total: '0.030',
          paidAmount: '0.030',
          paymentMethod: 'cash',
          status: 'completed',
        })
        const lines = [
          { itemId: KWD_ITEM_ID, name: 'Line A', unitPrice: '0.006', quantity: '2.000', total: '0.012', unitMapId: kwdMapId },
          { itemId: REGULAR_ITEM_ID, name: 'Line B', unitPrice: '0.010', quantity: '2.000', total: '0.020', unitMapId: regMapId },
          { itemId: itemCId, name: 'Line C', unitPrice: '0.001', quantity: '1.000', total: '0.001', unitMapId: cMapId },
        ]
        for (const line of lines) {
          await tx.insert(schema.saleItems).values({
            tenantId: KWD_TENANT_ID,
            saleId,
            itemId: line.itemId,
            itemName: line.name,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            total: line.total,
            discount: '0.000',
            taxAmount: '0.000',
            lineCogs: '0.000',
            itemUnitId: line.unitMapId,
            unitCode: 'pcs',
            baseUnitCode: 'pcs',
            conversionFactor: '1.000000000',
            quantityIncrement: '1.0000',
            unitVersion: 1,
            baseQuantity: line.quantity,
          })
        }
        await tx.insert(schema.payments).values({
          tenantId: KWD_TENANT_ID,
          saleId,
          branchId: KWD_BRANCH_ID,
          amount: '0.030',
          appliedAmount: '0.030',
          method: 'cash',
          posOpeningEntryId: KWD_SHIFT_ID,
          sortOrder: 0,
        })
      })
      const lines = await withoutTenant((tx) => tx
        .select({ id: schema.saleItems.id, name: schema.saleItems.itemName, itemUnitId: schema.saleItems.itemUnitId })
        .from(schema.saleItems)
        .where(and(eq(schema.saleItems.tenantId, KWD_TENANT_ID), eq(schema.saleItems.saleId, saleId)))
        .orderBy(schema.saleItems.itemName))
      return {
        saleId,
        lineA: lines.find((line) => line.name === 'Line A')!,
        lineB: lines.find((line) => line.name === 'Line B')!,
      }
    }

    async function executeReturn(input: {
      saleId: string
      lines: Array<{ id: string; itemId: string; name: string; quantity: number; unitPrice: string }>
      refund: string
    }) {
      return createSale(saleRequest({
        customerId: CUSTOMER_ID,
        warehouseId: KWD_WAREHOUSE_ID,
        isReturn: true,
        returnAgainst: input.saleId,
        refundMethod: 'cash',
        refundAmount: Number(input.refund),
        subtotal: -Number(input.refund),
        discount: 0,
        tax: 0,
        total: -Number(input.refund),
        cartItems: input.lines.map((line) => ({
          itemId: line.itemId,
          name: line.name,
          quantity: -line.quantity,
          unitPrice: line.unitPrice,
          discount: 0,
          originalSaleItemId: line.id,
        })),
      }, randomUUID()))
    }

    it('red: execution refunds are exact but the preview of the last unit of B loses a fil', async () => {
      const { saleId, lineA, lineB } = await seedReturnSequenceInvoice()

      // Canonical accepted shares on [A .012, B .020, C .001] with discount
      // .003: A .001, B .002, C .000 (largest-remainder over the proportional
      // mills [1.09, 1.82, 0.09] hands the leftover fil to B).
      expect(storedInvoiceDiscountShares(['0.012', '0.020', '0.001'], [false, false, false], '0.003', 'KWD'))
        .toEqual(['0.001', '0.002', '0.000'])

      // Return 1: one unit of A consumes its whole 0.001 share.
      const ret1 = await executeReturn({
        saleId, refund: '0.005',
        lines: [{ id: lineA.id, itemId: KWD_ITEM_ID, name: 'Line A', quantity: 1, unitPrice: '0.006' }],
      })
      expect(ret1.status).toBe(200)

      // Return 2: the last unit of A together with the first unit of B.
      const ret2 = await executeReturn({
        saleId, refund: '0.015',
        lines: [
          { id: lineA.id, itemId: KWD_ITEM_ID, name: 'Line A', quantity: 1, unitPrice: '0.006' },
          { id: lineB.id, itemId: REGULAR_ITEM_ID, name: 'Line B', quantity: 1, unitPrice: '0.010' },
        ],
      })
      expect(ret2.status).toBe(200)

      // The preview of the last unit of B: desired 0.009 (the execution's own
      // number: gross 0.010 less the remaining 0.001 of B's share).
      const [sale] = await withoutTenant((tx) => tx
        .select()
        .from(schema.sales)
        .where(and(eq(schema.sales.tenantId, KWD_TENANT_ID), eq(schema.sales.id, saleId))))
      const preview = await withoutTenant((tx) => previewSaleReturn(tx, {
        tenantId: KWD_TENANT_ID,
        scope: { mode: 'scoped', branchIds: [KWD_BRANCH_ID] },
        sale,
        request: parseSaleReturnPreviewRequest({
          uomContractVersion: 1,
          items: [{
            originalSaleItemId: lineB.id,
            itemId: REGULAR_ITEM_ID,
            itemUnitId: lineB.itemUnitId,
            unitVersion: 1,
            quantity: '1',
          }],
        }),
      }))

      // Desired (post-fix) behavior: sale -> preview -> write identity.
      expect(preview.lines[0]?.netRefund).toBe('0.009')
      expect(preview.totals?.netRefund).toBe('0.009')

      // The execution itself writes the correct 0.009 for the last unit of B.
      const ret3 = await executeReturn({
        saleId, refund: '0.009',
        lines: [{ id: lineB.id, itemId: REGULAR_ITEM_ID, name: 'Line B', quantity: 1, unitPrice: '0.010' }],
      })
      expect(ret3.status).toBe(200)
      const refunds = await withoutTenant((tx) => tx
        .select({ amount: schema.refunds.amount })
        .from(schema.refunds)
        .where(and(eq(schema.refunds.tenantId, KWD_TENANT_ID), eq(schema.refunds.originalSaleId, saleId)))
        .orderBy(schema.refunds.amount))
      expect(refunds.map((row) => row.amount)).toEqual(['0.005', '0.009', '0.015'])
    })

    it('LIVE-CAPBOOK refuses uncapped bank-transfer booking credit and applies the deposit once on exact payment', async () => {
      const company = depositFixture.company!
      const tenantId = company.tenantId
      const itemId = depositFixture.regularItemId!
      const appointmentId = await reserveFixture(depositQuery as never, company, { day: '2099-05-03' })
      const depositId = randomUUID()
      const receiptId = randomUUID()
      mockAuthWithCompany.mockResolvedValue(depositSession())
      mockResolveUserIdRequired.mockResolvedValue(company.actor)

      await depositQuery(`INSERT INTO service_appointment_events
        (tenant_id,appointment_id,version,actor_id,branch_id,staff_user_id,status,starts_at,blocked_until,kind)
        SELECT tenant_id,id,version,created_by,branch_id,staff_user_id,status,starts_at,blocked_until,'created'
        FROM service_appointments WHERE tenant_id=$1 AND id=$2`, [tenantId, appointmentId])
      await depositQuery("UPDATE service_appointments SET status='arrived' WHERE tenant_id=$1 AND id=$2", [tenantId, appointmentId])
      await depositQuery(`INSERT INTO service_appointment_lines
        (tenant_id,appointment_id,item_id,position,service_name,duration_minutes,buffer_minutes)
        VALUES ($1,$2,$3,1,'Fixture service',30,10)`, [tenantId, appointmentId, itemId])
      await depositQuery(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
        agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]','2.000','0.750','KWD','awaiting',$5)`,
      [depositId, tenantId, appointmentId, company.customer, company.actor])
      await withTenant({ user: { id: company.actor, tenantId } } as never, async tx => {
        await appendDepositEvent(tx, {
          id: receiptId, tenantId, depositId, sequence: 1, operationId: randomUUID(),
          kind: 'collect', amount: '0.750', currency: 'KWD', branchId: company.east,
          actorId: company.actor, actorKind: 'staff', method: 'bank_transfer', tenderAccountId: company.bank,
          transferReference: 'capbook-fixture-receipt', postingState: 'posted', advanceAccountId: company.advance,
          occurredAt: new Date(),
        }, {
          appointmentId, customerId: company.customer, collectingBranchId: company.east,
          currentBookingBranchId: company.east, initiatorId: company.actor, purpose: 'collection',
          status: 'collected', beforeLiability: '0.000', afterLiability: '0.750',
        }, { date: '2026-12-20', tenderAccountId: company.bank, originalAdvanceAccountId: company.advance })
        await tx.update(schema.serviceDeposits)
          .set({ collected: '0.750', state: 'held', collectingBranchId: company.east })
          .where(and(eq(schema.serviceDeposits.tenantId, tenantId), eq(schema.serviceDeposits.id, depositId)))
        await tx.update(schema.customers).set({ balance: '0.250' })
          .where(and(eq(schema.customers.tenantId, tenantId), eq(schema.customers.id, company.customer)))
      })

      const snapshot = async () => {
        const tables = [
          'customers', 'sales', 'sale_items', 'payments', 'refunds', 'customer_credit_transactions',
          'loyalty_transactions', 'chart_of_accounts', 'gl_entries', 'pos_opening_entries', 'pos_opening_balances',
          'items', 'warehouse_stock', 'stock_movements', 'service_appointments', 'service_appointment_events',
          'service_deposits', 'service_deposit_events', 'service_deposit_refunds', 'service_deposit_refund_instructions',
          'document_counters', 'idempotency_keys', 'activity_logs',
        ] as const
        return Object.fromEntries(await Promise.all(tables.map(async table => [table,
          (await depositQuery(`SELECT * FROM ${table} AS entry WHERE tenant_id=$1 ORDER BY to_jsonb(entry)`, [tenantId])).rows,
        ] as const)))
      }
      const submit = (creditAmount: string, key: string) => createSale(saleRequest({
        appointment: { id: appointmentId, version: 1, depositVersion: 1 },
        customerId: company.customer, warehouseId: depositFixture.warehouseId!,
        posOpeningEntryId: company.register.openingId,
        cartItems: [{ itemId, name: 'Regular item', quantity: 1, unitPrice: '2.000',
          performers: [{ userId: company.staff, shareBps: 10000 }] }],
        subtotal: '2.000', discount: 0, tax: 0, total: '2.000',
        paymentMethod: 'bank_transfer', amountPaid: '1.000', creditAmount, addOverpaymentToCredit: false,
      }, key))

      expect(await customerBalanceOf(company.customer)).toBe('0.250')
      expect(await depositRowOf(depositId)).toMatchObject({ state: 'held', collected: '0.750', applied: '0.000', sale_id: null })
      const before = await snapshot()
      expect(before.sales).toEqual([])
      expect(before.payments).toEqual([])
      expect(before.customer_credit_transactions).toEqual([])
      expect(before.service_deposit_events).toMatchObject([{
        id: receiptId, kind: 'collect', amount: '0.750', posting_state: 'posted',
        tender_account_id: company.bank, advance_account_id: company.advance,
      }])

      // 0.251 is below the 1.250 due after the deposit. A cash-style cap after
      // the bank tender would reduce it to 0.250 and hide insufficient credit.
      const rejected = await submit('0.251', randomUUID())
      expect(rejected.status).toBe(400)
      expect(await rejected.json()).toMatchObject({ error: 'Insufficient customer credit balance' })
      expect(await snapshot()).toEqual(before)

      const accepted = await submit('0.250', randomUUID())
      const body = await accepted.json()
      expect([accepted.status, body.error ?? body.code ?? '', body.appointmentAdvance]).toEqual([200, '', '0.750'])
      const saleId = body.id as string
      expect(saleId).toEqual(expect.any(String))
      expect(await depositRowOf(depositId)).toMatchObject({ state: 'settled', collected: '0.750', applied: '0.750', sale_id: saleId, version: 2 })

      const after = await snapshot()
      expect(after.sales).toMatchObject([{
        id: saleId, branch_id: company.east, customer_id: company.customer,
        total: '2.000', paid_amount: '2.000', change_amount: '0.000', status: 'completed',
      }])
      expect(after.payments).toHaveLength(2)
      expect(after.payments).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: expect.any(String), sale_id: saleId, branch_id: company.east,
          method: 'bank_transfer', amount: '1.000', applied_amount: '1.000', pos_opening_entry_id: null }),
        expect.objectContaining({ id: expect.any(String), sale_id: saleId, branch_id: company.east,
          method: 'credit', amount: '0.250', applied_amount: '0.250', pos_opening_entry_id: null }),
      ]))
      expect(after.customer_credit_transactions).toMatchObject([{
        id: expect.any(String), customer_id: company.customer, reference_id: saleId, type: 'use',
        amount: '0.250', balance_after: '0.000',
      }])
      expect(await customerBalanceOf(company.customer)).toBe('0.000')
      expect(after.service_deposit_events.filter(row => row.kind !== 'collect')).toMatchObject([{
        id: expect.any(String), deposit_id: depositId, sale_id: saleId, operation_id: saleId,
        kind: 'apply', amount: '0.750', source_event_id: receiptId,
        branch_id: company.east, advance_account_id: company.advance,
      }])
      expect(after.service_deposit_events.filter(row => row.kind === 'collect')).toEqual(before.service_deposit_events)
      expect(after.service_deposit_refunds).toEqual(before.service_deposit_refunds)
      expect(after.pos_opening_balances).toEqual(before.pos_opening_balances)
      expect(after.stock_movements).toEqual(before.stock_movements)
      expect(after.warehouse_stock).toEqual(before.warehouse_stock)

      const gl = after.gl_entries.filter(row => row.voucher_type === 'sale' && row.voucher_id === saleId)
      expect(after.gl_entries.filter(row => row.voucher_id !== saleId)).toEqual(before.gl_entries)
      expect(gl.map(row => [row.account_id, row.debit, row.credit].join(':')).sort()).toEqual([
        `${company.bank}:1.000:0.000`,
        `${company.advance}:0.750:0.000`, `${company.advance}:0.250:0.000`,
        `${depositFixture.receivableAccountId}:2.000:0.000`,
        `${depositFixture.receivableAccountId}:0.000:1.000`, `${depositFixture.receivableAccountId}:0.000:1.000`,
        `${depositFixture.incomeAccountId}:0.000:2.000`,
      ].sort())
    }, 120_000)
  })

  describe('EX2: retail gift-only cash issuance quantity', () => {
    async function issuanceSnapshot() {
      return withoutTenant(async (tx) => ({
        sales: await tx.select({
          id: schema.sales.id, branchId: schema.sales.branchId, shiftId: schema.sales.posOpeningEntryId,
          total: schema.sales.total, paid: schema.sales.paidAmount, change: schema.sales.changeAmount,
          tax: schema.sales.taxAmount, discount: schema.sales.discountAmount,
        }).from(schema.sales).where(eq(schema.sales.tenantId, KWD_TENANT_ID)).orderBy(schema.sales.id),
        lines: await tx.select({
          saleId: schema.saleItems.saleId, itemId: schema.saleItems.itemId,
          quantity: schema.saleItems.quantity, unitPrice: schema.saleItems.unitPrice,
          total: schema.saleItems.total, cogs: schema.saleItems.lineCogs,
        }).from(schema.saleItems).where(eq(schema.saleItems.tenantId, KWD_TENANT_ID)).orderBy(schema.saleItems.id),
        payments: await tx.select({
          saleId: schema.payments.saleId, branchId: schema.payments.branchId, shiftId: schema.payments.posOpeningEntryId,
          method: schema.payments.method, amount: schema.payments.amount, applied: schema.payments.appliedAmount,
        }).from(schema.payments).where(eq(schema.payments.tenantId, KWD_TENANT_ID)).orderBy(schema.payments.id),
        cards: await tx.select({
          saleId: schema.giftCards.purchaseSaleId, status: schema.giftCards.status,
          initial: schema.giftCards.initialBalance, current: schema.giftCards.currentBalance,
        }).from(schema.giftCards).where(eq(schema.giftCards.tenantId, KWD_TENANT_ID)).orderBy(schema.giftCards.id),
        gl: await tx.select({
          voucherId: schema.glEntries.voucherId, voucherType: schema.glEntries.voucherType,
          fiscalYearId: schema.glEntries.fiscalYearId, accountId: schema.glEntries.accountId,
          debit: schema.glEntries.debit, credit: schema.glEntries.credit,
        }).from(schema.glEntries).where(eq(schema.glEntries.tenantId, KWD_TENANT_ID)).orderBy(schema.glEntries.accountId, schema.glEntries.id),
        accountBalances: await tx.select({
          accountId: schema.chartOfAccounts.id, balance: schema.chartOfAccounts.balance,
        }).from(schema.chartOfAccounts).where(eq(schema.chartOfAccounts.tenantId, KWD_TENANT_ID)).orderBy(schema.chartOfAccounts.id),
        customer: await tx.select({ balance: schema.customers.balance }).from(schema.customers)
          .where(and(eq(schema.customers.tenantId, KWD_TENANT_ID), eq(schema.customers.id, CUSTOMER_ID))),
        wallet: await tx.select({ id: schema.customerCreditTransactions.id }).from(schema.customerCreditTransactions)
          .where(eq(schema.customerCreditTransactions.tenantId, KWD_TENANT_ID)).orderBy(schema.customerCreditTransactions.id),
        giftMovements: await tx.select({ id: schema.giftCardTransactions.id }).from(schema.giftCardTransactions)
          .where(eq(schema.giftCardTransactions.tenantId, KWD_TENANT_ID)).orderBy(schema.giftCardTransactions.id),
        onHand: await tx.select().from(schema.warehouseStock)
          .where(eq(schema.warehouseStock.tenantId, KWD_TENANT_ID)).orderBy(schema.warehouseStock.id),
        stockMovements: await tx.select({ id: schema.stockMovements.id }).from(schema.stockMovements)
          .where(eq(schema.stockMovements.tenantId, KWD_TENANT_ID)).orderBy(schema.stockMovements.id),
        counters: (await tx.select().from(schema.documentCounters)
          .where(eq(schema.documentCounters.tenantId, KWD_TENANT_ID)).orderBy(schema.documentCounters.series))
          .map(({ series, lastValue }) => ({ series, lastValue: lastValue.toString() })),
        idempotency: await tx.select({ status: schema.idempotencyKeys.status, saleId: schema.idempotencyKeys.resourceId })
          .from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.tenantId, KWD_TENANT_ID))
          .orderBy(schema.idempotencyKeys.key),
      }))
    }

    async function checkout(quantity: 1.5 | 2, total: 15 | 20) {
      const itemId = randomUUID()
      const name = 'EX2 synthetic gift item'
      await withoutTenant((tx) => tx.insert(schema.items).values({
        id: itemId, tenantId: KWD_TENANT_ID, name, sellingPrice: '10.000', costPrice: '0.000',
        isGiftCard: true, trackStock: false, trackSerialNumbers: false, requiresWholeQuantity: false,
      }))
      const before = await issuanceSnapshot()
      expect(before).toMatchObject({
        sales: [], lines: [], payments: [], cards: [], gl: [], wallet: [],
        giftMovements: [], onHand: [], stockMovements: [], idempotency: [],
        customer: [{ balance: INITIAL_CREDIT }],
      })
      const response = await requestCustomerSale(total, {
        amountPaid: total, creditAmount: 0, addOverpaymentToCredit: false,
        posOpeningEntryId: KWD_SHIFT_ID,
        cartItems: [{ itemId, name, quantity, unitPrice: 10 }],
      }, randomUUID())
      const after = await issuanceSnapshot()
      process.stdout.write(`EX2 issuance ${JSON.stringify({ quantity, status: response.status, before, after })}\n`)
      return { itemId, response, before, after }
    }

    it('refuses 1.500 gift units without writing any sale, cards or liability', async () => {
      const { response, before, after } = await checkout(1.5, 15)
      expect([400, 422]).toContain(response.status)
      const error: unknown = await response.json()
      expect(JSON.stringify(error)).toMatch(/quantity|fraction|whole|integer/i)
      expect(after).toEqual(before)
    })

    it('issues two 10.000 cards for 20.000 cash with exactly the matching liability and no stock', async () => {
      const { itemId, response, before, after } = await checkout(2, 20)
      expect(response.status).toBe(200)
      const { id: saleId } = (await response.json()) as { id: string }
      const drawer = { branchId: KWD_BRANCH_ID, shiftId: KWD_SHIFT_ID }
      expect(after.sales).toEqual([{
        ...drawer, id: saleId, total: '20.000', paid: '20.000', change: '0.000', tax: '0.000', discount: '0.000',
      }])
      expect(after.lines).toEqual([{
        saleId, itemId, quantity: '2.000', unitPrice: '10.000', total: '20.000', cogs: '0.000',
      }])
      expect(after.payments).toEqual([{ ...drawer, saleId, method: 'cash', amount: '20.000', applied: '20.000' }])
      expect(after.cards).toEqual(Array.from({ length: 2 }, () => ({
        saleId, status: 'active', initial: '10.000', current: '10.000',
      })))
      const voucher = { voucherId: saleId, voucherType: 'gift_card_sale', fiscalYearId: KWD_LEDGER.fiscalYearId }
      expect(after.gl).toEqual([
        { ...voucher, accountId: KWD_LEDGER.accounts.cash, debit: '20.000', credit: '0.000' },
        { ...voucher, accountId: KWD_LEDGER.accounts.giftCard, debit: '0.000', credit: '20.000' },
      ])
      expect(sumMoney(after.cards.map((card) => card.current), 'KWD')).toBe(after.gl[1]?.credit)
      expect(after).toMatchObject({
        customer: before.customer, wallet: [], giftMovements: [], onHand: before.onHand, stockMovements: [],
      })
    })

    it('IV01-CARDS voids two unspent 10.000 cards funded by one exact cash receipt only once', async () => {
      const { broadcastChange, logAndBroadcast } = await import('@/lib/websocket/broadcast')
      const { logActivity } = await import('@/lib/utils/activity-log')
      const itemId = randomUUID()
      const name = 'IV01 synthetic gift item'
      await withoutTenant((tx) => tx.insert(schema.items).values({
        id: itemId, tenantId: KWD_TENANT_ID, name, sellingPrice: '10.000', costPrice: '0.000',
        isGiftCard: true, trackStock: false, trackSerialNumbers: false,
      }))
      const key = randomUUID()
      const issue = () => requestCustomerSale(20, {
        customerId: undefined, amountPaid: 20, creditAmount: 0, addOverpaymentToCredit: false,
        posOpeningEntryId: KWD_SHIFT_ID,
        cartItems: [{ itemId, name, quantity: 2, unitPrice: 10 }],
      }, key)

      async function snapshot() {
        const economic = await issuanceSnapshot()
        const audit = await withoutTenant(async (tx) => ({
          invoices: await tx.select({
            id: schema.sales.id, invoiceNo: schema.sales.invoiceNo, status: schema.sales.status,
            voidedAt: schema.sales.voidedAt, voidReason: schema.sales.voidReason,
          }).from(schema.sales).where(eq(schema.sales.tenantId, KWD_TENANT_ID)).orderBy(schema.sales.id),
          receipts: await tx.select({
            id: schema.payments.id, saleId: schema.payments.saleId, voidedAt: schema.payments.voidedAt,
            voidedBy: schema.payments.voidedBy, voidReason: schema.payments.voidReason,
          }).from(schema.payments).where(eq(schema.payments.tenantId, KWD_TENANT_ID)).orderBy(schema.payments.id),
          cardIds: await tx.select({ id: schema.giftCards.id }).from(schema.giftCards)
            .where(eq(schema.giftCards.tenantId, KWD_TENANT_ID)).orderBy(schema.giftCards.id),
          entries: await tx.select().from(schema.glEntries)
            .where(eq(schema.glEntries.tenantId, KWD_TENANT_ID)).orderBy(schema.glEntries.id),
          refunds: await tx.select({ id: schema.refunds.id }).from(schema.refunds)
            .where(eq(schema.refunds.tenantId, KWD_TENANT_ID)).orderBy(schema.refunds.id),
        }))
        const publications = [jest.mocked(broadcastChange).mock.calls.length, jest.mocked(logAndBroadcast).mock.calls.length]
        const activities = jest.mocked(logActivity).mock.calls.filter(([params]) => params.action === 'cancel').length
        return { ...economic, ...audit, publications, activities }
      }

      const opening = await snapshot()
      expect(opening).toMatchObject({
        sales: [], lines: [], payments: [], cards: [], entries: [], wallet: [], giftMovements: [],
        refunds: [], idempotency: [], publications: [0, 0],
      })
      const sourceAccountIds = Object.values(KWD_LEDGER.accounts).sort()
      const sourceAccountIdSet = new Set(sourceAccountIds)
      const openingSourceAccounts = opening.accountBalances.filter(({ accountId }) => sourceAccountIdSet.has(accountId))
      expect(openingSourceAccounts).toHaveLength(sourceAccountIds.length)
      expect(openingSourceAccounts).toEqual(sourceAccountIds.map(accountId => ({ accountId, balance: '0.000' })))
      expect(opening.accountBalances.every(({ balance }) => balance === '0.000')).toBe(true)

      const response = await issue()
      expect(response.status).toBe(200)
      const { id: saleId, invoiceNo } = (await response.json()) as { id: string; invoiceNo: string }
      const issued = await snapshot()
      const drawer = { branchId: KWD_BRANCH_ID, shiftId: KWD_SHIFT_ID }
      const { cash, giftCard } = KWD_LEDGER.accounts
      const voucher = {
        tenantId: KWD_TENANT_ID, voucherId: saleId, voucherType: 'gift_card_sale',
        voucherNumber: invoiceNo, fiscalYearId: KWD_LEDGER.fiscalYearId,
      }
      expect(issued).toMatchObject({
        invoices: [{ id: saleId, invoiceNo, status: 'completed', voidedAt: null, voidReason: null }],
        sales: [{ ...drawer, id: saleId, total: '20.000', paid: '20.000', change: '0.000', tax: '0.000', discount: '0.000' }],
        payments: [{ ...drawer, saleId, method: 'cash', amount: '20.000', applied: '20.000' }],
        receipts: [{ id: expect.any(String), saleId, voidedAt: null, voidedBy: null, voidReason: null }],
        idempotency: [{ status: 'done', saleId }],
        customer: opening.customer, wallet: [], giftMovements: [], refunds: [],
        onHand: opening.onHand, stockMovements: opening.stockMovements,
      })
      expect(issued.cards).toEqual(Array.from({ length: 2 }, () => ({
        saleId, status: 'active', initial: '10.000', current: '10.000',
      })))
      expect(new Set(issued.cardIds.map(({ id }) => id)).size).toBe(2)
      expect(issued.entries).toHaveLength(2)
      expect(issued.entries).toEqual(expect.arrayContaining([
        expect.objectContaining({ ...voucher, accountId: cash, debit: '20.000', credit: '0.000' }),
        expect.objectContaining({ ...voucher, accountId: giftCard, debit: '0.000', credit: '20.000' }),
      ]))
      expect(issued.accountBalances).toEqual(opening.accountBalances.map(({ accountId, balance }) => ({
        accountId, balance: accountId === cash ? '20.000' : accountId === giftCard ? '-20.000' : balance,
      })))

      const voidReason = 'IV01 unspent issuance'
      const voidRequest = () => voidSale(new NextRequest(`http://localhost/api/sales/${saleId}`, {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ voidReason }),
      }), { params: Promise.resolve({ id: saleId }) })
      const cancelled = await voidRequest()
      expect(cancelled.status).toBe(200)
      expect(await cancelled.json()).toMatchObject({ id: saleId, status: 'void' })
      const voided = await snapshot()
      const originalIds = new Set(issued.entries.map(({ id }) => id))
      const reversals = voided.entries.filter(({ id }) => !originalIds.has(id))
      expect(voided.entries.filter(({ id }) => originalIds.has(id))).toEqual(issued.entries)
      expect(reversals).toHaveLength(2)
      expect(reversals).toEqual(expect.arrayContaining(issued.entries.map((entry) => expect.objectContaining({
        ...voucher, voucherNumber: `REV-${invoiceNo}`, accountId: entry.accountId,
        costCenterId: entry.costCenterId, debit: entry.credit, credit: entry.debit,
        remarks: `Reversal: ${entry.remarks}`,
      }))))
      expect(voided.accountBalances).toEqual(opening.accountBalances)
      const voidedAt = voided.invoices[0]?.voidedAt
      expect(voidedAt).toEqual(expect.any(Date))
      expect(voided.invoices).toEqual(issued.invoices.map((row) => ({ ...row, status: 'void', voidedAt, voidReason })))
      expect(voided.receipts).toEqual(issued.receipts.map((row) => ({ ...row, voidedAt, voidedBy: USER_ID, voidReason })))
      expect(voided.cards).toEqual(issued.cards.map((row) => ({ ...row, status: 'inactive' })))
      expect(voided).toMatchObject({
        cardIds: issued.cardIds, sales: issued.sales, lines: issued.lines, payments: issued.payments,
        counters: issued.counters, idempotency: issued.idempotency, customer: opening.customer,
        wallet: [], giftMovements: [], refunds: [], onHand: opening.onHand, stockMovements: opening.stockMovements,
      })
      expect(jest.mocked(broadcastChange).mock.calls.slice(issued.publications[0]).filter(([, type]) => type === 'sale')).toEqual([
        [KWD_TENANT_ID, 'sale', 'updated', saleId, undefined, { branchIds: [KWD_BRANCH_ID] }],
      ])
      expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({
        tenantId: KWD_TENANT_ID, userId: USER_ID, action: 'cancel', entityType: 'sale', entityId: saleId, entityName: invoiceNo,
      }))
      expect(voided.activities).toBe(issued.activities + 1)

      const replay = await issue()
      expect(replay.status).toBe(200)
      expect(await replay.json()).toMatchObject({ id: saleId, invoiceNo })
      expect(await snapshot()).toEqual(voided)

      const duplicate = await voidRequest()
      expect(duplicate.status).toBe(400)
      expect(await duplicate.json()).toEqual({ error: 'This sale has already been voided' })
      expect(await snapshot()).toEqual(voided)

      const ledger = (rows: typeof issued.entries) => rows.map(({
        id, tenantId, accountId, voucherId, voucherType, voucherNumber, fiscalYearId, debit, credit,
      }) => ({ id, tenantId, accountId, voucherId, voucherType, voucherNumber, fiscalYearId, debit, credit }))
      process.stdout.write(`IV01-CARDS ${JSON.stringify({
        issue: response.status, void: cancelled.status, replay: replay.status, secondVoid: duplicate.status,
        openingBalances: opening.accountBalances, issuedBalances: issued.accountBalances, closingBalances: voided.accountBalances,
        invoice: voided.sales, receipt: voided.payments, receiptId: voided.receipts[0]?.id,
        cards: voided.cards.map((row, i) => ({ ...row, id: voided.cardIds[i]?.id })),
        originals: ledger(issued.entries), reversals: ledger(reversals),
      })}\n`)
    })
  })
})
