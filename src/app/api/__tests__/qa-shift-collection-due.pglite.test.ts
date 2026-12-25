/** @jest-environment node */

/**
 * The collection of an invoice uses the money that is really due (station QA,
 * `collection_uses_real_due`).
 *
 * An invoice of 10.000 that was paid 3.000 and that took a return of 2.000
 * against the debt of the customer owes 5.000. Every screen and every route
 * that offers a collection answers that same figure: the list of the sales,
 * the invoice, the payments of the invoice, the link of the provider and the
 * payment entry that carries the collection.
 */

import crypto from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq, ne } from 'drizzle-orm'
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

/**
 * The privileged read of the connections of a company runs on another
 * connection in the product. Here it is the same one, and it must NOT open a
 * transaction of its own: a transaction of its own would end the transaction
 * of the caller that asked for the read, and the write that follows it would
 * fail with "SAVEPOINT can only be used in transaction blocks".
 */
jest.mock('@/lib/db', () => {
  const actual = jest.requireActual('@/lib/db')
  // The helpers of the tenant context are taken from the registry of the test
  // (and not from `requireActual`), so the pool they use is the pool of the
  // test, and the session they read is the session the test answers with.
  const tenantContext = jest.requireActual('@/lib/db/tenant-context') as {
    withTenant: (ctx: unknown, cb: (db: unknown) => Promise<unknown>) => Promise<unknown>
    withTenantTransaction: (
      ctx: unknown,
      cb: (db: unknown, client: unknown) => Promise<unknown>,
    ) => Promise<unknown>
  }
  const { authWithCompany } = jest.requireMock('@/lib/auth') as {
    authWithCompany: () => Promise<unknown>
  }

  const withAuthTenant = async (callback: (session: unknown, db: unknown) => Promise<unknown>) => {
    const session = await authWithCompany()
    if (!session) return null
    return tenantContext.withTenant(session, (db: unknown) => callback(session, db))
  }

  const withAuthTenantTransaction = async (
    callback: (session: unknown, db: unknown, client: unknown) => Promise<unknown>,
  ) => {
    const session = await authWithCompany()
    if (!session) return null
    return tenantContext.withTenantTransaction(session, (db: unknown, client: unknown) =>
      callback(session, db, client),
    )
  }

  return {
    ...actual,
    withAuthTenant,
    withAuthTenantTransaction,
    withoutTenant: async (cb: (db: unknown) => Promise<unknown>) => {
      await actual.db.execute('RESET ROLE')
      try {
        return await cb(actual.db)
      } finally {
        await actual.db.execute('SET LOCAL ROLE pospay_tenant')
      }
    },
  }
})

/**
 * The session of the company that the routes read.
 *
 * The mock of the auth module reads this variable instead of carrying its own
 * answer: the route and the test then always agree on the session, whichever
 * instance of the mock each of them holds.
 */
let mockCompanySession: unknown = null

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(async () => mockCompanySession),
    resolveUserId: actual.resolveUserId,
    resolveUserIdRequired: actual.resolveUserIdRequired,
  }
})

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
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { encryptSecret, paymentConnectionAad } from '@/lib/crypto/secret-box'
import { resetGatewayFetchImpl, setGatewayFetchImpl } from '@/lib/payments/gateways/config'
import type { GatewayFetch } from '@/lib/payments/gateways/types'
import { GET as listSales, POST as createSale } from '@/app/api/sales/route'
import { POST as checkPaymentLink } from '@/app/api/sales/[id]/payment-link/check/route'
import { POST as tenantWebhook } from '@/app/api/payments/webhook/[provider]/[connectionId]/route'
import { MYFATOORAH_SIGNATURE_FIELDS, myfatoorahCanonicalString, myfatoorahSignature } from '@/lib/payments/gateways/myfatoorah'
import { createWorkOrderInvoiceSchema } from '@/lib/validation/schemas/work-orders'
import { GET as saleDetail } from '@/app/api/sales/[id]/route'
import { GET as salePayments, POST as addPayment } from '@/app/api/sales/[id]/payments/route'
import { POST as createPaymentLink } from '@/app/api/sales/[id]/payment-link/route'
import { POST as createPaymentEntry } from '@/app/api/accounting/payment-entries/route'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const BRANCH_B_ID = 'b0000000-0000-4000-8000-000000000002'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const COLLEAGUE_ID = '22222222-2222-4222-8222-222222222223'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const WAREHOUSE_B_ID = '33333333-3333-4333-8333-333333333334'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444444'
const POS_PROFILE_B_ID = '44444444-4444-4444-8444-444444444445'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'
const CONNECTION_ID = '88888888-8888-4888-8888-888888888888'
const CASH_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'
const CARD_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2'

const ACCOUNTS = {
  receivable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  income: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  cash: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  cardBank: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
  stock: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
  cogs: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7',
  tax: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8',
  payable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
  advance: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10',
  cashOverShort: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12',
}
const FISCAL_YEAR_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const SETTINGS_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'

const FAKE_SECRETS_KEY = crypto.randomBytes(32).toString('base64')
const CHECKOUT_URL = 'https://pay.example.com/invoice/5001'
const WEBHOOK_SECRET = 'fake_secret'
const originalAppRole = process.env.DATABASE_APP_ROLE

const fakeCheckoutFetch: GatewayFetch = (async (url: string) => {
  if (url.includes('/SendPayment')) {
    return {
      ok: true,
      status: 200,
      json: async () => ({ Data: { InvoiceId: 5001, InvoiceURL: CHECKOUT_URL } }),
      text: async () => '{}',
    } as never
  }
  if (url.includes('/GetPaymentStatus')) {
    const [link] = await db.select().from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.providerRef, '5001'))
    return {
      ok: true,
      status: 200,
      json: async () => ({
        Data: {
          InvoiceId: 5001,
          InvoiceStatus: 'Paid',
          InvoiceValue: link.amount,
          Currency: 'KWD',
          CustomerReference: link.orderRef,
          InvoiceTransactions: [
            { TransactionStatus: 'Succss', TransactionDate: '2026-01-01T00:00:00Z' },
          ],
        },
      }),
      text: async () => '{}',
    } as never
  }
  return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' } as never
}) as GatewayFetch

function buildSession(role: 'owner' | 'cashier' = 'owner') {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'due-store',
      tenantName: 'Due Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

async function seedLedger() {
  await db.insert(schema.fiscalYears).values({
    id: FISCAL_YEAR_ID,
    tenantId: TENANT_ID,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
    isClosed: false,
  })

  await db.insert(schema.chartOfAccounts).values([
    { id: ACCOUNTS.receivable, tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
    { id: ACCOUNTS.income, tenantId: TENANT_ID, currency: 'KWD', name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
    { id: ACCOUNTS.cash, tenantId: TENANT_ID, currency: 'KWD', name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
    { id: ACCOUNTS.cardBank, tenantId: TENANT_ID, currency: 'KWD', name: 'Card Bank', accountNumber: '1210', rootType: 'asset', accountType: 'bank' },
    { id: ACCOUNTS.stock, tenantId: TENANT_ID, currency: 'KWD', name: 'Stock', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
    { id: ACCOUNTS.cogs, tenantId: TENANT_ID, currency: 'KWD', name: 'Cost of Goods Sold', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
    { id: ACCOUNTS.tax, tenantId: TENANT_ID, currency: 'KWD', name: 'Sales Tax Payable', accountNumber: '2110', rootType: 'liability', accountType: 'tax' },
    { id: ACCOUNTS.payable, tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
    { id: ACCOUNTS.advance, tenantId: TENANT_ID, currency: 'KWD', name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
    { id: ACCOUNTS.cashOverShort, tenantId: TENANT_ID, currency: 'KWD', name: 'Cash Over/Short', accountNumber: '5200', rootType: 'expense', accountType: 'expense_account' },
  ])

  await db.insert(schema.accountingSettings).values({
    id: SETTINGS_ID,
    tenantId: TENANT_ID,
    defaultReceivableAccountId: ACCOUNTS.receivable,
    defaultIncomeAccountId: ACCOUNTS.income,
    defaultCashAccountId: ACCOUNTS.cash,
    defaultBankAccountId: ACCOUNTS.cardBank,
    defaultStockAccountId: ACCOUNTS.stock,
    defaultCOGSAccountId: ACCOUNTS.cogs,
    defaultTaxAccountId: ACCOUNTS.tax,
    defaultPayableAccountId: ACCOUNTS.payable,
    defaultAdvanceReceivedAccountId: ACCOUNTS.advance,
    defaultCashOverShortAccountId: ACCOUNTS.cashOverShort,
    currentFiscalYearId: FISCAL_YEAR_ID,
    autoPostSales: true,
  })

  await db.insert(schema.modesOfPayment).values([
    {
      id: CASH_METHOD_ID,
      tenantId: TENANT_ID,
      name: 'Cash',
      type: 'cash',
      methodKey: 'cash',
      defaultAccountId: ACCOUNTS.cash,
      isEnabled: true,
      sortOrder: 1,
    },
    {
      id: CARD_METHOD_ID,
      tenantId: TENANT_ID,
      name: 'Card',
      type: 'bank',
      methodKey: 'card',
      defaultAccountId: ACCOUNTS.cardBank,
      isEnabled: true,
      sortOrder: 2,
    },
  ])
}

/** The body of a request of the API. */
function request(path: string, body?: Record<string, unknown>, method = 'POST'): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

/**
 * An invoice of the company with the money that was paid on it and the
 * returns that were posted against it.
 */
async function seedInvoice(options: {
  id: string
  total: string
  /** The money on the header of the invoice. */
  headerPaid?: string
  /** The payment rows of the invoice. */
  payments?: Array<{ method: string; amount: string; appliedAmount?: string | null }>
  /** The total of the return that was posted against the invoice. */
  returnTotal?: string | null
  /** The state of that return. */
  returnStatus?: 'pending' | 'partial' | 'completed' | 'void'
  /** The money that was paid back by that return. */
  returnRefund?: { method: string; amount: string } | null
  branchId?: string
  returnBranchId?: string
}) {
  const branchId = options.branchId ?? BRANCH_ID
  await db.insert(schema.sales).values({
    id: options.id,
    tenantId: TENANT_ID,
    branchId,
    invoiceNo: `INV-${options.id.slice(-6)}`,
    subtotal: options.total,
    total: options.total,
    paidAmount: options.headerPaid ?? '0.000',
    paymentMethod: 'cash',
    status: 'partial',
    customerId: CUSTOMER_ID,
    createdBy: USER_ID,
  })

  for (const [index, payment] of (options.payments ?? []).entries()) {
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: options.id,
      branchId,
      method: payment.method as 'cash',
      amount: payment.amount,
      appliedAmount: payment.appliedAmount ?? payment.amount,
      receivedBy: USER_ID,
      sortOrder: index,
    })
  }

  if (options.returnTotal) {
    const returnId = options.id.replace(/^9/, 'a')
    const returnBranchId = options.returnBranchId ?? branchId
    await db.insert(schema.sales).values({
      id: returnId,
      tenantId: TENANT_ID,
      branchId: returnBranchId,
      invoiceNo: `INV-R-${options.id.slice(-6)}`,
      subtotal: options.returnTotal,
      total: options.returnTotal,
      paidAmount: '0.000',
      paymentMethod: 'cash',
      status: options.returnStatus ?? 'completed',
      isReturn: true,
      originalBranchId: branchId,
      returnAgainst: options.id,
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
    })
    if (options.returnRefund) {
      await db.insert(schema.refunds).values({
        tenantId: TENANT_ID,
        saleId: returnId,
        originalSaleId: options.id,
        branchId: returnBranchId,
        amount: options.returnRefund.amount,
        method: options.returnRefund.method,
        processedBy: USER_ID,
        reason: 'the customer brought the goods back',
      })
    }
  }
}

/** The balance due of an invoice in the list of the sales. */
async function listBalanceDue(saleId: string): Promise<string | undefined> {
  const res = await listSales(request('/api/sales?page=1&pageSize=100', undefined, 'GET'))
  expect(res.status).toBe(200)
  const body = await res.json()
  const invoice = (body.data as Array<{ id: string; balanceDue: string }>).find(
    (row) => row.id === saleId,
  )
  return invoice?.balanceDue
}

/** The balance due of an invoice in the invoice itself. */
async function detailBalanceDue(saleId: string): Promise<{ balanceDue: string; receivableOutstanding: string }> {
  const res = await saleDetail(request(`/api/sales/${saleId}`, undefined, 'GET'), {
    params: Promise.resolve({ id: saleId }),
  })
  expect(res.status).toBe(200)
  const body = await res.json()
  return {
    balanceDue: body.balanceDue,
    receivableOutstanding: body.refundBasis?.receivableOutstanding,
  }
}

/** The balance due of an invoice in the payments of the invoice. */
async function paymentsBalanceDue(saleId: string): Promise<string> {
  const res = await salePayments(request(`/api/sales/${saleId}/payments`, undefined, 'GET'), {
    params: Promise.resolve({ id: saleId }),
  })
  expect(res.status).toBe(200)
  const body = await res.json()
  return body.balanceDue
}

describe('The collection of an invoice uses the money that is really due (PGlite)', () => {
  beforeAll(async () => {
    process.env.PAYMENT_SECRETS_KEY = FAKE_SECRETS_KEY
    process.env.PAYMENT_SECRETS_KEY_VERSION = '1'
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.com'

    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Due Store',
      slug: 'due-store',
      email: 'due@example.com',
      currency: 'KWD',
    })
    await db.insert(schema.activities).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values([
      {
        id: BRANCH_ID,
        tenantId: TENANT_ID,
        activityId: BRANCH_ID,
        name: 'Main',
        code: 'MAIN',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_B_ID,
        tenantId: TENANT_ID,
        activityId: BRANCH_ID,
        name: 'Second',
        code: 'SECOND',
        isDefault: false,
        isActive: true,
      },
    ])
    await db.insert(schema.users).values([
      {
        id: USER_ID,
        tenantId: TENANT_ID,
        email: 'cashier@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Cashier',
        role: 'cashier',
      },
      {
        id: COLLEAGUE_ID,
        tenantId: TENANT_ID,
        email: 'colleague@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Colleague',
        role: 'cashier',
        accessMode: 'scoped',
      },
    ])
    await db.insert(schema.userScopes).values({
      tenantId: TENANT_ID, userId: COLLEAGUE_ID, branchId: BRANCH_ID, createdBy: USER_ID,
    })
    await db.insert(schema.warehouses).values([
      {
        id: WAREHOUSE_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Main',
        code: 'MAIN',
        isDefault: true,
      },
      {
        id: WAREHOUSE_B_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_B_ID,
        name: 'Second',
        code: 'SECOND',
        isDefault: false,
      },
    ])
    await db.insert(schema.posProfiles).values([
      {
        id: POS_PROFILE_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Main POS',
        warehouseId: WAREHOUSE_ID,
      },
      {
        id: POS_PROFILE_B_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_B_ID,
        name: 'Second POS',
        warehouseId: WAREHOUSE_B_ID,
      },
    ])
    await db.insert(schema.posProfileUsers).values([
      { tenantId: TENANT_ID, posProfileId: POS_PROFILE_ID, userId: USER_ID },
      { tenantId: TENANT_ID, posProfileId: POS_PROFILE_B_ID, userId: COLLEAGUE_ID },
    ])
    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Due Customer',
      balance: '0.000',
    })
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Guarded Item',
      sku: 'GRD-1',
      sellingPrice: '10.000',
      costPrice: '2.000',
      trackStock: false,
      trackSerialNumbers: false,
    })
    await db.insert(schema.warehouseStock).values({
      tenantId: TENANT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: ITEM_ID,
      currentStock: '100.000',
      minStock: '0',
    })
    await db.insert(schema.paymentConnections).values({
      id: CONNECTION_ID,
      tenantId: TENANT_ID,
      provider: 'myfatoorah',
      mode: 'sandbox',
      baseCurrency: 'KWD',
      sandboxSecretEnc: encryptSecret(
        JSON.stringify({ apiKey: 'myfatoorah_fake_api_key_1234', webhookSecret: WEBHOOK_SECRET }),
        paymentConnectionAad({
          tenantId: TENANT_ID,
          connectionId: CONNECTION_ID,
          provider: 'myfatoorah',
          mode: 'sandbox',
        }),
      ),
      sandboxSecretLast4: '1234',
    })

    await seedLedger()
  }, 240_000)

  afterAll(async () => {
    resetGatewayFetchImpl()
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  afterEach(() => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockCompanySession = buildSession('owner')
    setGatewayFetchImpl(fakeCheckoutFetch)

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.activityLogs)
    await db.delete(schema.documentCounters)
    await db.delete(schema.glEntries)
    await db.delete(schema.customerCreditTransactions)
    // The links of the provider and the allocations of the entries point at
    // the invoices: they are gone before the invoices.
    await db.delete(schema.gatewayTransactions)
    await db.delete(schema.paymentEntryDeductions)
    await db.delete(schema.paymentEntryReferences)
    await db.delete(schema.paymentEntries)
    await db.delete(schema.payments)
    await db.delete(schema.refunds)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.delete(schema.posOpeningBalances)
    await db.delete(schema.posOpeningEntries)
  })

  it('answers 5.000 everywhere when 3.000 was paid and 2.000 was returned against the debt', async () => {
    const saleId = '99999999-9999-4999-8999-999999999901'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '3.000',
      payments: [{ method: 'cash', amount: '3.000' }],
      returnTotal: '2.000',
    })

    // The list of the sales answers the exact decimal text.
    expect(await listBalanceDue(saleId)).toBe('5.000')

    // The invoice answers the same money: the exact text of the receivable
    // and the plain text of the balance.
    const detail = await detailBalanceDue(saleId)
    expect(detail.receivableOutstanding).toBe('5.000')
    expect(Number(detail.balanceDue)).toBe(5)

    // The payments of the invoice answer the same money.
    expect(Number(await paymentsBalanceDue(saleId))).toBe(5)
  })

  it('takes the money that is due as the default and the maximum of the link of the provider', async () => {
    const saleId = '99999999-9999-4999-8999-999999999902'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '3.000',
      payments: [{ method: 'cash', amount: '3.000' }],
      returnTotal: '2.000',
    })

    // The link opens with the money that is really due.
    const created = await createPaymentLink(
      request(`/api/sales/${saleId}/payment-link`, { provider: 'myfatoorah' }),
      { params: Promise.resolve({ id: saleId }) },
    )
    expect(created.status).toBe(200)
    const body = await created.json()
    expect(body.amount).toBe('5.000')

    const links = await db
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.saleId, saleId))
    expect(links).toHaveLength(1)
    expect(links[0].amount).toBe('5.000')
  })

  it('refuses a link that is one fil more than what is due', async () => {
    const saleId = '99999999-9999-4999-8999-999999999903'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '3.000',
      payments: [{ method: 'cash', amount: '3.000' }],
      returnTotal: '2.000',
    })

    const res = await createPaymentLink(
      request(`/api/sales/${saleId}/payment-link`, { provider: 'myfatoorah', amount: '5.001' }),
      { params: Promise.resolve({ id: saleId }) },
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('AMOUNT_OVER_OUTSTANDING')
    expect(body.outstanding).toBe('5.000')

    // Nothing was written: the customer has no link to pay.
    const links = await db
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.saleId, saleId))
    expect(links).toHaveLength(0)
  })

  it('prefills the payment entry with the money that is really due', async () => {
    const saleId = '99999999-9999-4999-8999-999999999904'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '3.000',
      payments: [{ method: 'cash', amount: '3.000' }],
      returnTotal: '2.000',
    })

    const res = await createPaymentEntry(
      request('/api/accounting/payment-entries', {
        paymentType: 'receive',
        postingDate: '2026-12-11',
        partyType: 'customer',
        partyId: CUSTOMER_ID,
        partyName: 'Due Customer',
        // R09: customer payment entries are non-cash only; cash receipts go through direct invoice payment.
        paidFromAccountId: ACCOUNTS.receivable,
        paidToAccountId: ACCOUNTS.cardBank,
        modeOfPaymentId: CARD_METHOD_ID,
        paidAmount: '5.000',
        receivedAmount: '5.000',
        references: [
          {
            referenceType: 'sale',
            referenceId: saleId,
            totalAmount: '10.000',
            // The prefill of the screen: the money that is really due.
            outstandingAmount: '5.000',
            allocatedAmount: '5.000',
          },
        ],
      }),
    )

    expect(res.status).toBe(201)
    const body = await res.json()

    const references = await db
      .select()
      .from(schema.paymentEntryReferences)
      .where(eq(schema.paymentEntryReferences.paymentEntryId, body.id))
    expect(references).toHaveLength(1)
    expect(references[0].outstandingAmount).toBe('5.000')
    expect(references[0].allocatedAmount).toBe('5.000')
  })

  it('keeps the money of a return that was paid back in cash out of the debt', async () => {
    const saleId = '99999999-9999-4999-8999-999999999905'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '3.000',
      payments: [{ method: 'cash', amount: '3.000' }],
      returnTotal: '2.000',
      returnRefund: { method: 'cash', amount: '2.000' },
    })

    // The money was paid back to the customer, so it did not take the debt
    // down: the invoice still owes 7.000.
    expect(await listBalanceDue(saleId)).toBe('7.000')
  })

  it('answers the list with the debt a cash refund left and with the debt a return took down', async () => {
    const refundedId = '99999999-9999-4999-8999-999999999921'
    const appliedId = '99999999-9999-4999-8999-999999999922'
    await seedInvoice({
      id: refundedId,
      total: '10.000',
      headerPaid: '3.000',
      payments: [{ method: 'cash', amount: '3.000' }],
      returnTotal: '2.000',
      returnRefund: { method: 'cash', amount: '2.000' },
    })
    await seedInvoice({
      id: appliedId,
      total: '10.000',
      headerPaid: '3.000',
      payments: [{ method: 'cash', amount: '3.000' }],
      returnTotal: '2.000',
    })

    // The return was paid back in cash: the money went back to the customer,
    // so it never took the debt of the invoice down.
    expect(await listBalanceDue(refundedId)).toBe('7.000')

    // The same return applied to the debt took it down.
    expect(await listBalanceDue(appliedId)).toBe('5.000')
  })

  it('nets a cash refund out and takes the return that was applied to the debt down, on the same invoice', async () => {
    const saleId = '99999999-9999-4999-8999-999999999923'
    const cashReturnId = 'a9999999-9999-4999-8999-999999999923'
    const appliedReturnId = 'b9999999-9999-4999-8999-999999999923'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '3.000',
      payments: [{ method: 'cash', amount: '3.000' }],
    })

    // A return of 1.000 that was paid back in CASH: the money went back to
    // the customer, so the debt of the invoice never went down. The write
    // path of a money refund leaves the negative payment row on the return
    // itself and the audit row of the refund; neither is money of the invoice.
    await db.insert(schema.sales).values({
      id: cashReturnId,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-R-CASH',
      subtotal: '1.000',
      total: '1.000',
      paidAmount: '0.000',
      paymentMethod: 'cash',
      status: 'completed',
      isReturn: true,
      originalBranchId: BRANCH_ID,
      returnAgainst: saleId,
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
    })
    await db.insert(schema.payments).values({
      tenantId: TENANT_ID,
      saleId: cashReturnId,
      branchId: BRANCH_ID,
      method: 'cash',
      amount: '-1.000',
      appliedAmount: null,
      receivedBy: USER_ID,
      sortOrder: 0,
    })
    await db.insert(schema.refunds).values({
      tenantId: TENANT_ID,
      saleId: cashReturnId,
      originalSaleId: saleId,
      branchId: BRANCH_ID,
      amount: '1.000',
      method: 'cash',
      processedBy: USER_ID,
      reason: 'the customer brought the goods back',
    })

    // A return of 2.000 that was applied to the debt of the same invoice: no
    // money went back to the customer, so the receivable went down.
    await db.insert(schema.sales).values({
      id: appliedReturnId,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-R-APPLIED',
      subtotal: '2.000',
      total: '2.000',
      paidAmount: '0.000',
      paymentMethod: 'cash',
      status: 'completed',
      isReturn: true,
      originalBranchId: BRANCH_ID,
      returnAgainst: saleId,
      customerId: CUSTOMER_ID,
      createdBy: USER_ID,
    })

    // 10.000 - 3.000 - 2.000: the cash refund of the first return is not a
    // payment of the invoice and does not take its debt down, and the
    // negative payment row it left on the return is never counted twice.
    const list = await listBalanceDue(saleId)
    const detail = await detailBalanceDue(saleId)
    const payments = await paymentsBalanceDue(saleId)

    expect(list).toBe('5.000')
    expect(detail.balanceDue).toBe('5.000')
    expect(detail.receivableOutstanding).toBe('5.000')
    expect(payments).toBe('5.000')
    // The three answers are the same money.
    expect([list, detail.balanceDue, payments]).toEqual(['5.000', '5.000', '5.000'])
  })

  it('keeps a voided return out of the debt of the invoice', async () => {
    const saleId = '99999999-9999-4999-8999-999999999906'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '3.000',
      payments: [{ method: 'cash', amount: '3.000' }],
      returnTotal: '2.000',
      returnStatus: 'void',
    })

    // The return was voided: it took nothing, so the invoice still owes
    // 7.000.
    expect(await listBalanceDue(saleId)).toBe('7.000')
  })

  it('counts the money of the header of a legacy invoice that carries no payment row', async () => {
    const saleId = '99999999-9999-4999-8999-999999999907'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '3.000',
      payments: [],
      returnTotal: '2.000',
    })

    expect(await listBalanceDue(saleId)).toBe('5.000')
  })

  it('counts the money of the header of a legacy invoice that carries one payment row', async () => {
    const saleId = '99999999-9999-4999-8999-999999999908'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '3.000',
      // The invoice carries one row of 1.000: the rest of the header is the
      // legacy money of the invoice.
      payments: [{ method: 'card', amount: '1.000' }],
      returnTotal: '2.000',
    })

    expect(await listBalanceDue(saleId)).toBe('5.000')
  })

  it('counts the allocations of a payment entry and of a journal entry', async () => {
    const saleId = '99999999-9999-4999-8999-999999999909'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '3.000',
      payments: [],
      returnTotal: '2.000',
    })

    const entryId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'
    await db.insert(schema.paymentEntries).values({
      id: entryId,
      tenantId: TENANT_ID,
      entryNumber: 'PE-000001',
      paymentType: 'receive',
      postingDate: '2026-12-11',
      partyType: 'customer',
      partyId: CUSTOMER_ID,
      paidFromAccountId: ACCOUNTS.cash,
      paidToAccountId: ACCOUNTS.receivable,
      modeOfPaymentId: CASH_METHOD_ID,
      paidAmount: '3.000',
      receivedAmount: '3.000',
      totalAllocatedAmount: '3.000',
      unallocatedAmount: '0.000',
      status: 'submitted',
      submittedAt: new Date('2026-12-11T09:00:00Z'),
      submittedBy: USER_ID,
      createdBy: USER_ID,
    })
    await db.insert(schema.paymentEntryReferences).values({
      tenantId: TENANT_ID,
      paymentEntryId: entryId,
      referenceType: 'sale',
      referenceId: saleId,
      totalAmount: '10.000',
      outstandingAmount: '10.000',
      allocatedAmount: '3.000',
    })

    // The allocation of the entry is a payment of the invoice: the invoice
    // owes 10.000 - 3.000 - 2.000.
    expect(await listBalanceDue(saleId)).toBe('5.000')
  })

  it('counts the allocations of a journal entry', async () => {
    const saleId = '99999999-9999-4999-8999-999999999910'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '3.000',
      payments: [],
      returnTotal: '2.000',
    })

    const entryId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2'
    await db.insert(schema.journalEntries).values({
      id: entryId,
      tenantId: TENANT_ID,
      entryNumber: 'JE-000001',
      postingDate: '2026-12-11',
      totalDebit: '3.000',
      totalCredit: '3.000',
      status: 'submitted',
      submittedAt: new Date('2026-12-11T09:00:00Z'),
      submittedBy: USER_ID,
      createdBy: USER_ID,
    })
    const itemId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1'
    await db.insert(schema.journalEntryItems).values({
      id: itemId,
      tenantId: TENANT_ID,
      journalEntryId: entryId,
      accountId: ACCOUNTS.receivable,
      debit: '3.000',
      credit: '0.000',
    })
    await db.insert(schema.paymentEntryReferences).values({
      tenantId: TENANT_ID,
      sourceJeItemId: itemId,
      referenceType: 'sale',
      referenceId: saleId,
      totalAmount: '10.000',
      outstandingAmount: '10.000',
      allocatedAmount: '3.000',
    })

    expect(await listBalanceDue(saleId)).toBe('5.000')
  })

  function actAsBranchACashier() {
    process.env.DATABASE_APP_ROLE = 'app_user'
    const session = buildSession('cashier')
    mockCompanySession = { ...session, user: { ...session.user, id: COLLEAGUE_ID } }
  }

  it('includes a hidden branch return in the visible invoice balance and link cap', async () => {
    const saleId = '99999999-9999-4999-8999-999999999911'
    await seedInvoice({ id: saleId, total: '10.000', returnTotal: '3.000', returnBranchId: BRANCH_B_ID })
    actAsBranchACashier()

    const returnId = saleId.replace(/^9/, 'a')
    const hidden = await saleDetail(request(`/api/sales/${returnId}`, undefined, 'GET'), {
      params: Promise.resolve({ id: returnId }),
    })
    expect(hidden.status).toBe(404)
    expect(await listBalanceDue(saleId)).toBe('7.000')
    expect(Number((await detailBalanceDue(saleId)).balanceDue)).toBe(7)
    expect(Number(await paymentsBalanceDue(saleId))).toBe(7)

    const params = Promise.resolve({ id: saleId })
    const linkPath = `/api/sales/${saleId}/payment-link`
    const overCap = await createPaymentLink(
      request(linkPath, { provider: 'myfatoorah', amount: '7.001' }), { params },
    )
    expect(overCap.status).toBe(400)
    expect(await overCap.json()).toMatchObject({ code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '7.000' })

    const atCap = await createPaymentLink(request(linkPath, { provider: 'myfatoorah' }), { params })
    expect(atCap.status).toBe(200)
    expect(await atCap.json()).toMatchObject({ amount: '7.000' })
  })

  it.each(['manual check', 'webhook'] as const)(
    'rechecks the link cap after a hidden branch return during %s',
    async (settlement) => {
      const saleId = '99999999-9999-4999-8999-999999999916'
      await seedInvoice({ id: saleId, total: '10.000' })
      actAsBranchACashier()
      const params = Promise.resolve({ id: saleId })
      const linkPath = `/api/sales/${saleId}/payment-link`
      const created = await createPaymentLink(request(linkPath, { provider: 'myfatoorah' }), { params })
      expect(created.status).toBe(200)
      const [link] = await db.select().from(schema.gatewayTransactions).where(eq(schema.gatewayTransactions.saleId, saleId))
      expect(link.amount).toBe('10.000')

      await db.insert(schema.sales).values({
        tenantId: TENANT_ID, branchId: BRANCH_B_ID, originalBranchId: BRANCH_ID,
        invoiceNo: 'RETURN-HIDDEN', subtotal: '3.000', total: '3.000', paidAmount: '0.000',
        status: 'completed', isReturn: true, returnAgainst: saleId,
        customerId: CUSTOMER_ID, createdBy: COLLEAGUE_ID,
      })

      let response
      if (settlement === 'manual check') {
        response = await checkPaymentLink(request(`${linkPath}/check`, {}), { params })
      } else {
        const data = {
          Invoice: { Id: 5001, Status: 'Paid', ExternalIdentifier: link.orderRef },
          Transaction: { Status: 'Paid', PaymentId: 'PAY-5001' },
          Amount: { ValueInBaseCurrency: link.amount, BaseCurrency: 'KWD' },
        }
        const signature = myfatoorahSignature(
          myfatoorahCanonicalString(data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
          WEBHOOK_SECRET,
        )
        response = await tenantWebhook(new NextRequest(`http://localhost/api/payments/webhook/myfatoorah/${CONNECTION_ID}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'myfatoorah-signature': signature },
          body: JSON.stringify({ Event: { Code: 1, Name: 'PAYMENT_STATUS_CHANGED' }, Data: data }),
        }), { params: Promise.resolve({ provider: 'myfatoorah', connectionId: CONNECTION_ID }) })
      }

      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ status: 'needs_review' })
      const [review] = await db.select().from(schema.gatewayTransactions).where(eq(schema.gatewayTransactions.id, link.id))
      expect(review).toMatchObject({
        status: 'needs_review',
        reviewReason: 'The payment is more than what was due on the sale',
      })
      expect(await db.select().from(schema.payments)).toHaveLength(0)
      expect(await db.select().from(schema.glEntries)).toHaveLength(0)
    },
  )

  it('restricts every balance read to the sales on the visible page', async () => {
    const firstId = '99999999-9999-4999-8999-999999999917'
    const nextId = '99999999-9999-4999-8999-999999999918'
    // The refunds are read for the returns of the page, so the page carries a
    // return of its own (and the next page one too): the read of the refunds
    // is a balance read like the three allocation queries.
    const firstReturnId = 'a9999999-9999-4999-8999-999999999917'
    const nextReturnId = 'a9999999-9999-4999-8999-999999999918'
    await seedInvoice({
      id: firstId,
      total: '10.000',
      payments: [{ method: 'cash', amount: '3.000' }],
      returnTotal: '2.000',
      returnRefund: { method: 'cash', amount: '2.000' },
    })
    await seedInvoice({
      id: nextId,
      total: '10.000',
      payments: [{ method: 'cash', amount: '8.000' }],
      returnTotal: '2.000',
      returnRefund: { method: 'cash', amount: '2.000' },
    })
    // A return is a sale of its own: every sale but the invoice of the page
    // is pushed to another page, so the page carries one sale and one return.
    await db.update(schema.sales).set({ createdAt: new Date('2026-12-01T00:00:00Z') })
      .where(ne(schema.sales.id, firstId))

    const queries = jest.spyOn(pglite, 'query')
    try {
      const listed = await listSales(request('/api/sales?page=1&pageSize=1', undefined, 'GET'))
      expect(listed.status).toBe(200)
      expect((await listed.json()).data).toMatchObject([{ id: firstId, balanceDue: '7.000' }])

      const allocationQueries = queries.mock.calls.filter(([statement]) => (
        / from "payments" where | from "payment_entry_references" inner join | from "refunds" where /i.test(statement)
      ))
      // Four balance reads, plus the read of the methods of the page (R20:
      // the list shows a split tender), restricted to the page the same way.
      expect(allocationQueries).toHaveLength(5)
      for (const [statement, params] of allocationQueries) {
        // The ids of the sales of the page travel as ONE uuid[] parameter
        // (station 1.9c.ii, review round 3, P1), so the parameters of a
        // statement never grow with the number of invoices; the ids of a
        // sale of another page never reach the query.
        expect(statement).toMatch(/"(sale_id|reference_id|return_against)" = ANY\(\$\d+::uuid\[\]\)/i)
        const ids = (params ?? []).find((param) => Array.isArray(param)) as string[]
        // The read of the refunds is restricted to the returns of the sales
        // of the page; the three allocation queries to the sales themselves.
        const readsRefunds = / from "refunds" where /i.test(statement)
        if (readsRefunds) {
          expect(ids).toContain(firstReturnId)
          expect(ids).not.toContain(nextReturnId)
          // The returns of another page never reach the query either.
          expect(ids).not.toContain(nextId)
        } else {
          expect(ids).toContain(firstId)
          expect(ids).not.toContain(nextId)
        }
      }
    } finally {
      queries.mockRestore()
    }
  })

  it('answers 0.000 for an invoice that is paid in full', async () => {
    const saleId = '99999999-9999-4999-8999-999999999912'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '10.000',
      payments: [{ method: 'cash', amount: '10.000' }],
      returnTotal: null,
    })

    // The money that is due is nothing: the text of the answer is the zero
    // of the money module.
    expect(await listBalanceDue(saleId)).toBe('0.000')

    // Nothing is asked of a customer that owes nothing.
    const link = await createPaymentLink(
      request(`/api/sales/${saleId}/payment-link`, { provider: 'myfatoorah' }),
      { params: Promise.resolve({ id: saleId }) },
    )
    expect(link.status).toBe(400)
    const linkBody = await link.json()
    expect(linkBody.code).toBe('SALE_NOT_PAYABLE')
  })

  it('refuses a collection of one fil more than what is due', async () => {
    const saleId = '99999999-9999-4999-8999-999999999913'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '3.000',
      payments: [{ method: 'cash', amount: '3.000' }],
      returnTotal: '2.000',
    })

    const res = await addPayment(
      request(`/api/sales/${saleId}/payments`, { amount: 5.001, method: 'card' }),
      { params: Promise.resolve({ id: saleId }) },
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('OVERPAYMENT')
    // The figure is an exact decimal text at the decimals of the currency: a
    // number would drop the fils of a dinar (fix round 2, P2-12).
    expect(body.remainingBalance).toBe('5.000')
  })

  it('refuses a later cash collection when the collector has no open shift', async () => {
    const saleId = '99999999-9999-4999-8999-999999999914'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '0.000',
      payments: [],
      returnTotal: null,
    })

    // The cashier has no open shift: the cash of the collection is money that
    // no drawer holds.
    const res = await addPayment(
      request(`/api/sales/${saleId}/payments`, { amount: 5, method: 'cash' }),
      { params: Promise.resolve({ id: saleId }) },
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('OPEN_SHIFT_REQUIRED')

    // Nothing was written.
    const payments = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, saleId))
    expect(payments).toHaveLength(0)
  })

  it.each(['LEGACY_HEADER', 'LEGACY_HEADER_PRIOR_ROWS'])(
    'rejects the reserved reference %s on a later collection, checkout and work order invoice',
    async (reference) => {
      const saleId = '99999999-9999-4999-8999-999999999919'
      const shiftId = '99999999-9999-4999-8999-999999999920'
      await seedInvoice({ id: saleId, total: '10.000' })
      await db.insert(schema.posOpeningEntries).values({
        id: shiftId, tenantId: TENANT_ID, branchId: BRANCH_ID, warehouseId: WAREHOUSE_ID,
        entryNumber: 'OPEN-RESERVED', posProfileId: POS_PROFILE_ID, userId: USER_ID,
        openingTime: new Date(), status: 'open',
      })

      const later = await addPayment(
        request(`/api/sales/${saleId}/payments`, { amount: 5, method: 'cash', reference }),
        { params: Promise.resolve({ id: saleId }) },
      )
      expect(later.status).toBe(400)
      expect(await later.text()).toContain('Payment reference is reserved')

      const checkout = await createSale(request('/api/sales', {
        customerId: CUSTOMER_ID, warehouseId: WAREHOUSE_ID, posOpeningEntryId: shiftId,
        cartItems: [{ itemId: ITEM_ID, quantity: 1, unitPrice: 10, name: 'Guarded Item' }],
        subtotal: 10, total: 10, payments: [{ method: 'cash', amount: 10, reference }],
      }))
      expect(checkout.status).toBe(400)
      expect(await checkout.text()).toContain('Payment reference is reserved')
      expect(createWorkOrderInvoiceSchema.safeParse({ paidAmount: 5, reference }).success).toBe(false)
      expect(await db.select().from(schema.payments)).toHaveLength(0)
    },
  )

  it('lets a later collection that takes no cash through without an open shift', async () => {
    const saleId = '99999999-9999-4999-8999-999999999915'
    await seedInvoice({
      id: saleId,
      total: '10.000',
      headerPaid: '0.000',
      payments: [],
      returnTotal: null,
    })

    const res = await addPayment(
      request(`/api/sales/${saleId}/payments`, { amount: 5, method: 'card' }),
      { params: Promise.resolve({ id: saleId }) },
    )

    expect(res.status).toBe(200)

    const payments = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, saleId))
    expect(payments).toHaveLength(1)
    expect(payments[0].method).toBe('card')
  })
})
