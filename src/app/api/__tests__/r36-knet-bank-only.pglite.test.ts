/** @jest-environment node */

/**
 * R36: a KNET amount is only ever posted to a bank account of the company.
 *
 * The money of a KNET amount is money of the bank, never money of the drawer.
 * Every posting of the ledger that carries a KNET amount resolves its account
 * in ONE place (src/lib/accounting/knet-bank-account.ts):
 *
 * - the account of the mode of payment of KNET, when it is a bank account of
 *   the company;
 * - otherwise the default bank account of the accounting settings;
 * - otherwise the posting is REFUSED: the money never falls back to the cash
 *   account, the transaction of the caller rolls back and nothing is saved.
 *
 * The tests of the routes that still carry a KNET tender (the payment of a
 * sale, the payment of a purchase, the sale of a gift card, the payout of a
 * commission, the instalment of a layaway and the modes of payment) go through
 * the REAL routes, so they prove what the person of the company gets: a 400
 * with the code of the refusal, and nothing written.
 *
 * The three helpers of the trim (the invoice of a purchase, the reload of a
 * gift card and the credit of a customer) are proved at the HELPER level: the
 * routes of the trim do not carry a method of payment anymore, so no route
 * reaches their KNET branch today.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

/**
 * The SQL the suite sent to the database, with the values it carried.
 *
 * The recorder is the proof of the lock of a row: a lock is a white-box fact
 * (a SELECT ... FOR UPDATE), and the statement the route sent is what proves
 * it.
 */
const mockRecordedQueries: string[] = []

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    const connect = async () => {
      const client = await pool.connect()
      return {
        ...client,
        query: async (
          q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
          v?: unknown[],
        ) => {
          mockRecordedQueries.push(`${typeof q === 'string' ? q : q.text} :: ${JSON.stringify(v ?? [])}`)
          return client.query(q, v)
        },
      }
    }
    return {
      ...pool,
      connect,
      query: async (
        q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        v?: unknown[],
      ) => (await connect()).query(q, v),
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
  auditWorkOrderInvoiceIntegrity: jest.fn(),
}))

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { postCustomerCreditToGL, postGiftCardReloadToGL, postGiftCardSaleToGL, postPurchaseToGL, postSaleToGL } from '@/lib/accounting/auto-post'
import { createGLEntries, GLAccountInvalidError } from '@/lib/accounting/gl'
import { resolveKnetBankAccount } from '@/lib/accounting/knet-bank-account'
import { ensureKnetModeOfPayment, readKnetModeAccountId } from '@/lib/accounting/modes-of-payment'
import { GLAccountsMissingError, GLFiscalYearNotFoundError, glRefusal } from '@/lib/accounting/gl-refusal'
import { logError } from '@/lib/ai/error-logger'
import { POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'
import { POST as submitPaymentEntry } from '@/app/api/accounting/payment-entries/[id]/submit/route'
import { POST as reloadGiftCard } from '@/app/api/gift-cards/[id]/reload/route'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as addPurchasePayment } from '@/app/api/purchases/[id]/payments/route'
import { PUT as updateCommissionPayout } from '@/app/api/commission-payouts/[id]/route'
import { POST as addLayawayPayment } from '@/app/api/layaways/[id]/payments/route'
import { POST as createModeOfPayment } from '@/app/api/accounting/modes-of-payment/route'
import { PUT as updateModeOfPayment } from '@/app/api/accounting/modes-of-payment/[id]/route'
import { POST as invoiceWorkOrder } from '@/app/api/work-orders/[id]/invoice/route'

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const ACTIVITY_ID = '22222222-2222-4222-8222-2222222222c1'
const BRANCH_ID = '33333333-3333-4333-8333-3333333333c1'
const WAREHOUSE_ID = '44444444-4444-4444-8444-4444444444c1'
const USER_ID = '55555555-5555-4555-8555-5555555555c1'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666c1'
const SUPPLIER_ID = '66666666-6666-4666-8666-6666666666c2'
const ITEM_ID = '77777777-7777-4777-8777-7777777777c1'
const GIFT_CARD_ITEM_ID = '77777777-7777-4777-8777-7777777777c2'
const FY_ID = '99999999-9999-4999-8999-9999999999c1'

const SALE_ID = 'a1111111-1111-4111-8111-111111111111'
const PURCHASE_ID = 'a2222222-2222-4222-8222-222222222222'
const PAYOUT_ID = 'a5555555-5555-4555-8555-555555555555'
const LAYAWAY_ID = 'a6666666-6666-4666-8666-666666666666'
const LAYAWAY_ITEM_ID = 'a7777777-7777-4777-8777-777777777777'
const MODE_KNET_ID = 'ab111111-1111-4111-8111-111111111111'
const MODE_DIRECT_DEPOSIT_ID = 'ab222222-2222-4222-8222-222222222222'
const WORK_ORDER_ID = 'a8888888-1111-4111-8111-111111111111'
const OTHER_TENANT_PAYOUT_ID = 'ab333333-3333-4333-8333-333333333333'

// The vouchers of the helpers of the trim: one identifier per voucher, so
// the rows of one helper are never mixed with the rows of another.
const HELPER_GIFT_CARD_TX_ID = 'b1111111-1111-4111-8111-111111111111'
const HELPER_CREDIT_TX_ID = 'b2222222-2222-4222-8222-222222222222'

const ACC_CASH = 'bb111111-1111-4111-8111-111111111111'
const ACC_BANK = 'bb222222-2222-4222-8222-222222222222'
const ACC_RECEIVABLE = 'bb333333-3333-4333-8333-333333333333'
const ACC_INCOME = 'bb444444-4444-4444-8444-444444444444'
const ACC_ADVANCE = 'bb555555-5555-4555-8555-555555555555'
const ACC_COGS = 'bb666666-6666-4666-8666-666666666666'
const ACC_STOCK = 'bb777777-7777-4777-8777-777777777777'
const ACC_TAX = 'bb888888-8888-4888-8888-888888888888'
const ACC_PAYABLE = 'bb999999-9999-4999-8999-999999999999'
const ACC_GIFT_LIABILITY = 'bbaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ACC_BANK_GROUP = 'bbcccccc-cccc-4ccc-8ccc-cccccccccccc'
const ACC_BANK_SECOND = 'bbdddddd-dddd-4ddd-8ddd-dddddddddddd'
const ACC_ASSET_GROUP = 'bbaaaabb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const COMMISSION_ID = 'cc111111-1111-4111-8111-111111111111'
const OTHER_TENANT_COMMISSION_ID = 'cc222222-2222-4222-8222-222222222222'

// The company next door: its accounts, its year and its commission are never
// the ones of this company (the isolation of the ledger, R36 round 2).
const OTHER_TENANT_ID = 'dd111111-1111-4111-8111-111111111111'
const OTHER_TENANT_USER_ID = 'dd444444-4444-4444-8444-444444444444'
const OTHER_TENANT_FY_ID = 'dd222222-2222-4222-8222-222222222222'
const OTHER_TENANT_BANK = 'dd333333-3333-4333-8333-333333333333'

const CURRENCY = 'KWD'
const TOTAL = '10.000'
const POSTING_DATE = '2026-12-15'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@r36.test',
      name: 'Owner',
      role: 'owner' as const,
      tenantId: TENANT_ID,
      tenantSlug: 'r36-knet',
      tenantName: 'R36 KNET',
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

function postRequest(url: string, body?: unknown, headers?: Record<string, string>): NextRequest {
  const mergedHeaders = body !== undefined || headers !== undefined
    ? { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }
    : undefined
  return new NextRequest(url, {
    method: 'POST',
    headers: mergedHeaders,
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

/** The code of the refusal of the ledger, as the route answers it. */
function codeOf(body: unknown): string | undefined {
  return (body as { code?: string } | null)?.code
}

/**
 * The setting the refusal names, as the route answers it (fix round 2, P2-1).
 *
 * A screen that carries KNET money answers the sentence of the bank account of
 * KNET only when the answer names that setting, so a route that rebuilds the
 * body of the refusal by hand and drops the field sends the owner to a setting
 * that is already right.
 */
function settingOf(body: unknown): string | undefined {
  return (body as { setting?: string } | null)?.setting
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

async function setSettings(values: Partial<typeof schema.accountingSettings.$inferInsert>): Promise<void> {
  await db.update(schema.accountingSettings).set(values).where(eq(schema.accountingSettings.tenantId, TENANT_ID))
}

/**
 * The company has no bank account at all: the mode of payment of KNET is
 * gone and the default bank account of the settings is not set.
 */
async function removeBankAccount(): Promise<void> {
  await db
    .delete(schema.modesOfPayment)
    .where(and(
      eq(schema.modesOfPayment.tenantId, TENANT_ID),
      eq(schema.modesOfPayment.methodKey, 'knet'),
    ))
  await setSettings({ defaultBankAccountId: null })
  // Station R36 (P2-b): the bank account of the company is looked for in the
  // whole chart of accounts, so the company of this case really has NO
  // active bank account at all.
  await db
    .update(schema.chartOfAccounts)
    .set({ isActive: false })
    .where(and(
      eq(schema.chartOfAccounts.tenantId, TENANT_ID),
      eq(schema.chartOfAccounts.accountType, 'bank'),
    ))
}

/**
 * A builder whose promise is only handed to the caller after `before` has
 * finished.
 *
 * The builder of Drizzle is a promise that sends its query when it is
 * awaited. The wrapper runs the write of the other writer FIRST, so the
 * order of the two writes is the order the case needs, and never the order
 * of the event loop.
 *
 * @param target - The builder of the caller
 * @param before - The write of the other writer
 */
function withBefore<T extends object>(target: T, before: () => Promise<unknown>): T {
  return new Proxy(target, {
    get(inner, prop) {
      if (prop === 'then') {
        return async (
          onFulfilled?: (value: unknown) => unknown,
          onRejected?: (reason: unknown) => unknown,
        ) => {
          await before()
          return (inner as unknown as { then: (a?: unknown, b?: unknown) => unknown })
            .then(onFulfilled, onRejected)
        }
      }
      const value = (inner as unknown as Record<string, unknown>)[prop as string]
      return typeof value === 'function' ? value.bind(inner) : value
    },
  })
}

/**
 * A handle of the caller whose write on the mode of payment of KNET runs a
 * mutation first: it is the writer that filled the row of the mode of payment
 * in the meantime (R36, fix round 2, P3).
 *
 * The mutation runs INSIDE the transaction of the caller, and it runs BEFORE
 * the write of the caller is sent: the write of the helper reads a row that
 * carries an account it never wrote.
 */
function txWithModeFilledInTheMeantime(tx: unknown, accountId: string): unknown {
  type SetBuilder = { where: (condition: unknown) => unknown }
  type UpdateBuilder = { set: (values: unknown) => SetBuilder }
  const handle = tx as { update: (table: unknown) => UpdateBuilder }

  return new Proxy(tx as Record<string, unknown>, {
    get(target, prop) {
      if (prop === 'update') {
        return (table: unknown) => {
          const builder = handle.update(table)
          return {
            set: (values: unknown) => {
              const afterSet = builder.set(values)
              return {
                where: (condition: unknown) => {
                  const afterWhere = afterSet.where(condition)
                  return {
                    returning: (columns?: unknown) => {
                      const afterReturning = (afterWhere as { returning: (c?: unknown) => unknown })
                        .returning(columns)
                      return withBefore(afterReturning as object, async () => {
                        // The other writer fills the row of the mode of payment
                        // NOW: its query is sent to the database before the
                        // query of the writer that follows.
                        await handle
                          .update(schema.modesOfPayment)
                          .set({ defaultAccountId: accountId })
                          .where(and(
                            eq(schema.modesOfPayment.tenantId, TENANT_ID),
                            eq(schema.modesOfPayment.methodKey, 'knet'),
                          ))
                      })
                    },
                  }
                },
              }
            },
          }
        }
      }
      const value = (target as Record<string, unknown>)[prop as string]
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/**
 * A handle of the caller whose INSERT of the mode of payment of KNET loses
 * the race (R36, fix round 4, P1).
 *
 * The row of the mode of payment does not exist yet when the caller reads
 * it: the other writer INSERTS it first, so the insert of the caller hits the
 * unique index of the company and the method, and the row of the company
 * carries the account of the other writer.
 */
function txWithModeInsertedByAnotherWriter(tx: unknown, accountId: string): unknown {
  type ValuesBuilder = { onConflictDoNothing: (options: unknown) => unknown }
  type InsertBuilder = { values: (row: unknown) => ValuesBuilder }
  const handle = tx as { insert: (table: unknown) => InsertBuilder }

  return new Proxy(tx as Record<string, unknown>, {
    get(target, prop) {
      if (prop === 'insert') {
        return (table: unknown) => {
          const builder = handle.insert(table)
          return {
            values: (row: unknown) => {
              const afterValues = builder.values(row)
              return {
                onConflictDoNothing: (options: unknown) => {
                  const afterConflict = afterValues.onConflictDoNothing(options)
                  return withBefore(afterConflict as object, async () => {
                    // The other writer writes the row FIRST: the insert of the
                    // caller loses the race and changes nothing.
                    await handle.insert(schema.modesOfPayment).values({
                      id: MODE_KNET_ID,
                      tenantId: TENANT_ID,
                      name: 'KNET',
                      type: 'bank',
                      methodKey: 'knet',
                      defaultAccountId: accountId,
                      isEnabled: true,
                      sortOrder: 5,
                    })
                  })
                },
              }
            },
          }
        }
      }
      const value = (target as Record<string, unknown>)[prop as string]
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/**
 * The mode of payment of KNET points at an account that is not a bank
 * account: the mapping is never used.
 */
async function mapKnetOnCashAccount(): Promise<void> {
  await db
    .delete(schema.modesOfPayment)
    .where(and(
      eq(schema.modesOfPayment.tenantId, TENANT_ID),
      eq(schema.modesOfPayment.methodKey, 'knet'),
    ))
  await db.insert(schema.modesOfPayment).values({
    id: MODE_KNET_ID,
    tenantId: TENANT_ID,
    name: 'KNET',
    type: 'bank',
    methodKey: 'knet',
    defaultAccountId: ACC_CASH,
    isEnabled: true,
    sortOrder: 5,
  })
}

/**
 * A work order that is ready to be invoiced: one line of labour.
 */
async function seedWorkOrder(): Promise<void> {
  await db.insert(schema.workOrders).values({
    id: WORK_ORDER_ID,
    tenantId: TENANT_ID,
    orderNo: 'WO-R36-000001',
    branchId: BRANCH_ID,
    warehouseId: WAREHOUSE_ID,
    customerId: CUSTOMER_ID,
    status: 'in_progress',
    subtotal: TOTAL,
    taxAmount: '0.000',
    total: TOTAL,
    createdBy: USER_ID,
  })
  await db.insert(schema.workOrderServices).values({
    tenantId: TENANT_ID,
    workOrderId: WORK_ORDER_ID,
    description: 'R36 Labour',
    hours: '1.00',
    rate: TOTAL,
    amount: TOTAL,
  })
}

describe('R36: a KNET amount is only ever posted to a bank account (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    // The role switch is skipped in this test: the assertions are about what
    // the posting code writes, not about RLS.
    delete process.env.DATABASE_APP_ROLE
    mockCompanySession = buildSession()

    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'R36 KNET',
      slug: 'r36-knet',
      email: 'owner@r36.test',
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
      email: 'owner@r36.test',
      passwordHash: 'h',
      fullName: 'Owner',
      role: 'owner',
      accessMode: 'company',
      isActive: true,
    })
    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'R36 Customer',
      balance: '0.000',
    })
    await db.insert(schema.suppliers).values({
      id: SUPPLIER_ID,
      tenantId: TENANT_ID,
      name: 'R36 Supplier',
      balance: '0.000',
    })
    await db.insert(schema.items).values([
      {
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'R36 Item',
        kind: 'product',
        trackStock: false,
        sellingPrice: TOTAL,
        costPrice: '4.000',
      },
      {
        id: GIFT_CARD_ITEM_ID,
        tenantId: TENANT_ID,
        name: 'R36 Gift Card',
        kind: 'product',
        trackStock: false,
        sellingPrice: TOTAL,
        costPrice: '0.000',
        isGiftCard: true,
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
      { id: ACC_BANK_SECOND, tenantId: TENANT_ID, currency: CURRENCY, name: 'Bank (secondary)', accountNumber: '1220', rootType: 'asset', accountType: 'bank' },
      { id: ACC_RECEIVABLE, tenantId: TENANT_ID, currency: CURRENCY, name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
      { id: ACC_INCOME, tenantId: TENANT_ID, currency: CURRENCY, name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
      { id: ACC_ADVANCE, tenantId: TENANT_ID, currency: CURRENCY, name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
      { id: ACC_COGS, tenantId: TENANT_ID, currency: CURRENCY, name: 'Cost of Goods Sold', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
      { id: ACC_STOCK, tenantId: TENANT_ID, currency: CURRENCY, name: 'Stock / Inventory', accountNumber: '1300', rootType: 'asset', accountType: 'stock' },
      { id: ACC_TAX, tenantId: TENANT_ID, currency: CURRENCY, name: 'VAT Payable', accountNumber: '4500', rootType: 'liability', accountType: 'tax' },
      { id: ACC_PAYABLE, tenantId: TENANT_ID, currency: CURRENCY, name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
      { id: ACC_GIFT_LIABILITY, tenantId: TENANT_ID, currency: CURRENCY, name: 'Gift Card Liability', accountNumber: '2400', rootType: 'liability', accountType: 'current_liability' },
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
      defaultPayableAccountId: ACC_PAYABLE,
      defaultGiftCardLiabilityAccountId: ACC_GIFT_LIABILITY,
      currentFiscalYearId: FY_ID,
      autoPostSales: true,
      autoPostPurchases: true,
    })
    // The company next door: it has its own bank account and its own fiscal
    // year. They are never the ones of this company (R36, fix round 2, P6).
    await db.insert(schema.tenants).values({
      id: OTHER_TENANT_ID,
      name: 'R36 Other',
      slug: 'r36-other',
      email: 'owner@r36-other.test',
      businessType: 'retail',
      currency: CURRENCY,
      timezone: 'UTC',
    })
    await db.insert(schema.fiscalYears).values({
      id: OTHER_TENANT_FY_ID,
      tenantId: OTHER_TENANT_ID,
      name: 'Other 2020-2035',
      startDate: '2020-01-01',
      endDate: '2035-12-31',
      isClosed: false,
    })
    await db.insert(schema.users).values({
      id: OTHER_TENANT_USER_ID,
      tenantId: OTHER_TENANT_ID,
      email: 'owner@r36-other.test',
      passwordHash: 'h',
      fullName: 'Other Owner',
      role: 'owner',
      accessMode: 'company',
      isActive: true,
    })
    await db.insert(schema.chartOfAccounts).values({
      id: OTHER_TENANT_BANK,
      tenantId: OTHER_TENANT_ID,
      currency: CURRENCY,
      name: 'Other Bank',
      accountNumber: '1210',
      rootType: 'asset',
      accountType: 'bank',
    })
    await db.insert(schema.modesOfPayment).values([
      {
        tenantId: TENANT_ID,
        name: 'Cash',
        type: 'cash',
        methodKey: 'cash',
        defaultAccountId: ACC_CASH,
        isEnabled: true,
        sortOrder: 1,
      },
      {
        tenantId: TENANT_ID,
        name: 'Card',
        type: 'bank',
        methodKey: 'card',
        defaultAccountId: ACC_BANK,
        isEnabled: true,
        sortOrder: 2,
      },
    ])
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
    // The recorder of the statements starts empty: every case reads the
    // statements of its own request.
    mockRecordedQueries.length = 0

    // The cleanup of the fixtures touches the rows of THIS company only.
    await db.delete(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_ID))
    await db.delete(schema.activityLogs).where(eq(schema.activityLogs.tenantId, TENANT_ID))
    await db.delete(schema.documentCounters).where(eq(schema.documentCounters.tenantId, TENANT_ID))
    await db.delete(schema.customerCreditTransactions).where(eq(schema.customerCreditTransactions.tenantId, TENANT_ID))
    await db.delete(schema.giftCardTransactions).where(eq(schema.giftCardTransactions.tenantId, TENANT_ID))
    await db.delete(schema.purchasePayments).where(eq(schema.purchasePayments.tenantId, TENANT_ID))
    await db.delete(schema.supplierBalanceAudit).where(eq(schema.supplierBalanceAudit.tenantId, TENANT_ID))
    await db.delete(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))
    await db.delete(schema.saleItems).where(eq(schema.saleItems.tenantId, TENANT_ID))
    // The gift cards of a sale point at the sale, so they go before it.
    await db.delete(schema.giftCards).where(eq(schema.giftCards.tenantId, TENANT_ID))
    // The refunds of a return point at the sale they answer.
    await db.delete(schema.refunds).where(eq(schema.refunds.tenantId, TENANT_ID))
    // The work orders point at the sales they were invoiced into, so they go
    // before the sales.
    await db.delete(schema.workOrderServices).where(eq(schema.workOrderServices.tenantId, TENANT_ID))
    await db.delete(schema.workOrders).where(eq(schema.workOrders.tenantId, TENANT_ID))
    await db.delete(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
    await db.delete(schema.posOpeningEntries).where(eq(schema.posOpeningEntries.tenantId, TENANT_ID))
    await db.delete(schema.posProfileUsers).where(eq(schema.posProfileUsers.tenantId, TENANT_ID))
    await db.delete(schema.posProfiles).where(eq(schema.posProfiles.tenantId, TENANT_ID))
    await db.delete(schema.layawayPayments).where(eq(schema.layawayPayments.tenantId, TENANT_ID))
    await db.delete(schema.layawayItems).where(eq(schema.layawayItems.tenantId, TENANT_ID))
    await db.delete(schema.layaways).where(eq(schema.layaways.tenantId, TENANT_ID))
    await db.delete(schema.purchaseItems).where(eq(schema.purchaseItems.tenantId, TENANT_ID))
    // The costs of the items point at the purchase they came from, so they go
    // before it.
    await db.delete(schema.itemSupplierCosts).where(eq(schema.itemSupplierCosts.tenantId, TENANT_ID))
    await db.delete(schema.itemCostHistory).where(eq(schema.itemCostHistory.tenantId, TENANT_ID))
    await db.delete(schema.purchases).where(eq(schema.purchases.tenantId, TENANT_ID))
    await db.delete(schema.purchaseOrderItems).where(eq(schema.purchaseOrderItems.tenantId, TENANT_ID))
    await db.delete(schema.purchaseOrders).where(eq(schema.purchaseOrders.tenantId, TENANT_ID))
    await db.delete(schema.commissions).where(eq(schema.commissions.tenantId, TENANT_ID))
    await db.delete(schema.commissionPayouts).where(eq(schema.commissionPayouts.tenantId, TENANT_ID))
    await db.delete(schema.stockMovements).where(eq(schema.stockMovements.tenantId, TENANT_ID))
    await db.delete(schema.warehouseStock).where(eq(schema.warehouseStock.tenantId, TENANT_ID))
    // The mode of payment of KNET is written by the first KNET tender of the
    // company, so the cleanup takes it away before every test.
    await db.delete(schema.paymentLedger).where(eq(schema.paymentLedger.tenantId, TENANT_ID))
    await db.delete(schema.paymentEntries).where(eq(schema.paymentEntries.tenantId, TENANT_ID))
    await db.delete(schema.modesOfPayment).where(eq(schema.modesOfPayment.tenantId, TENANT_ID))
    // The groups are fixtures of some cases, and the modes of payment that
    // name them are gone.
    await db.delete(schema.chartOfAccounts).where(eq(schema.chartOfAccounts.id, ACC_BANK_GROUP))
    await db.delete(schema.chartOfAccounts).where(eq(schema.chartOfAccounts.id, ACC_ASSET_GROUP))
    await db
      .update(schema.customers)
      .set({ balance: '0.000' })
      .where(and(
        eq(schema.customers.tenantId, TENANT_ID),
        eq(schema.customers.id, CUSTOMER_ID),
      ))
    await db
      .update(schema.suppliers)
      .set({ balance: '0.000' })
      .where(and(
        eq(schema.suppliers.tenantId, TENANT_ID),
        eq(schema.suppliers.id, SUPPLIER_ID),
      ))
    await setSettings({
      autoPostSales: true,
      autoPostPurchases: true,
      defaultBankAccountId: ACC_BANK,
      defaultCashAccountId: ACC_CASH,
      defaultReceivableAccountId: ACC_RECEIVABLE,
      defaultPayableAccountId: ACC_PAYABLE,
      defaultAdvanceReceivedAccountId: ACC_ADVANCE,
      defaultGiftCardLiabilityAccountId: ACC_GIFT_LIABILITY,
      currentFiscalYearId: FY_ID,
    })
    await db
      .update(schema.chartOfAccounts)
      .set({ isActive: true })
      .where(eq(schema.chartOfAccounts.tenantId, TENANT_ID))

    await db.insert(schema.modesOfPayment).values([
      {
        tenantId: TENANT_ID,
        name: 'Cash',
        type: 'cash',
        methodKey: 'cash',
        defaultAccountId: ACC_CASH,
        isEnabled: true,
        sortOrder: 1,
      },
      {
        tenantId: TENANT_ID,
        name: 'Card',
        type: 'bank',
        methodKey: 'card',
        defaultAccountId: ACC_BANK,
        isEnabled: true,
        sortOrder: 2,
      },
    ])
  })

  // ─────────────────────────────────────────────────────────────────────
  // 1. The payment of a sale (postPaymentToGL, the customer side).
  // ─────────────────────────────────────────────────────────────────────
  describe('the payment of a sale', () => {
    async function seedOpenSale(): Promise<void> {
      await db.insert(schema.sales).values({
        id: SALE_ID,
        tenantId: TENANT_ID,
        invoiceNo: 'INV-R36-000001',
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        branchId: BRANCH_ID,
        subtotal: TOTAL,
        taxAmount: '0.000',
        total: TOTAL,
        paidAmount: '0.000',
        status: 'pending',
        createdBy: USER_ID,
      })
      await db.insert(schema.saleItems).values({
        tenantId: TENANT_ID,
        saleId: SALE_ID,
        itemId: ITEM_ID,
        itemName: 'R36 Item',
        quantity: '1.000',
        unitPrice: TOTAL,
        total: TOTAL,
      })
    }

    async function pay(): Promise<RouteAnswer> {
      return readAnswer(
        await addSalePayment(
          postRequest(`http://localhost/api/sales/${SALE_ID}/payments`, { amount: 4, method: 'knet' }),
          idParams(SALE_ID),
        ),
      )
    }

    it('refuses a KNET payment and keeps nothing when the company has no bank account', async () => {
      await seedOpenSale()
      await removeBankAccount()
      const before = (await glRows()).length

      const answer = await pay()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNTS_MISSING')
      // The answer names the setting the owner has to fix (fix round 2, P2-1):
      // a screen that collects a KNET amount on a part that was issued before
      // reads it, and a body rebuilt by hand used to drop it.
      expect(settingOf(answer.body)).toBe('knet_bank_account')

      const payments = await db.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))
      expect(payments).toHaveLength(0)
      const [sale] = await db.select().from(schema.sales).where(eq(schema.sales.id, SALE_ID))
      expect(sale.paidAmount).toBe('0.000')
      expect((await glRows()).length).toBe(before)
    })

    it('posts a KNET payment to the bank account of the company and never to its cash account', async () => {
      await seedOpenSale()

      const answer = await pay()
      expect(answer.status).toBe(200)

      const voucher = await voucherRows('payment', (await db.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID)))[0].id)
      expect(voucher).toHaveLength(2)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, debit: '4.000' }))
      expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
    })

    it('refuses a KNET payment when the mode of payment of KNET points at the cash account', async () => {
      await seedOpenSale()
      await mapKnetOnCashAccount()
      const before = (await glRows()).length

      const answer = await pay()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNT_INVALID')
      expect(settingOf(answer.body)).toBe('knet_bank_account')

      const payments = await db.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))
      expect(payments).toHaveLength(0)
      expect((await glRows()).length).toBe(before)
    })

    // Station R36 (fix round 4, P5): the money of a KNET amount is money of
    // the bank of the company, never money of the drawer. A company that has
    // a bank account and NO cash account can still take a KNET payment: the
    // cash account is only needed by a payment that pays the drawer.
    it('takes a KNET payment when the company has a bank account and no cash account', async () => {
      await seedOpenSale()
      await setSettings({ defaultCashAccountId: null })

      const answer = await pay()
      expect(answer.status).toBe(200)

      const payments = await db.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))
      expect(payments).toHaveLength(1)
      const voucher = await voucherRows('payment', payments[0].id)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, debit: '4.000' }))
      expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
    })

    // Station R36 (fix round 4, P5): every OTHER method keeps the
    // requirement of the cash account: a payment that pays the drawer
    // cannot be taken without it.
    it('refuses a cash payment when the company has no cash account', async () => {
      await seedOpenSale()
      const [profile] = await db.insert(schema.posProfiles).values({
        tenantId: TENANT_ID, name: 'R36 register', branchId: BRANCH_ID, warehouseId: WAREHOUSE_ID,
      }).returning()
      await db.insert(schema.posOpeningEntries).values({
        tenantId: TENANT_ID, entryNumber: 'R36-OPEN', posProfileId: profile.id,
        userId: USER_ID, warehouseId: WAREHOUSE_ID, branchId: BRANCH_ID, status: 'open',
      })
      await setSettings({ defaultCashAccountId: null })

      const payCash = async () => readAnswer(
        await addSalePayment(
          postRequest(`http://localhost/api/sales/${SALE_ID}/payments`, { amount: 4, method: 'cash' }),
          idParams(SALE_ID),
        ),
      )
      const answer = await payCash()
      expect(answer.body).toMatchObject({ error: expect.stringMatching(/^Accounting not configured: missing Cash account\./) })
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNTS_MISSING')
      // A refusal that is about another account of the company names no
      // setting: the answer keeps the shape it always had.
      expect(settingOf(answer.body)).toBeUndefined()

      const payments = await db.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))
      expect(payments).toHaveLength(0)
      expect((await glRows()).length).toBe(0)

      await setSettings({ defaultCashAccountId: ACC_CASH })
      expect(await payCash()).toMatchObject({ status: 200 })
      const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))
      expect(await voucherRows('payment', payment.id))
        .toContainEqual(expect.objectContaining({ accountId: ACC_CASH, debit: '4.000' }))
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 2. The payment of a purchase (postPaymentToGL, the supplier side).
  // ─────────────────────────────────────────────────────────────────────
  describe('the payment of a purchase', () => {
    async function seedOpenPurchase(): Promise<void> {
      await db.insert(schema.purchases).values({
        id: PURCHASE_ID,
        tenantId: TENANT_ID,
        purchaseNo: 'PUR-R36-000001',
        supplierId: SUPPLIER_ID,
        warehouseId: WAREHOUSE_ID,
        branchId: BRANCH_ID,
        subtotal: TOTAL,
        taxAmount: '0.000',
        total: TOTAL,
        paidAmount: '0.000',
        status: 'pending',
        createdBy: USER_ID,
      })
    }

    async function pay(paymentMethod = 'knet'): Promise<RouteAnswer> {
      return readAnswer(
        await addPurchasePayment(
          postRequest(`http://localhost/api/purchases/${PURCHASE_ID}/payments`, { amount: 4, paymentMethod }),
          idParams(PURCHASE_ID),
        ),
      )
    }

    describe('direct purchase balance', () => {
      const paymentUrl = `http://localhost/api/purchases/${PURCHASE_ID}/payments`
      const byId = <T extends { id: string | number }>(rows: readonly T[]) =>
        [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)))

      const postPayment = async (amount: string) =>
        readAnswer(await addPurchasePayment(postRequest(paymentUrl, { amount }), idParams(PURCHASE_ID)))

      const readState = async () => {
        const [purchase] = await db
          .select({ paidAmount: schema.purchases.paidAmount, status: schema.purchases.status })
          .from(schema.purchases)
          .where(and(eq(schema.purchases.tenantId, TENANT_ID), eq(schema.purchases.id, PURCHASE_ID)))
        const [supplier] = await db
          .select({ balance: schema.suppliers.balance })
          .from(schema.suppliers)
          .where(and(eq(schema.suppliers.tenantId, TENANT_ID), eq(schema.suppliers.id, SUPPLIER_ID)))
        if (!purchase || !supplier) throw new Error('Expected seeded purchase and supplier')
        const payments = await db
          .select({ id: schema.purchasePayments.id, purchaseId: schema.purchasePayments.purchaseId, amount: schema.purchasePayments.amount })
          .from(schema.purchasePayments)
          .where(and(eq(schema.purchasePayments.tenantId, TENANT_ID), eq(schema.purchasePayments.purchaseId, PURCHASE_ID)))
        const audits = await db
          .select({ id: schema.supplierBalanceAudit.id, supplierId: schema.supplierBalanceAudit.supplierId, amount: schema.supplierBalanceAudit.amount, referenceId: schema.supplierBalanceAudit.referenceId })
          .from(schema.supplierBalanceAudit)
          .where(and(eq(schema.supplierBalanceAudit.tenantId, TENANT_ID), eq(schema.supplierBalanceAudit.supplierId, SUPPLIER_ID)))
        return { purchase, supplierBalance: supplier.balance, payments: byId(payments), audits: byId(audits), gl: byId(await glRows()) }
      }

      const expectRejected = async (amount: string, body: { code: string, outstanding?: string }) => {
        const before = await readState()
        expect(await postPayment(amount)).toMatchObject({ status: 400, body })
        expect(await readState()).toEqual(before)
      }

      const expectPosted = async (
        amount: string,
        expected: {
          purchaseStatus: 'partial' | 'paid'
          paidAmount: string
          newPaidAmount: number
          remaining: number
          supplierBalance: string
          auditAmount: string
        },
      ) => {
        const before = await readState()
        const result = await postPayment(amount)
        expect(result).toMatchObject({
          status: 200,
          body: { payment: { amount }, purchaseStatus: expected.purchaseStatus, newPaidAmount: expected.newPaidAmount, remaining: expected.remaining },
        })
        const after = await readState()
        const beforeIds = new Set(before.payments.map((row) => row.id))
        const inserted = after.payments.filter((row) => !beforeIds.has(row.id))
        expect(inserted).toHaveLength(1)
        const [payment] = inserted
        if (!payment) throw new Error('Expected inserted payment row')
        expect(payment).toMatchObject({ purchaseId: PURCHASE_ID, amount })
        expect(result).toMatchObject({ body: { payment: { id: payment.id } } })
        expect(after.payments).toEqual(byId([...before.payments, payment]))
        expect(after.purchase).toEqual({ paidAmount: expected.paidAmount, status: expected.purchaseStatus })
        expect(after.supplierBalance).toBe(expected.supplierBalance)
        expect(after.audits).toHaveLength(before.audits.length + 1)
        expect(after.audits).toEqual(
          expect.arrayContaining([
            ...before.audits,
            expect.objectContaining({ supplierId: SUPPLIER_ID, referenceId: payment.id, amount: expected.auditAmount }),
          ]),
        )
        expect(after.gl.length).toBeGreaterThan(before.gl.length)
        expect(after.gl).toEqual(expect.arrayContaining(before.gl))
        expect(await voucherRows('payment', payment.id)).toEqual(
          expect.arrayContaining([expect.objectContaining({ accountId: ACC_CASH, credit: amount })]),
        )
      }

      const rejectedCases: ReadonlyArray<{ title: string, amount: string, body: { code: string, outstanding?: string } }> = [
        { title: 'rejects one fils over the balance before posting', amount: '10.001', body: { code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '10.000' } },
        { title: 'refuses a sub-fils amount without recording a zero payment', amount: '0.0001', body: { code: 'INVALID_PAYMENT_AMOUNT' } },
      ]

      it.each(rejectedCases)('$title', async ({ amount, body }) => {
        await seedOpenPurchase()
        await expectRejected(amount, body)
      })

      it('keeps a single fils payable until the last payment', async () => {
        await seedOpenPurchase()
        await expectPosted('9.999', {
          purchaseStatus: 'partial',
          paidAmount: '9.999',
          newPaidAmount: 9.999,
          remaining: 0.001,
          supplierBalance: '-9.999',
          auditAmount: '-9.999',
        })
        await expectPosted('0.001', {
          purchaseStatus: 'paid',
          paidAmount: TOTAL,
          newPaidAmount: 10,
          remaining: 0,
          supplierBalance: '-10.000',
          auditAmount: '-0.001',
        })
        await expectRejected('0.001', { code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '0.000' })
      })

      it('collects the remaining fils on a legacy paid-status purchase', async () => {
        await seedOpenPurchase()
        await db
          .update(schema.purchases)
          .set({ status: 'paid', paidAmount: '9.999' })
          .where(and(eq(schema.purchases.tenantId, TENANT_ID), eq(schema.purchases.id, PURCHASE_ID)))
        await expectPosted('0.001', {
          purchaseStatus: 'paid',
          paidAmount: TOTAL,
          newPaidAmount: 10,
          remaining: 0,
          supplierBalance: '-0.001',
          auditAmount: '-0.001',
        })
      })

      it('records and posts an exact full cash payment', async () => {
        await seedOpenPurchase()
        await expectPosted(TOTAL, {
          purchaseStatus: 'paid',
          paidAmount: TOTAL,
          newPaidAmount: 10,
          remaining: 0,
          supplierBalance: '-10.000',
          auditAmount: '-10.000',
        })
      })
    })

    it('refuses a KNET payment and keeps nothing when the company has no bank account', async () => {
      await seedOpenPurchase()
      await removeBankAccount()
      const before = (await glRows()).length

      const answer = await pay()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNTS_MISSING')

      const receipts = await db.select().from(schema.purchasePayments).where(eq(schema.purchasePayments.tenantId, TENANT_ID))
      expect(receipts).toHaveLength(0)
      const [purchase] = await db.select().from(schema.purchases).where(eq(schema.purchases.id, PURCHASE_ID))
      expect(purchase.paidAmount).toBe('0.000')
      expect((await glRows()).length).toBe(before)
    })

    it('credits the bank account when the company has no cash account', async () => {
      await seedOpenPurchase()
      await setSettings({ defaultCashAccountId: null })

      const answer = await pay()
      expect(answer.status).toBe(200)

      const receipts = await db.select().from(schema.purchasePayments).where(eq(schema.purchasePayments.tenantId, TENANT_ID))
      expect(receipts).toHaveLength(1)
      const voucher = await voucherRows('payment', receipts[0].id)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, credit: '4.000' }))
      expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
    })

    it('refuses a cash purchase payment when cash is missing, then accepts it after setup', async () => {
      await seedOpenPurchase()
      await setSettings({ defaultCashAccountId: null })

      const refused = await pay('cash')
      expect(refused.status).toBe(400)
      expect(codeOf(refused.body)).toBe('GL_ACCOUNTS_MISSING')
      expect(await db.select().from(schema.purchasePayments).where(eq(schema.purchasePayments.tenantId, TENANT_ID)))
        .toHaveLength(0)
      expect(await glRows()).toHaveLength(0)

      await setSettings({ defaultCashAccountId: ACC_CASH })
      expect((await pay('cash')).status).toBe(200)
      const [payment] = await db.select().from(schema.purchasePayments)
        .where(eq(schema.purchasePayments.tenantId, TENANT_ID))
      expect(await voucherRows('payment', payment.id))
        .toContainEqual(expect.objectContaining({ accountId: ACC_CASH, credit: '4.000' }))
    })

    it('refuses a KNET payment when the mode of payment of KNET points at the cash account', async () => {
      await seedOpenPurchase()
      await mapKnetOnCashAccount()
      const before = (await glRows()).length

      const answer = await pay()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNT_INVALID')

      const receipts = await db.select().from(schema.purchasePayments).where(eq(schema.purchasePayments.tenantId, TENANT_ID))
      expect(receipts).toHaveLength(0)
      expect((await glRows()).length).toBe(before)
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 3. The sale of a gift card (postGiftCardSaleToGL).
  // ─────────────────────────────────────────────────────────────────────
  describe('the sale of a gift card', () => {
    async function sellGiftCard(method = 'knet', unified = false): Promise<RouteAnswer> {
      return readAnswer(
        await createSale(
          postRequest('http://localhost/api/sales', {
            warehouseId: WAREHOUSE_ID,
            cartItems: [{
              itemId: GIFT_CARD_ITEM_ID,
              name: 'R36 Gift Card',
              quantity: 1,
              unitPrice: 10,
            }],
            subtotal: 10,
            discount: 0,
            tax: 0,
            total: 10,
            ...(unified ? { payments: [{ method, amount: 10 }] } : { paymentMethod: method, amountPaid: 10 }),
          }),
        ),
      )
    }

    it('refuses the sale and keeps nothing when the company has no bank account', async () => {
      await removeBankAccount()
      const before = (await glRows()).length

      const answer = await sellGiftCard()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNTS_MISSING')

      const sales = await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
      expect(sales).toHaveLength(0)
      expect((await glRows()).length).toBe(before)
    })

    it('posts the money of the gift card to the bank account of the company and never to its cash account', async () => {
      const answer = await sellGiftCard()
      expect(answer.status).toBe(200)

      const sales = await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
      expect(sales).toHaveLength(1)
      const voucher = await voucherRows('gift_card_sale', sales[0].id)
      expect(voucher).toHaveLength(2)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, debit: '10.000' }))
      expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
    })

    it('refuses the sale when the mode of payment of KNET points at the cash account', async () => {
      await mapKnetOnCashAccount()
      const before = (await glRows()).length

      const answer = await sellGiftCard()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNT_INVALID')

      const sales = await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
      expect(sales).toHaveLength(0)
      expect((await glRows()).length).toBe(before)
    })

    it('refuses the sale when the bank account of the company is the liability of the gift cards', async () => {
      await setSettings({ defaultGiftCardLiabilityAccountId: ACC_BANK })
      const before = (await glRows()).length

      const answer = await sellGiftCard()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GIFT_CARD_TENDER_IS_LIABILITY')

      const sales = await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
      expect(sales).toHaveLength(0)
      expect((await glRows()).length).toBe(before)
    })

    async function mapTender(methodKey: string, defaultAccountId: string) {
      const existing = await db.update(schema.modesOfPayment).set({ defaultAccountId }).where(and(
        eq(schema.modesOfPayment.tenantId, TENANT_ID), eq(schema.modesOfPayment.methodKey, methodKey),
      )).returning({ id: schema.modesOfPayment.id })
      if (existing.length > 0) return
      await db.insert(schema.modesOfPayment).values({
        tenantId: TENANT_ID, name: methodKey, methodKey, defaultAccountId, type: 'bank', isEnabled: true,
      })
    }

    it.each([
      ['card', false], ['bank_transfer', false], ['card', true], ['bank_transfer', true],
    ] as const)('posts a %s gift card sale to its mapped bank (unified: %s)', async (method, unified) => {
      await mapTender(method, ACC_BANK_SECOND)
      const answer = await sellGiftCard(method, unified)
      expect(answer).toMatchObject({ status: 200 })
      const [sale] = await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
      const voucher = await voucherRows(unified ? 'sale' : 'gift_card_sale', sale.id)
      expect(voucher).toHaveLength(unified ? 4 : 2)
      expect(voucher).toEqual(expect.arrayContaining([
        expect.objectContaining({ accountId: ACC_BANK_SECOND, debit: '10.000' }),
        expect.objectContaining({ accountId: ACC_GIFT_LIABILITY, credit: '10.000' }),
      ]))
    })

    it('refuses the unified sale if the payment account is the gift card liability', async () => {
      await mapTender('card', ACC_GIFT_LIABILITY)
      const answer = await sellGiftCard('card', true)
      expect(answer).toMatchObject({ status: 400, body: { code: 'GIFT_CARD_TENDER_IS_LIABILITY' } })
      expect(await glRows()).toHaveLength(0)
      expect(await db.select().from(schema.giftCards).where(eq(schema.giftCards.tenantId, TENANT_ID))).toHaveLength(0)
      expect(await db.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))).toHaveLength(0)
    })

    it.each([true, false])('applies a gift card tender only to the non-gift-card payable (mixed cart: %s)', async (mixed) => {
      const [card] = await db.insert(schema.giftCards).values({
        tenantId: TENANT_ID, cardNumber: 'R36-SPEND', status: 'active', initialBalance: TOTAL, currentBalance: TOTAL,
      }).returning()
      let posOpeningEntryId: string | undefined
      if (mixed) {
        const [profile] = await db.insert(schema.posProfiles).values({
          tenantId: TENANT_ID, name: 'R36 gift card register', branchId: BRANCH_ID, warehouseId: WAREHOUSE_ID,
        }).returning()
        await db.insert(schema.posProfileUsers).values({ tenantId: TENANT_ID, posProfileId: profile.id, userId: USER_ID })
        const [shift] = await db.insert(schema.posOpeningEntries).values({
          tenantId: TENANT_ID, entryNumber: 'R36-GIFT-OPEN', posProfileId: profile.id,
          userId: USER_ID, warehouseId: WAREHOUSE_ID, branchId: BRANCH_ID, status: 'open',
        }).returning()
        posOpeningEntryId = shift.id
      }

      const amount = mixed ? 20 : 10
      const answer = await readAnswer(await createSale(postRequest('http://localhost/api/sales', {
        warehouseId: WAREHOUSE_ID, posOpeningEntryId, subtotal: amount, total: amount, discount: 0, tax: 0,
        cartItems: [
          { itemId: GIFT_CARD_ITEM_ID, name: 'R36 Gift Card', quantity: 1, unitPrice: 10 },
          ...(mixed ? [{ itemId: ITEM_ID, name: 'R36 Item', quantity: 1, unitPrice: 10 }] : []),
        ],
        payments: [
          { method: 'gift_card', amount: 10, giftCardId: card.id },
          ...(mixed ? [{ method: 'cash', amount: 10 }] : []),
        ],
      })))
      const sales = await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
      const cards = await db.select().from(schema.giftCards).where(eq(schema.giftCards.tenantId, TENANT_ID))
      if (mixed) {
        expect(answer).toMatchObject({ status: 200 })
        expect(sales).toHaveLength(1)
        expect(cards).toHaveLength(2)
        expect(cards.find(row => row.id === card.id)?.currentBalance).toBe('0.000')
        expect(await voucherRows('sale', sales[0].id)).toEqual(expect.arrayContaining([
          expect.objectContaining({ accountId: ACC_GIFT_LIABILITY, debit: TOTAL }),
          expect.objectContaining({ accountId: ACC_GIFT_LIABILITY, credit: TOTAL }),
          expect.objectContaining({ accountId: ACC_CASH, debit: TOTAL }),
          expect.objectContaining({ accountId: ACC_INCOME, credit: TOTAL }),
        ]))
      } else {
        expect(answer).toMatchObject({ status: 400, body: { code: 'GIFT_CARD_TENDER_IS_LIABILITY' } })
        expect(sales).toHaveLength(0)
        expect(cards).toMatchObject([{ id: card.id, currentBalance: TOTAL }])
        expect(await glRows()).toHaveLength(0)
        expect(await db.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))).toHaveLength(0)
        expect(await db.select().from(schema.giftCardTransactions).where(eq(schema.giftCardTransactions.tenantId, TENANT_ID)))
          .toHaveLength(0)
      }
    })

    async function seedReloadCard() {
      const [card] = await db.insert(schema.giftCards).values({
        tenantId: TENANT_ID, cardNumber: 'R36-RELOAD', initialBalance: '1.000', currentBalance: '1.000',
      }).returning()
      return card.id
    }

    async function reload(id: string, method: string) {
      return readAnswer(await reloadGiftCard(
        postRequest('http://localhost/api/gift-cards/' + id + '/reload', { amount: 4, paymentMethod: method }), idParams(id),
      ))
    }

    it.each(['card', 'bank_transfer', ' KNET '])('reloads a gift card by %s on its mapped bank without cash', async (method) => {
      const cardId = await seedReloadCard()
      await mapTender(method.trim().toLowerCase(), ACC_BANK_SECOND)
      await setSettings({ defaultCashAccountId: null })
      const answer = await reload(cardId, method)
      expect(answer).toMatchObject({ status: 200 })
      const [transaction] = await db.select().from(schema.giftCardTransactions)
        .where(eq(schema.giftCardTransactions.tenantId, TENANT_ID))
      const voucher = await voucherRows('gift_card_reload', transaction.id)
      expect(voucher).toHaveLength(2)
      expect(voucher).toEqual(expect.arrayContaining([
        expect.objectContaining({ accountId: ACC_BANK_SECOND, debit: '4.000' }),
        expect.objectContaining({ accountId: ACC_GIFT_LIABILITY, credit: '4.000' }),
      ]))
    })

    it('cannot reload a card from another tenant', async () => {
      const [card] = await db.insert(schema.giftCards).values({
        tenantId: OTHER_TENANT_ID, cardNumber: 'R36-FOREIGN', initialBalance: '1.000', currentBalance: '1.000',
      }).returning()
      expect(await reload(card.id, 'card')).toMatchObject({ status: 404, body: { error: 'Gift card not found' } })
      const [unchanged] = await db.select().from(schema.giftCards)
        .where(and(eq(schema.giftCards.tenantId, OTHER_TENANT_ID), eq(schema.giftCards.id, card.id)))
      expect(unchanged.currentBalance).toBe('1.000')
      expect(await glRows()).toHaveLength(0)
    })

    it('rolls back a reload if the payment account is the gift card liability', async () => {
      const cardId = await seedReloadCard()
      await mapTender('bank_transfer', ACC_GIFT_LIABILITY)
      expect(await reload(cardId, 'bank_transfer'))
        .toMatchObject({ status: 400, body: { code: 'GIFT_CARD_TENDER_IS_LIABILITY' } })
      expect(await glRows()).toHaveLength(0)
      expect(await db.select().from(schema.giftCardTransactions).where(eq(schema.giftCardTransactions.tenantId, TENANT_ID)))
        .toHaveLength(0)
      const [card] = await db.select().from(schema.giftCards)
        .where(and(eq(schema.giftCards.id, cardId), eq(schema.giftCards.tenantId, TENANT_ID)))
      expect(card.currentBalance).toBe('1.000')
    })

    it('refuses a gift card purchase using the same gift card liability', async () => {
      const before = (await glRows()).length

      await expect(db.transaction(async (tx) => postGiftCardSaleToGL(tx, TENANT_ID, {
        saleId: SALE_ID,
        invoiceNumber: 'INV-R36-GIFT-000001',
        saleDate: POSTING_DATE,
        amount: 10,
        paymentMethod: 'gift_card',
        customerId: CUSTOMER_ID,
        costCenterId: null,
      }))).rejects.toMatchObject({ code: 'GIFT_CARD_TENDER_IS_LIABILITY' })
      expect((await glRows()).length).toBe(before)
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 4. The payout of a commission (postCommissionPayoutToGL).
  // ─────────────────────────────────────────────────────────────────────
  describe('the payout of a commission', () => {
    async function seedApprovedPayout(): Promise<void> {
      await db.insert(schema.commissionPayouts).values({
        id: PAYOUT_ID,
        tenantId: TENANT_ID,
        payoutNo: 'PAY-R36-000001',
        userId: USER_ID,
        totalAmount: TOTAL,
        commissionsCount: 1,
        status: 'approved',
        origin: 'legacy',
        createdBy: USER_ID,
      })
      await db.insert(schema.commissions).values({
        id: COMMISSION_ID,
        tenantId: TENANT_ID,
        userId: USER_ID,
        itemName: 'R36 Item',
        amount: TOTAL,
        rate: '10.000',
        rateType: 'percentage',
        commissionAmount: TOTAL,
        status: 'approved',
        payoutId: PAYOUT_ID,
      })
    }

    /** The payout is paid with the method the request carries. */
    async function payPayoutWith(paymentMethod: string): Promise<RouteAnswer> {
      return readAnswer(
        await updateCommissionPayout(
          putRequest(`http://localhost/api/commission-payouts/${PAYOUT_ID}`, {
            status: 'paid',
            paymentMethod,
          }),
          idParams(PAYOUT_ID),
        ),
      )
    }

    async function payPayout(): Promise<RouteAnswer> {
      return payPayoutWith('knet')
    }

    /** The commission of the payout, as the route left it. */
    async function linkedCommission(): Promise<typeof schema.commissions.$inferSelect> {
      const [commission] = await db
        .select()
        .from(schema.commissions)
        .where(eq(schema.commissions.id, COMMISSION_ID))
      return commission
    }

    it('refuses the payout and keeps nothing when the company has no bank account', async () => {
      await seedApprovedPayout()
      await removeBankAccount()
      const before = (await glRows()).length

      const answer = await payPayout()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNTS_MISSING')

      const [payout] = await db.select().from(schema.commissionPayouts).where(eq(schema.commissionPayouts.id, PAYOUT_ID))
      expect(payout.status).toBe('approved')
      expect((await glRows()).length).toBe(before)
    })

    it('credits the bank account of the company and never its cash account', async () => {
      await seedApprovedPayout()

      const answer = await payPayout()
      expect(answer.status).toBe(200)

      const voucher = await voucherRows('commission_payout', PAYOUT_ID)
      expect(voucher).toHaveLength(2)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, credit: '10.000' }))
      expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
    })

    it('refuses the payout when the mode of payment of KNET points at the cash account', async () => {
      await seedApprovedPayout()
      await mapKnetOnCashAccount()
      const before = (await glRows()).length

      const answer = await payPayout()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNT_INVALID')

      const [payout] = await db.select().from(schema.commissionPayouts).where(eq(schema.commissionPayouts.id, PAYOUT_ID))
      expect(payout.status).toBe('approved')
      expect((await glRows()).length).toBe(before)
    })

    // Station R36 (fix round 2, P1): with the posting ON a KNET payout is
    // never skipped silently. Every account the voucher needs is checked
    // BEFORE the first write, and a company that cannot carry the voucher is
    // REFUSED with the typed error: the transaction of the route rolls back,
    // the payout stays unpaid and its commissions stay unpaid with it.
    it('refuses the payout and keeps the payout and its commissions unpaid when the company has no current fiscal year', async () => {
      await seedApprovedPayout()
      await setSettings({ currentFiscalYearId: null })
      const before = (await glRows()).length

      const answer = await payPayout()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNTS_MISSING')

      const [payout] = await db.select().from(schema.commissionPayouts).where(eq(schema.commissionPayouts.id, PAYOUT_ID))
      expect(payout.status).toBe('approved')
      expect((await linkedCommission()).status).toBe('approved')
      expect((await glRows()).length).toBe(before)
    })


    // Station R36 (fix round 2, P1): with the posting OFF nothing is posted
    // and nothing changes. The policy is the policy of the layaway of R34:
    // the payout is paid and no voucher is written.
    it('pays the payout without any ledger row when the posting is off', async () => {
      await seedApprovedPayout()
      await setSettings({ autoPostSales: false })
      const before = (await glRows()).length

      const answer = await payPayout()
      expect(answer.status).toBe(200)

      const [payout] = await db.select().from(schema.commissionPayouts).where(eq(schema.commissionPayouts.id, PAYOUT_ID))
      expect(payout.status).toBe('paid')
      expect((await glRows()).length).toBe(before)
    })

    it('pays the payout without any ledger row when the company has no accounting settings at all', async () => {
      await seedApprovedPayout()
      const before = (await glRows()).length

      // The company has no row of settings: there is nothing to post with, so
      // the posting is OFF (the policy of the layaway of R34).
      await db.delete(schema.accountingSettings).where(eq(schema.accountingSettings.tenantId, TENANT_ID))
      try {
        const answer = await payPayout()
        expect(answer.status).toBe(200)

        const [payout] = await db.select().from(schema.commissionPayouts).where(eq(schema.commissionPayouts.id, PAYOUT_ID))
        expect(payout.status).toBe('paid')
        expect((await glRows()).length).toBe(before)
      } finally {
        // The row of the settings comes back for the tests that follow.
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
          defaultPayableAccountId: ACC_PAYABLE,
          defaultGiftCardLiabilityAccountId: ACC_GIFT_LIABILITY,
          currentFiscalYearId: FY_ID,
          autoPostSales: true,
          autoPostPurchases: true,
        })
      }
    })

    // Station R36 (fix round 4, P2): the method of payment is kept as it was
    // sent, and ONLY the check of KNET is case-insensitive: a method written
    // KNET is the method of the bank, whatever the case it was written in.
    it('pays a payout whose method is written KNET on the bank account of the company', async () => {
      await seedApprovedPayout()

      const answer = await payPayoutWith('KNET')
      expect(answer.status).toBe(200)

      const voucher = await voucherRows('commission_payout', PAYOUT_ID)
      expect(voucher).toHaveLength(2)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, credit: '10.000' }))
      expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)

      // The name of the method is kept as it was sent: the key of a mode of
      // payment belongs to the company.
      const [payout] = await db.select().from(schema.commissionPayouts).where(eq(schema.commissionPayouts.id, PAYOUT_ID))
      expect(payout.paymentMethod).toBe('KNET')
    })

    // Station R36 (fix round 4, P2): the key of a mode of payment belongs
    // to the company. A method written "DirectDeposit" is the method of its
    // OWN mode of payment, and the money of the payout lands on the account
    // of that mode: the key is never folded into another one.
    it('pays a payout whose method is DirectDeposit on the account of its own mode of payment', async () => {
      await seedApprovedPayout()
      await db.insert(schema.modesOfPayment).values({
        id: MODE_DIRECT_DEPOSIT_ID,
        tenantId: TENANT_ID,
        name: 'Direct Deposit',
        type: 'bank',
        methodKey: '  DirectDeposit  ',
        defaultAccountId: ACC_BANK_SECOND,
        isEnabled: true,
        sortOrder: 7,
      })

      const answer = await payPayoutWith('DirectDeposit')
      expect(answer.status).toBe(200)

      const voucher = await voucherRows('commission_payout', PAYOUT_ID)
      expect(voucher).toHaveLength(2)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK_SECOND, credit: '10.000' }))
      expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)

      // The method is kept as it was sent.
      const [payout] = await db.select().from(schema.commissionPayouts).where(eq(schema.commissionPayouts.id, PAYOUT_ID))
      expect(payout.paymentMethod).toBe('DirectDeposit')
    })

    // Station R36 (fix round 4, P7): the payout that the request names
    // belongs to the company of the request: a payout of another company is
    // answered like a payout that does not exist, and it is never paid.
    it('never pays a payout of another company', async () => {
      await db.insert(schema.commissionPayouts).values({
        id: OTHER_TENANT_PAYOUT_ID,
        tenantId: OTHER_TENANT_ID,
        payoutNo: 'PAY-OTHER-000001',
        userId: OTHER_TENANT_USER_ID,
        totalAmount: TOTAL,
        commissionsCount: 1,
        status: 'approved',
        origin: 'legacy',
        createdBy: OTHER_TENANT_USER_ID,
      })

      const payForeignPayout = async () => readAnswer(
        await updateCommissionPayout(
          putRequest(`http://localhost/api/commission-payouts/${OTHER_TENANT_PAYOUT_ID}`, {
            status: 'paid',
            paymentMethod: 'knet',
          }),
          idParams(OTHER_TENANT_PAYOUT_ID),
        ),
      )

      const answer = await payForeignPayout()
      expect(answer).toMatchObject({ status: 404, body: { code: 'COMMISSION_PAYOUT_NOT_FOUND' } })
      const foreignVoucher = () => db.select().from(schema.glEntries).where(and(
        eq(schema.glEntries.tenantId, OTHER_TENANT_ID), eq(schema.glEntries.voucherId, OTHER_TENANT_PAYOUT_ID),
      ))
      expect(await glRows()).toHaveLength(0)
      expect(await foreignVoucher()).toHaveLength(0)

      const [payout] = await db
        .select()
        .from(schema.commissionPayouts)
        .where(eq(schema.commissionPayouts.id, OTHER_TENANT_PAYOUT_ID))
      expect(payout.status).toBe('approved')
      expect(payout.paymentMethod).toBeNull()

      const owner = buildSession()
      mockCompanySession = {
        ...owner, user: { ...owner.user, id: OTHER_TENANT_USER_ID, tenantId: OTHER_TENANT_ID },
      }
      expect(await payForeignPayout()).toMatchObject({ status: 200, body: { status: 'paid' } })
    })

    it('refuses a payout whose method is written KNET when the mode of payment of KNET points at the cash account', async () => {
      await seedApprovedPayout()
      await mapKnetOnCashAccount()
      const before = (await glRows()).length

      const answer = await payPayoutWith('KNET')
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNT_INVALID')

      const [payout] = await db.select().from(schema.commissionPayouts).where(eq(schema.commissionPayouts.id, PAYOUT_ID))
      expect(payout.status).toBe('approved')
      expect((await linkedCommission()).status).toBe('approved')
      expect((await glRows()).length).toBe(before)
    })

    // Station R36 (fix round 2, P6): the commission of another company that
    // points at the same payout is never touched by the write of the payout.
    it('never marks the commission of another company as paid', async () => {
      await seedApprovedPayout()
      await db.insert(schema.commissions).values({
        id: OTHER_TENANT_COMMISSION_ID,
        tenantId: OTHER_TENANT_ID,
        userId: OTHER_TENANT_USER_ID,
        amount: TOTAL,
        rate: '10.000',
        rateType: 'percentage',
        commissionAmount: TOTAL,
        status: 'approved',
        payoutId: PAYOUT_ID,
      })

      const answer = await payPayout()
      expect(answer.status).toBe(200)

      const [commission] = await db
        .select()
        .from(schema.commissions)
        .where(eq(schema.commissions.id, OTHER_TENANT_COMMISSION_ID))
      expect(commission.status).toBe('approved')
    })
    it('refuses the payout when the company has no expense account, and leaves the payout unpaid', async () => {
      await seedApprovedPayout()
      // Station R36 (P1-2): the company cannot carry the voucher of the
      // payout: the payout is REFUSED, and it is never saved as paid.
      await setSettings({ defaultCOGSAccountId: null })
      const before = (await glRows()).length

      const answer = await payPayout()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNTS_MISSING')

      const [payout] = await db.select().from(schema.commissionPayouts).where(eq(schema.commissionPayouts.id, PAYOUT_ID))
      expect(payout.status).toBe('approved')
      // The commissions of the payout are unpaid with it.
      expect((await linkedCommission()).status).toBe('approved')
      expect((await glRows()).length).toBe(before)
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 5. The instalment of a layaway (the mode-account path of R34).
  // ─────────────────────────────────────────────────────────────────────
  describe('the instalment of a layaway', () => {
    async function seedOpenLayaway(): Promise<void> {
      await db.insert(schema.layaways).values({
        id: LAYAWAY_ID,
        tenantId: TENANT_ID,
        layawayNo: 'LAY-R36-000001',
        customerId: CUSTOMER_ID,
        subtotal: '20.000',
        taxAmount: '0.000',
        total: '20.000',
        depositAmount: '0.000',
        paidAmount: '0.000',
        balanceDue: '20.000',
        status: 'active',
        createdBy: USER_ID,
      })
      await db.insert(schema.layawayItems).values({
        id: LAYAWAY_ITEM_ID,
        tenantId: TENANT_ID,
        layawayId: LAYAWAY_ID,
        itemId: ITEM_ID,
        itemName: 'R36 Item',
        quantity: '1.000',
        unitPrice: '20.000',
        total: '20.000',
      })
    }

    async function pay(): Promise<RouteAnswer> {
      return readAnswer(
        await addLayawayPayment(
          postRequest(`http://localhost/api/layaways/${LAYAWAY_ID}/payments`, {
            amount: 4,
            paymentMethod: 'knet',
          }),
          idParams(LAYAWAY_ID),
        ),
      )
    }

    it('refuses the instalment and keeps nothing when the company has no bank account', async () => {
      await seedOpenLayaway()
      await removeBankAccount()
      const before = (await glRows()).length

      const answer = await pay()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNTS_MISSING')

      const receipts = await db.select().from(schema.layawayPayments).where(eq(schema.layawayPayments.tenantId, TENANT_ID))
      expect(receipts).toHaveLength(0)
      expect((await glRows()).length).toBe(before)
    })

    it('debits the bank account of the company and never its cash account', async () => {
      await seedOpenLayaway()

      const answer = await pay()
      expect(answer.status).toBe(200)

      const voucher = await voucherRows('layaway_payment', LAYAWAY_ID)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, debit: '4.000' }))
      expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
    })

    it('refuses the instalment when the mode of payment of KNET points at the cash account', async () => {
      await seedOpenLayaway()
      await mapKnetOnCashAccount()
      const before = (await glRows()).length

      const answer = await pay()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNT_INVALID')

      const receipts = await db.select().from(schema.layawayPayments).where(eq(schema.layawayPayments.tenantId, TENANT_ID))
      expect(receipts).toHaveLength(0)
      expect((await glRows()).length).toBe(before)
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 6. The modes of payment: KNET never points at another account.
  // ─────────────────────────────────────────────────────────────────────
  describe('the mode of payment of KNET', () => {
    it.each(['KNET', ' knet '])('refuses mode key %s mapped to cash', async (methodKey) => {
      const answer = await readAnswer(
        await createModeOfPayment(
          postRequest('http://localhost/api/accounting/modes-of-payment', {
            name: 'KNET',
            type: 'bank',
            methodKey,
            defaultAccountId: ACC_CASH,
            isEnabled: true,
            sortOrder: 5,
          }),
        ),
      )

      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNT_INVALID')
      expect(settingOf(answer.body)).toBe('knet_bank_account')
      const modes = await db.select().from(schema.modesOfPayment).where(eq(schema.modesOfPayment.tenantId, TENANT_ID))
      expect(modes.some((mode) => mode.methodKey === 'knet')).toBe(false)
    })

    it('writes a mode of payment of KNET that points at a bank account', async () => {
      const answer = await readAnswer(
        await createModeOfPayment(
          postRequest('http://localhost/api/accounting/modes-of-payment', {
            name: 'KNET',
            type: 'bank',
            methodKey: ' KNET ',
            defaultAccountId: ACC_BANK,
            isEnabled: true,
            sortOrder: 5,
          }),
        ),
      )

      expect(answer.status).toBe(201)
      const modes = await db.select().from(schema.modesOfPayment).where(eq(schema.modesOfPayment.tenantId, TENANT_ID))
      const knet = modes.find((mode) => mode.methodKey === 'knet')
      expect(knet?.defaultAccountId).toBe(ACC_BANK)
    })

    it('refuses to move the mode of payment of KNET to the cash account', async () => {
      await db.insert(schema.modesOfPayment).values({
        id: MODE_KNET_ID,
        tenantId: TENANT_ID,
        name: 'KNET',
        type: 'bank',
        methodKey: ' KNET ',
        defaultAccountId: ACC_BANK,
        isEnabled: true,
        sortOrder: 5,
      })

      const answer = await readAnswer(
        await updateModeOfPayment(
          putRequest(`http://localhost/api/accounting/modes-of-payment/${MODE_KNET_ID}`, {
            defaultAccountId: ACC_CASH,
          }),
          idParams(MODE_KNET_ID),
        ),
      )

      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNT_INVALID')
      expect(settingOf(answer.body)).toBe('knet_bank_account')
      const [mode] = await db.select().from(schema.modesOfPayment).where(eq(schema.modesOfPayment.id, MODE_KNET_ID))
      expect(mode.defaultAccountId).toBe(ACC_BANK)
    })

    // Station R36 (fix round 4, P6): the row of the mode of payment is read
    // FOR UPDATE, filtered by the company of the request, inside the
    // transaction of the request: the refusal of the mapping is decided on
    // the LOCKED row, so two requests that change the mode of payment of
    // KNET wait for each other and never save a mapping to an account that
    // is not a bank account together.
    it('reads the row of the mode of payment FOR UPDATE, filtered by the company', async () => {
      await db.insert(schema.modesOfPayment).values({
        id: MODE_KNET_ID,
        tenantId: TENANT_ID,
        name: 'KNET',
        type: 'bank',
        methodKey: 'knet',
        defaultAccountId: ACC_BANK,
        isEnabled: true,
        sortOrder: 5,
      })

      const answer = await readAnswer(
        await updateModeOfPayment(
          putRequest(`http://localhost/api/accounting/modes-of-payment/${MODE_KNET_ID}`, {
            defaultAccountId: ACC_CASH,
          }),
          idParams(MODE_KNET_ID),
        ),
      )

      // The refusal of the mapping is the one of the locked row.
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNT_INVALID')

      const read = mockRecordedQueries.find((query) =>
        query.includes('from "modes_of_payment"') && query.includes('for update'),
      )
      expect(read).toBeDefined()
      // The read is filtered by the company of the request.
      expect(read).toContain('"tenant_id"')
      expect(read).toContain(TENANT_ID)
    })

    it('takes the lock of the row before it writes it', async () => {
      await db.insert(schema.modesOfPayment).values({
        id: MODE_KNET_ID,
        tenantId: TENANT_ID,
        name: 'KNET',
        type: 'bank',
        methodKey: 'knet',
        defaultAccountId: ACC_BANK,
        isEnabled: true,
        sortOrder: 5,
      })

      const answer = await readAnswer(
        await updateModeOfPayment(
          putRequest(`http://localhost/api/accounting/modes-of-payment/${MODE_KNET_ID}`, {
            name: 'KNET (bank)',
          }),
          idParams(MODE_KNET_ID),
        ),
      )
      expect(answer.status).toBe(200)

      const readIndex = mockRecordedQueries.findIndex((query) =>
        query.includes('from "modes_of_payment"') && query.includes('for update'),
      )
      const writeIndex = mockRecordedQueries.findIndex((query) => query.includes('update "modes_of_payment"'))
      expect(readIndex).toBeGreaterThanOrEqual(0)
      expect(writeIndex).toBeGreaterThan(readIndex)
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 7. The helpers of the trim, at their own level.
  // ─────────────────────────────────────────────────────────────────────
  //
  // The routes of the trim (the invoice of a purchase, the invoice of a
  // purchase order, the return of a purchase, the reload of a gift card and
  // the credit of a customer) do not carry a method of payment anymore, so
  // NO ROUTE reaches the KNET branch of the helpers below today. The rule
  // stays in the helpers, and these tests prove it there: the refusal is
  // typed, it happens before any write, and the money of the tender lands on
  // the bank account of the company and on nothing else.
  describe('the helpers of the trim', () => {
    interface HelperCase {
      /** The name of the helper. */
      name: string
      /** The kind of the voucher the helper writes. */
      voucherType: string
      /** The identifier of the voucher the helper writes. */
      voucherId: string
      /** The line of the money of the tender, and where it must land. */
      money: { accountId: string; debit: string; credit: string }
      /** The posting of the helper, on the handle of the caller. */
      post: (tx: unknown) => Promise<unknown>
    }

    const HELPER_CASES: HelperCase[] = [
      {
        name: 'postPurchaseToGL',
        voucherType: 'purchase',
        voucherId: PURCHASE_ID,
        money: { accountId: ACC_BANK, debit: '0.000', credit: '10.000' },
        post: (tx: unknown) => postPurchaseToGL(tx, TENANT_ID, {
          purchaseId: PURCHASE_ID,
          invoiceNumber: 'PUR-R36-000010',
          purchaseDate: POSTING_DATE,
          subtotal: 10,
          tax: 0,
          discount: 0,
          total: 10,
          amountPaid: 10,
          paymentMethod: 'knet',
          supplierId: SUPPLIER_ID,
          costCenterId: null,
        }),
      },
      {
        name: 'postGiftCardReloadToGL',
        voucherType: 'gift_card_reload',
        voucherId: HELPER_GIFT_CARD_TX_ID,
        money: { accountId: ACC_BANK, debit: '10.000', credit: '0.000' },
        post: (tx: unknown) => postGiftCardReloadToGL(tx, TENANT_ID, {
          giftCardId: 'b3333333-3333-4333-8333-333333333333',
          transactionId: HELPER_GIFT_CARD_TX_ID,
          amount: 10,
          paymentMethod: 'knet',
          costCenterId: null,
        }),
      },
      {
        name: 'postCustomerCreditToGL',
        voucherType: 'customer_credit',
        voucherId: HELPER_CREDIT_TX_ID,
        money: { accountId: ACC_BANK, debit: '10.000', credit: '0.000' },
        post: (tx: unknown) => postCustomerCreditToGL(tx, TENANT_ID, {
          transactionId: HELPER_CREDIT_TX_ID,
          customerId: CUSTOMER_ID,
          type: 'add',
          amount: 10,
          paymentMethod: 'knet',
          notes: undefined,
        }),
      },
    ]

    describe.each(HELPER_CASES)('$name', (helper) => {
      it('refuses the posting with the typed refusal and writes nothing when the company has no bank account', async () => {
        await removeBankAccount()
        const before = (await glRows()).length

        // Station R36 (P3): the case runs inside a transaction, and the
        // refusal rolls it back: the row of the mode of payment of KNET that
        // the helper may write is never left behind.
        await expect(
          db.transaction(async (tx) => helper.post(tx)),
        ).rejects.toBeInstanceOf(GLAccountsMissingError)

        expect((await glRows()).length).toBe(before)
        const modes = await db
          .select()
          .from(schema.modesOfPayment)
          .where(eq(schema.modesOfPayment.tenantId, TENANT_ID))
        expect(modes.some((mode) => mode.methodKey === 'knet')).toBe(false)
      })

      it('puts the money of the tender on the bank account of the company and never on its cash account', async () => {
        // Station R36 (P3): the case runs inside a transaction, like the
        // refusal cases: the posting of the helper is the one of a route,
        // and it commits when the transaction ends.
        await db.transaction(async (tx) => helper.post(tx))

        const voucher = await voucherRows(helper.voucherType, helper.voucherId)
        expect(voucher).toContainEqual(expect.objectContaining({
          accountId: helper.money.accountId,
          debit: helper.money.debit,
          credit: helper.money.credit,
        }))
        expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
      })

      it('refuses the posting when the mode of payment of KNET points at the cash account', async () => {
        await mapKnetOnCashAccount()
        const before = (await glRows()).length

        await expect(
          db.transaction(async (tx) => helper.post(tx)),
        ).rejects.toBeInstanceOf(GLAccountInvalidError)

        expect((await glRows()).length).toBe(before)
        // The mapping of the company is never changed by a refusal.
        const modes = await db
          .select()
          .from(schema.modesOfPayment)
          .where(eq(schema.modesOfPayment.tenantId, TENANT_ID))
        const knet = modes.find((mode) => mode.methodKey === 'knet')
        expect(knet?.defaultAccountId).toBe(ACC_CASH)
      })
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 8. The sale of a KNET tender (postSaleToGL, the tenders of the sale).
  // ─────────────────────────────────────────────────────────────────────
  it.each([false, true])('posts a normalized KNET tender to the bank (refund: %s)', async (isReturn) => {
    await db.insert(schema.modesOfPayment).values({
      id: MODE_KNET_ID, tenantId: TENANT_ID, name: 'KNET', methodKey: ' KNET ',
      type: 'bank', defaultAccountId: ACC_BANK_SECOND, isEnabled: true,
    })
    await db.transaction(tx => postSaleToGL(tx, TENANT_ID, {
      saleId: SALE_ID, invoiceNumber: 'INV-R36-KEY', saleDate: POSTING_DATE,
      subtotal: 10, discount: 0, tax: 0, total: 10, amountPaid: 10, creditAmount: 0,
      paymentMethod: 'knet', costOfGoodsSold: 0, isReturn,
      ...(isReturn ? { refundTenders: [{ method: 'KNET', amount: 10 }] }
        : { tenders: [{ method: 'KNET', amount: 10 }] }),
    }))
    const voucher = await voucherRows(isReturn ? 'refund' : 'sale', SALE_ID)
    expect(voucher).toContainEqual(expect.objectContaining({
      accountId: ACC_BANK_SECOND, ...(isReturn ? { credit: '10.000' } : { debit: '10.000' }),
    }))
    expect(voucher.some(row => row.accountId === ACC_CASH)).toBe(false)
  })

  it('submits a KNET entry only after its receiving account is a bank', async () => {
    await db.insert(schema.modesOfPayment).values({
      id: MODE_KNET_ID, tenantId: TENANT_ID, name: 'KNET', methodKey: ' KNET ',
      type: 'bank', defaultAccountId: ACC_BANK, isEnabled: true,
    })
    const [entry] = await db.insert(schema.paymentEntries).values({
      tenantId: TENANT_ID, entryNumber: 'PE-R36-KEY', paymentType: 'receive',
      partyType: 'customer', partyId: CUSTOMER_ID, postingDate: POSTING_DATE, modeOfPaymentId: MODE_KNET_ID,
      paidFromAccountId: ACC_RECEIVABLE, paidToAccountId: ACC_CASH, paidAmount: '4.000',
      receivedAmount: '4.000', unallocatedAmount: '4.000', createdBy: USER_ID,
    }).returning()
    const submit = async () => readAnswer(await submitPaymentEntry(
      postRequest('http://localhost/api/accounting/payment-entries/' + entry.id + '/submit', {}), idParams(entry.id),
    ))
    const scope = and(eq(schema.paymentEntries.tenantId, TENANT_ID), eq(schema.paymentEntries.id, entry.id))
    expect(await submit()).toMatchObject({ status: 400, body: {
      code: 'GL_ACCOUNT_INVALID', error: expect.stringContaining('the money of a KNET amount is money of the bank'),
    } })
    expect(await glRows()).toHaveLength(0)
    expect(await db.select().from(schema.paymentLedger).where(eq(schema.paymentLedger.tenantId, TENANT_ID))).toHaveLength(0)
    expect(await db.select().from(schema.paymentEntries).where(scope)).toMatchObject([{ status: 'draft' }])

    await db.update(schema.paymentEntries).set({ paidToAccountId: ACC_BANK }).where(scope)
    expect(await submit()).toMatchObject({ status: 200, body: { status: 'submitted' } })
    expect(await voucherRows('payment_entry', entry.id)).toContainEqual(
      expect.objectContaining({ accountId: ACC_BANK, debit: '4.000' }),
    )
  })

  describe('the sale of a KNET tender', () => {
    function saleBody(extra: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        warehouseId: WAREHOUSE_ID,
        cartItems: [{
          itemId: ITEM_ID,
          name: 'R36 Item',
          quantity: 1,
          unitPrice: 10,
        }],
        subtotal: 10,
        discount: 0,
        tax: 0,
        total: 10,
        ...extra,
      }
    }

    async function sell(extra: Record<string, unknown> = {}): Promise<RouteAnswer> {
      return readAnswer(
        await createSale(postRequest('http://localhost/api/sales', saleBody(extra))),
      )
    }

    async function saleRows(): Promise<typeof schema.sales.$inferSelect[]> {
      return db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
    }

    it('refuses the sale and keeps nothing when the company has no bank account', async () => {
      await removeBankAccount()
      const before = (await glRows()).length

      const answer = await sell({ paymentMethod: 'knet', amountPaid: 10 })
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNTS_MISSING')

      expect(await saleRows()).toHaveLength(0)
      expect((await glRows()).length).toBe(before)

      // Station R36 (fix round 2, P7): the log of the refusal carries the
      // company of the request, so the log never asks a company that is not
      // the one of the request for its consent.
      expect(logError).toHaveBeenCalledWith(
        'api/sales',
        expect.anything(),
        expect.objectContaining({ tenantId: TENANT_ID }),
      )
    })

    it('refuses the sale when the mode of payment of KNET points at the cash account', async () => {
      await mapKnetOnCashAccount()
      const before = (await glRows()).length

      const answer = await sell({ paymentMethod: 'knet', amountPaid: 10 })
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNT_INVALID')

      expect(await saleRows()).toHaveLength(0)
      expect((await glRows()).length).toBe(before)
    })

    it('posts the money of the tender on the bank account of the company and never on its cash account', async () => {
      const answer = await sell({ paymentMethod: 'knet', amountPaid: 10 })
      expect(answer.status).toBe(200)

      const sales = await saleRows()
      expect(sales).toHaveLength(1)
      const voucher = await voucherRows('sale', sales[0].id)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, debit: '10.000' }))
      expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
    })

    it('refuses a split payment that carries a KNET tender when the company has no bank account', async () => {
      await removeBankAccount()
      const before = (await glRows()).length

      const answer = await sell({
        payments: [{ method: 'card', amount: 4 }, { method: 'knet', amount: 6 }],
      })
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNTS_MISSING')

      expect(await saleRows()).toHaveLength(0)
      expect((await glRows()).length).toBe(before)
    })

    it('posts the KNET leg of a split payment on the bank account and the card leg on the account of the card', async () => {
      const answer = await sell({
        payments: [{ method: 'card', amount: 4 }, { method: 'knet', amount: 6 }],
      })
      expect(answer.status).toBe(200)

      const sales = await saleRows()
      expect(sales).toHaveLength(1)
      const voucher = await voucherRows('sale', sales[0].id)
      // The leg of the KNET tender lands on the bank account of the company.
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, debit: '6.000' }))
      // The leg of the card lands on the account of the mode of payment of the
      // card, and NOT on the cash account of the company.
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, debit: '4.000' }))
      expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 9. The refund of a sale with KNET.
  // ─────────────────────────────────────────────────────────────────────
  describe('the refund of a sale with KNET', () => {
    /**
     * The sale is paid with KNET, so the refund of the return is paid out of
     * the bank account of the company: the payment rows of the sale are the
     * channels of the refund.
     */
    async function seedSalePaidWithKnet(): Promise<string> {
      const answer = await readAnswer(
        await createSale(postRequest('http://localhost/api/sales', {
          customerId: CUSTOMER_ID,
          warehouseId: WAREHOUSE_ID,
          cartItems: [{
            itemId: ITEM_ID,
            name: 'R36 Item',
            quantity: 1,
            unitPrice: 10,
          }],
          subtotal: 10,
          discount: 0,
          tax: 0,
          total: 10,
          paymentMethod: 'knet',
          amountPaid: 10,
        })),
      )
      expect(answer.status).toBe(200)
      const [sale] = await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
      return sale.id
    }

    async function refund(saleId: string): Promise<RouteAnswer> {
      return readAnswer(
        await createSale(postRequest('http://localhost/api/sales', {
          customerId: CUSTOMER_ID,
          warehouseId: WAREHOUSE_ID,
          cartItems: [{
            itemId: ITEM_ID,
            name: 'R36 Item',
            quantity: -1,
            unitPrice: 10,
          }],
          subtotal: 10,
          discount: 0,
          tax: 0,
          total: 10,
          isReturn: true,
          returnAgainst: saleId,
          refundAmount: 10,
          refundMethod: 'knet',
        }, { 'Idempotency-Key': randomUUID() })),
      )
    }

    async function returnRows(): Promise<typeof schema.sales.$inferSelect[]> {
      return db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
    }

    it('refuses the refund and keeps nothing when the company has no bank account', async () => {
      const saleId = await seedSalePaidWithKnet()
      await removeBankAccount()
      const before = (await glRows()).length

      const answer = await refund(saleId)
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNTS_MISSING')

      const sales = await returnRows()
      expect(sales).toHaveLength(1)
      expect(sales[0].isReturn).toBe(false)
      expect((await glRows()).length).toBe(before)
    })

    it('refuses the refund when the mode of payment of KNET points at the cash account', async () => {
      const saleId = await seedSalePaidWithKnet()
      await mapKnetOnCashAccount()
      const before = (await glRows()).length

      const answer = await refund(saleId)
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNT_INVALID')

      const sales = await returnRows()
      expect(sales).toHaveLength(1)
      expect(sales[0].isReturn).toBe(false)
      expect((await glRows()).length).toBe(before)
    })

    it('pays the refund out of the bank account of the company and never out of its cash account', async () => {
      const saleId = await seedSalePaidWithKnet()

      const answer = await refund(saleId)
      expect(answer.status).toBe(200)

      const sales = await returnRows()
      expect(sales).toHaveLength(2)
      const returned = sales.find((sale) => sale.isReturn)
      const voucher = await voucherRows('refund', returned!.id)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, credit: '10.000' }))
      expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 10. The mode of payment of KNET that points at a group of accounts.
  // ─────────────────────────────────────────────────────────────────────
  describe('the mode of payment of KNET that points at a group of accounts', () => {
    it('is treated as no mapping at all: the money lands on the bank account of the company', async () => {
      await db.insert(schema.chartOfAccounts).values({
        id: ACC_BANK_GROUP,
        tenantId: TENANT_ID,
        currency: CURRENCY,
        name: 'Bank Accounts',
        accountNumber: '1120',
        rootType: 'asset',
        accountType: 'bank',
        isGroup: true,
      })
      await db.insert(schema.modesOfPayment).values({
        id: MODE_KNET_ID,
        tenantId: TENANT_ID,
        name: 'KNET',
        type: 'bank',
        methodKey: 'knet',
        defaultAccountId: ACC_BANK_GROUP,
        isEnabled: true,
        sortOrder: 5,
      })

      const answer = await readAnswer(
        await createSale(postRequest('http://localhost/api/sales', {
          warehouseId: WAREHOUSE_ID,
          cartItems: [{
            itemId: ITEM_ID,
            name: 'R36 Item',
            quantity: 1,
            unitPrice: 10,
          }],
          subtotal: 10,
          discount: 0,
          tax: 0,
          total: 10,
          paymentMethod: 'knet',
          amountPaid: 10,
        })),
      )

      expect(answer.status).toBe(200)
      const sales = await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
      expect(sales).toHaveLength(1)
      const voucher = await voucherRows('sale', sales[0].id)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, debit: '10.000' }))
      expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 11. The bank account of the company is looked for in the whole chart of
  //     accounts (P2-b).
  // ─────────────────────────────────────────────────────────────────────
  describe('the bank account of the company', () => {
    it('is found in the chart of accounts when the settings do not name one', async () => {
      // The bank account of the company is under the number 1210, not under
      // the number 1120 of the group of the banks.
      await setSettings({ defaultBankAccountId: null })

      const answer = await readAnswer(
        await createSale(postRequest('http://localhost/api/sales', {
          warehouseId: WAREHOUSE_ID,
          cartItems: [{
            itemId: ITEM_ID,
            name: 'R36 Item',
            quantity: 1,
            unitPrice: 10,
          }],
          subtotal: 10,
          discount: 0,
          tax: 0,
          total: 10,
          paymentMethod: 'knet',
          amountPaid: 10,
        })),
      )

      expect(answer.status).toBe(200)
      const sales = await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
      const voucher = await voucherRows('sale', sales[0].id)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, debit: '10.000' }))
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 12. The account of a KNET line is checked on the LOCKED row (P2-d).
  // ─────────────────────────────────────────────────────────────────────
  describe('the locked row of the account of a KNET line', () => {
    function knetVoucher(accountId: string) {
      return {
        tenantId: TENANT_ID,
        postingDate: POSTING_DATE,
        voucherType: 'sale',
        voucherId: SALE_ID,
        fiscalYearId: FY_ID,
        currency: CURRENCY,
        entries: [
          { accountId, debit: '10.000', paymentTag: 'knet' as const },
          { accountId: ACC_INCOME, credit: '10.000' },
        ],
      }
    }

    it('refuses the voucher when the locked row is not a bank account', async () => {
      await expect(
        db.transaction(async (tx) => createGLEntries(tx, knetVoucher(ACC_CASH))),
      ).rejects.toBeInstanceOf(GLAccountInvalidError)
      expect(await glRows()).toHaveLength(0)
    })

    it('refuses the voucher when the locked row is a group of accounts', async () => {
      await db.insert(schema.chartOfAccounts).values({
        id: ACC_BANK_GROUP,
        tenantId: TENANT_ID,
        currency: CURRENCY,
        name: 'Bank Accounts',
        accountNumber: '1120',
        rootType: 'asset',
        accountType: 'bank',
        isGroup: true,
      })

      await expect(
        db.transaction(async (tx) => createGLEntries(tx, knetVoucher(ACC_BANK_GROUP))),
      ).rejects.toBeInstanceOf(GLAccountInvalidError)
      expect(await glRows()).toHaveLength(0)
    })

    it('posts the voucher when the locked row is a bank account', async () => {
      await db.transaction(async (tx) => createGLEntries(tx, knetVoucher(ACC_BANK)))
      const voucher = await voucherRows('sale', SALE_ID)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, debit: '10.000' }))
    })

    it('refuses the voucher when the type of the account changed before the lock was taken', async () => {
      await expect(
        db.transaction(async (tx) => {
          // The company points its mode of payment of KNET at its bank
          // account: the resolver reads it as a bank account.
          const accountId = await resolveKnetBankAccount(tx, TENANT_ID, {
            defaultBankAccountId: ACC_BANK,
          })
          expect(accountId).toBe(ACC_BANK)

          // The change that waits for the lock wins before the writer takes
          // it: the account is not a bank account any more.
          await tx
            .update(schema.chartOfAccounts)
            .set({ accountType: 'cash' })
            .where(eq(schema.chartOfAccounts.id, ACC_BANK))

          await createGLEntries(tx, knetVoucher(accountId))
        }),
      ).rejects.toBeInstanceOf(GLAccountInvalidError)
      expect(await glRows()).toHaveLength(0)
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 13. The mode of payment of KNET that points at a group of accounts
  //     that is not a group of banks (P4).
  // ─────────────────────────────────────────────────────────────────────
  describe('the mode of payment of KNET that points at a group of accounts that is not a group of banks', () => {
    it('refuses the sale and keeps nothing', async () => {
      await db.insert(schema.chartOfAccounts).values({
        id: ACC_ASSET_GROUP,
        tenantId: TENANT_ID,
        currency: CURRENCY,
        name: 'Current Assets',
        accountNumber: '1130',
        rootType: 'asset',
        accountType: 'current_asset',
        isGroup: true,
      })
      await db.insert(schema.modesOfPayment).values({
        id: MODE_KNET_ID,
        tenantId: TENANT_ID,
        name: 'KNET',
        type: 'bank',
        methodKey: 'knet',
        defaultAccountId: ACC_ASSET_GROUP,
        isEnabled: true,
        sortOrder: 5,
      })

      const answer = await readAnswer(
        await createSale(postRequest('http://localhost/api/sales', {
          warehouseId: WAREHOUSE_ID,
          cartItems: [{
            itemId: ITEM_ID,
            name: 'R36 Item',
            quantity: 1,
            unitPrice: 10,
          }],
          subtotal: 10,
          discount: 0,
          tax: 0,
          total: 10,
          paymentMethod: 'knet',
          amountPaid: 10,
        })),
      )

      // The group of the BANKS (1120) means "the banks of this company" and
      // is treated as if there were no mapping at all. A group of any other
      // kind is refused: the mapping is never used.
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNT_INVALID')

      const sales = await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
      expect(sales).toHaveLength(0)
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 14. The isolation of the company in the ledger (P6).
  // ─────────────────────────────────────────────────────────────────────
  describe('the isolation of the company in the ledger', () => {
    it('refuses the voucher and writes nothing when an account of the entry belongs to another company', async () => {
      await expect(
        db.transaction(async (tx) => createGLEntries(tx, {
          tenantId: TENANT_ID,
          postingDate: POSTING_DATE,
          voucherType: 'sale',
          voucherId: SALE_ID,
          fiscalYearId: FY_ID,
          currency: CURRENCY,
          entries: [
            { accountId: OTHER_TENANT_BANK, debit: '10.000' },
            { accountId: ACC_INCOME, credit: '10.000' },
          ],
        })),
      ).rejects.toBeInstanceOf(GLAccountInvalidError)

      expect(await glRows()).toHaveLength(0)
    })

    it('refuses the voucher and writes nothing when the fiscal year of the voucher belongs to another company', async () => {
      // Station R36 (fix round 4, P7): the refusal is TYPED, so the route
      // answers a 400 with the code of the refusal. The test reads the TYPE
      // of the error, never its sentence.
      await expect(
        db.transaction(async (tx) => createGLEntries(tx, {
          tenantId: TENANT_ID,
          postingDate: POSTING_DATE,
          voucherType: 'sale',
          voucherId: SALE_ID,
          fiscalYearId: OTHER_TENANT_FY_ID,
          currency: CURRENCY,
          entries: [
            { accountId: ACC_BANK, debit: '10.000' },
            { accountId: ACC_INCOME, credit: '10.000' },
          ],
        })),
      ).rejects.toBeInstanceOf(GLFiscalYearNotFoundError)

      expect(await glRows()).toHaveLength(0)
    })

    it('answers a 400 with the code of the refusal when the fiscal year of the voucher is not one of the company', async () => {
      const refusal = glRefusal(new GLFiscalYearNotFoundError())
      expect(refusal?.status).toBe(400)
      expect(refusal?.body.code).toBe('GL_FISCAL_YEAR_NOT_FOUND')
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 15. The mode of payment of KNET that another writer wins the race
  //     with (P3 of round 2, P1 of round 4).
  // ─────────────────────────────────────────────────────────────────────
  describe('the mode of payment of KNET that another writer wins the race with', () => {
    async function seedEmptyKnetMode(): Promise<void> {
      await db.insert(schema.modesOfPayment).values({
        id: MODE_KNET_ID,
        tenantId: TENANT_ID,
        name: 'KNET',
        type: 'bank',
        methodKey: 'knet',
        defaultAccountId: null,
        isEnabled: true,
        sortOrder: 5,
      })
    }

    /** The voucher of a KNET amount, on the account the resolver returned. */
    function knetVoucher(accountId: string) {
      return {
        tenantId: TENANT_ID,
        postingDate: POSTING_DATE,
        voucherType: 'sale',
        voucherId: SALE_ID,
        fiscalYearId: FY_ID,
        currency: CURRENCY,
        entries: [
          { accountId, debit: '10.000', paymentTag: 'knet' as const },
          { accountId: ACC_INCOME, credit: '10.000' },
        ],
      }
    }

    // Station R36 (narrow fix): a row that carries a NON-bank account (here
    // the cash account) is refused, never silently replaced with a bank.
    it('refuses, and keeps, a mode of payment of KNET that points at the cash account', async () => {
      await seedEmptyKnetMode()
      await db.update(schema.modesOfPayment)
        .set({ defaultAccountId: ACC_CASH })
        .where(eq(schema.modesOfPayment.id, MODE_KNET_ID))

      await expect(
        db.transaction(async (tx) => ensureKnetModeOfPayment(tx, TENANT_ID, ACC_BANK)),
      ).rejects.toBeInstanceOf(GLAccountInvalidError)

      const [mode] = await db.select().from(schema.modesOfPayment).where(eq(schema.modesOfPayment.id, MODE_KNET_ID))
      expect(mode.defaultAccountId).toBe(ACC_CASH)
    })

    it('keeps the account the row carries when the row was filled in the meantime', async () => {
      await seedEmptyKnetMode()

      // The helper resolves the bank account of the company, and another
      // writer fills the row of the mode of payment in the meantime: the
      // write of the helper never takes the account of the other writer away.
      const accountId = await db.transaction(async (tx) =>
        ensureKnetModeOfPayment(txWithModeFilledInTheMeantime(tx, ACC_BANK_SECOND), TENANT_ID, ACC_BANK),
      )

      expect(accountId).toBe(ACC_BANK_SECOND)
      const [mode] = await db.select().from(schema.modesOfPayment).where(eq(schema.modesOfPayment.id, MODE_KNET_ID))
      expect(mode.defaultAccountId).toBe(ACC_BANK_SECOND)
    })

    // Station R36 (fix round 4, P1): the money of a KNET amount lands on
    // the account of the ROW of the mode of payment of KNET, and never on
    // the account the resolver had picked before the race.
    it('posts the money of the KNET amount on the account the other writer filled the row with', async () => {
      await seedEmptyKnetMode()

      const accountId = await db.transaction(async (tx) => {
        const resolved = await resolveKnetBankAccount(
          txWithModeFilledInTheMeantime(tx, ACC_BANK_SECOND),
          TENANT_ID,
          { defaultBankAccountId: ACC_BANK },
        )
        await createGLEntries(tx, knetVoucher(resolved))
        return resolved
      })

      expect(accountId).toBe(ACC_BANK_SECOND)

      const voucher = await voucherRows('sale', SALE_ID)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK_SECOND, debit: '10.000' }))
      expect(voucher.some((row) => row.accountId === ACC_BANK)).toBe(false)
    })

    // Station R36 (fix round 4, P1): the insert of the row of the mode of
    // payment may LOSE the race (ON CONFLICT DO NOTHING): the row of the
    // company then carries the account of the writer that won it, and that
    // account is the one the money of the KNET amounts lands on.
    it('posts the money of the KNET amount on the account of the writer that won the insert', async () => {
      // The row of the mode of payment of KNET does not exist yet: the
      // resolver picks the bank account of the settings, and the other
      // writer writes the row first.
      const accountId = await db.transaction(async (tx) => {
        const resolved = await resolveKnetBankAccount(
          txWithModeInsertedByAnotherWriter(tx, ACC_BANK_SECOND),
          TENANT_ID,
          { defaultBankAccountId: ACC_BANK },
        )
        await createGLEntries(tx, knetVoucher(resolved))
        return resolved
      })

      expect(accountId).toBe(ACC_BANK_SECOND)

      const voucher = await voucherRows('sale', SALE_ID)
      expect(voucher).toContainEqual(expect.objectContaining({ accountId: ACC_BANK_SECOND, debit: '10.000' }))
      expect(voucher.some((row) => row.accountId === ACC_BANK)).toBe(false)

      const [mode] = await db.select().from(schema.modesOfPayment).where(eq(schema.modesOfPayment.id, MODE_KNET_ID))
      expect(mode.defaultAccountId).toBe(ACC_BANK_SECOND)
    })

    it('refuses the posting when the account the row carries is not a bank account', async () => {
      await seedEmptyKnetMode()

      await expect(
        db.transaction(async (tx) =>
          ensureKnetModeOfPayment(txWithModeFilledInTheMeantime(tx, ACC_CASH), TENANT_ID, ACC_BANK),
        ),
      ).rejects.toBeInstanceOf(GLAccountInvalidError)

      // The refusal rolls the transaction back: the row keeps no account.
      const [mode] = await db.select().from(schema.modesOfPayment).where(eq(schema.modesOfPayment.id, MODE_KNET_ID))
      expect(mode.defaultAccountId).toBeNull()
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 16. The invoice of a work order (P4 of round 4).
  // ─────────────────────────────────────────────────────────────────────
  describe('the invoice of a work order', () => {
    async function invoice(): Promise<RouteAnswer> {
      return readAnswer(
        await invoiceWorkOrder(
          postRequest(`http://localhost/api/work-orders/${WORK_ORDER_ID}/invoice`, {
            paymentMethod: 'knet',
            paidAmount: 10,
          }),
          idParams(WORK_ORDER_ID),
        ),
      )
    }

    // Station R36 (fix round 4, P4): a refusal of the ledger is a state of
    // the books, not a fault of the server: the typed refusals answer with a
    // 400 and the code of the refusal, and the transaction of the invoice
    // rolls back, so nothing of the invoice is kept.
    it('answers a 400 with the code of the refusal and keeps nothing when the ledger refuses the posting', async () => {
      await seedWorkOrder()
      await removeBankAccount()
      const before = (await glRows()).length

      const answer = await invoice()
      expect(answer.status).toBe(400)
      expect(codeOf(answer.body)).toBe('GL_ACCOUNTS_MISSING')

      const sales = await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
      expect(sales).toHaveLength(0)
      expect((await glRows()).length).toBe(before)

      const [workOrder] = await db
        .select()
        .from(schema.workOrders)
        .where(eq(schema.workOrders.id, WORK_ORDER_ID))
      expect(workOrder.saleId).toBeNull()
      expect(workOrder.status).toBe('in_progress')
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 17. The funding of a new gift card, and the accounts of the tenders.
  // ─────────────────────────────────────────────────────────────────────
  describe('the funding of a new gift card', () => {
    async function sellGiftCard(extra: Record<string, unknown>): Promise<RouteAnswer> {
      return readAnswer(
        await createSale(
          postRequest('http://localhost/api/sales', {
            warehouseId: WAREHOUSE_ID,
            cartItems: [{
              itemId: GIFT_CARD_ITEM_ID,
              name: 'R36 Gift Card',
              quantity: 1,
              unitPrice: 10,
            }],
            subtotal: 10,
            discount: 0,
            tax: 0,
            total: 10,
            ...extra,
          }),
        ),
      )
    }

    async function nothingWritten(): Promise<void> {
      expect(await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))).toHaveLength(0)
      expect(await db.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))).toHaveLength(0)
      expect(await db.select().from(schema.giftCards).where(eq(schema.giftCards.tenantId, TENANT_ID))).toHaveLength(0)
      expect(await glRows()).toHaveLength(0)
    }

    async function mapTender(methodKey: string, defaultAccountId: string, isEnabled = true) {
      await db.update(schema.modesOfPayment).set({ defaultAccountId, isEnabled }).where(and(
        eq(schema.modesOfPayment.tenantId, TENANT_ID), eq(schema.modesOfPayment.methodKey, methodKey),
      ))
    }

    it('refuses a gift card put on the account of a customer (single method)', async () => {
      const answer = await sellGiftCard({ customerId: CUSTOMER_ID, paymentMethod: 'credit', amountPaid: 0 })
      expect(answer).toMatchObject({ status: 400, body: { code: 'GIFT_CARD_TENDER_IS_LIABILITY' } })
      await nothingWritten()
    })

    it('refuses a gift card funded by a credit tender (list of payments)', async () => {
      const answer = await sellGiftCard({ customerId: CUSTOMER_ID, payments: [{ method: 'credit', amount: 10 }] })
      expect(answer).toMatchObject({ status: 400, body: { code: 'GIFT_CARD_TENDER_IS_LIABILITY' } })
      await nothingWritten()
    })

    it('refuses a gift card funded by the store credit of a customer', async () => {
      await db.update(schema.customers).set({ balance: '10.000' }).where(and(
        eq(schema.customers.tenantId, TENANT_ID), eq(schema.customers.id, CUSTOMER_ID),
      ))
      const answer = await sellGiftCard({ customerId: CUSTOMER_ID, creditAmount: 10, paymentMethod: 'cash', amountPaid: 0 })
      expect(answer).toMatchObject({ status: 400, body: { code: 'GIFT_CARD_TENDER_IS_LIABILITY' } })
      await nothingWritten()
    })

    it('never posts Dr Cash for a credit tender of a gift card', async () => {
      await expect(db.transaction(async (tx) => postGiftCardSaleToGL(tx, TENANT_ID, {
        saleId: SALE_ID,
        invoiceNumber: 'INV-R36-GIFT-000002',
        saleDate: POSTING_DATE,
        amount: 10,
        paymentMethod: 'credit',
        customerId: CUSTOMER_ID,
        costCenterId: null,
      }))).rejects.toMatchObject({ code: 'GIFT_CARD_TENDER_IS_LIABILITY' })
      expect(await glRows()).toHaveLength(0)
    })

    it('sells a gift card by card when the company keeps no cash account', async () => {
      await setSettings({ defaultCashAccountId: null })
      await mapTender('card', ACC_BANK_SECOND)
      const answer = await sellGiftCard({ payments: [{ method: 'card', amount: 10 }] })
      expect(answer).toMatchObject({ status: 200 })

      const [sale] = await db.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))
      const voucher = await voucherRows('sale', sale.id)
      expect(voucher).toEqual(expect.arrayContaining([
        expect.objectContaining({ accountId: ACC_BANK_SECOND, debit: '10.000' }),
        expect.objectContaining({ accountId: ACC_GIFT_LIABILITY, credit: '10.000' }),
      ]))
      expect(voucher.some((row) => row.accountId === ACC_CASH)).toBe(false)
    })

    it('ignores a mode of payment of KNET that is disabled', async () => {
      await db.insert(schema.modesOfPayment).values({
        tenantId: TENANT_ID, name: 'KNET', methodKey: 'knet', type: 'bank',
        defaultAccountId: ACC_BANK_SECOND, isEnabled: false,
      })
      // A row the owner switched off is not a mapping any more.
      expect(await readKnetModeAccountId(db, TENANT_ID)).toBeNull()

      await db.update(schema.modesOfPayment).set({ isEnabled: true }).where(and(
        eq(schema.modesOfPayment.tenantId, TENANT_ID), eq(schema.modesOfPayment.methodKey, 'knet'),
      ))
      expect(await readKnetModeAccountId(db, TENANT_ID)).toBe(ACC_BANK_SECOND)
    })

    it('looks past a disabled mode of payment when it resolves the bank account', async () => {
      await db.insert(schema.modesOfPayment).values([
        { tenantId: TENANT_ID, name: 'Bank transfer', methodKey: 'bank_transfer', type: 'bank',
          defaultAccountId: ACC_BANK_SECOND, isEnabled: false },
        { tenantId: TENANT_ID, name: 'KNET', methodKey: 'knet', type: 'bank',
          defaultAccountId: null, isEnabled: true },
      ])

      // The disabled mode of payment is not a candidate: the bank account of
      // the company (its settings) is the account the money lands on.
      const accountId = await db.transaction(async (tx) => ensureKnetModeOfPayment(tx, TENANT_ID))
      expect(accountId).toBe(ACC_BANK)
    })
  })

  describe('EX2: cash gift-card reload and mandatory fiscal posting', () => {
    const { logAndBroadcast } = jest.requireMock<typeof import('@/lib/websocket/broadcast')>(
      '@/lib/websocket/broadcast',
    )
    const broadcasts = jest.mocked(logAndBroadcast)
    const yearScope = and(eq(schema.fiscalYears.tenantId, TENANT_ID), eq(schema.fiscalYears.id, FY_ID))

    afterEach(async () => {
      await db.update(schema.fiscalYears).set({ isClosed: false }).where(yearScope)
      await setSettings({ defaultCostCenterId: null, currentFiscalYearId: FY_ID, autoPostSales: true })
    })

    async function configureReload(year: 'open' | 'closed' | 'unset' | 'foreign', autoPostSales: boolean) {
      const [costCenter] = await db.insert(schema.costCenters).values({
        tenantId: TENANT_ID, name: 'EX2 Reload',
      }).returning()
      const [card] = await db.insert(schema.giftCards).values({
        tenantId: TENANT_ID, cardNumber: 'EX2-CASH-RELOAD', initialBalance: '1.000', currentBalance: '1.000',
        status: 'active', issuedTo: CUSTOMER_ID, createdBy: USER_ID,
      }).returning()
      await db.update(schema.customers).set({ balance: '0.236' }).where(and(
        eq(schema.customers.tenantId, TENANT_ID), eq(schema.customers.id, CUSTOMER_ID),
      ))
      const currentFiscalYearId = year === 'unset' ? null : year === 'foreign' ? OTHER_TENANT_FY_ID : FY_ID
      await db.update(schema.fiscalYears).set({ isClosed: year === 'closed' }).where(yearScope)
      await setSettings({ currentFiscalYearId, autoPostSales, defaultCostCenterId: costCenter.id })
      return { cardId: card.id, costCenterId: costCenter.id }
    }

    async function reloadSnapshot(cardId: string) {
      const [card] = await db.select({
        id: schema.giftCards.id, status: schema.giftCards.status, initialBalance: schema.giftCards.initialBalance,
        currentBalance: schema.giftCards.currentBalance, issuedTo: schema.giftCards.issuedTo,
      }).from(schema.giftCards).where(and(eq(schema.giftCards.id, cardId), eq(schema.giftCards.tenantId, TENANT_ID)))
      const [customer] = await db.select({ balance: schema.customers.balance }).from(schema.customers).where(and(
        eq(schema.customers.tenantId, TENANT_ID), eq(schema.customers.id, CUSTOMER_ID),
      ))
      const walletTransactions = await db.select().from(schema.customerCreditTransactions)
        .where(eq(schema.customerCreditTransactions.tenantId, TENANT_ID))
      const transactions = await db.select().from(schema.giftCardTransactions)
        .where(eq(schema.giftCardTransactions.tenantId, TENANT_ID))
      const accounts = await db.select({ id: schema.chartOfAccounts.id, balance: schema.chartOfAccounts.balance })
        .from(schema.chartOfAccounts).where(eq(schema.chartOfAccounts.tenantId, TENANT_ID))
      return {
        card, wallet: customer.balance, walletTransactions, transactions, ledger: await glRows(),
        accountBalances: Object.fromEntries(accounts.map(account => [account.id, account.balance])),
        events: [...broadcasts.mock.calls],
      }
    }

    async function cashReload(cardId: string) {
      return readAnswer(await reloadGiftCard(
        postRequest(`http://localhost/api/gift-cards/${cardId}/reload`, { amount: '2.000', paymentMethod: 'cash' }),
        idParams(cardId),
      ))
    }

    it.each(['closed', 'unset', 'foreign'] as const)('refuses a cash reload with posting enabled and a %s year', async (year) => {
      const { cardId } = await configureReload(year, true)
      const before = await reloadSnapshot(cardId)
      expect(before).toMatchObject({
        card: { currentBalance: '1.000', status: 'active' }, wallet: '0.236', walletTransactions: [],
        transactions: [], ledger: [], events: [],
      })

      const answer = await cashReload(cardId)
      const after = await reloadSnapshot(cardId)
      expect({
        status: answer.status,
        isClientRefusal: answer.status >= 400 && answer.status < 500,
        body: answer.body,
        after,
      }).toEqual({
        status: year === 'closed' ? expect.any(Number) : 400,
        isClientRefusal: true,
        body: expect.objectContaining({
          error: expect.stringMatching(/\S/),
          code: year === 'closed' ? expect.stringMatching(/\S/) : 'GL_FISCAL_YEAR_NOT_FOUND',
        }),
        after: before,
      })
    })

    it.each([true, false])('commits exactly one cash reload with autoPostSales=%s', async (autoPostSales) => {
      function balanceInFils(accountId: string, balance: unknown): bigint {
        if (typeof balance !== 'string' || !/^-?(?:0|[1-9]\d*)\.\d{3}$/.test(balance)) {
          throw new Error(`Expected a three-decimal KWD balance for ${accountId}, got ${String(balance)}`)
        }
        return BigInt(balance.replace('.', ''))
      }

      const { cardId, costCenterId } = await configureReload(autoPostSales ? 'open' : 'closed', autoPostSales)
      const before = await reloadSnapshot(cardId)
      const {
        [ACC_CASH]: cashBefore, [ACC_GIFT_LIABILITY]: liabilityBefore, ...otherBalancesBefore
      } = before.accountBalances
      const openingCash = balanceInFils(ACC_CASH, cashBefore)
      const openingLiability = balanceInFils(ACC_GIFT_LIABILITY, liabilityBefore)
      expect(before).toMatchObject({ transactions: [], events: [] })
      const answer = await cashReload(cardId)
      const after = await reloadSnapshot(cardId)

      expect(answer).toMatchObject({ status: 200, body: { previousBalance: 1, newBalance: 3, amountReloaded: 2 } })
      expect(after.card).toEqual({ ...before.card, currentBalance: '3.000' })
      expect(after.wallet).toBe('0.236')
      expect(after.walletTransactions).toEqual(before.walletTransactions)
      expect(after.transactions).toMatchObject([{
        tenantId: TENANT_ID, giftCardId: cardId, type: 'reload', amount: '2.000', balanceAfter: '3.000',
        saleId: null, createdBy: USER_ID,
      }])
      const [transaction] = after.transactions
      expect(answer.body).toMatchObject({ transaction: { id: transaction.id } })
      expect(after.events.filter(([, entity]) => entity === 'gift-card')).toEqual([
        [TENANT_ID, 'gift-card', 'updated', cardId],
      ])

      if (!autoPostSales) {
        expect(after.ledger).toEqual(before.ledger)
        expect(after.accountBalances).toEqual(before.accountBalances)
        expect(after.events).toEqual([[TENANT_ID, 'gift-card', 'updated', cardId]])
        return
      }

      const voucher = { tenantId: TENANT_ID, fiscalYearId: FY_ID, costCenterId, voucherType: 'gift_card_reload',
        voucherId: transaction.id, partyType: null, partyId: null }
      expect(after.ledger).toHaveLength(2)
      expect(after.ledger).toEqual(expect.arrayContaining([
        expect.objectContaining({ ...voucher, accountId: ACC_CASH, debit: '2.000', credit: '0.000' }),
        expect.objectContaining({ ...voucher, accountId: ACC_GIFT_LIABILITY, debit: '0.000', credit: '2.000' }),
      ]))
      const {
        [ACC_CASH]: cashAfter, [ACC_GIFT_LIABILITY]: liabilityAfter, ...otherBalancesAfter
      } = after.accountBalances
      expect(balanceInFils(ACC_CASH, cashAfter) - openingCash).toBe(BigInt('2000'))
      expect(balanceInFils(ACC_GIFT_LIABILITY, liabilityAfter) - openingLiability).toBe(BigInt('-2000'))
      expect(otherBalancesAfter).toEqual(otherBalancesBefore)
      expect(after.events).toHaveLength(4)
      expect(after.events).toEqual(expect.arrayContaining([
        [TENANT_ID, 'gift-card', 'updated', cardId],
        [TENANT_ID, 'gl-entry', 'created', transaction.id],
        [TENANT_ID, 'account', 'updated', ACC_CASH],
        [TENANT_ID, 'account', 'updated', ACC_GIFT_LIABILITY],
      ]))
    })
  })
})
