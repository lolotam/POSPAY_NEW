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
import { resetGatewayFetchImpl, setGatewayFetchImpl } from '@/lib/payments/gateways/config'
import { handleGatewayWebhook } from '@/lib/payments/gateways/webhook'
import { findCompetingGatewayPayment } from '@/lib/billing/payment-crossing'
import type {
  ConnectionSource,
} from '@/lib/payments/gateways/connections'
import type {
  GatewayConnection,
  GatewayFetch,
  GatewayHttpResponse,
} from '@/lib/payments/gateways/types'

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
 * The connection id of the platform connection of the test environment.
 *
 * The mode is part of the id: a test payment and a live payment of the same
 * invoice number are two different payments.
 */
const PLATFORM_CONNECTION_ID = 'platform:myfatoorah:test'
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

describe('the card checkout of the platform (PGlite)', () => {
  beforeAll(async () => {
    process.env.MYFATOORAH_API_KEY = API_KEY
    process.env.MYFATOORAH_WEBHOOK_SECRET = WEBHOOK_SECRET
    process.env.MYFATOORAH_MODE = 'test'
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

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'billing@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Billing Owner',
      phone: '+96550000001',
      walletBalance: '100.000',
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
    statusCallCount = 0
    gatedStatusCall = -1
    openStatusGate = null

    await testDb.delete(schema.gatewayTransactions)
    await testDb.delete(schema.paymentDeposits)
    await testDb.delete(schema.pendingCompanies)
    await testDb.delete(schema.systemSettings)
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
      expect(days).toBeGreaterThan(364)
      expect(days).toBeLessThan(366)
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
      // A row of a tenant that points at the subscription of the platform: it must
      // never decide what the platform does with its own money.
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        tenantId: TENANT_ID,
        connectionId: TENANT_CONNECTION_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef: 'PP-TENANT-ROW',
        providerRef: 'inv-tenant',
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'success',
        createdAt: new Date(),
      })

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
        mode: 'test',
        baseCurrency: 'KWD',
        credentials: { apiKey: API_KEY, webhookSecret: TENANT_WEBHOOK_SECRET },
      }
      const platformConnection: GatewayConnection = {
        id: PLATFORM_CONNECTION_ID,
        ownerScope: 'platform',
        tenantId: null,
        provider: 'myfatoorah',
        mode: 'test',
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

      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        tenantId: TENANT_ID,
        connectionId: TENANT_CONNECTION_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef: 'PP-TENANT-ORDER',
        providerRef: 'inv-tenant',
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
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
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        tenantId: TENANT_ID,
        connectionId: TENANT_CONNECTION_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef: 'PP-TENANT-ORDER',
        providerRef: 'inv-tenant',
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'pending',
      })

      setPaidStatus('PP-TENANT-ORDER', 'inv-tenant')
      const res = await deliverWebhook(paymentEvent('PP-TENANT-ORDER', 'inv-tenant'))
      expect(res.status).toBe(401)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')
    })

    it('leaves a successful payment successful when only a part of it was refunded', async () => {
      const orderRef = await checkoutAndOrder()
      await deliverWebhook(paymentEvent(orderRef))

      const subscriptionAfterSuccess = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })

      // The refund of the documentation refunds 30 of 64.32: a part of the money.
      const res = await deliverWebhook(refundEvent(orderRef))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')

      const subscriptionAfterRefund = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscriptionAfterRefund?.currentPeriodEnd?.getTime()).toBe(
        subscriptionAfterSuccess?.currentPeriodEnd?.getTime(),
      )
    })

    it('changes nothing when the refund was cancelled', async () => {
      const orderRef = await checkoutAndOrder()
      await deliverWebhook(paymentEvent(orderRef))

      const res = await deliverWebhook(refundEvent(orderRef, INVOICE_ID, 'CANCELED'))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')
    })

    it('records a dispute on a duplicate payment', async () => {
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
      expect(afterDispute.find((row) => row.orderRef === 'PP-DUPLICATE')?.status).toBe(
        'charged_back',
      )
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

    it('works without a session, tells nothing about the payment and shows no account data', async () => {
      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      const body = (await res.json()) as { orderRef: string }
      const [row] = await testDb.select().from(schema.gatewayTransactions)
      setPaidStatus(body.orderRef, row.providerRef!)

      // The session expired while the customer was on the page of the provider.
      ;(auth as jest.Mock).mockResolvedValue(null)
      const returnRes = await returnGet(
        new NextRequest('http://localhost/api/billing/return?orderRef=' + body.orderRef),
      )
      expect(returnRes.status).toBe(307)

      const location = returnRes.headers.get('location') ?? ''
      // The status of the payment is not told to a visitor that cannot be
      // identified: the answer is the neutral one.
      expect(location).toContain('/account/billing')
      expect(location).toContain('payment=processing')
      expect(location).not.toContain('payment=success')
      expect(location).not.toContain('payment=failed')
      // Nothing of the account is shown: no company, no tenant.
      expect(location).not.toContain('/account/subscription/')

      // The payment is still applied.
      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')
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

      it('asks the provider at most once every 30 seconds', async () => {
        const orderRef = await checkoutAndOrder()
        setStatusPayload({
          InvoiceId: INVOICE_ID,
          InvoiceStatus: 'Pending',
          InvoiceValue: 50,
          InvoiceDisplayValue: '50.000 KD',
          CustomerReference: orderRef,
          InvoiceTransactions: [],
        })

        // The throttle is for a visitor that cannot be identified: he learns
        // nothing from the answer anyway.
        ;(auth as jest.Mock).mockResolvedValue(null)

        const before = statusCallCount
        await returnGet(
          new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
        )
        const afterFirst = statusCallCount
        expect(afterFirst).toBe(before + 1)

        await returnGet(
          new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
        )
        expect(statusCallCount).toBe(afterFirst)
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

      it('sends a payment of an account that is not in the currency of the plan to a review', async () => {
        // The account of the provider is in another currency: the amount of the
        // invoice is in that currency, so it is not the money of the plan. The
        // invoice is shown in the currency of the plan, and that display must
        // not hide the truth: this is the "50 BHD shown as KWD" case.
        const orderRef = 'PP-ACCOUNT-IN-BHD'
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
        })

        setStatusPayload({
          InvoiceId: INVOICE_ID,
          InvoiceStatus: 'Paid',
          InvoiceValue: 50,
          InvoiceDisplayValue: '50.000 KWD',
          CustomerReference: orderRef,
          InvoiceTransactions: [],
        })

        const previous = process.env.MYFATOORAH_BASE_CURRENCY
        process.env.MYFATOORAH_BASE_CURRENCY = 'BHD'
        try {
          const res = await deliverWebhook(paymentEvent(orderRef, INVOICE_ID))
          expect(res.status).toBe(200)
        } finally {
          if (previous === undefined) delete process.env.MYFATOORAH_BASE_CURRENCY
          else process.env.MYFATOORAH_BASE_CURRENCY = previous
        }

        // The account of the provider may not settle our money: the payment
        // waits for a person instead of being a success.
        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('needs_review')

        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
        expect(subscription?.currentPeriodEnd).toBeNull()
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

    describe('the refunds and the disputes', () => {
      it('leaves a pending payment pending when only a part of it was refunded', async () => {
        const orderRef = await checkoutAndOrder()

        const res = await deliverWebhook(refundEvent(orderRef))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('pending')
      })

      it('marks the payment refunded when the whole amount of the order was refunded', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        // The signed amount of the refund is exactly the amount of our order:
        // the whole money of the order came back.
        const res = await deliverWebhook(
          refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '50', '0'),
        )
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('refunded')
      })

      it('leaves a won dispute to the event trail alone', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        const res = await deliverWebhook(disputeEvent(orderRef, INVOICE_ID, 'RESOLVED'))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('success')

        const events = rows[0].events as Array<Record<string, unknown>>
        expect(events.some((entry) => entry.eventCode === 'DISPUTE_STATUS_CHANGED')).toBe(
          true,
        )
      })

      it('marks a lost dispute as charged back', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        const res = await deliverWebhook(disputeEvent(orderRef, INVOICE_ID, 'LOST'))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('charged_back')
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

    describe('the refunds', () => {
      it('marks a payment refunded when the signed amount is the amount of the order', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        // The signed amount is exactly the amount of our order: the whole money
        // of the order came back.
        await deliverWebhook(refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '50', '0'))

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('refunded')
      })

      it('never believes a remaining balance that the signature does not cover', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        // The signed amount is 30 of our 50, and the event claims that nothing
        // is left of the invoice. The claim is not signed, so it is not read.
        await deliverWebhook(refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '30', '0'))

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('success')
      })

      it('leaves a payment that was refunded in part what it was', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        await deliverWebhook(refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '30', '20'))

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('success')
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

      it('does not ask the provider again when the return carries the id of a new payment', async () => {
        const orderRef = await checkoutAndOrder()

        setStatusPayload({
          InvoiceId: INVOICE_ID,
          InvoiceStatus: 'Pending',
          InvoiceValue: 50,
          InvoiceDisplayValue: '50.000 KD',
          CustomerReference: orderRef,
          InvoiceTransactions: [],
        })

        // The session expired while the customer was on the page of the provider.
        ;(auth as jest.Mock).mockResolvedValue(null)

        await returnGet(
          new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
        )

        setPaidStatus(orderRef, INVOICE_ID)
        const before = statusCallCount
        const returnRes = await returnGet(
          new NextRequest(
            'http://localhost/api/billing/return?orderRef=' + orderRef + '&paymentId=PM-1',
          ),
        )
        expect(returnRes.status).toBe(307)
        // A payment id in the url is not a proof that the customer paid: the
        // throttle holds this query like it holds every other one.
        expect(statusCallCount).toBe(before)

        // Outside the window the provider is asked, and the payment is applied.
        await testDb
          .update(schema.gatewayTransactions)
          .set({ lastCheckedAt: new Date(Date.now() - 40_000) })
          .where(eq(schema.gatewayTransactions.orderRef, orderRef))

        await returnGet(
          new NextRequest(
            'http://localhost/api/billing/return?orderRef=' + orderRef + '&paymentId=PM-1',
          ),
        )
        expect(statusCallCount).toBe(before + 1)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('success')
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

    describe('the disputes', () => {
      it('records a dispute that is still pending without taking the money away', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        const res = await deliverWebhook(disputeEvent(orderRef, INVOICE_ID, 'PENDING'))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('success')

        const events = rows[0].events as Array<Record<string, unknown>>
        expect(events.some((entry) => entry.eventCode === 'DISPUTE_STATUS_CHANGED')).toBe(
          true,
        )
      })

      it('records a dispute that waits for a document without taking the money away', async () => {
        const orderRef = await checkoutAndOrder()
        await deliverWebhook(paymentEvent(orderRef))

        const res = await deliverWebhook(
          disputeEvent(orderRef, INVOICE_ID, 'DOCUMENTREQUEST'),
        )
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('success')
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
        it('asks the provider once when two returns without a session arrive together', async () => {
          const orderRef = await checkoutAndOrder()
          setPendingStatus(orderRef)

          // The session expired while the customer was on the page of the provider.
          ;(auth as jest.Mock).mockResolvedValue(null)

          const before = statusCallCount
          await Promise.all([
            returnGet(
              new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
            ),
            returnGet(
              new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
            ),
          ])

          // The check is reserved before the provider is asked, so the second
          // visit loses the reservation and asks nothing.
          expect(statusCallCount).toBe(before + 1)
        })

        it('does not ask the provider for a return with a payment id inside the window', async () => {
          const orderRef = await checkoutAndOrder()
          setPendingStatus(orderRef)

          ;(auth as jest.Mock).mockResolvedValue(null)

          const before = statusCallCount
          await returnGet(
            new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
          )
          const afterFirst = statusCallCount
          expect(afterFirst).toBe(before + 1)

          // A payment id in the url is not a proof that the customer paid.
          await returnGet(
            new NextRequest(
              'http://localhost/api/billing/return?orderRef=' + orderRef + '&paymentId=PM-1',
            ),
          )
          expect(statusCallCount).toBe(afterFirst)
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

      describe('the refunds of a payment', () => {
        it('counts the parts of a refund that add up to the amount of the order', async () => {
          const orderRef = await checkoutAndOrder()
          await deliverWebhook(paymentEvent(orderRef))

          // Thirty came back first: a part of the money of the order.
          await deliverWebhook(
            refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '30', '20', 'refund-1'),
          )
          let rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows[0].status).toBe('success')
          expect(rows[0].refundedAmount).toBe('30.000')

          // And twenty more: the whole money of the order came back.
          await deliverWebhook(
            refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '20', '0', 'refund-2'),
          )
          rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows[0].status).toBe('refunded')
          expect(rows[0].refundedAmount).toBe('50.000')
        })

        it('counts the same refund only once when it is delivered twice', async () => {
          const orderRef = await checkoutAndOrder()
          await deliverWebhook(paymentEvent(orderRef))

          await deliverWebhook(
            refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '30', '20', 'refund-1'),
          )
          await deliverWebhook(
            refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '30', '20', 'refund-1'),
          )

          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows[0].refundedAmount).toBe('30.000')
          expect(rows[0].status).toBe('success')
        })

        it('sends a refund that is more than the order to a review', async () => {
          const orderRef = await checkoutAndOrder()
          await deliverWebhook(paymentEvent(orderRef))

          // The provider refunded more than the order was for: an anomaly that
          // a person has to settle.
          await deliverWebhook(
            refundEvent(orderRef, INVOICE_ID, 'REFUNDED', '60', '0', 'refund-1'),
          )

          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows[0].status).toBe('needs_review')
          expect(rows[0].refundedAmount).toBe('60.000')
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

        it('sends a webhook of an account in another currency to a review', async () => {
          const orderRef = await checkoutAndOrder()

          const previous = process.env.MYFATOORAH_BASE_CURRENCY
          process.env.MYFATOORAH_BASE_CURRENCY = 'BHD'
          try {
            const res = await deliverWebhook(paymentEvent(orderRef))
            expect(res.status).toBe(200)
          } finally {
            if (previous === undefined) delete process.env.MYFATOORAH_BASE_CURRENCY
            else process.env.MYFATOORAH_BASE_CURRENCY = previous
          }

          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows[0].status).toBe('needs_review')

          // Nothing was applied: no plan for money of another currency.
          const subscription = await testDb.query.subscriptions.findFirst({
            where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
          })
          expect(subscription?.status).toBe('trial')
          expect(subscription?.currentPeriodEnd).toBeNull()
        })

        it('sends the return of an account in another currency to a review', async () => {
          const orderRef = await checkoutAndOrder()

          const previous = process.env.MYFATOORAH_BASE_CURRENCY
          process.env.MYFATOORAH_BASE_CURRENCY = 'BHD'
          try {
            const before = statusCallCount
            const res = await returnGet(
              new NextRequest('http://localhost/api/billing/return?orderRef=' + orderRef),
            )
            expect(res.status).toBe(307)
            // The provider is not asked: its account may not settle our money.
            expect(statusCallCount).toBe(before)
          } finally {
            if (previous === undefined) delete process.env.MYFATOORAH_BASE_CURRENCY
            else process.env.MYFATOORAH_BASE_CURRENCY = previous
          }

          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows[0].status).toBe('needs_review')
        })
      })

      describe('the disputes', () => {
        it('records a dispute with no status without taking the money away', async () => {
          const orderRef = await checkoutAndOrder()
          await deliverWebhook(paymentEvent(orderRef))

          const res = await deliverWebhook(disputeEvent(orderRef, INVOICE_ID, ''))
          expect(res.status).toBe(200)

          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows[0].status).toBe('success')

          const events = rows[0].events as Array<Record<string, unknown>>
          expect(events.some((entry) => entry.eventCode === 'DISPUTE_STATUS_CHANGED')).toBe(
            true,
          )
        })

        it('records a dispute with an unknown status without taking the money away', async () => {
          const orderRef = await checkoutAndOrder()
          await deliverWebhook(paymentEvent(orderRef))

          const res = await deliverWebhook(disputeEvent(orderRef, INVOICE_ID, 'MYSTERY'))
          expect(res.status).toBe(200)

          const rows = await testDb.select().from(schema.gatewayTransactions)
          expect(rows[0].status).toBe('success')
        })
      })
    })
  })
})
