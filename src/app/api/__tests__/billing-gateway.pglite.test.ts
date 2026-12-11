/** @jest-environment node */
import crypto from 'node:crypto'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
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
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

/**
 * The tenant context of the company.
 *
 * The money of a company is applied inside the transaction of that company,
 * so the transaction is the PGlite transaction here.
 */
jest.mock('@/lib/db/tenant-context', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    },
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb()),
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction((tx) => cb(tx) as never),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
    withAuthTenant: jest.fn(async () => null),
    withAuthTenantTransaction: jest.fn(async () => null),
    isUnauthorized: jest.fn(() => true),
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(),
}))

import { POST as checkoutPost } from '@/app/api/billing/checkout/route'
import { POST as webhookPost } from '@/app/api/billing/webhook/[provider]/route'
import { GET as returnGet } from '@/app/api/billing/return/route'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { logError } from '@/lib/ai/error-logger'
import { getGatewayStatus, resetGatewayFetchImpl, setGatewayFetchImpl } from '@/lib/payments/gateways/config'
import { handleGatewayWebhook } from '@/lib/payments/gateways/webhook'
import { findCompetingGatewayPayment } from '@/lib/billing/payment-crossing'
import {
  envConnectionSource,
  type ConnectionSource,
} from '@/lib/payments/gateways/connections'
import type {
  GatewayConnection,
  GatewayFetch,
  GatewayHttpResponse,
} from '@/lib/payments/gateways/types'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

// The fixtures of this file are the payloads MyFatoorah publishes in its own
// documentation, so a fixture can never drift into agreeing with our own mistakes.

const API_KEY = 'test_fake_key'
const WEBHOOK_SECRET = 'test_fake_secret'
const TENANT_WEBHOOK_SECRET = 'test_fake_tenant_secret'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'
const PENDING_COMPANY_ID = '88888888-8888-4888-8888-888888888888'
const TENANT_CONNECTION_ID = 'tenant:acme:myfatoorah:test'
/**
 * The sale of the company, and the ledger it is paid into.
 *
 * A row of a company names a sale, and the money of that sale is posted to
 * the ledger of the company: the fixture seeds both, so a payment of a
 * company is applied the way it is in production.
 */
const TENANT_BRANCH_ID = 'b0000000-0000-4000-8000-00000000000a'
const TENANT_SALE_ID = '66666666-6666-4666-8666-666666666666'
const TENANT_FISCAL_YEAR_ID = '99999999-9999-4999-8999-999999999991'
const TENANT_SETTINGS_ID = '99999999-9999-4999-8999-999999999990'
const TENANT_ACC_RECEIVABLE = 'a0000000-0000-4000-8000-000000000001'
const TENANT_ACC_CASH = 'a0000000-0000-4000-8000-000000000002'
const TENANT_ACC_PAYABLE = 'a0000000-0000-4000-8000-000000000003'
const TENANT_ACC_BANK = 'a0000000-0000-4000-8000-000000000004'
/**
 * The connection id of the platform connection of the test environment.
 *
 * The mode is part of the id: a test payment and a live payment of the same
 * invoice number are two different payments.
 */
const PLATFORM_CONNECTION_ID = 'platform:myfatoorah:sandbox'
const INVOICE_ID = 300034

/** The field order MyFatoorah publishes for a payment status change. */
const PAYMENT_EVENT_FIELDS = [
  'Invoice.Id',
  'Invoice.Status',
  'Transaction.Status',
  'Transaction.PaymentId',
  'Invoice.ExternalIdentifier',
]

/** The field order MyFatoorah publishes for a refund status change. */
const REFUND_EVENT_FIELDS = [
  'Refund.Id',
  'Refund.Status',
  'Amount.ValueInBaseCurrency',
  'ReferencedInvoice.Id',
]

/** The field order MyFatoorah publishes for a dispute status change. */
const DISPUTE_EVENT_FIELDS = [
  'Dispute.DisputeTransactionId',
  'Dispute.Status',
  'Invoice.Id',
  'Invoice.Status',
  'Transaction.Status',
  'Transaction.PaymentId',
  'Invoice.ExternalIdentifier',
]

function valueAtPath(root: unknown, fieldPath: string): unknown {
  let current: unknown = root
  for (const segment of fieldPath.split('.')) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

/**
 * The signature, computed here from the provider's published field order and
 * not from the connector, so a change in the canonical string breaks this test.
 */
function signEvent(
  payload: unknown,
  fields: readonly string[],
  secret = WEBHOOK_SECRET,
): string {
  const data = valueAtPath(payload, 'Data') as Record<string, unknown>
  const canonical = fields
    .map((field) => {
      const value = valueAtPath(data, field)
      if (value === null || value === undefined) return field + '='
      return field + '=' + String(value)
    })
    .join(',')
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('base64')
}

/** The payment status event of the documentation. */
function paymentEvent(orderRef: string, invoiceId: string | number = INVOICE_ID): unknown {
  return {
    Event: {
      Code: 1,
      Name: 'PAYMENT_STATUS_CHANGED',
      CountryIsoCode: 'KWT',
      CreationDate: '2026-10-29T20:11:10.3670000Z',
      Reference: 'WH-1137282',
    },
    Data: {
      Invoice: {
        Id: String(invoiceId),
        Status: 'PAID',
        Reference: '2026008310',
        CreationDate: '2026-10-29T20:11:07.7495486Z',
        ExpirationDate: '2027-03-28T20:11:07.7495486Z',
        UserDefinedField: '',
        ExternalIdentifier: orderRef,
        MetaData: null,
      },
      Transaction: {
        Id: '166166',
        Status: 'SUCCESS',
        PaymentMethod: 'VISA/MASTER',
        PaymentId: '07077323798392274173',
      },
      Customer: {
        Name: 'Anonymous',
        Email: '',
        CustomerIdentifier: orderRef,
      },
      Amount: {
        BaseCurrency: 'KWD',
        ValueInBaseCurrency: '50.000',
      },
    },
  }
}

/** The refund status event of the documentation. */
function refundEvent(
  orderRef: string,
  invoiceId: string | number = INVOICE_ID,
  refundStatus = 'REFUNDED',
  refundedAmount = '30',
  remainingValue = '34.32',
  refundId = '111147',
): unknown {
  return {
    Event: {
      Code: 2,
      Name: 'REFUND_STATUS_CHANGED',
      CountryIsoCode: 'KWT',
      CreationDate: '2025-05-13T06:06:19.000Z',
      Reference: 'WH-128044',
    },
    Data: {
      Refund: {
        Id: refundId,
        Reference: '2025000058',
        Status: refundStatus,
        InvoiceId: String(invoiceId),
        CreationDate: '2025-05-13T06:06:19.247Z',
        RefundDate: '2025-05-13T06:06:20.2019805Z',
        RRN: '513306098825',
      },
      Amount: {
        BaseCurrency: 'KWD',
        ValueInBaseCurrency: refundedAmount,
      },
      ReferencedInvoice: {
        Id: String(invoiceId),
        Reference: '2025042457',
        ExternalIdentifier: orderRef,
        BaseCurrency: 'KWD',
        ValueInBaseCurrency: '64.32',
        RemainingValueInBaseCurrency: remainingValue,
      },
    },
  }
}

/** The dispute status event of the documentation. */
function disputeEvent(
  orderRef: string,
  invoiceId: string | number = INVOICE_ID,
  disputeStatus = 'PENDING',
): unknown {
  return {
    Event: {
      Code: 6,
      Name: 'DISPUTE_STATUS_CHANGED',
      CountryIsoCode: 'KWT',
      CreationDate: '2025-07-08T11:48:50.4330000Z',
      Reference: 'WH-290725',
    },
    Data: {
      Dispute: {
        Type: 'CHARGEBACK',
        Status: disputeStatus,
        CreatedDate: '2025-07-08T11:48:50.4005403Z',
        ChargeBackType: 'General',
        Reason: 'CreditNotProcessed',
        DisputeTransactionId: 112,
        InvoiceTransactionId: 2825348,
      },
      Invoice: {
        Id: String(invoiceId),
        Status: 'PAID',
        Reference: '2025059298',
        CreationDate: '2025-07-08T11:46:12.12Z',
        ExternalIdentifier: orderRef,
      },
      Transaction: {
        Id: '203009',
        Status: 'SUCCESS',
        PaymentMethod: 'VISA/MASTER',
        PaymentId: '07075897264282534874',
      },
      Amount: {
        BaseCurrency: 'KWD',
        ValueInBaseCurrency: '64.32',
      },
    },
  }
}

/** An event that carries no payment of ours. */
function balanceEvent(): unknown {
  return {
    Event: {
      Code: 3,
      Name: 'BALANCE_TRANSFERRED',
      CountryIsoCode: 'KWT',
      CreationDate: '2026-10-29T20:11:10.3670000Z',
      Reference: 'WH-1137283',
    },
    Data: {
      Amount: {
        BaseCurrency: 'KWD',
        ValueInBaseCurrency: '10',
      },
    },
  }
}

function jsonResponse(payload: unknown, status = 200): GatewayHttpResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  }
}

let checkoutPayload: unknown = {
  IsSuccess: true,
  Data: { InvoiceId: INVOICE_ID, InvoiceURL: 'https://pay.example/inv-123' },
}
let statusPayload: unknown = {}
/** The answer of Tap for a charge. */
let tapChargePayload: unknown = {}
/** The answer of UPayments for a transaction. */
let upaymentsPayload: unknown = {}
let checkoutFailure: Error | null = null
let recordedCheckoutBody: Record<string, unknown> = {}
/** How many times the provider was asked about a payment. */
let statusCallCount = 0
/** The number of the status call that waits at the gate. */
let gatedStatusCall = -1
/** Opens the gate of the gated status call. */
let openStatusGate: (() => void) | null = null

const fakeFetch: GatewayFetch = async (url, init) => {
  if (url.endsWith('/SendPayment')) {
    if (checkoutFailure) throw checkoutFailure
    recordedCheckoutBody = JSON.parse(init?.body ?? '{}') as Record<string, unknown>
    return jsonResponse(checkoutPayload)
  }
  if (url.endsWith('/GetPaymentStatus')) {
    const callIndex = statusCallCount++
    // The answer is taken when the call starts, so a call that waits at the gate
    // keeps the answer of that moment.
    const answer = statusPayload
    if (callIndex === gatedStatusCall) {
      await new Promise<void>((resolve) => {
        openStatusGate = resolve
      })
    }
    return jsonResponse(answer)
  }
  if (url.includes('/charges/')) {
    return jsonResponse(tapChargePayload)
  }
  if (url.includes('get-payment-status/')) {
    return jsonResponse(upaymentsPayload)
  }
  return jsonResponse({}, 404)
}

/** The status answer of the documentation: the invoice decides, the amount is a number. */
function setStatusPayload(data: Record<string, unknown>) {
  statusPayload = { IsSuccess: true, Data: data }
}

/**
 * The answer of the provider for a paid invoice.
 *
 * The provider publishes the time of the transaction with the invoice. That
 * time is the moment the money arrived, so a payment is compared with another
 * payment by the times their money arrived, never by the times their invoices
 * were opened.
 */
function setPaidStatus(
  orderRef: string,
  invoiceId: string | number = INVOICE_ID,
  amount = 50,
  paidAt?: Date,
) {
  setStatusPayload({
    InvoiceId: invoiceId,
    InvoiceStatus: 'Paid',
    InvoiceValue: amount,
    InvoiceDisplayValue: amount.toFixed(3) + ' KD',
    CustomerReference: orderRef,
    InvoiceTransactions: [
      {
        TransactionStatus: 'Succss',
        PaidCurrency: 'KD',
        Currency: 'KD',
        ...(paidAt ? { TransactionDate: paidAt.toISOString() } : {}),
      },
    ],
  })
}

/**
 * The answer of the provider for an invoice that can no longer be paid.
 *
 * The invoice of MyFatoorah decides: a cancelled or an expired invoice takes
 * no money any more, so the customer is not held by it.
 */
function setFailedStatus(
  orderRef: string,
  invoiceId: string | number = INVOICE_ID,
  invoiceStatus = 'Canceled',
) {
  setStatusPayload({
    InvoiceId: invoiceId,
    InvoiceStatus: invoiceStatus,
    InvoiceValue: 50,
    CustomerReference: orderRef,
  })
}

/**
 * The invoice the provider makes for the next checkout.
 *
 * Every invoice of the provider has an id of its own: an order that is
 * replaced by a new one never reuses the id of the order it replaces.
 */
function setCheckoutInvoice(invoiceId: string | number) {
  checkoutPayload = {
    IsSuccess: true,
    Data: { InvoiceId: invoiceId, InvoiceURL: 'https://pay.example/inv-' + invoiceId },
  }
}

function buildCheckoutRequest(
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest('http://localhost/api/billing/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

function buildWebhookRequest(
  payload: unknown,
  signature?: string,
  secret = WEBHOOK_SECRET,
): NextRequest {
  const fields =
    valueAtPath(payload, 'Event.Code') === 2
      ? REFUND_EVENT_FIELDS
      : valueAtPath(payload, 'Event.Code') === 6
        ? DISPUTE_EVENT_FIELDS
        : PAYMENT_EVENT_FIELDS

  return new NextRequest('http://localhost/api/billing/webhook/myfatoorah', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'MyFatoorah-Signature': signature ?? signEvent(payload, fields, secret),
    },
    body: JSON.stringify(payload),
  })
}

async function deliverWebhook(payload: unknown, signature?: string, secret = WEBHOOK_SECRET) {
  return webhookPost(buildWebhookRequest(payload, signature, secret), {
    params: Promise.resolve({ provider: 'myfatoorah' }),
  })
}

/** Every message of an error and of the errors under it. */
function errorText(error: unknown): string {
  const parts: string[] = []
  const seen = new Set<unknown>()
  const walk = (value: unknown, depth: number) => {
    if (value === null || value === undefined) return
    if (typeof value === 'string') {
      parts.push(value)
      return
    }
    if (typeof value !== 'object' || depth > 5 || seen.has(value)) return
    seen.add(value)
    for (const key of ['message', 'error', 'cause', 'originalError', 'detail', 'constraint']) {
      walk((value as Record<string, unknown>)[key], depth + 1)
    }
  }
  walk(error, 0)
  return parts.join(' | ')
}

describe('the card checkout of the platform (PGlite)', () => {
  beforeAll(async () => {
    process.env.MYFATOORAH_API_KEY = API_KEY
    process.env.MYFATOORAH_WEBHOOK_SECRET = WEBHOOK_SECRET
    process.env.MYFATOORAH_MODE = 'sandbox'
    // The account of the provider declares the currency of its invoices. The
    // platform refuses to take a payment of an account that declares none, so
    // the currency is part of the configuration of a working platform.
    process.env.MYFATOORAH_BASE_CURRENCY = 'KWD'
    setGatewayFetchImpl(fakeFetch)

    pglite = new PGlite()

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
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }
    // Station 4.5: the unnumbered draft of the station
    // (docs/pospay/specs/salon-4-5-migration.draft.sql) is applied on top of the
    // journal, because schema.ts declares its columns and its tables.
    await applySalon45Draft(pglite)


    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'billing@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Billing Owner',
      phone: '+96550000001',
      walletBalance: '100.000',
      // The account saved English: an account created without a language of
      // its own is Arabic now.
      language: 'en',
    })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Card Checkout Store',
      slug: 'card-checkout-store',
      email: 'store@example.com',
      primaryOwnerId: ACCOUNT_ID,
      status: 'locked',
      lockedAt: new Date(),
      lockedReason: 'The plan ran out',
      currency: 'KWD',
      timezone: 'Asia/Kuwait',
    })

    await testDb.insert(schema.activities).values({
      id: TENANT_BRANCH_ID,
      tenantId: TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: TENANT_BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: TENANT_BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.sales).values({
      id: TENANT_SALE_ID,
      tenantId: TENANT_ID,
      branchId: TENANT_BRANCH_ID,
      invoiceNo: 'INV-CARD-1',
      subtotal: '100.000',
      total: '100.000',
      paidAmount: '0.000',
      status: 'pending',
    })
    await testDb.insert(schema.fiscalYears).values({
      id: TENANT_FISCAL_YEAR_ID,
      tenantId: TENANT_ID,
      name: '2020-2035',
      startDate: '2020-01-01',
      endDate: '2035-12-31',
      isClosed: false,
    })
    await testDb.insert(schema.chartOfAccounts).values([
      {
        id: TENANT_ACC_RECEIVABLE,
        tenantId: TENANT_ID,
        name: 'Accounts Receivable',
        accountNumber: '1100',
        rootType: 'asset',
        accountType: 'receivable',
        currency: 'KWD',
        isActive: true,
      },
      {
        id: TENANT_ACC_CASH,
        tenantId: TENANT_ID,
        name: 'Cash',
        accountNumber: '1200',
        rootType: 'asset',
        accountType: 'cash',
        currency: 'KWD',
        isActive: true,
      },
      {
        id: TENANT_ACC_PAYABLE,
        tenantId: TENANT_ID,
        name: 'Accounts Payable',
        accountNumber: '2100',
        rootType: 'liability',
        accountType: 'payable',
        currency: 'KWD',
        isActive: true,
      },
      {
        id: TENANT_ACC_BANK,
        tenantId: TENANT_ID,
        name: 'Bank',
        accountNumber: '1220',
        rootType: 'asset',
        accountType: 'cash',
        currency: 'KWD',
        isActive: true,
      },
    ])
    await testDb.insert(schema.accountingSettings).values({
      id: TENANT_SETTINGS_ID,
      tenantId: TENANT_ID,
      defaultReceivableAccountId: TENANT_ACC_RECEIVABLE,
      defaultCashAccountId: TENANT_ACC_CASH,
      defaultPayableAccountId: TENANT_ACC_PAYABLE,
      defaultBankAccountId: TENANT_ACC_BANK,
      currentFiscalYearId: TENANT_FISCAL_YEAR_ID,
      autoPostSales: true,
    })

    const standardPlan = await testDb.query.subscriptionPlans.findFirst({
      where: eq(schema.subscriptionPlans.code, 'standard'),
    })

    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      planId: standardPlan!.id,
      status: 'trial',
      billingCycle: 'yearly',
      currentPeriodStart: null,
      currentPeriodEnd: null,
    })
  }, 240_000)

  afterAll(async () => {
    resetGatewayFetchImpl()
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue({ user: { accountId: ACCOUNT_ID } })
    checkoutPayload = {
      IsSuccess: true,
      Data: { InvoiceId: INVOICE_ID, InvoiceURL: 'https://pay.example/inv-123' },
    }
    checkoutFailure = null
    recordedCheckoutBody = {}
    statusPayload = {}
    tapChargePayload = {}
    upaymentsPayload = {}
    statusCallCount = 0
    gatedStatusCall = -1
    openStatusGate = null

    await testDb.delete(schema.gatewayTransactions)
    await testDb.delete(schema.payhereTransactions)
    await testDb.delete(schema.paymentDeposits)
    await testDb.delete(schema.pendingCompanies)
    await testDb.delete(schema.systemSettings)

    // The platform pays with one connector only: the one the super admin
    // chose as the primary one. There is no fallback.
    await testDb.insert(schema.systemSettings).values({
      key: 'payment_primary_connector',
      value: { provider: 'myfatoorah' },
    })
    await testDb
      .update(schema.accounts)
      .set({ walletBalance: '100.000' })
      .where(eq(schema.accounts.id, ACCOUNT_ID))
    await testDb
      .update(schema.tenants)
      .set({ status: 'locked', lockedAt: new Date(), lockedReason: 'The plan ran out' })
      .where(eq(schema.tenants.id, TENANT_ID))
    await testDb
      .update(schema.subscriptions)
      .set({
        status: 'trial',
        currentPeriodStart: null,
        currentPeriodEnd: null,
        isPaid: false,
        cancelAtPeriodEnd: false,
        planId: (
          await testDb.query.subscriptionPlans.findFirst({
            where: eq(schema.subscriptionPlans.code, 'standard'),
          })
        )!.id,
      })
      .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))
  })

  /** The period end as the database holds it, as a wall clock. */
  async function rawPeriodEnd(): Promise<string | null> {
    const res = await pglite.query<{ current_period_end: string | null }>(
      'select current_period_end::text as current_period_end from subscriptions where id = $1',
      [SUBSCRIPTION_ID],
    )
    return res.rows[0]?.current_period_end ?? null
  }

  /** A value of the database as the instant it stands for. */
  function wallClockAsInstant(value: unknown): number {
    if (value instanceof Date) return value.getTime()
    return new Date(String(value).replace(' ', 'T') + 'Z').getTime()
  }

  async function checkoutAndOrder() {
    const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { orderRef: string }
    const [row] = await testDb.select().from(schema.gatewayTransactions)
    setPaidStatus(body.orderRef, row.providerRef!)
    return body.orderRef
  }

  describe('POST /api/billing/checkout', () => {
    it('starts a payment for the plan price and answers with the redirect url', async () => {
      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))

      expect(res.status).toBe(200)
      const body = (await res.json()) as { redirectUrl?: string; orderRef?: string }
      expect(body.redirectUrl).toBe('https://pay.example/inv-123')
      expect(typeof body.orderRef).toBe('string')

      // The provider is asked the way its contract asks: a numeric amount, the link
      // in the body, the name of the item and our reference.
      expect(recordedCheckoutBody.InvoiceValue).toBe(50)
      // The currency of the invoice is the base currency of the account, so
      // the display currency is never named.
      expect(recordedCheckoutBody.DisplayCurrencyIso).toBeUndefined()
      expect(recordedCheckoutBody.NotificationOption).toBe('LNK')
      expect(recordedCheckoutBody.CustomerReference).toBe(body.orderRef)
      expect(recordedCheckoutBody.Language).toBe('EN')
      const items = recordedCheckoutBody.InvoiceItems as Array<Record<string, unknown>>
      expect(items[0].ItemName).toBe('Subscription plan')
      expect(items[0].UnitPrice).toBe(50)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(1)
      expect(rows[0].status).toBe('pending')
      expect(rows[0].amount).toBe('50.000')
      expect(rows[0].currency).toBe('KWD')
      expect(rows[0].provider).toBe('myfatoorah')
      expect(rows[0].ownerScope).toBe('platform')
      expect(rows[0].tenantId).toBeNull()
      expect(rows[0].connectionId).toBe(PLATFORM_CONNECTION_ID)
      // The numeric invoice id of the provider is kept as text.
      expect(rows[0].providerRef).toBe(String(INVOICE_ID))
      expect(rows[0].periodMonths).toBe(12)
      expect(rows[0].orderRef).toBe(body.orderRef)
    })

    it('follows the saved language of the account over the language of the browser', async () => {
      // The account saved English, so the page of the provider is in English
      // even though the browser asks for Arabic: the app decides, like it does
      // everywhere else.
      const res = await checkoutPost(
        buildCheckoutRequest(
          { subscriptionId: SUBSCRIPTION_ID },
          { 'accept-language': 'ar-KW,ar;q=0.9,en;q=0.8' },
        ),
      )

      expect(res.status).toBe(200)
      expect(recordedCheckoutBody.Language).toBe('EN')
    })

    it('sends the Arabic page when the account saved Arabic', async () => {
      await testDb
        .update(schema.accounts)
        .set({ language: 'ar' })
        .where(eq(schema.accounts.id, ACCOUNT_ID))

      const res = await checkoutPost(
        buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }),
      )

      expect(res.status).toBe(200)
      expect(recordedCheckoutBody.Language).toBe('AR')
    })

    it('refuses a second checkout while one is pending', async () => {
      const first = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(first.status).toBe(200)

      const second = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(second.status).toBe(409)

      const body = (await second.json()) as { code?: string; retryAfterSeconds?: number }
      expect(body.code).toBe('PAYMENT_IN_PROGRESS')
      expect(typeof body.retryAfterSeconds).toBe('number')
      expect(body.retryAfterSeconds as number).toBeGreaterThan(0)
      expect(body.retryAfterSeconds as number).toBeLessThanOrEqual(24 * 3600)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(1)
    })

    it('lets the customer try again when the checkout never reached the provider', async () => {
      // A checkout whose provider reference was never written cannot be paid, so it
      // must not hold the customer for a whole day.
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'myfatoorah',
        ownerScope: 'platform',
        connectionId: PLATFORM_CONNECTION_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef: 'PP-STUCK-WITHOUT-PROVIDER',
        providerRef: null,
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'pending',
        createdAt: new Date(Date.now() - 20 * 60 * 1000),
      })

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(2)

      // The old order is not closed: the provider was asked about it and
      // answered nothing, so nothing is closed on a guess. The order stays
      // pending, exactly as it did before, and the customer may try again.
      const old = rows.find((row) => row.orderRef === 'PP-STUCK-WITHOUT-PROVIDER')
      expect(old?.status).toBe('pending')
    })

    it('answers 503 when no provider is configured', async () => {
      const previous = process.env.MYFATOORAH_API_KEY
      delete process.env.MYFATOORAH_API_KEY
      try {
        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(503)
        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('CARD_PAYMENT_UNAVAILABLE')
      } finally {
        process.env.MYFATOORAH_API_KEY = previous
      }

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(0)
    })

    it('marks the order failed and answers 502 when the provider cannot be reached', async () => {
      checkoutFailure = new Error('the provider is unreachable')

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(502)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(1)
      expect(rows[0].status).toBe('failed')
    })

    it('refuses a checkout for a subscription of another account', async () => {
      const res = await checkoutPost(
        buildCheckoutRequest({ subscriptionId: '99999999-9999-4999-8999-999999999999' }),
      )
      expect(res.status).toBe(404)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(0)
    })
  })

  describe('the checkout that was stuck', () => {
    /**
     * A pending checkout of the platform that holds the customer.
     *
     * It is the row of an order the customer started and never finished: it
     * used to lock the customer out for a whole day.
     */
    async function insertStuckCheckout(
      orderRef: string,
      providerRef: string | null,
      createdAt?: Date,
    ) {
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'myfatoorah',
        ownerScope: 'platform',
        connectionId: PLATFORM_CONNECTION_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef,
        providerRef,
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'pending',
        ...(createdAt ? { createdAt } : {}),
      })
    }

    /** The trail of an order, as the events it collected. */
    function eventsOf(row: { events: unknown }): Array<Record<string, unknown>> {
      return Array.isArray(row.events)
        ? (row.events as Array<Record<string, unknown>>)
        : []
    }

    /** Waits until the provider was asked, at the gate of the status call. */
    async function waitForTheGate() {
      for (let attempt = 0; attempt < 400; attempt++) {
        if (openStatusGate) return
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      throw new Error('the provider was never asked about the order')
    }

    it('lets the customer try again when the provider says the payment can no longer be made', async () => {
      await insertStuckCheckout('PP-STUCK-FAILED', String(INVOICE_ID))
      setFailedStatus('PP-STUCK-FAILED')
      setCheckoutInvoice(300099)

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      const old = rows.find((row) => row.orderRef === 'PP-STUCK-FAILED')
      expect(old?.status).toBe('cancelled')

      // The order says why it was closed, so a payment that arrives later is
      // parked for a person with the reason.
      expect(
        eventsOf(old!).some((event) => event.eventCode === 'CHECKOUT_SUPERSEDED'),
      ).toBe(true)

      // Exactly one new order is open.
      expect(rows.filter((row) => row.status === 'pending')).toHaveLength(1)
    })

    it('applies the payment of an earlier order and refuses the new checkout', async () => {
      await insertStuckCheckout('PP-STUCK-PAID', String(INVOICE_ID))
      setPaidStatus('PP-STUCK-PAID', INVOICE_ID)

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(409)

      const body = (await res.json()) as { code?: string; error?: string }
      expect(body.code).toBe('PAYMENT_ALREADY_RECEIVED')
      // The customer reads the message of the answer as it is.
      expect(typeof body.error).toBe('string')
      expect(body.error!.length).toBeGreaterThan(0)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(1)
      expect(rows[0].status).toBe('success')

      // The plan runs for a year, once.
      const end = await rawPeriodEnd()
      expect(end).not.toBeNull()
      const days = (wallClockAsInstant(end) - Date.now()) / 86_400_000
      expect(days).toBeGreaterThanOrEqual(364)
      expect(days).toBeLessThanOrEqual(367)
    })

    it('refuses the checkout and keeps the order when the provider says nothing', async () => {
      await insertStuckCheckout('PP-STUCK-UNKNOWN', String(INVOICE_ID))
      // The provider answers without an amount: nothing is known about the
      // payment, so nothing is closed.
      setStatusPayload({})

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(409)

      const body = (await res.json()) as { code?: string; retryAfterSeconds?: number }
      expect(body.code).toBe('PAYMENT_IN_PROGRESS')
      expect(body.retryAfterSeconds).toBeGreaterThan(0)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(1)
      expect(rows[0].status).toBe('pending')
    })

    it('keeps the customer waiting while a legacy PayHere order is open', async () => {
      await testDb.insert(schema.payhereTransactions).values({
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderId: 'PH-LEGACY-OPEN',
        amount: '50.000',
        currency: 'KWD',
        status: 'pending',
      })

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(409)

      const body = (await res.json()) as { code?: string; retryAfterSeconds?: number }
      expect(body.code).toBe('PAYMENT_IN_PROGRESS')
      expect(body.retryAfterSeconds).toBeGreaterThan(0)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(0)
    })

    it('sends a payment that arrives after the order was replaced to a review', async () => {
      await insertStuckCheckout('PP-STUCK-LATE', String(INVOICE_ID))
      setFailedStatus('PP-STUCK-LATE')
      setCheckoutInvoice(300099)

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(200)

      // The customer pays the old invoice after all.
      setPaidStatus('PP-STUCK-LATE', INVOICE_ID)
      const webhookRes = await deliverWebhook(paymentEvent('PP-STUCK-LATE', INVOICE_ID))
      expect(webhookRes.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      const old = rows.find((row) => row.orderRef === 'PP-STUCK-LATE')
      expect(old?.status).toBe('needs_review')

      // The reason says the order was replaced, so the person who settles the
      // payment knows what happened.
      expect(
        eventsOf(old!).some((event) => String(event.reason ?? '').includes('superseded')),
      ).toBe(true)

      // The reason is written where the admin reads it: the trail of the order
      // keeps the newest events only, so it would be lost there.
      expect(old?.reviewRequired).toBe(true)
      expect(String(old?.reviewReason ?? '')).toContain('superseded')

      // The plan was not extended: the money of a replaced order never grants
      // a plan on its own.
      expect(await rawPeriodEnd()).toBeNull()
    })

    it('lets the customer try again when Tap says the charge was abandoned', async () => {
      // Tap names the charge itself, so the charge id is enough to ask about it.
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_stuck_checkout'
      process.env.TAP_BASE_CURRENCY = 'KWD'
      try {
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'tap',
          ownerScope: 'platform',
          connectionId: 'platform:tap:sandbox',
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-TAP-STUCK',
          providerRef: 'ch_abandoned',
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
        })
        tapChargePayload = {
          id: 'ch_abandoned',
          status: 'ABANDONED',
          amount: 50,
          currency: 'KWD',
          reference: { order: 'PP-TAP-STUCK' },
        }
        setCheckoutInvoice(300099)

        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        const old = rows.find((row) => row.orderRef === 'PP-TAP-STUCK')
        expect(old?.status).toBe('cancelled')
        expect(rows.filter((row) => row.status === 'pending')).toHaveLength(1)
      } finally {
        delete process.env.TAP_SANDBOX_SECRET_KEY
        delete process.env.TAP_BASE_CURRENCY
      }
    })

    it('keeps the customer waiting when a Tap order carries no charge id', async () => {
      // Tap knows a charge by its own id only: without one there is nothing to
      // ask the provider about, so the order keeps holding the customer.
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_stuck_checkout'
      process.env.TAP_BASE_CURRENCY = 'KWD'
      try {
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'tap',
          ownerScope: 'platform',
          connectionId: 'platform:tap:sandbox',
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-TAP-WITHOUT-CHARGE',
          providerRef: null,
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
        })

        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(409)

        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('PAYMENT_IN_PROGRESS')

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows).toHaveLength(1)
        expect(rows[0].status).toBe('pending')
      } finally {
        delete process.env.TAP_SANDBOX_SECRET_KEY
        delete process.env.TAP_BASE_CURRENCY
      }
    })

    it('never lets a UPayments order go, even when the attempt failed', async () => {
      // UPayments names every attempt with a reference of its own, and the
      // customer may pay the same invoice again after a failed attempt: the
      // order keeps holding the customer for the whole window.
      process.env.UPAYMENTS_SANDBOX_API_KEY = 'upayments_api_key'
      process.env.UPAYMENTS_SANDBOX_SECRET_KEY = 'upayments_secret_key'
      process.env.UPAYMENTS_BASE_CURRENCY = 'KWD'
      try {
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'upayments',
          ownerScope: 'platform',
          connectionId: 'platform:upayments:sandbox',
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-UPAYMENTS-STUCK',
          providerRef: 'track_failed',
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
        })
        upaymentsPayload = {
          status: true,
          data: {
            transaction: {
              track_id: 'track_failed',
              result: 'NOT CAPTURED',
              total_price: 50,
              currency_type: 'KWD',
              merchant_requested_order_id: 'PP-UPAYMENTS-STUCK',
            },
          },
        }

        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(409)

        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('PAYMENT_IN_PROGRESS')

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows).toHaveLength(1)
        expect(rows[0].status).toBe('pending')
      } finally {
        delete process.env.UPAYMENTS_SANDBOX_API_KEY
        delete process.env.UPAYMENTS_SANDBOX_SECRET_KEY
        delete process.env.UPAYMENTS_BASE_CURRENCY
      }
    })

    it('refuses the new checkout when the provider paid another amount', async () => {
      // The provider says the money arrived, but not the amount of the plan.
      // The payment is settled by a person, and the customer may not pay a
      // second time for the same plan.
      await insertStuckCheckout('PP-STUCK-MISMATCH', String(INVOICE_ID))
      setPaidStatus('PP-STUCK-MISMATCH', INVOICE_ID, 40)

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(409)

      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('PAYMENT_ALREADY_RECEIVED')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      // No new order was opened, and the plan was not granted.
      expect(rows).toHaveLength(1)
      expect(await rawPeriodEnd()).toBeNull()
    })

    it('asks the provider about an order without a reference by our own reference', async () => {
      // MyFatoorah knows the invoice by the reference we sent with it, so an
      // order whose reference was never written is asked about all the same.
      await insertStuckCheckout('PP-STUCK-NO-REFERENCE', null)
      setPaidStatus('PP-STUCK-NO-REFERENCE', INVOICE_ID)

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(409)

      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('PAYMENT_ALREADY_RECEIVED')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(1)
      expect(rows[0].status).toBe('success')
      expect(await rawPeriodEnd()).not.toBeNull()
    })

    it('lets two retries at once create only one new order', async () => {
      await insertStuckCheckout('PP-STUCK-RACE', String(INVOICE_ID))
      setFailedStatus('PP-STUCK-RACE')
      setCheckoutInvoice(300099)

      // The first retry waits at the provider, so the second one runs while
      // the first one is away.
      gatedStatusCall = 0
      const first = checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      await waitForTheGate()

      const second = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(second.status).toBe(200)

      openStatusGate!()
      const firstRes = await first
      // The first retry finds the order of the second one and waits.
      expect(firstRes.status).toBe(409)
      const firstBody = (await firstRes.json()) as { code?: string }
      expect(firstBody.code).toBe('PAYMENT_IN_PROGRESS')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      const old = rows.find((row) => row.orderRef === 'PP-STUCK-RACE')
      expect(old?.status).toBe('cancelled')

      // The old order was closed once, not twice.
      expect(
        eventsOf(old!).filter((event) => event.eventCode === 'CHECKOUT_SUPERSEDED'),
      ).toHaveLength(1)

      // Exactly one new order is open.
      expect(rows.filter((row) => row.status === 'pending')).toHaveLength(1)
    })

    it('never closes a UPayments order that carries no reference, even after the window of the customer', async () => {
      // UPayments names every attempt with a reference of its own, and the
      // customer may pay the same invoice again after a failed attempt: the
      // order is never closed by the guard, whatever the state of the order
      // is.
      process.env.UPAYMENTS_SANDBOX_API_KEY = 'upayments_api_key'
      process.env.UPAYMENTS_SANDBOX_SECRET_KEY = 'upayments_secret_key'
      process.env.UPAYMENTS_BASE_CURRENCY = 'KWD'
      try {
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'upayments',
          ownerScope: 'platform',
          connectionId: 'platform:upayments:sandbox',
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-UPAYMENTS-WITHOUT-REFERENCE',
          providerRef: null,
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
          createdAt: new Date(Date.now() - 20 * 60 * 1000),
        })

        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        // The order does not hold the customer any more: the customer may try
        // again.
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        const old = rows.find((row) => row.orderRef === 'PP-UPAYMENTS-WITHOUT-REFERENCE')
        // Nobody said that the payment can no longer be made, so the order is
        // not closed: it stays pending, exactly as it was.
        expect(old?.status).toBe('pending')
        expect(rows.filter((row) => row.status === 'pending')).toHaveLength(2)
      } finally {
        delete process.env.UPAYMENTS_SANDBOX_API_KEY
        delete process.env.UPAYMENTS_SANDBOX_SECRET_KEY
        delete process.env.UPAYMENTS_BASE_CURRENCY
      }
    })

    it('never closes a Tap order that carries no charge id, even after the window of the customer', async () => {
      // Tap knows a charge by its own id only: a charge that was never
      // recorded may still be paid, so the order is never closed on a guess.
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_stuck_checkout'
      process.env.TAP_BASE_CURRENCY = 'KWD'
      try {
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'tap',
          ownerScope: 'platform',
          connectionId: 'platform:tap:sandbox',
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-TAP-WITHOUT-CHARGE-LATE',
          providerRef: null,
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
          createdAt: new Date(Date.now() - 20 * 60 * 1000),
        })

        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        const old = rows.find((row) => row.orderRef === 'PP-TAP-WITHOUT-CHARGE-LATE')
        expect(old?.status).toBe('pending')
        expect(rows.filter((row) => row.status === 'pending')).toHaveLength(2)
      } finally {
        delete process.env.TAP_SANDBOX_SECRET_KEY
        delete process.env.TAP_BASE_CURRENCY
      }
    })

    it('closes an order without a reference when the provider says the invoice can no longer be paid', async () => {
      // MyFatoorah knows the invoice by the reference we sent with it, so an
      // order whose reference was never written is asked about all the same.
      await insertStuckCheckout(
        'PP-STUCK-EXPIRED-NO-REFERENCE',
        null,
        new Date(Date.now() - 20 * 60 * 1000),
      )
      setFailedStatus('PP-STUCK-EXPIRED-NO-REFERENCE', INVOICE_ID, 'Expired')
      setCheckoutInvoice(300099)

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      const old = rows.find((row) => row.orderRef === 'PP-STUCK-EXPIRED-NO-REFERENCE')
      // The provider said that the invoice takes no money any more: the order
      // is closed and the customer may try again.
      expect(old?.status).toBe('cancelled')
      expect(rows.filter((row) => row.status === 'pending')).toHaveLength(1)
    })

    it('refuses the next checkout too when the payment was taken but not applied', async () => {
      // The provider says the money arrived, but not the amount of the plan:
      // the money is the customer's and no plan was granted for it.
      await insertStuckCheckout('PP-STUCK-MISMATCH-AGAIN', String(INVOICE_ID))
      setPaidStatus('PP-STUCK-MISMATCH-AGAIN', INVOICE_ID, 40)

      const first = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(first.status).toBe(409)
      const firstBody = (await first.json()) as { code?: string; error?: string }
      expect(firstBody.code).toBe('PAYMENT_ALREADY_RECEIVED')
      // The customer is not told that their plan runs: it does not.
      expect(String(firstBody.error)).toContain('waiting for a review')
      expect(String(firstBody.error)).not.toContain('and applied')

      // The next attempt is refused as well: the money of the customer was
      // taken and a person has to settle it.
      const second = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(second.status).toBe(409)
      const secondBody = (await second.json()) as { code?: string; error?: string }
      expect(secondBody.code).toBe('PAYMENT_ALREADY_RECEIVED')
      expect(String(secondBody.error)).toContain('waiting for a review')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(1)
      expect(rows[0].status).toBe('failed')
      expect(rows[0].reviewRequired).toBe(true)
      expect(await rawPeriodEnd()).toBeNull()
    })

    it('settles the order that a webhook paid while the provider was asked', async () => {
      // The customer pays the old invoice while the provider is asked about
      // it. The answer of the provider is stale by then, so the order is not
      // closed by it and no second order is opened.
      await insertStuckCheckout('PP-STUCK-RACE-PAID', String(INVOICE_ID))
      setFailedStatus('PP-STUCK-RACE-PAID')

      gatedStatusCall = 0
      const first = checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      await waitForTheGate()

      setPaidStatus('PP-STUCK-RACE-PAID', INVOICE_ID)
      const webhookRes = await deliverWebhook(paymentEvent('PP-STUCK-RACE-PAID', INVOICE_ID))
      expect(webhookRes.status).toBe(200)

      openStatusGate!()
      const res = await first
      expect(res.status).toBe(409)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('PAYMENT_ALREADY_RECEIVED')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      const old = rows.find((row) => row.orderRef === 'PP-STUCK-RACE-PAID')
      // The order was paid, so it was not closed by the stale answer.
      expect(old?.status).toBe('success')
      // No second order was opened.
      expect(rows).toHaveLength(1)
    })

    it('cancels nothing when the checkout is refused', async () => {
      // Two orders of the same plan: one of them can no longer be paid, and
      // the other one holds the customer. A refusal writes nothing at all, so
      // the order that could be closed stays open.
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_stuck_checkout'
      process.env.TAP_BASE_CURRENCY = 'KWD'
      try {
        await insertStuckCheckout('PP-PARTIAL-CLOSED', String(INVOICE_ID))
        setFailedStatus('PP-PARTIAL-CLOSED')
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'tap',
          ownerScope: 'platform',
          connectionId: 'platform:tap:sandbox',
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-PARTIAL-HOLDING',
          providerRef: null,
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
        })

        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(409)
        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('PAYMENT_IN_PROGRESS')

        const rows = await testDb.select().from(schema.gatewayTransactions)
        // Not one order was closed and no order was opened.
        expect(rows).toHaveLength(2)
        expect(rows.every((row) => row.status === 'pending')).toBe(true)
      } finally {
        delete process.env.TAP_SANDBOX_SECRET_KEY
        delete process.env.TAP_BASE_CURRENCY
      }
    })

    it('cancels nothing when one of the orders was paid while the provider was asked', async () => {
      // Two orders of the same plan can no longer be paid, and one of them is
      // paid while the provider is asked. A refusal writes nothing at all, so
      // the order that could be closed stays open: the money of the customer
      // is still on the table.
      await insertStuckCheckout('PP-PARTIAL-SETTLED-A', '300034')
      await insertStuckCheckout('PP-PARTIAL-SETTLED-B', '300035')
      // The provider names no order of ours, so the answer is about both
      // orders: the payment of either one can no longer be made.
      setStatusPayload({
        InvoiceId: INVOICE_ID,
        InvoiceStatus: 'Canceled',
        InvoiceValue: 50,
      })

      gatedStatusCall = 0
      const first = checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      await waitForTheGate()

      // The customer pays the first order while the provider is asked.
      setPaidStatus('PP-PARTIAL-SETTLED-A', INVOICE_ID)
      const webhookRes = await deliverWebhook(paymentEvent('PP-PARTIAL-SETTLED-A', INVOICE_ID))
      expect(webhookRes.status).toBe(200)

      openStatusGate!()
      const res = await first
      expect(res.status).toBe(409)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('PAYMENT_ALREADY_RECEIVED')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      const paid = rows.find((row) => row.orderRef === 'PP-PARTIAL-SETTLED-A')
      const open = rows.find((row) => row.orderRef === 'PP-PARTIAL-SETTLED-B')
      expect(paid?.status).toBe('success')
      // The other order was not closed: the refusal committed no cancellation.
      expect(open?.status).toBe('pending')
      expect(rows).toHaveLength(2)
    })

    it('refuses the checkout when the provider does not know the charge', async () => {
      // Tap answers UNKNOWN: a charge the provider does not describe may
      // still capture, so it is never a reason to close it.
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_stuck_checkout'
      process.env.TAP_BASE_CURRENCY = 'KWD'
      try {
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'tap',
          ownerScope: 'platform',
          connectionId: 'platform:tap:sandbox',
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-TAP-UNKNOWN',
          providerRef: 'ch_unknown',
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
        })
        tapChargePayload = {
          id: 'ch_unknown',
          status: 'UNKNOWN',
          amount: 50,
          currency: 'KWD',
          reference: { order: 'PP-TAP-UNKNOWN' },
        }

        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(409)
        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('PAYMENT_IN_PROGRESS')

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows).toHaveLength(1)
        expect(rows[0].status).toBe('pending')
      } finally {
        delete process.env.TAP_SANDBOX_SECRET_KEY
        delete process.env.TAP_BASE_CURRENCY
      }
    })

    it('refuses the checkout while the invoice of the provider is still open', async () => {
      // The invoice is pending: the money may still arrive, so nothing is
      // closed on a guess.
      await insertStuckCheckout('PP-STUCK-PENDING', String(INVOICE_ID))
      setStatusPayload({
        InvoiceId: INVOICE_ID,
        InvoiceStatus: 'Pending',
        InvoiceValue: 50,
        CustomerReference: 'PP-STUCK-PENDING',
      })

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(409)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('PAYMENT_IN_PROGRESS')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(1)
      expect(rows[0].status).toBe('pending')
    })

    it('asks the provider once about an order that is retried in a row', async () => {
      // A customer who retries in a loop must not make the provider answer
      // again and again: the answer of a few seconds ago is still the answer.
      await insertStuckCheckout('PP-ASKED-ONCE', String(INVOICE_ID))
      setStatusPayload({})

      const first = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(first.status).toBe(409)
      const asked = statusCallCount
      expect(asked).toBeGreaterThan(0)

      const second = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(second.status).toBe(409)

      expect(statusCallCount).toBe(asked)
    })

    it('answers the customer that the order waits when the connection cannot be read', async () => {
      // The connection of the order is read before the answer of the provider
      // is asked for: a failure there is an unknown answer and never an error
      // of the checkout.
      await insertStuckCheckout('PP-NO-CONNECTION', String(INVOICE_ID))
      const spy = jest
        .spyOn(envConnectionSource, 'getConnection')
        .mockRejectedValue(new Error('the secrets of the connection cannot be read'))

      try {
        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(409)
        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('PAYMENT_IN_PROGRESS')

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows).toHaveLength(1)
        expect(rows[0].status).toBe('pending')
      } finally {
        spy.mockRestore()
      }
    })

    it('settles every payment that arrived, not only the first', async () => {
      // Two orders of the same plan were paid: both payments are settled, so
      // no order waits with the money of the customer taken.
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_stuck_checkout'
      process.env.TAP_BASE_CURRENCY = 'KWD'
      try {
        await insertStuckCheckout('PP-BOTH-PAID', String(INVOICE_ID))
        setPaidStatus('PP-BOTH-PAID', INVOICE_ID)
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'tap',
          ownerScope: 'platform',
          connectionId: 'platform:tap:sandbox',
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-BOTH-PAID-TAP',
          providerRef: 'ch_paid',
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
        })
        tapChargePayload = {
          id: 'ch_paid',
          status: 'CAPTURED',
          amount: 50,
          currency: 'KWD',
          reference: { order: 'PP-BOTH-PAID-TAP' },
        }

        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(409)
        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('PAYMENT_ALREADY_RECEIVED')

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows).toHaveLength(2)
        // One payment applied the plan, the other one is a duplicate: neither
        // order waits with the money taken.
        expect(rows.filter((row) => row.status === 'success')).toHaveLength(1)
        expect(rows.filter((row) => row.status === 'duplicate')).toHaveLength(1)
        expect(rows.filter((row) => row.status === 'pending')).toHaveLength(0)
      } finally {
        delete process.env.TAP_SANDBOX_SECRET_KEY
        delete process.env.TAP_BASE_CURRENCY
      }
    })

    it('refuses the slow retry when the fast one superseded the order and was paid', async () => {
      // Two retries of the same plan run at the same time. The faster one
      // supersedes the stuck order and opens an order of its own, and the
      // customer pays that one. The slower one still holds the answer of the
      // provider about the old order, and it must not open a second order:
      // the money of the customer is already there.
      await insertStuckCheckout('PP-SLOW-RETRY-STUCK', String(INVOICE_ID))
      setFailedStatus('PP-SLOW-RETRY-STUCK')
      setCheckoutInvoice(300099)

      // The slow retry asks the provider and waits for the answer.
      gatedStatusCall = 0
      const slow = checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      await waitForTheGate()

      // The faster retry supersedes the stuck order and opens its own order.
      const fast = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(fast.status).toBe(200)
      const fastBody = (await fast.json()) as { orderRef: string }

      // The customer pays the order of the faster retry.
      const [newRow] = await testDb
        .select()
        .from(schema.gatewayTransactions)
        .where(eq(schema.gatewayTransactions.orderRef, fastBody.orderRef))
      setPaidStatus(fastBody.orderRef, newRow!.providerRef!)
      const webhookRes = await deliverWebhook(
        paymentEvent(fastBody.orderRef, newRow!.providerRef!),
      )
      expect(webhookRes.status).toBe(200)

      // The answer of the provider reaches the slow retry.
      openStatusGate!()
      const slowRes = await slow
      expect(slowRes.status).toBe(409)
      const body = (await slowRes.json()) as { code?: string }
      expect(body.code).toBe('PAYMENT_ALREADY_RECEIVED')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      // The stuck order was closed by the faster retry, and the order of the
      // faster retry was paid.
      expect(rows.find((row) => row.orderRef === 'PP-SLOW-RETRY-STUCK')?.status).toBe(
        'cancelled',
      )
      expect(rows.find((row) => row.orderRef === fastBody.orderRef)?.status).toBe('success')
      // The slow retry opened no order of its own.
      expect(rows).toHaveLength(2)
      expect(rows.filter((row) => row.status === 'pending')).toHaveLength(0)
    })

    it('refuses the slow retry when the fast one superseded the order', async () => {
      // The faster retry superseded the stuck order and opened an order of its
      // own, and the payment of that order failed. The slow retry still holds
      // the answer of the provider about the old order, and the old order is
      // not pending any more: the slow retry must not open a second order.
      await insertStuckCheckout('PP-SLOW-RETRY-STUCK', String(INVOICE_ID))
      setFailedStatus('PP-SLOW-RETRY-STUCK')
      setCheckoutInvoice(300099)

      gatedStatusCall = 0
      const slow = checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      await waitForTheGate()

      const fast = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(fast.status).toBe(200)
      const fastBody = (await fast.json()) as { orderRef: string }

      // The payment of the order of the faster retry failed, so that row is
      // not open any more.
      await testDb
        .update(schema.gatewayTransactions)
        .set({ status: 'failed' })
        .where(eq(schema.gatewayTransactions.orderRef, fastBody.orderRef))

      openStatusGate!()
      const slowRes = await slow
      expect(slowRes.status).toBe(409)
      const body = (await slowRes.json()) as { code?: string }
      expect(body.code).toBe('PAYMENT_IN_PROGRESS')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      // The slow retry opened no order of its own, and it closed nothing.
      expect(rows).toHaveLength(2)
      expect(rows.filter((row) => row.status === 'pending')).toHaveLength(0)
    })

    it('refuses a new checkout while a duplicate payment waits for a person', async () => {
      // The money of the customer was taken twice for this plan: the second
      // payment granted nothing, so a person has to settle it, and the
      // customer may not pay a third time.
      await insertStuckCheckout('PP-DUPLICATE-BLOCKS', String(INVOICE_ID))
      await testDb
        .update(schema.gatewayTransactions)
        .set({ status: 'duplicate' })
        .where(eq(schema.gatewayTransactions.orderRef, 'PP-DUPLICATE-BLOCKS'))

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(409)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('PAYMENT_ALREADY_RECEIVED')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      // No new order was opened.
      expect(rows).toHaveLength(1)
      expect(rows[0].status).toBe('duplicate')
    })
  })

  describe('POST /api/billing/webhook/[provider]', () => {
    it('refuses a forged webhook with 401 and changes nothing', async () => {
      const orderRef = await checkoutAndOrder()

      const res = await deliverWebhook(paymentEvent(orderRef), 'forged-signature')
      expect(res.status).toBe(401)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
      expect(subscription?.currentPeriodEnd).toBeNull()
    })

    it('acknowledges an event that carries no payment of ours with 200 and changes nothing', async () => {
      const orderRef = await checkoutAndOrder()

      const res = await deliverWebhook(balanceEvent())
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')
      expect(rows[0].orderRef).toBe(orderRef)
    })

    it('applies a paid payment: the plan runs for a year and the company is unlocked', async () => {
      const orderRef = await checkoutAndOrder()

      const res = await deliverWebhook(paymentEvent(orderRef))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('active')
      expect(subscription?.isPaid).toBe(true)
      expect(subscription?.subscribedPriceYearly).toBe('50.000')
      expect(subscription?.priceLockedAt).not.toBeNull()
      expect(subscription?.lastPaymentAt).not.toBeNull()
      expect(subscription?.currentPeriodStart).not.toBeNull()
      expect(subscription?.currentPeriodEnd).not.toBeNull()
      expect(subscription?.cancelAtPeriodEnd).toBe(false)

      // The plan runs for twelve months from now.
      const start = subscription!.currentPeriodStart as Date
      const end = subscription!.currentPeriodEnd as Date
      const expectedEnd = new Date(start)
      expectedEnd.setFullYear(expectedEnd.getFullYear() + 1)
      expect(end.getTime()).toBe(expectedEnd.getTime())
      expect(Math.abs(start.getTime() - Date.now())).toBeLessThan(24 * 60 * 60 * 1000)

      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.id, TENANT_ID),
      })
      expect(tenant?.status).toBe('active')
      expect(tenant?.lockedAt).toBeNull()
      expect(tenant?.planExpiresAt?.getTime()).toBe(end.getTime())

      // The card paid the whole amount, so the wallet is not touched.
      const account = await testDb.query.accounts.findFirst({
        where: eq(schema.accounts.id, ACCOUNT_ID),
      })
      expect(account?.walletBalance).toBe('100.000')
      const credits = await testDb.select().from(schema.creditTransactions)
      expect(credits).toHaveLength(0)
    })

    it('is idempotent: the same webhook applied twice changes nothing', async () => {
      const orderRef = await checkoutAndOrder()

      const first = await deliverWebhook(paymentEvent(orderRef))
      expect(first.status).toBe(200)

      const afterFirst = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })

      const second = await deliverWebhook(paymentEvent(orderRef))
      expect(second.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')

      const afterSecond = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(afterSecond?.currentPeriodEnd?.getTime()).toBe(
        afterFirst?.currentPeriodEnd?.getTime(),
      )
    })

    it('keeps a pending invoice pending when one of its attempts failed', async () => {
      const orderRef = await checkoutAndOrder()

      // The customer mistyped the OTP: the attempt failed, the invoice is still open.
      setStatusPayload({
        InvoiceId: INVOICE_ID,
        InvoiceStatus: 'Pending',
        InvoiceValue: 50,
        InvoiceDisplayValue: '50.000 KD',
        CustomerReference: orderRef,
        InvoiceTransactions: [
          { TransactionStatus: 'Failed', PaidCurrency: 'KD', Currency: 'KD' },
        ],
      })

      const res = await deliverWebhook(paymentEvent(orderRef))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
    })

    it('pays a payment that was marked failed when the provider confirms it', async () => {
      const orderRef = await checkoutAndOrder()

      // The invoice was cancelled at first.
      setStatusPayload({
        InvoiceId: INVOICE_ID,
        InvoiceStatus: 'Canceled',
        InvoiceValue: 50,
        InvoiceDisplayValue: '50.000 KD',
        CustomerReference: orderRef,
        InvoiceTransactions: [],
      })
      await deliverWebhook(paymentEvent(orderRef))

      const afterFailure = await testDb.select().from(schema.gatewayTransactions)
      expect(afterFailure[0].status).toBe('failed')

      // The customer pays the same invoice again and the provider confirms it.
      setPaidStatus(orderRef)
      const res = await deliverWebhook(paymentEvent(orderRef))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('active')
      expect(subscription?.currentPeriodEnd).not.toBeNull()
    })

    it('fails a payment whose amount is not the amount of the order, and activates nothing', async () => {
      const orderRef = await checkoutAndOrder()
      setPaidStatus(orderRef, INVOICE_ID, 49.999)

      const res = await deliverWebhook(paymentEvent(orderRef))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('failed')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
      expect(subscription?.currentPeriodEnd).toBeNull()
      expect(subscription?.isPaid).toBe(false)

      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.id, TENANT_ID),
      })
      expect(tenant?.status).toBe('locked')
    })

    it('pays an invoice whose display value carries the currency', async () => {
      // The documented answer: "0.510 KD" is the display text, 0.51 is the invoice.
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'myfatoorah',
        ownerScope: 'platform',
        connectionId: PLATFORM_CONNECTION_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef: 'PP-SMALL',
        providerRef: String(INVOICE_ID),
        amount: '0.510',
        currency: 'KWD',
        periodMonths: 12,
        status: 'pending',
      })

      setStatusPayload({
        InvoiceId: INVOICE_ID,
        InvoiceStatus: 'Paid',
        InvoiceValue: 0.51,
        InvoiceDisplayValue: '0.510 KD',
        CustomerReference: 'PP-SMALL',
        InvoiceTransactions: [
          { TransactionStatus: 'Succss', PaidCurrency: 'KD', Currency: 'KD' },
        ],
      })

      const res = await deliverWebhook(paymentEvent('PP-SMALL'))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('active')
    })

    it('renews from the end of the paid period instead of overwriting it', async () => {
      await testDb
        .update(schema.subscriptions)
        .set({
          status: 'active',
          currentPeriodStart: new Date(Date.now() - 185 * 86_400_000),
          currentPeriodEnd: new Date(Date.now() + 180 * 86_400_000),
        })
        .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))

      const before = await rawPeriodEnd()

      const orderRef = await checkoutAndOrder()
      const res = await deliverWebhook(paymentEvent(orderRef))
      expect(res.status).toBe(200)

      const after = await rawPeriodEnd()
      expect(after).not.toBeNull()

      // The six paid months are not lost: a year is added to the end of the paid
      // period, and not to today (which would be half a year short of it).
      const days =
        (wallClockAsInstant(after!) - wallClockAsInstant(before!)) / 86_400_000
      // Twelve calendar months: 365 days, or 366 when the year crosses 29 February.
      expect(days).toBeGreaterThanOrEqual(365)
      expect(days).toBeLessThanOrEqual(366)
    })

    it('records one of two racing checkouts as a duplicate, whichever arrives first', async () => {
      const older = new Date(Date.now() - 60 * 60 * 1000)

      await testDb.insert(schema.gatewayTransactions).values([
        {
          provider: 'myfatoorah',
          ownerScope: 'platform',
          connectionId: PLATFORM_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-RACE-OLDER',
          providerRef: 'inv-older',
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
          createdAt: older,
        },
        {
          provider: 'myfatoorah',
          ownerScope: 'platform',
          connectionId: PLATFORM_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-RACE-NEWER',
          providerRef: 'inv-newer',
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
          createdAt: new Date(),
        },
      ])

      // The newer checkout is confirmed first.
      setPaidStatus('PP-RACE-NEWER', 'inv-newer')
      await deliverWebhook(paymentEvent('PP-RACE-NEWER', 'inv-newer'))

      // The older one arrives afterwards: it is the duplicate.
      setPaidStatus('PP-RACE-OLDER', 'inv-older')
      await deliverWebhook(paymentEvent('PP-RACE-OLDER', 'inv-older'))

      const rows = await testDb.select().from(schema.gatewayTransactions)
      const olderRow = rows.find((row) => row.orderRef === 'PP-RACE-OLDER')
      const newerRow = rows.find((row) => row.orderRef === 'PP-RACE-NEWER')
      expect(olderRow?.status).toBe('duplicate')
      expect(newerRow?.status).toBe('success')

      // The plan is granted once.
      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      const end = subscription!.currentPeriodEnd as Date
      const expected = new Date(subscription!.currentPeriodStart as Date)
      expected.setFullYear(expected.getFullYear() + 1)
      expect(end.getTime()).toBe(expected.getTime())

      const account = await testDb.query.accounts.findFirst({
        where: eq(schema.accounts.id, ACCOUNT_ID),
      })
      expect(account?.walletBalance).toBe('100.000')
    })

    it('records one of two racing checkouts as a duplicate when the older one arrives first', async () => {
      await testDb.insert(schema.gatewayTransactions).values([
        {
          provider: 'myfatoorah',
          ownerScope: 'platform',
          connectionId: PLATFORM_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-RACE-OLDER',
          providerRef: 'inv-older',
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
          createdAt: new Date(Date.now() - 60 * 60 * 1000),
        },
        {
          provider: 'myfatoorah',
          ownerScope: 'platform',
          connectionId: PLATFORM_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-RACE-NEWER',
          providerRef: 'inv-newer',
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
          createdAt: new Date(),
        },
      ])

      setPaidStatus('PP-RACE-OLDER', 'inv-older')
      await deliverWebhook(paymentEvent('PP-RACE-OLDER', 'inv-older'))

      setPaidStatus('PP-RACE-NEWER', 'inv-newer')
      await deliverWebhook(paymentEvent('PP-RACE-NEWER', 'inv-newer'))

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows.find((row) => row.orderRef === 'PP-RACE-OLDER')?.status).toBe('success')
      expect(rows.find((row) => row.orderRef === 'PP-RACE-NEWER')?.status).toBe('duplicate')
    })

    it('does not let a tenant row make a platform payment a duplicate', async () => {
      // A row of a tenant may not point at the subscription of the platform: the
      // check of the shape of the row refuses it, so it can never decide what
      // the platform does with its own money.
      const failure = await testDb
        .insert(schema.gatewayTransactions)
        .values({
          provider: 'myfatoorah',
          ownerScope: 'tenant',
          tenantId: TENANT_ID,
          connectionId: TENANT_CONNECTION_ID,
          saleId: TENANT_SALE_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-TENANT-ROW',
          providerRef: 'inv-tenant',
          amount: '50.000',
          currency: 'KWD',
          status: 'success',
          createdAt: new Date(),
        })
        .catch((error: unknown) => error)
      expect(errorText(failure)).toMatch(/gateway_transactions_scope_shape_check/)

      const orderRef = await checkoutAndOrder()
      const res = await deliverWebhook(paymentEvent(orderRef))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      const applied = rows.find((row) => row.orderRef === orderRef)
      expect(applied?.status).toBe('success')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('active')
    })

    it('verifies a tenant payment with the secret of its own tenant', async () => {
      const tenantConnection: GatewayConnection = {
        id: TENANT_CONNECTION_ID,
        ownerScope: 'tenant',
        tenantId: TENANT_ID,
        provider: 'myfatoorah',
        mode: 'sandbox',
        baseCurrency: 'KWD',
        credentials: { apiKey: API_KEY, webhookSecret: TENANT_WEBHOOK_SECRET },
      }
      const platformConnection: GatewayConnection = {
        id: PLATFORM_CONNECTION_ID,
        ownerScope: 'platform',
        tenantId: null,
        provider: 'myfatoorah',
        mode: 'sandbox',
        baseCurrency: 'KWD',
        credentials: { apiKey: API_KEY, webhookSecret: WEBHOOK_SECRET },
      }
      const source: ConnectionSource = {
        async getConnection(connectionId) {
          if (connectionId === TENANT_CONNECTION_ID) return tenantConnection
          if (connectionId === platformConnection.id) return platformConnection
          return null
        },
        async getPlatformConnection() {
          return platformConnection
        },
      }

      // A row of a company names its own sale and nothing else.
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        tenantId: TENANT_ID,
        connectionId: TENANT_CONNECTION_ID,
        saleId: TENANT_SALE_ID,
        orderRef: 'PP-TENANT-ORDER',
        providerRef: 'inv-tenant',
        amount: '50.000',
        currency: 'KWD',
        status: 'pending',
      })

      setPaidStatus('PP-TENANT-ORDER', 'inv-tenant')
      const payload = paymentEvent('PP-TENANT-ORDER', 'inv-tenant')

      // The platform secret cannot verify a tenant payment.
      const forged = await handleGatewayWebhook(source, JSON.stringify(payload), {
        get: (name: string) =>
          name === 'MyFatoorah-Signature'
            ? signEvent(payload, PAYMENT_EVENT_FIELDS, WEBHOOK_SECRET)
            : null,
      }, { provider: 'myfatoorah', ownerScope: 'tenant' })
      expect(forged.kind).toBe('invalid_signature')

      // The tenant secret does.
      const verified = await handleGatewayWebhook(source, JSON.stringify(payload), {
        get: (name: string) =>
          name === 'MyFatoorah-Signature'
            ? signEvent(payload, PAYMENT_EVENT_FIELDS, TENANT_WEBHOOK_SECRET)
            : null,
      }, { provider: 'myfatoorah', ownerScope: 'tenant' })
      expect(verified.kind).toBe('applied')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows.find((row) => row.orderRef === 'PP-TENANT-ORDER')?.status).toBe('success')
    })

    it('does not touch a tenant row from the platform route', async () => {
      // A row of a company names its own sale and nothing else.
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        tenantId: TENANT_ID,
        connectionId: TENANT_CONNECTION_ID,
        saleId: TENANT_SALE_ID,
        orderRef: 'PP-TENANT-ORDER',
        providerRef: 'inv-tenant',
        amount: '50.000',
        currency: 'KWD',
        status: 'pending',
      })

      setPaidStatus('PP-TENANT-ORDER', 'inv-tenant')
      const res = await deliverWebhook(paymentEvent('PP-TENANT-ORDER', 'inv-tenant'))
      expect(res.status).toBe(401)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')
    })

    it('flags a dispute on a duplicate payment without changing its duplicate status', async () => {
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'myfatoorah',
        ownerScope: 'platform',
        connectionId: PLATFORM_CONNECTION_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef: 'PP-OTHER-PAID',
        providerRef: 'inv-other',
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'success',
        createdAt: new Date(),
      })

      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'myfatoorah',
        ownerScope: 'platform',
        connectionId: PLATFORM_CONNECTION_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef: 'PP-DUPLICATE',
        providerRef: 'inv-duplicate',
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'pending',
      })

      setPaidStatus('PP-DUPLICATE', 'inv-duplicate')
      await deliverWebhook(paymentEvent('PP-DUPLICATE', 'inv-duplicate'))

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows.find((row) => row.orderRef === 'PP-DUPLICATE')?.status).toBe('duplicate')

      const res = await deliverWebhook(disputeEvent('PP-DUPLICATE', 'inv-duplicate', 'LOST'))
      expect(res.status).toBe(200)

      const afterDispute = await testDb.select().from(schema.gatewayTransactions)
      const disputedRow = afterDispute.find((row) => row.orderRef === 'PP-DUPLICATE')
      expect(disputedRow?.status).toBe('duplicate')
      expect(disputedRow?.reviewRequired).toBe(true)
      expect(disputedRow?.reviewReason).toBe('dispute')
      expect(disputedRow?.reviewFlaggedAt).not.toBeNull()
    })

    it('sets a payment that cannot be applied to needs_review', async () => {
      await testDb.insert(schema.pendingCompanies).values({
        id: PENDING_COMPANY_ID,
        accountId: ACCOUNT_ID,
        name: 'Expired Card Company',
        slug: 'expired-card-company',
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
        billingCycle: 'yearly',
        status: 'pending_payment',
        expiresAt: new Date(Date.now() - 86_400_000),
      })

      const res = await checkoutPost(
        buildCheckoutRequest({ pendingCompanyId: PENDING_COMPANY_ID }),
      )
      expect(res.status).toBe(200)
      const body = (await res.json()) as { orderRef: string }
      const [row] = await testDb.select().from(schema.gatewayTransactions)
      setPaidStatus(body.orderRef, row.providerRef!)

      const webhookRes = await deliverWebhook(paymentEvent(body.orderRef, row.providerRef!))
      expect(webhookRes.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('needs_review')

      // The company was not created, and the money waits for a human.
      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.slug, 'expired-card-company'),
      })
      expect(tenant).toBeUndefined()
    })

    it('sends a payment that arrives after the company was deleted to a review', async () => {
      // The company was deleted while the customer was on the page of the provider:
      // the checkout was closed and its row cancelled.
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'myfatoorah',
        ownerScope: 'platform',
        connectionId: PLATFORM_CONNECTION_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: null,
        orderRef: 'PP-DELETED-COMPANY',
        providerRef: String(INVOICE_ID),
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'cancelled',
      })

      setPaidStatus('PP-DELETED-COMPANY', INVOICE_ID)
      const res = await deliverWebhook(paymentEvent('PP-DELETED-COMPANY', INVOICE_ID))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('needs_review')
    })

    it('activates a pending company when its payment arrives', async () => {
      await testDb.insert(schema.pendingCompanies).values({
        id: PENDING_COMPANY_ID,
        accountId: ACCOUNT_ID,
        name: 'Pending Card Company',
        slug: 'pending-card-company',
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
        billingCycle: 'yearly',
        status: 'pending_payment',
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
      })

      const res = await checkoutPost(
        buildCheckoutRequest({ pendingCompanyId: PENDING_COMPANY_ID }),
      )
      expect(res.status).toBe(200)
      const body = (await res.json()) as { orderRef: string }

      const [row] = await testDb.select().from(schema.gatewayTransactions)
      setPaidStatus(body.orderRef, row.providerRef!)

      const webhookRes = await deliverWebhook(paymentEvent(body.orderRef, row.providerRef!))
      expect(webhookRes.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')

      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.slug, 'pending-card-company'),
      })
      expect(tenant).toBeDefined()

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.tenantId, tenant!.id),
      })
      expect(subscription?.status).toBe('active')
      expect(subscription?.isPaid).toBe(true)
      expect(subscription?.subscribedPriceYearly).toBe('50.000')
    })

    it('keeps the audit trail of every event of the transaction', async () => {
      const orderRef = await checkoutAndOrder()
      await deliverWebhook(paymentEvent(orderRef))

      const rows = await testDb.select().from(schema.gatewayTransactions)
      const events = rows[0].events as Array<Record<string, unknown>>
      expect(Array.isArray(events)).toBe(true)
      expect(events.length).toBeGreaterThanOrEqual(1)
      expect(events[events.length - 1].eventCode).toBe('PAYMENT_STATUS_CHANGED')
      expect(events[events.length - 1].outcome).toBe('success')
      expect(rows[0].lastEvent).not.toBeNull()
    })
  })

  describe('GET /api/billing/return', () => {
    it('applies the payment when the webhook is late', async () => {
      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(200)
      const body = (await res.json()) as { orderRef: string }
      const [row] = await testDb.select().from(schema.gatewayTransactions)
      setPaidStatus(body.orderRef, row.providerRef!)

      const returnRes = await returnGet(
        new NextRequest('http://localhost/api/billing/return?orderRef=' + body.orderRef),
      )
      expect(returnRes.status).toBe(307)

      const location = returnRes.headers.get('location') ?? ''
      expect(location).toContain('payment=success')
      expect(location).toContain('orderRef=' + body.orderRef)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('active')
      expect(subscription?.isPaid).toBe(true)
      expect(subscription?.currentPeriodEnd).not.toBeNull()
    })

    it('shows nothing to another account', async () => {
      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      const body = (await res.json()) as { orderRef: string }

      ;(auth as jest.Mock).mockResolvedValue({ user: { accountId: 'other-account' } })
      const returnRes = await returnGet(
        new NextRequest('http://localhost/api/billing/return?orderRef=' + body.orderRef),
      )
      expect(returnRes.status).toBe(307)
      expect(returnRes.headers.get('location')).toContain('transaction_not_found')
    })

    it('sessionless return never calls the provider, never changes any row, and redirects to neutral billing', async () => {
      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      const body = (await res.json()) as { orderRef: string }
      const [row] = await testDb.select().from(schema.gatewayTransactions)
      setPaidStatus(body.orderRef, row.providerRef!)

      // The session expired while the customer was on the page of the provider.
      ;(auth as jest.Mock).mockResolvedValue(null)
      const beforeCalls = statusCallCount
      const returnRes = await returnGet(
        new NextRequest('http://localhost/api/billing/return?orderRef=' + body.orderRef + '&paymentId=PM-1'),
      )
      expect(returnRes.status).toBe(307)

      const location = returnRes.headers.get('location') ?? ''
      expect(location).toContain('/account/billing')
      expect(location).toContain('payment=processing')
      expect(location).not.toContain('payment=success')
      expect(location).not.toContain('payment=failed')
      expect(location).not.toContain('/account/subscription/')

      // Never calls the provider and never changes any row.
      expect(statusCallCount).toBe(beforeCalls)
      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')
      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
    })

    it('ends with a single apply when the return and the webhook race', async () => {
      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(200)
      const body = (await res.json()) as { orderRef: string }
      const [row] = await testDb.select().from(schema.gatewayTransactions)
      setPaidStatus(body.orderRef, row.providerRef!)

      await Promise.all([
        returnGet(
          new NextRequest('http://localhost/api/billing/return?orderRef=' + body.orderRef),
        ),
        deliverWebhook(paymentEvent(body.orderRef, row.providerRef!)),
      ])

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      // The year is granted once, not twice.
      const start = subscription!.currentPeriodStart as Date
      const end = subscription!.currentPeriodEnd as Date
      const expected = new Date(start)
      expected.setFullYear(expected.getFullYear() + 1)
      expect(end.getTime()).toBe(expected.getTime())
    })
  })

  describe('the second review round', () => {
    describe('a payment that waits for a review', () => {
      it('never leaves the review on its own', async () => {
        // The company was deleted while the customer was on the page of the
        // provider: the checkout was closed and its row cancelled.
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'myfatoorah',
          ownerScope: 'platform',
          connectionId: PLATFORM_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-DELETED-COMPANY-RETURN',
          providerRef: String(INVOICE_ID),
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'cancelled',
        })

        setPaidStatus('PP-DELETED-COMPANY-RETURN', INVOICE_ID)

        const first = await deliverWebhook(
          paymentEvent('PP-DELETED-COMPANY-RETURN', INVOICE_ID),
        )
        expect(first.status).toBe(200)

        const afterWebhook = await testDb.select().from(schema.gatewayTransactions)
        expect(afterWebhook[0].status).toBe('needs_review')

        // The customer comes back from the page of the provider. The money was
        // taken, so the payment stays in the review: only a person may move it.
        const returnRes = await returnGet(
          new NextRequest(
            'http://localhost/api/billing/return?orderRef=PP-DELETED-COMPANY-RETURN',
          ),
        )
        expect(returnRes.status).toBe(307)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('needs_review')

        // Nothing was applied: the plan was not granted behind the review.
        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
        expect(subscription?.currentPeriodEnd).toBeNull()
        expect(subscription?.isPaid).toBe(false)
      })
    })

    describe('the answer of the webhook', () => {
      it('answers an unknown reference and a forged signature the same way', async () => {
        const orderRef = await checkoutAndOrder()

        const unknown = await deliverWebhook(paymentEvent('PP-NOT-OURS', '987654321'))
        const forged = await deliverWebhook(paymentEvent(orderRef), 'forged-signature')

        expect(unknown.status).toBe(401)
        expect(forged.status).toBe(401)
        // The two answers are the same, so the answer never tells whether the
        // invoice exists at all.
        expect(await unknown.json()).toEqual(await forged.json())
      })
    })

    describe('the return of the customer', () => {
      it('never asks the provider about a payment that is already settled', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        const before = statusCallCount
        const returnRes = await returnGet(
          new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
        )
        expect(returnRes.status).toBe(307)

        expect(statusCallCount).toBe(before)
      })
    })

    describe('the audit trail', () => {
      it('keeps the signed event of a success when a pending answer lands after it', async () => {
        const orderRef = await checkoutAndOrder()

        // The return of the customer reads the payment as pending and waits for
        // the provider, while the webhook confirms the payment in the meantime.
        setStatusPayload({
          InvoiceId: INVOICE_ID,
          InvoiceStatus: 'Pending',
          InvoiceValue: 50,
          InvoiceDisplayValue: '50.000 KD',
          CustomerReference: orderRef,
          InvoiceTransactions: [],
        })
        gatedStatusCall = statusCallCount
        const returnPromise = returnGet(
          new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
        )
        for (let attempt = 0; attempt < 100 && !openStatusGate; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        expect(openStatusGate).not.toBeNull()

        // The webhook confirms the payment.
        setPaidStatus(orderRef, INVOICE_ID)
        await deliverWebhook(paymentEvent(orderRef))

        // The answer of the return lands now, with the copy of the row it read
        // before the webhook wrote its event.
        openStatusGate?.()
        await returnPromise

        const rows = await testDb.select().from(schema.gatewayTransactions)
        const applied = rows.find((row) => row.orderRef === orderRef)
        expect(applied?.status).toBe('success')

        const events = applied?.events as Array<Record<string, unknown>>
        expect(
          events.some(
            (entry) =>
              entry.eventCode === 'PAYMENT_STATUS_CHANGED' && entry.outcome === 'success',
          ),
        ).toBe(true)
      })
    })

    describe('the currency of the invoice', () => {
      it('pays a payment whose invoice names no currency, because the account is in ours', async () => {
        const orderRef = await checkoutAndOrder()

        // The invoice carries no currency of its own: the currency of the
        // transaction is the currency of the attempt, not of the invoice. The
        // amount of the invoice is in the base currency of the account, and
        // that is the currency of the plan.
        setStatusPayload({
          InvoiceId: INVOICE_ID,
          InvoiceStatus: 'Paid',
          InvoiceValue: 50,
          CustomerReference: orderRef,
          InvoiceTransactions: [
            { TransactionStatus: 'Succss', PaidCurrency: 'KD', Currency: 'KD' },
          ],
        })

        const res = await deliverWebhook(paymentEvent(orderRef))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('success')
      })

      it('refuses a checkout whose invoice comes back in another currency', async () => {
        checkoutPayload = {
          IsSuccess: true,
          Data: {
            InvoiceId: INVOICE_ID,
            InvoiceURL: 'https://pay.example/inv-123',
            Currency: 'USD',
          },
        }

        const res = await checkoutPost(
          buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }),
        )
        expect(res.status).toBe(502)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows).toHaveLength(1)
        expect(rows[0].status).toBe('failed')
      })
    })

    describe('the order reference', () => {
      it('fails a payment whose order reference belongs to another order', async () => {
        const orderRef = await checkoutAndOrder()

        // The provider answers about another order.
        setPaidStatus('PP-ANOTHER-ORDER', INVOICE_ID)

        const res = await deliverWebhook(paymentEvent(orderRef))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('failed')

        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
      })
    })

    describe('the provider reference', () => {
      it('marks the order failed and answers 502 when the reference cannot be saved', async () => {
        // Another payment of the same connection already carries this invoice
        // number, so the reference cannot be written twice.
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'myfatoorah',
          ownerScope: 'platform',
          connectionId: PLATFORM_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: null,
          orderRef: 'PP-OTHER-INVOICE',
          providerRef: String(INVOICE_ID),
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'success',
        })

        const res = await checkoutPost(
          buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }),
        )
        expect(res.status).toBe(502)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        const failed = rows.find((row) => row.status === 'failed')
        expect(failed).toBeDefined()
        // The invoice id is kept in the trail, so the money can be settled.
        expect(JSON.stringify(failed?.events)).toContain(String(INVOICE_ID))
      })

      it('finds the payment by the order reference alone', async () => {
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'myfatoorah',
          ownerScope: 'platform',
          connectionId: PLATFORM_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-WITHOUT-REFERENCE',
          providerRef: null,
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
        })

        setPaidStatus('PP-WITHOUT-REFERENCE', INVOICE_ID)

        const returnRes = await returnGet(
          new NextRequest(
            'http://localhost/api/billing/return?orderRef=PP-WITHOUT-REFERENCE',
          ),
        )
        expect(returnRes.status).toBe(307)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows.find((row) => row.orderRef === 'PP-WITHOUT-REFERENCE')?.status).toBe(
          'success',
        )
      })
    })

    describe('a card payment and a bank deposit of the same plan', () => {
      it('makes the card payment a duplicate when the deposit was approved first', async () => {
        await testDb.insert(schema.paymentDeposits).values({
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          depositDate: '2026-12-01',
          status: 'approved',
        })

        const orderRef = await checkoutAndOrder()
        const res = await deliverWebhook(paymentEvent(orderRef))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows.find((row) => row.orderRef === orderRef)?.status).toBe('duplicate')

        // The plan is granted once, by the deposit.
        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
        expect(subscription?.currentPeriodEnd).toBeNull()
      })

      it('refuses the approval of a deposit when the card payment already succeeded', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        const crossing = await findCompetingGatewayPayment(testDb, {
          subscriptionId: SUBSCRIPTION_ID,
          pendingCompanyId: null,
        })
        expect(crossing?.orderRef).toBe(orderRef)
      })
    })


  describe('the third review round', () => {
    /** The row of a payment that was started by hand. */
    async function insertOrder(
      orderRef: string,
      overrides: Partial<typeof schema.gatewayTransactions.$inferInsert> = {},
    ) {
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'myfatoorah',
        ownerScope: 'platform',
        connectionId: PLATFORM_CONNECTION_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef,
        providerRef: String(INVOICE_ID),
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'pending',
        ...overrides,
      })
    }

    describe('the currency of the account of the provider', () => {
      it('fails a payment whose invoice names another currency', async () => {
        const orderRef = await checkoutAndOrder()

        // The provider names a currency of its own for the invoice, and it is
        // not the currency of the plan.
        setStatusPayload({
          InvoiceId: INVOICE_ID,
          InvoiceStatus: 'Paid',
          InvoiceValue: 50,
          Currency: 'USD',
          CustomerReference: orderRef,
          InvoiceTransactions: [],
        })

        const res = await deliverWebhook(paymentEvent(orderRef))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('failed')

        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
        expect(subscription?.currentPeriodEnd).toBeNull()
      })

      it('refuses a checkout when the account is not in the currency of the plan', async () => {
        const previous = process.env.MYFATOORAH_BASE_CURRENCY
        process.env.MYFATOORAH_BASE_CURRENCY = 'BHD'
        try {
          const res = await checkoutPost(
            buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }),
          )
          expect(res.status).toBe(503)
          const body = (await res.json()) as { code?: string }
          expect(body.code).toBe('CARD_PAYMENT_UNAVAILABLE')
        } finally {
          if (previous === undefined) delete process.env.MYFATOORAH_BASE_CURRENCY
          else process.env.MYFATOORAH_BASE_CURRENCY = previous
        }

        // No invoice was made at all.
        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows).toHaveLength(0)
      })
    })

    describe('a payment of a company that was deleted', () => {
      it('asks the provider again and sends the payment to a review', async () => {
        await insertOrder('PP-DELETED-COMPANY-RETURN-2', {
          subscriptionId: null,
          status: 'cancelled',
        })

        setPaidStatus('PP-DELETED-COMPANY-RETURN-2', INVOICE_ID)

        const before = statusCallCount
        const returnRes = await returnGet(
          new NextRequest(
            'http://localhost/api/billing/return?orderRef=PP-DELETED-COMPANY-RETURN-2',
          ),
        )
        expect(returnRes.status).toBe(307)
        // The provider was asked: a cancelled row may still be paid.
        expect(statusCallCount).toBe(before + 1)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('needs_review')

        // Nothing was applied: the plan of a company that is gone is not granted.
        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
        expect(subscription?.currentPeriodEnd).toBeNull()
      })
    })

    describe('the throttle of the return', () => {
      it('activates the payment when a paid return arrives after the window of the owner', async () => {
        const orderRef = await checkoutAndOrder()

        setStatusPayload({
          InvoiceId: INVOICE_ID,
          InvoiceStatus: 'Pending',
          InvoiceValue: 50,
          InvoiceDisplayValue: '50.000 KD',
          CustomerReference: orderRef,
          InvoiceTransactions: [],
        })

        const first = await returnGet(
          new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
        )
        expect(first.status).toBe(307)

        let rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('pending')

        // The customer paid and came back. The owner of the order is not held
        // by the window of a visitor, but the check of the owner is reserved
        // as well: the reservation of the first visit holds for five seconds.
        await testDb
          .update(schema.gatewayTransactions)
          .set({ lastCheckedAt: new Date(Date.now() - 6000) })
          .where(eq(schema.gatewayTransactions.orderRef, orderRef))

        setPaidStatus(orderRef, INVOICE_ID)
        const second = await returnGet(
          new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
        )
        expect(second.status).toBe(307)

        rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('success')

        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('active')
        expect(subscription?.currentPeriodEnd).not.toBeNull()
      })
    })

    describe('the audit trail', () => {
      it('keeps the newest events when there are more than fifty of them', async () => {
        const orderRef = 'PP-MANY-EVENTS'
        const pending = Array.from({ length: 60 }, (_, index) => ({
          at: new Date().toISOString(),
          eventCode: null,
          outcome: 'pending',
          index,
        }))
        await insertOrder(orderRef, { events: pending })

        setPaidStatus(orderRef, INVOICE_ID)
        await deliverWebhook(paymentEvent(orderRef, INVOICE_ID))

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('success')

        const events = rows[0].events as Array<Record<string, unknown>>
        expect(events.length).toBe(50)
        // The confirmation is the newest event, and the oldest ones fell off.
        expect(events[events.length - 1].outcome).toBe('success')
        expect(events.some((entry) => entry.index === 0)).toBe(false)
      })
    })

    describe('the answer of the return', () => {
      it('answers a visitor without a session the same way for an unknown order', async () => {
        const res = await checkoutPost(
          buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }),
        )
        const body = (await res.json()) as { orderRef: string }

        ;(auth as jest.Mock).mockResolvedValue(null)

        const known = await returnGet(
          new NextRequest(
            'http://localhost/api/billing/return?orderRef=' + body.orderRef,
          ),
        )
        const unknown = await returnGet(
          new NextRequest(
            'http://localhost/api/billing/return?orderRef=PP-NOT-OURS',
          ),
        )

        expect(known.status).toBe(307)
        expect(unknown.status).toBe(307)
        // The two answers are the same: the answer never tells whether the
        // order exists at all.
        expect(known.headers.get('location')).toBe(unknown.headers.get('location'))
        expect(unknown.headers.get('location')).toContain('/account/billing')
        expect(unknown.headers.get('location')).toContain('payment=processing')
      })
    })

    describe('the scope of the platform route', () => {
      it('does not touch a row of another connection', async () => {
        await insertOrder('PP-OTHER-CONNECTION', {
          connectionId: TENANT_CONNECTION_ID,
          providerRef: 'inv-other-connection',
        })

        setPaidStatus('PP-OTHER-CONNECTION', 'inv-other-connection')
        const res = await deliverWebhook(
          paymentEvent('PP-OTHER-CONNECTION', 'inv-other-connection'),
        )
        expect(res.status).toBe(401)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('pending')
      })
    })

    describe('a card payment and a bank deposit of the same plan', () => {
      it('makes the card payment a duplicate when the deposit was approved a minute ago', async () => {
        // The deposit was sent two days ago and approved a minute ago: the
        // window counts from the approval, not from the day it was sent.
        await testDb.insert(schema.paymentDeposits).values({
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          depositDate: '2026-12-01',
          status: 'approved',
          createdAt: new Date(Date.now() - 2 * 86_400_000),
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })

        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows.find((row) => row.orderRef === orderRef)?.status).toBe('duplicate')
      })
    })
  })

    describe('the language of the payment page', () => {
      it('follows the locale of the app', async () => {
        const res = await checkoutPost(
          buildCheckoutRequest(
            { subscriptionId: SUBSCRIPTION_ID },
            { cookie: 'pp_locale=ar' },
          ),
        )
        expect(res.status).toBe(200)
        expect(recordedCheckoutBody.Language).toBe('AR')
      })

      it('prefers the locale of the app over the language of the browser', async () => {
        const res = await checkoutPost(
          buildCheckoutRequest(
            { subscriptionId: SUBSCRIPTION_ID },
            { 'accept-language': 'ar-KW,ar;q=0.9', cookie: 'pp_locale=en' },
          ),
        )
        expect(res.status).toBe(200)
        expect(recordedCheckoutBody.Language).toBe('EN')
      })
    })

    describe('the fourth review round', () => {
      /** The row of a payment that was started by hand. */
      async function insertOrder(
        orderRef: string,
        overrides: Partial<typeof schema.gatewayTransactions.$inferInsert> = {},
      ) {
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'myfatoorah',
          ownerScope: 'platform',
          connectionId: PLATFORM_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef,
          providerRef: String(INVOICE_ID),
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
          ...overrides,
        })
      }

      /** The same day of the month, months later. The day is clamped in a shorter month. */
      function addMonths(base: Date, months: number): Date {
        const result = new Date(base.getTime())
        const day = result.getDate()
        result.setMonth(result.getMonth() + months)
        if (result.getDate() < day) result.setDate(0)
        return result
      }

      /** The answer of the provider for an invoice that is still open. */
      function setPendingStatus(orderRef: string, invoiceId: string | number = INVOICE_ID) {
        setStatusPayload({
          InvoiceId: invoiceId,
          InvoiceStatus: 'Pending',
          InvoiceValue: 50,
          InvoiceDisplayValue: '50.000 KD',
          CustomerReference: orderRef,
          InvoiceTransactions: [],
        })
      }

      describe('the throttle of the return', () => {
        it('asks the provider once when two owner returns arrive together', async () => {
          const orderRef = await checkoutAndOrder()
          setPendingStatus(orderRef)

          const before = statusCallCount
          await Promise.all([
            returnGet(
              new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
            ),
            returnGet(
              new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
            ),
          ])

          // The check is reserved atomically before the provider is asked, so
          // the second visit loses the reservation and asks nothing.
          expect(statusCallCount).toBe(before + 1)
        })

        it('asks the owner of the order at most once every five seconds', async () => {
          const orderRef = await checkoutAndOrder()
          setPendingStatus(orderRef)

          const before = statusCallCount
          await returnGet(
            new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
          )
          const afterFirst = statusCallCount
          expect(afterFirst).toBe(before + 1)

          // The owner is not held by the window of a visitor, but the check of
          // the owner is reserved as well.
          await returnGet(
            new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
          )
          expect(statusCallCount).toBe(afterFirst)

          // Five seconds later the owner may ask again.
          await testDb
            .update(schema.gatewayTransactions)
            .set({ lastCheckedAt: new Date(Date.now() - 6000) })
            .where(eq(schema.gatewayTransactions.orderRef, orderRef))

          await returnGet(
            new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
          )
          expect(statusCallCount).toBe(afterFirst + 1)
        })
      })

      describe('the window of a duplicate payment', () => {
        it('is not a duplicate when the money of the two payments is two days apart', async () => {
          // The first invoice was made on Monday and paid on Thursday. The
          // renewal was made an hour after that payment and paid on Saturday:
          // the two payments are two days apart, so the second one is a
          // renewal and not the same payment taken twice.
          const monday = new Date(2026, 8, 14, 12, 0, 0)
          const thursday = new Date(2026, 8, 17, 12, 0, 0)
          const saturday = new Date(2026, 8, 19, 12, 0, 0)

          await insertOrder('PP-EARLIER-PAYMENT', {
            providerRef: 'inv-earlier',
            status: 'success',
            createdAt: monday,
            succeededAt: thursday,
          })

          // The plan was granted by the first payment.
          await testDb
            .update(schema.subscriptions)
            .set({
              status: 'active',
              currentPeriodStart: thursday,
              currentPeriodEnd: addMonths(thursday, 12),
            })
            .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))

          await insertOrder('PP-LATER-PAYMENT', {
            providerRef: 'inv-later',
            status: 'pending',
            createdAt: new Date(thursday.getTime() + 60 * 60 * 1000),
          })

          // The provider confirms the payment of the renewal on the Saturday.
          setPaidStatus('PP-LATER-PAYMENT', 'inv-later', 50, saturday)
          const res = await deliverWebhook(paymentEvent('PP-LATER-PAYMENT', 'inv-later'))
          expect(res.status).toBe(200)

          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows.find((row) => row.orderRef === 'PP-LATER-PAYMENT')?.status).toBe(
            'success',
          )

          // The subscription runs for two years now: the second payment
          // extended it instead of being swallowed as a duplicate.
          const subscription = await testDb.query.subscriptions.findFirst({
            where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
          })
          const start = subscription!.currentPeriodStart as Date
          const end = subscription!.currentPeriodEnd as Date
          const expected = new Date(start.getTime())
          expected.setFullYear(expected.getFullYear() + 2)
          expect(end.getTime()).toBe(expected.getTime())
        })
      })

      describe('the currency of the account of the provider', () => {
        it('refuses the checkout when the account declares no currency', async () => {
          const previous = process.env.MYFATOORAH_BASE_CURRENCY
          delete process.env.MYFATOORAH_BASE_CURRENCY
          try {
            const res = await checkoutPost(
              buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }),
            )
            expect(res.status).toBe(503)
            const body = (await res.json()) as { code?: string }
            expect(body.code).toBe('CARD_PAYMENT_UNAVAILABLE')
          } finally {
            if (previous === undefined) delete process.env.MYFATOORAH_BASE_CURRENCY
            else process.env.MYFATOORAH_BASE_CURRENCY = previous
          }

          // No invoice was made at all.
          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows).toHaveLength(0)
        })
      })
    })

    describe('the fifth review round (simplify + remaining fixes)', () => {
      async function insertOrder(
        orderRef: string,
        overrides: Partial<typeof schema.gatewayTransactions.$inferInsert> = {},
      ) {
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'myfatoorah',
          ownerScope: 'platform',
          connectionId: PLATFORM_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef,
          providerRef: String(INVOICE_ID),
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
          ...overrides,
        })
      }

      describe('refunds and disputes flag for review without changing status', () => {
        it('records every verified refund event and flags success rows without changing status', async () => {
          const orderRef = await checkoutAndOrder()
          await deliverWebhook(paymentEvent(orderRef))

          const res = await deliverWebhook(
            refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '30', '20', '111147'),
          )
          expect(res.status).toBe(200)

          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows[0].status).toBe('success')
          expect(rows[0].reviewRequired).toBe(true)
          expect(rows[0].reviewReason).toBe('refund')
          expect(rows[0].reviewFlaggedAt).not.toBeNull()
          const events = rows[0].events as Array<Record<string, unknown>>
          expect(events.some((entry) => entry.eventCode === 'REFUND_STATUS_CHANGED')).toBe(true)
        })

        it('records every verified dispute event and flags rows without changing status', async () => {
          const orderRef = await checkoutAndOrder()
          await deliverWebhook(paymentEvent(orderRef))

          const res = await deliverWebhook(disputeEvent(orderRef, INVOICE_ID, 'LOST'))
          expect(res.status).toBe(200)

          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows[0].status).toBe('success')
          expect(rows[0].reviewRequired).toBe(true)
          expect(rows[0].reviewReason).toBe('dispute')
          expect(rows[0].reviewFlaggedAt).not.toBeNull()
          const events = rows[0].events as Array<Record<string, unknown>>
          expect(events.some((entry) => entry.eventCode === 'DISPUTE_STATUS_CHANGED')).toBe(true)
        })

        it('leaves refunded and charged_back rows unchanged while flagging and recording the event', async () => {
          await insertOrder('PP-ALREADY-REFUNDED', {
            providerRef: 'inv-refunded',
            status: 'refunded',
          })
          await insertOrder('PP-ALREADY-CB', {
            providerRef: 'inv-cb',
            status: 'charged_back',
          })

          const r1 = await deliverWebhook(
            refundEvent('PP-ALREADY-REFUNDED', 'inv-refunded', 'REFUNDED', '50', '0', '999'),
          )
          expect(r1.status).toBe(200)

          const r2 = await deliverWebhook(disputeEvent('PP-ALREADY-CB', 'inv-cb', 'LOST'))
          expect(r2.status).toBe(200)

          const rows = await testDb.select().from(schema.gatewayTransactions)
          const refRow = rows.find((r) => r.orderRef === 'PP-ALREADY-REFUNDED')
          const cbRow = rows.find((r) => r.orderRef === 'PP-ALREADY-CB')
          expect(refRow?.status).toBe('refunded')
          expect(refRow?.reviewRequired).toBe(true)
          expect(refRow?.reviewReason).toBe('refund')
          expect((refRow?.events as Array<Record<string, unknown>>).some((e) => e.eventCode === 'REFUND_STATUS_CHANGED')).toBe(true)
          expect(cbRow?.status).toBe('charged_back')
          expect(cbRow?.reviewRequired).toBe(true)
          expect(cbRow?.reviewReason).toBe('dispute')
          expect((cbRow?.events as Array<Record<string, unknown>>).some((e) => e.eventCode === 'DISPUTE_STATUS_CHANGED')).toBe(true)
        })
      })

      describe('unconfigured connector', () => {
        it('responds 503 on payment webhook when unconfigured, leaves row pending, then recovers to success + applied when fixed', async () => {
          const orderRef = await checkoutAndOrder()

          const previous = process.env.MYFATOORAH_BASE_CURRENCY
          delete process.env.MYFATOORAH_BASE_CURRENCY
          try {
            const unconfiguredRes = await deliverWebhook(paymentEvent(orderRef))
            expect(unconfiguredRes.status).toBe(503)

            const midRows = await testDb.select().from(schema.gatewayTransactions)
            expect(midRows[0].status).toBe('pending')
            const midSub = await testDb.query.subscriptions.findFirst({
              where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
            })
            expect(midSub?.status).toBe('trial')
          } finally {
            if (previous === undefined) delete process.env.MYFATOORAH_BASE_CURRENCY
            else process.env.MYFATOORAH_BASE_CURRENCY = previous
          }

          // Config is fixed to KWD and the provider retries the paid webhook.
          const recoveredRes = await deliverWebhook(paymentEvent(orderRef))
          expect(recoveredRes.status).toBe(200)

          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows[0].status).toBe('success')

          const subscription = await testDb.query.subscriptions.findFirst({
            where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
          })
          expect(subscription?.status).toBe('active')
          expect(subscription?.isPaid).toBe(true)
        })

        it('records verified refund and dispute webhooks and flags them with 200 even when base currency is missing or non-KWD', async () => {
          await insertOrder('PP-UNCONF-REFUND', {
            providerRef: 'inv-unconf-refund',
            status: 'success',
          })
          await insertOrder('PP-UNCONF-DISPUTE', {
            providerRef: 'inv-unconf-dispute',
            status: 'success',
          })

          const previous = process.env.MYFATOORAH_BASE_CURRENCY
          process.env.MYFATOORAH_BASE_CURRENCY = 'BHD'
          try {
            const refundRes = await deliverWebhook(
              refundEvent('PP-UNCONF-REFUND', 'inv-unconf-refund'),
            )
            expect(refundRes.status).toBe(200)

            const disputeRes = await deliverWebhook(
              disputeEvent('PP-UNCONF-DISPUTE', 'inv-unconf-dispute', 'PENDING'),
            )
            expect(disputeRes.status).toBe(200)
          } finally {
            if (previous === undefined) delete process.env.MYFATOORAH_BASE_CURRENCY
            else process.env.MYFATOORAH_BASE_CURRENCY = previous
          }

          const rows = await testDb.select().from(schema.gatewayTransactions)
          const rRow = rows.find((r) => r.orderRef === 'PP-UNCONF-REFUND')
          const dRow = rows.find((r) => r.orderRef === 'PP-UNCONF-DISPUTE')
          expect(rRow?.status).toBe('success')
          expect(rRow?.reviewRequired).toBe(true)
          expect(rRow?.reviewReason).toBe('refund')
          expect((rRow?.events as Array<Record<string, unknown>>).some((e) => e.eventCode === 'REFUND_STATUS_CHANGED')).toBe(true)
          expect(dRow?.status).toBe('success')
          expect(dRow?.reviewRequired).toBe(true)
          expect(dRow?.reviewReason).toBe('dispute')
          expect((dRow?.events as Array<Record<string, unknown>>).some((e) => e.eventCode === 'DISPUTE_STATUS_CHANGED')).toBe(true)
        })

        it('does nothing and returns neutral redirect on owner return when unconfigured', async () => {
          const orderRef = await checkoutAndOrder()

          const previous = process.env.MYFATOORAH_BASE_CURRENCY
          process.env.MYFATOORAH_BASE_CURRENCY = 'BHD'
          try {
            const before = statusCallCount
            const res = await returnGet(
              new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
            )
            expect(res.status).toBe(307)
            expect(statusCallCount).toBe(before)
            const location = res.headers.get('location') ?? ''
            expect(location).toContain('/account/billing')
            expect(location).toContain('payment=processing')
          } finally {
            if (previous === undefined) delete process.env.MYFATOORAH_BASE_CURRENCY
            else process.env.MYFATOORAH_BASE_CURRENCY = previous
          }

          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows[0].status).toBe('pending')
        })
      })

      describe('paid time and InProgress attempts', () => {
        it('marks a 23h Succss plus a 25h InProgress attempt as duplicate', async () => {
          const firstPaidAt = new Date('2026-09-17T10:00:00.000Z')
          const secondSuccessAt = new Date(firstPaidAt.getTime() + 23 * 3600 * 1000)
          const secondInProgressAt = new Date(firstPaidAt.getTime() + 25 * 3600 * 1000)

          await insertOrder('PP-FIRST-23H', {
            providerRef: 'inv-first-23h',
            status: 'success',
            createdAt: firstPaidAt,
            succeededAt: firstPaidAt,
          })
          await insertOrder('PP-SECOND-23H', {
            providerRef: 'inv-second-23h',
            status: 'pending',
            createdAt: secondSuccessAt,
          })

          setStatusPayload({
            InvoiceId: 'inv-second-23h',
            InvoiceStatus: 'Paid',
            InvoiceValue: 50,
            InvoiceDisplayValue: '50.000 KD',
            CustomerReference: 'PP-SECOND-23H',
            InvoiceTransactions: [
              {
                TransactionStatus: 'Succss',
                TransactionDate: secondSuccessAt.toISOString(),
              },
              {
                TransactionStatus: 'InProgress',
                TransactionDate: secondInProgressAt.toISOString(),
              },
            ],
          })

          const res = await deliverWebhook(paymentEvent('PP-SECOND-23H', 'inv-second-23h'))
          expect(res.status).toBe(200)

          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows.find((r) => r.orderRef === 'PP-SECOND-23H')?.status).toBe('duplicate')
        })
      })

      describe('time zones (Asia/Kuwait)', () => {
        it('computes duplicate and crossing windows on timestamptz accurately under SET TimeZone = Asia/Kuwait', async () => {
          await pglite.exec("SET TimeZone = 'Asia/Kuwait'")
          try {
            const firstPaidAt = new Date('2026-09-17T10:00:00.000Z')
            const secondPaidAt = new Date('2026-09-18T08:00:00.000Z') // 22 hours later

            await insertOrder('PP-TZ-FIRST', {
              providerRef: 'inv-tz-first',
              status: 'success',
              createdAt: firstPaidAt,
              succeededAt: firstPaidAt,
            })
            await insertOrder('PP-TZ-SECOND', {
              providerRef: 'inv-tz-second',
              status: 'pending',
              createdAt: secondPaidAt,
            })

            setPaidStatus('PP-TZ-SECOND', 'inv-tz-second', 50, secondPaidAt)
            const res = await deliverWebhook(paymentEvent('PP-TZ-SECOND', 'inv-tz-second'))
            expect(res.status).toBe(200)

            const rows = await testDb.select().from(schema.gatewayTransactions)
            expect(rows.find((r) => r.orderRef === 'PP-TZ-SECOND')?.status).toBe('duplicate')

            // Crossing window: a payment that succeeded 22 hours ago is still inside the 24h crossing window.
            const recentPaidAt = new Date(Date.now() - 22 * 3600 * 1000)
            await insertOrder('PP-TZ-CROSSING', {
              providerRef: 'inv-tz-crossing',
              status: 'success',
              createdAt: recentPaidAt,
              succeededAt: recentPaidAt,
            })

            const crossing = await findCompetingGatewayPayment(testDb, {
              subscriptionId: SUBSCRIPTION_ID,
              pendingCompanyId: null,
            })
            expect(crossing?.orderRef).toBe('PP-TZ-CROSSING')
          } finally {
            await pglite.exec("SET TimeZone = 'UTC'")
          }
        })
      })
    })

    describe('the sixth review round (flag-only refund/dispute & signed-only lookup)', () => {
      async function insertOrder(
        orderRef: string,
        overrides: Partial<typeof schema.gatewayTransactions.$inferInsert> = {},
      ) {
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'myfatoorah',
          ownerScope: 'platform',
          connectionId: PLATFORM_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef,
          providerRef: String(INVOICE_ID),
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
          ...overrides,
        })
      }

      it('refund on success keeps status success + flagged, and a second renewal within 24h is a duplicate', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        const refundRes = await deliverWebhook(
          refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '30', '20', '111147'),
        )
        expect(refundRes.status).toBe(200)

        const afterRefund = await testDb.select().from(schema.gatewayTransactions)
        expect(afterRefund[0].status).toBe('success')
        expect(afterRefund[0].reviewRequired).toBe(true)
        expect(afterRefund[0].reviewReason).toBe('refund')
        expect(afterRefund[0].reviewFlaggedAt).not.toBeNull()

        // Crossing check still sees the success row.
        const crossing = await findCompetingGatewayPayment(testDb, {
          subscriptionId: SUBSCRIPTION_ID,
          pendingCompanyId: null,
        })
        expect(crossing?.orderRef).toBe(orderRef)

        // A second renewal within 24h is still detected as a duplicate.
        await insertOrder('PP-SECOND-WITHIN-24H', {
          providerRef: 'inv-second-24h',
          status: 'pending',
          createdAt: new Date(),
        })
        setPaidStatus('PP-SECOND-WITHIN-24H', 'inv-second-24h')
        const secondRes = await deliverWebhook(
          paymentEvent('PP-SECOND-WITHIN-24H', 'inv-second-24h'),
        )
        expect(secondRes.status).toBe(200)

        const allRows = await testDb.select().from(schema.gatewayTransactions)
        expect(allRows.find((r) => r.orderRef === 'PP-SECOND-WITHIN-24H')?.status).toBe(
          'duplicate',
        )
      })

      it('refund arrives before a late paid confirmation -> moves to needs_review with no activation and no extension', async () => {
        const orderRef = await checkoutAndOrder()

        const refundRes = await deliverWebhook(
          refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '50', '0', '111200'),
        )
        expect(refundRes.status).toBe(200)

        const afterRefund = await testDb.select().from(schema.gatewayTransactions)
        expect(afterRefund[0].status).toBe('pending')
        expect(afterRefund[0].reviewRequired).toBe(true)
        expect(afterRefund[0].reviewReason).toBe('refund')
        expect(afterRefund[0].reviewFlaggedAt).not.toBeNull()

        const paidRes = await deliverWebhook(paymentEvent(orderRef))
        expect(paidRes.status).toBe(200)

        const afterPaid = await testDb.select().from(schema.gatewayTransactions)
        expect(afterPaid[0].status).toBe('needs_review')
        expect(afterPaid[0].reviewRequired).toBe(true)
        expect(afterPaid[0].reviewReason).toBe('refund')
        expect(afterPaid[0].reviewFlaggedAt).not.toBeNull()

        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
        expect(subscription?.isPaid).toBe(false)
        expect(subscription?.currentPeriodEnd).toBeNull()

        const events = afterPaid[0].events as Array<Record<string, unknown>>
        expect(events.some((e) => e.eventCode === 'REFUND_STATUS_CHANGED')).toBe(true)
        expect(
          events.some((e) => e.eventCode === 'PAYMENT_STATUS_CHANGED' && e.outcome === 'needs_review'),
        ).toBe(true)
      })

      it('two refunds (10 then 15) keep both entries in events with signed fields only and received time', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        const r1 = await deliverWebhook(
          refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '10', '40', 'ref-10'),
        )
        expect(r1.status).toBe(200)

        const r2 = await deliverWebhook(
          refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '15', '25', 'ref-15'),
        )
        expect(r2.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('success')
        expect(rows[0].reviewRequired).toBe(true)
        expect(rows[0].reviewReason).toBe('refund')

        const events = rows[0].events as Array<Record<string, unknown>>
        const refundEntries = events.filter((e) => e.eventCode === 'REFUND_STATUS_CHANGED')
        expect(refundEntries).toHaveLength(2)
        expect(refundEntries[0]).toMatchObject({
          eventCode: 'REFUND_STATUS_CHANGED',
          outcome: 'refund',
          refundId: 'ref-10',
          amount: '10',
          referencedInvoiceId: String(INVOICE_ID),
          providerStatus: 'REFUNDED',
        })
        expect(refundEntries[0]).not.toHaveProperty('currency')
        expect(typeof refundEntries[0].at).toBe('string')
        expect(refundEntries[1]).toMatchObject({
          eventCode: 'REFUND_STATUS_CHANGED',
          outcome: 'refund',
          refundId: 'ref-15',
          amount: '15',
          referencedInvoiceId: String(INVOICE_ID),
          providerStatus: 'REFUNDED',
        })
        expect(refundEntries[1]).not.toHaveProperty('currency')
        expect(typeof refundEntries[1].at).toBe('string')

        const lastEvent = rows[0].lastEvent as Record<string, unknown>
        expect(valueAtPath(lastEvent, 'Data.Refund.Id')).toBe('ref-15')
        expect(valueAtPath(lastEvent, 'Data.Amount.BaseCurrency')).toBeUndefined()
      })

      it('an A-signed refund whose unsigned body points at B leaves B untouched and returns 401', async () => {
        await insertOrder('PP-B', {
          providerRef: 'inv-B',
          status: 'success',
        })

        // Signed fields carry ReferencedInvoice.Id = 'inv-A' (no row in PosPay),
        // while unsigned body fields (ReferencedInvoice.ExternalIdentifier, CustomerReference,
        // Refund.InvoiceId, Invoice.Id) all point at B.
        const aSignedPointingAtB = {
          Event: {
            Code: 2,
            Name: 'REFUND_STATUS_CHANGED',
            CountryIsoCode: 'KWT',
            CreationDate: '2025-05-13T06:06:19.000Z',
            Reference: 'WH-128044',
          },
          Data: {
            Refund: {
              Id: 'ref-A',
              Reference: '2025000058',
              Status: 'CANCELED',
              InvoiceId: 'inv-B',
            },
            Amount: {
              BaseCurrency: 'KWD',
              ValueInBaseCurrency: '50',
            },
            ReferencedInvoice: {
              Id: 'inv-A',
              ExternalIdentifier: 'PP-B',
            },
            CustomerReference: 'PP-B',
            Invoice: {
              Id: 'inv-B',
              ExternalIdentifier: 'PP-B',
            },
          },
        }

        const res = await deliverWebhook(aSignedPointingAtB)
        expect(res.status).toBe(401)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        const rowB = rows.find((r) => r.orderRef === 'PP-B')
        expect(rowB?.status).toBe('success')
        expect(rowB?.reviewRequired).toBe(false)
        expect(rowB?.reviewReason).toBeNull()
        expect(rowB?.reviewFlaggedAt).toBeNull()
        expect(rowB?.events).toEqual([])
      })

      it('an A-signed dispute whose ExternalIdentifier/CustomerReference points at B leaves B untouched and returns 401', async () => {
        await insertOrder('PP-B-DISP', {
          providerRef: 'inv-B-disp',
          status: 'success',
        })

        const payload = disputeEvent('PP-B-DISP', 'inv-A-disp', 'LOST')
        const res = await deliverWebhook(payload)
        expect(res.status).toBe(401)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        const rowB = rows.find((r) => r.orderRef === 'PP-B-DISP')
        expect(rowB?.status).toBe('success')
        expect(rowB?.reviewRequired).toBe(false)
        expect(rowB?.events).toEqual([])
      })

      it('allows verified refund/dispute flagging (200) when webhook secret exists but API key and base currency are missing, while payment gets 503', async () => {
        await insertOrder('PP-NO-KEY-REFUND', {
          providerRef: 'inv-no-key-refund',
          status: 'success',
        })
        await insertOrder('PP-NO-KEY-PAY', {
          providerRef: 'inv-no-key-pay',
          status: 'pending',
        })

        const prevKey = process.env.MYFATOORAH_API_KEY
        const prevCurr = process.env.MYFATOORAH_BASE_CURRENCY
        delete process.env.MYFATOORAH_API_KEY
        delete process.env.MYFATOORAH_BASE_CURRENCY
        try {
          const refundRes = await deliverWebhook(
            refundEvent('PP-NO-KEY-REFUND', 'inv-no-key-refund', 'REFUNDED', '20', '30', 'ref-no-key'),
          )
          expect(refundRes.status).toBe(200)

          const payRes = await deliverWebhook(
            paymentEvent('PP-NO-KEY-PAY', 'inv-no-key-pay'),
          )
          expect(payRes.status).toBe(503)
        } finally {
          if (prevKey === undefined) delete process.env.MYFATOORAH_API_KEY
          else process.env.MYFATOORAH_API_KEY = prevKey
          if (prevCurr === undefined) delete process.env.MYFATOORAH_BASE_CURRENCY
          else process.env.MYFATOORAH_BASE_CURRENCY = prevCurr
        }

        const rows = await testDb.select().from(schema.gatewayTransactions)
        const rRow = rows.find((r) => r.orderRef === 'PP-NO-KEY-REFUND')
        const pRow = rows.find((r) => r.orderRef === 'PP-NO-KEY-PAY')
        expect(rRow?.status).toBe('success')
        expect(rRow?.reviewRequired).toBe(true)
        expect(rRow?.reviewReason).toBe('refund')
        expect(pRow?.status).toBe('pending')
      })

      it('returns 503 for both refund and payment webhooks when webhook secret is missing', async () => {
        await insertOrder('PP-NO-SECRET', {
          providerRef: 'inv-no-secret',
          status: 'success',
        })

        const prevSecret = process.env.MYFATOORAH_WEBHOOK_SECRET
        delete process.env.MYFATOORAH_WEBHOOK_SECRET
        try {
          const refundRes = await deliverWebhook(
            refundEvent('PP-NO-SECRET', 'inv-no-secret'),
          )
          expect(refundRes.status).toBe(503)

          const payRes = await deliverWebhook(
            paymentEvent('PP-NO-SECRET', 'inv-no-secret'),
          )
          expect(payRes.status).toBe(503)
        } finally {
          if (prevSecret === undefined) delete process.env.MYFATOORAH_WEBHOOK_SECRET
          else process.env.MYFATOORAH_WEBHOOK_SECRET = prevSecret
        }

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].reviewRequired).toBe(false)
        expect(rows[0].events).toEqual([])
      })
    })

    describe('the seventh review round (no activation after refund, signed-only audit, NEXT_PUBLIC_APP_URL)', () => {
      it('P0: Paid check result -> refund flagged before apply -> apply results in needs_review with no activation and no extension', async () => {
        await testDb.insert(schema.pendingCompanies).values({
          id: PENDING_COMPANY_ID,
          accountId: ACCOUNT_ID,
          name: 'Refund Before Apply Co',
          slug: 'refund-before-apply-co',
          businessType: 'retail',
          country: 'KW',
          dateFormat: 'YYYY-MM-DD',
          timeFormat: '12h',
          billingCycle: 'yearly',
          status: 'pending_payment',
          expiresAt: new Date(Date.now() + 7 * 86_400_000),
        })

        const checkoutRes = await checkoutPost(
          buildCheckoutRequest({ pendingCompanyId: PENDING_COMPANY_ID }),
        )
        expect(checkoutRes.status).toBe(200)
        const { orderRef } = (await checkoutRes.json()) as { orderRef: string }
        const [initialRow] = await testDb.select().from(schema.gatewayTransactions)
        expect(initialRow.providerRef).toBe(String(INVOICE_ID))

        // Paid check returns Paid, then pauses at the gate right before applyPaidPayment runs.
        setPaidStatus(orderRef, INVOICE_ID, 50)
        gatedStatusCall = statusCallCount
        const paymentPromise = deliverWebhook(paymentEvent(orderRef, INVOICE_ID))
        for (let attempt = 0; attempt < 100 && !openStatusGate; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        expect(openStatusGate).not.toBeNull()

        // Before the apply writes, a full refund webhook arrives and flags the row.
        const refundRes = await deliverWebhook(
          refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '50', '0', 'ref-full-race'),
        )
        expect(refundRes.status).toBe(200)

        // Release the Paid check so apply runs on the locked row.
        openStatusGate?.()
        const paidRes = await paymentPromise
        expect(paidRes.status).toBe(200)

        const [finalRow] = await testDb.select().from(schema.gatewayTransactions)
        expect(finalRow.status).toBe('needs_review')
        expect(finalRow.reviewRequired).toBe(true)
        expect(finalRow.reviewReason).toBe('refund')

        // No company was activated.
        const pending = await testDb.query.pendingCompanies.findFirst({
          where: eq(schema.pendingCompanies.id, PENDING_COMPANY_ID),
        })
        expect(pending?.status).toBe('pending_payment')
        const tenant = await testDb.query.tenants.findFirst({
          where: eq(schema.tenants.slug, 'refund-before-apply-co'),
        })
        expect(tenant).toBeUndefined()

        // Events recorded both the refund flag and the blocked apply.
        const events = finalRow.events as Array<Record<string, unknown>>
        expect(events.some((e) => e.eventCode === 'REFUND_STATUS_CHANGED')).toBe(true)
        expect(
          events.some((e) => e.eventCode === 'PAYMENT_STATUS_CHANGED' && e.outcome === 'needs_review'),
        ).toBe(true)
      })

      it('P0: subscription row flagged with refund or dispute before apply results in needs_review with no extension', async () => {
        const orderRef = await checkoutAndOrder()
        setPaidStatus(orderRef, INVOICE_ID, 50)

        const disputeRes = await deliverWebhook(disputeEvent(orderRef, INVOICE_ID, 'PENDING'))
        expect(disputeRes.status).toBe(200)

        const paidRes = await deliverWebhook(paymentEvent(orderRef, INVOICE_ID))
        expect(paidRes.status).toBe(200)

        const [row] = await testDb.select().from(schema.gatewayTransactions)
        expect(row.status).toBe('needs_review')
        expect(row.reviewRequired).toBe(true)
        expect(row.reviewReason).toBe('dispute')

        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
        expect(subscription?.isPaid).toBe(false)
        expect(subscription?.currentPeriodEnd).toBeNull()
      })

      it('P1: an unsigned BaseCurrency: USD is not stored as the refund currency in events or last_event', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        const forgedCurrencyRefund = refundEvent(
          orderRef,
          INVOICE_ID,
          'REFUNDED',
          '10',
          '40',
          'ref-usd-spoof',
        ) as {
          Data: {
            Amount: { BaseCurrency: string; ValueInBaseCurrency: string }
            ReferencedInvoice: { BaseCurrency: string; Id: string; ExternalIdentifier: string }
          }
        }
        forgedCurrencyRefund.Data.Amount.BaseCurrency = 'USD'
        forgedCurrencyRefund.Data.ReferencedInvoice.BaseCurrency = 'USD'
        forgedCurrencyRefund.Data.ReferencedInvoice.ExternalIdentifier = 'PP-OTHER-ORDER'

        const res = await deliverWebhook(forgedCurrencyRefund)
        expect(res.status).toBe(200)

        const [row] = await testDb.select().from(schema.gatewayTransactions)
        const events = row.events as Array<Record<string, unknown>>
        const refundEntry = events.find((e) => e.eventCode === 'REFUND_STATUS_CHANGED')
        expect(refundEntry).toBeDefined()
        expect(refundEntry).not.toHaveProperty('currency')
        expect(refundEntry).toMatchObject({
          eventCode: 'REFUND_STATUS_CHANGED',
          outcome: 'refund',
          refundId: 'ref-usd-spoof',
          amount: '10',
          referencedInvoiceId: String(INVOICE_ID),
          providerStatus: 'REFUNDED',
        })
        expect(typeof refundEntry?.at).toBe('string')
        expect(JSON.stringify(refundEntry)).not.toContain('USD')

        const lastEvent = row.lastEvent as Record<string, unknown>
        expect(valueAtPath(lastEvent, 'Data.Refund.Id')).toBe('ref-usd-spoof')
        expect(valueAtPath(lastEvent, 'Data.Amount.ValueInBaseCurrency')).toBe('10')
        expect(valueAtPath(lastEvent, 'Data.Amount.BaseCurrency')).toBeUndefined()
        expect(valueAtPath(lastEvent, 'Data.ReferencedInvoice.BaseCurrency')).toBeUndefined()
        expect(valueAtPath(lastEvent, 'Data.ReferencedInvoice.ExternalIdentifier')).toBeUndefined()
        expect(typeof lastEvent.receivedAt).toBe('string')
        expect(JSON.stringify(lastEvent)).not.toContain('USD')
      })

      it('P1: dispute audit entries in events and last_event store only signed fields and received time (no amount or currency)', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        const res = await deliverWebhook(disputeEvent(orderRef, INVOICE_ID, 'LOST'))
        expect(res.status).toBe(200)

        const [row] = await testDb.select().from(schema.gatewayTransactions)
        const events = row.events as Array<Record<string, unknown>>
        const disputeEntry = events.find((e) => e.eventCode === 'DISPUTE_STATUS_CHANGED')
        expect(disputeEntry).toBeDefined()
        expect(disputeEntry).not.toHaveProperty('amount')
        expect(disputeEntry).not.toHaveProperty('currency')
        expect(disputeEntry).toMatchObject({
          eventCode: 'DISPUTE_STATUS_CHANGED',
          outcome: 'dispute',
          disputeId: '112',
          providerStatus: 'LOST',
          invoiceId: String(INVOICE_ID),
          orderRef,
        })
        expect(typeof disputeEntry?.at).toBe('string')

        const lastEvent = row.lastEvent as Record<string, unknown>
        expect(valueAtPath(lastEvent, 'Data.Dispute.DisputeTransactionId')).toBe(112)
        expect(valueAtPath(lastEvent, 'Data.Dispute.Status')).toBe('LOST')
        expect(valueAtPath(lastEvent, 'Data.Amount')).toBeUndefined()
        expect(valueAtPath(lastEvent, 'Data.Dispute.Reason')).toBeUndefined()
        expect(typeof lastEvent.receivedAt).toBe('string')
      })

      it('P2: checkout refuses with 503 CARD_PAYMENT_UNAVAILABLE when NEXT_PUBLIC_APP_URL is not a valid absolute URL', async () => {
        const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL
        const prevMode = process.env.MYFATOORAH_MODE
        try {
          process.env.MYFATOORAH_MODE = 'sandbox'
          process.env.NEXT_PUBLIC_APP_URL = 'pospay.example.com'

          const resInvalid = await checkoutPost(
            buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }),
          )
          expect(resInvalid.status).toBe(503)
          expect(await resInvalid.json()).toMatchObject({
            code: 'CARD_PAYMENT_UNAVAILABLE',
          })

          process.env.NEXT_PUBLIC_APP_URL = 'http://pospay.example.com'
          const resHttp = await checkoutPost(
            buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }),
          )
          expect(resHttp.status).toBe(503)
          expect(await resHttp.json()).toMatchObject({
            code: 'CARD_PAYMENT_UNAVAILABLE',
          })

          process.env.MYFATOORAH_MODE = 'live'
          process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000'
          const resLocalhostLive = await checkoutPost(
            buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }),
          )
          expect(resLocalhostLive.status).toBe(503)
          expect(await resLocalhostLive.json()).toMatchObject({
            code: 'CARD_PAYMENT_UNAVAILABLE',
          })

          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows).toHaveLength(0)
        } finally {
          if (prevAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL
          else process.env.NEXT_PUBLIC_APP_URL = prevAppUrl
          if (prevMode === undefined) delete process.env.MYFATOORAH_MODE
          else process.env.MYFATOORAH_MODE = prevMode
        }
      })
    })

    describe('the eighth review round (refund/dispute review block + shared checkout/settings predicate)', () => {
      it('P1: canceled refund, then Paid -> moves to needs_review with no activation and activation_blocked = true', async () => {
        const orderRef = await checkoutAndOrder()
        setPaidStatus(orderRef, INVOICE_ID, 50)

        const refundRes = await deliverWebhook(
          refundEvent(orderRef, INVOICE_ID, 'CANCELED', '50', '0', 'ref-canceled-1'),
        )
        expect(refundRes.status).toBe(200)

        const [afterRefund] = await testDb.select().from(schema.gatewayTransactions)
        expect(afterRefund.status).toBe('pending')
        expect(afterRefund.reviewRequired).toBe(true)
        expect(afterRefund.reviewReason).toBe('refund')
        expect(afterRefund.reviewFlaggedAt).not.toBeNull()
        expect(afterRefund.activationBlocked).toBe(true)
        expect(afterRefund.activationBlockedReason).toBe('refund')
        expect(afterRefund.activationBlockedAt).not.toBeNull()

        const paidRes = await deliverWebhook(paymentEvent(orderRef, INVOICE_ID))
        expect(paidRes.status).toBe(200)

        const [row] = await testDb.select().from(schema.gatewayTransactions)
        expect(row.status).toBe('needs_review')
        expect(row.reviewRequired).toBe(true)
        expect(row.reviewReason).toBe('refund')
        expect(row.reviewFlaggedAt).not.toBeNull()
        expect(row.activationBlocked).toBe(true)
        expect(row.activationBlockedReason).toBe('refund')
        expect(row.activationBlockedAt).not.toBeNull()

        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
        expect(subscription?.isPaid).toBe(false)
        expect(subscription?.currentPeriodEnd).toBeNull()
      })

      it('P1: successful refund, then Paid -> moves to needs_review with no activation', async () => {
        await testDb.insert(schema.pendingCompanies).values({
          id: PENDING_COMPANY_ID,
          accountId: ACCOUNT_ID,
          name: 'Successful Refund Blocks Co',
          slug: 'successful-refund-blocks-co',
          businessType: 'retail',
          country: 'KW',
          dateFormat: 'YYYY-MM-DD',
          timeFormat: '12h',
          billingCycle: 'yearly',
          status: 'pending_payment',
          expiresAt: new Date(Date.now() + 7 * 86_400_000),
        })

        const checkoutRes = await checkoutPost(
          buildCheckoutRequest({ pendingCompanyId: PENDING_COMPANY_ID }),
        )
        expect(checkoutRes.status).toBe(200)
        const { orderRef } = (await checkoutRes.json()) as { orderRef: string }
        setPaidStatus(orderRef, INVOICE_ID, 50)

        const refundRes = await deliverWebhook(
          refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '50', '0', 'ref-success-1'),
        )
        expect(refundRes.status).toBe(200)

        const paidRes = await deliverWebhook(paymentEvent(orderRef, INVOICE_ID))
        expect(paidRes.status).toBe(200)

        const [row] = await testDb.select().from(schema.gatewayTransactions)
        expect(row.status).toBe('needs_review')
        expect(row.reviewRequired).toBe(true)
        expect(row.reviewReason).toBe('refund')
        expect(row.activationBlocked).toBe(true)
        expect(row.activationBlockedReason).toBe('refund')
        expect(row.activationBlockedAt).not.toBeNull()

        const pending = await testDb.query.pendingCompanies.findFirst({
          where: eq(schema.pendingCompanies.id, PENDING_COMPANY_ID),
        })
        expect(pending?.status).toBe('pending_payment')
        const tenant = await testDb.query.tenants.findFirst({
          where: eq(schema.tenants.slug, 'successful-refund-blocks-co'),
        })
        expect(tenant).toBeUndefined()
      })

      it('P1: LOST or OPEN dispute before Paid -> moves to needs_review with no activation', async () => {
        const orderRef = await checkoutAndOrder()
        setPaidStatus(orderRef, INVOICE_ID, 50)

        const disputeRes = await deliverWebhook(disputeEvent(orderRef, INVOICE_ID, 'LOST'))
        expect(disputeRes.status).toBe(200)

        const paidRes = await deliverWebhook(paymentEvent(orderRef, INVOICE_ID))
        expect(paidRes.status).toBe(200)

        const [row] = await testDb.select().from(schema.gatewayTransactions)
        expect(row.status).toBe('needs_review')
        expect(row.reviewRequired).toBe(true)
        expect(row.reviewReason).toBe('dispute')
        expect(row.activationBlocked).toBe(true)
        expect(row.activationBlockedReason).toBe('dispute')
        expect(row.activationBlockedAt).not.toBeNull()

        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
        expect(subscription?.isPaid).toBe(false)
      })

      it('P1: dispute transitioning from PENDING to WON before Paid -> activation_blocked stays latched and Paid moves to needs_review', async () => {
        const orderRef = await checkoutAndOrder()
        setPaidStatus(orderRef, INVOICE_ID, 50)

        expect(
          (await deliverWebhook(disputeEvent(orderRef, INVOICE_ID, 'PENDING'))).status,
        ).toBe(200)
        expect(
          (await deliverWebhook(disputeEvent(orderRef, INVOICE_ID, 'WON'))).status,
        ).toBe(200)

        const paidRes = await deliverWebhook(paymentEvent(orderRef, INVOICE_ID))
        expect(paidRes.status).toBe(200)

        const [row] = await testDb.select().from(schema.gatewayTransactions)
        expect(row.status).toBe('needs_review')
        expect(row.reviewRequired).toBe(true)
        expect(row.activationBlocked).toBe(true)
        expect(row.activationBlockedReason).toBe('dispute')
        expect(row.activationBlockedAt).not.toBeNull()

        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
        expect(subscription?.isPaid).toBe(false)
      })

      it('P2: getGatewayStatus and checkout share the exact same readiness predicate for NEXT_PUBLIC_APP_URL', async () => {
        const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL
        const prevMode = process.env.MYFATOORAH_MODE
        try {
          process.env.MYFATOORAH_MODE = 'sandbox'
          process.env.NEXT_PUBLIC_APP_URL = 'http://pospay.example.com'
          expect((await getGatewayStatus('myfatoorah')).configured).toBe(false)
          const resHttp = await checkoutPost(
            buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }),
          )
          expect(resHttp.status).toBe(503)

          process.env.MYFATOORAH_MODE = 'live'
          process.env.NEXT_PUBLIC_APP_URL = 'https://pospay.example.com'
          expect((await getGatewayStatus('myfatoorah')).configured).toBe(true)
          const resLive = await checkoutPost(
            buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }),
          )
          expect(resLive.status).toBe(200)
        } finally {
          if (prevAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL
          else process.env.NEXT_PUBLIC_APP_URL = prevAppUrl
          if (prevMode === undefined) delete process.env.MYFATOORAH_MODE
          else process.env.MYFATOORAH_MODE = prevMode
        }
      })
    })

    describe('the ninth review round (PM rule: sticky activation_blocked + readiness diagnostic)', () => {
      it('P0: full refund is recorded, then 60 other events are appended, then late Paid arrives -> needs_review with no activation', async () => {
        const orderRef = await checkoutAndOrder()
        setPaidStatus(orderRef, INVOICE_ID, 50)

        const refundRes = await deliverWebhook(
          refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '50', '0', 'ref-full-evict-1'),
        )
        expect(refundRes.status).toBe(200)

        // Append 60 events so the 50-entry events cap evicts the REFUNDED entry.
        for (let i = 1; i <= 60; i++) {
          const canceledRes = await deliverWebhook(
            refundEvent(orderRef, INVOICE_ID, 'CANCELED', '50', '0', `ref-canceled-pad-${i}`),
          )
          expect(canceledRes.status).toBe(200)
        }

        const [afterPadding] = await testDb.select().from(schema.gatewayTransactions)
        const paddedEvents = afterPadding.events as Array<Record<string, unknown>>
        expect(paddedEvents).toHaveLength(50)
        expect(paddedEvents.some((e) => e.refundId === 'ref-full-evict-1')).toBe(false)
        expect(afterPadding.activationBlocked).toBe(true)
        expect(afterPadding.activationBlockedReason).toBe('refund')
        expect(afterPadding.activationBlockedAt).not.toBeNull()

        const paidRes = await deliverWebhook(paymentEvent(orderRef, INVOICE_ID))
        expect(paidRes.status).toBe(200)

        const [finalRow] = await testDb.select().from(schema.gatewayTransactions)
        expect(finalRow.status).toBe('needs_review')
        expect(finalRow.reviewRequired).toBe(true)
        expect(finalRow.activationBlocked).toBe(true)
        expect(finalRow.activationBlockedReason).toBe('refund')
        expect(finalRow.activationBlockedAt).not.toBeNull()

        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
        expect(subscription?.isPaid).toBe(false)
        expect(subscription?.currentPeriodEnd).toBeNull()
      })

      it('P0: dispute WON before Paid -> moves to needs_review with no activation and activation_blocked = true', async () => {
        const orderRef = await checkoutAndOrder()
        setPaidStatus(orderRef, INVOICE_ID, 50)

        const disputeRes = await deliverWebhook(disputeEvent(orderRef, INVOICE_ID, 'WON'))
        expect(disputeRes.status).toBe(200)

        const [afterDispute] = await testDb.select().from(schema.gatewayTransactions)
        expect(afterDispute.status).toBe('pending')
        expect(afterDispute.reviewRequired).toBe(true)
        expect(afterDispute.activationBlocked).toBe(true)
        expect(afterDispute.activationBlockedReason).toBe('dispute')
        expect(afterDispute.activationBlockedAt).not.toBeNull()

        const paidRes = await deliverWebhook(paymentEvent(orderRef, INVOICE_ID))
        expect(paidRes.status).toBe(200)

        const [finalRow] = await testDb.select().from(schema.gatewayTransactions)
        expect(finalRow.status).toBe('needs_review')
        expect(finalRow.reviewRequired).toBe(true)
        expect(finalRow.activationBlocked).toBe(true)
        expect(finalRow.activationBlockedReason).toBe('dispute')
        expect(finalRow.activationBlockedAt).not.toBeNull()

        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
        expect(subscription?.isPaid).toBe(false)
        expect(subscription?.currentPeriodEnd).toBeNull()
      })

      it('P0: refund on an already successful row -> stays success and is flagged with activation_blocked = true', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef, INVOICE_ID))

        const refundRes = await deliverWebhook(
          refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '50', '0', 'ref-on-success-r9b'),
        )
        expect(refundRes.status).toBe(200)

        const [row] = await testDb.select().from(schema.gatewayTransactions)
        expect(row.status).toBe('success')
        expect(row.reviewRequired).toBe(true)
        expect(row.reviewReason).toBe('refund')
        expect(row.reviewFlaggedAt).not.toBeNull()
        expect(row.activationBlocked).toBe(true)
        expect(row.activationBlockedReason).toBe('refund')
        expect(row.activationBlockedAt).not.toBeNull()
      })

      it('P2: when readiness fails because of NEXT_PUBLIC_APP_URL, checkout calls logError with the reason (no value) and returns 503', async () => {
        const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL
        const prevMode = process.env.MYFATOORAH_MODE
        const prevApiKey = process.env.MYFATOORAH_API_KEY
        const invalidUrl = 'http://secret-invalid-url.example.com/token123'
        try {
          process.env.MYFATOORAH_MODE = 'sandbox'
          process.env.NEXT_PUBLIC_APP_URL = invalidUrl

          const res = await checkoutPost(
            buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }),
          )
          expect(res.status).toBe(503)
          expect(await res.json()).toMatchObject({
            code: 'CARD_PAYMENT_UNAVAILABLE',
          })

          const logCalls = (logError as jest.Mock).mock.calls
          const urlLogCall = logCalls.find(
            ([source, err]) =>
              source === 'api/billing/checkout' &&
              err instanceof Error &&
              err.message === 'Invalid or missing NEXT_PUBLIC_APP_URL for billing checkout',
          )
          expect(urlLogCall).toBeDefined()
          expect(JSON.stringify(logCalls)).not.toContain(invalidUrl)

          // Missing API key returns 503 without logging an invalid NEXT_PUBLIC_APP_URL error.
          jest.clearAllMocks()
          ;(auth as jest.Mock).mockResolvedValue({ user: { accountId: ACCOUNT_ID } })
          delete process.env.MYFATOORAH_API_KEY
          const resNoKey = await checkoutPost(
            buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }),
          )
          expect(resNoKey.status).toBe(503)
          expect((logError as jest.Mock).mock.calls).toHaveLength(0)
        } finally {
          if (prevApiKey === undefined) delete process.env.MYFATOORAH_API_KEY
          else process.env.MYFATOORAH_API_KEY = prevApiKey
          if (prevAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL
          else process.env.NEXT_PUBLIC_APP_URL = prevAppUrl
          if (prevMode === undefined) delete process.env.MYFATOORAH_MODE
          else process.env.MYFATOORAH_MODE = prevMode
        }
      })
    })
  })
})
