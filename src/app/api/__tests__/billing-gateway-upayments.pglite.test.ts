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
    },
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
import { envWebhookConnectionSource, platformConnectionIds } from '@/lib/payments/gateways/connections'
import type { GatewayFetch, GatewayHttpResponse } from '@/lib/payments/gateways/types'

// The fixtures of this file are the payloads UPayments publishes in its own
// documentation, so a fixture can never drift into agreeing with our own
// mistakes:
// - Add a charge: https://developers.upayments.com/reference/addcharge
// - Check a payment status: https://developers.upayments.com/reference/checkpaymentstatus
// - The webhook: https://developers.upayments.com/reference/webhook
// - Validating an incoming webhook signature:
//   https://developers.upayments.com/reference/validating-incoming-webhook-signatures
// - The signature of an outgoing call:
//   https://developers.upayments.com/reference/hmac-authentication

// The keys are fake ones: no test ever reaches the provider.
const UPAYMENTS_SANDBOX_API_KEY = 'test_fake_upayments_sandbox_api_key'
const UPAYMENTS_SANDBOX_SECRET_KEY = 'test_fake_upayments_sandbox_secret_key'
const UPAYMENTS_LIVE_API_KEY = 'test_fake_upayments_live_api_key'
const UPAYMENTS_LIVE_SECRET_KEY = 'test_fake_upayments_live_secret_key'
const APP_URL = 'https://pospay.example.com'
const NOTIFICATION_URL = APP_URL + '/api/billing/webhook/upayments'
const TRACK_ID = '1234567890'
/**
 * The track id of a second attempt at the same payment.
 *
 * UPayments generates a track id for every attempt: the attempt that failed
 * and the attempt that paid carry different ones.
 */
const TRACK_ID_B = '0987654321'
/**
 * The id of the order of the provider.
 *
 * It is the id of the provider and never our own reference of the order.
 */
const PROVIDER_ORDER_ID = 'a1b2c3d4e5f6478890abcdef12345678'
/**
 * The track id a notification of the provider writes into the row while the
 * charge is still running.
 */
const WEBHOOK_TRACK_ID = 'WEBHOOK-TRACK-1'
/**
 * The reference of the attempt, as UPayments sends the customer back with it
 * in `track_id` of the return url.
 *
 * The `payment_id` of the return url is a number of the provider that names
 * no attempt: the status endpoint of the provider takes a track id, a session
 * id or an encrypted invoice id
 * (https://developers.upayments.com/reference/checkpaymentstatus).
 */
const SESSION_TRACK_ID = 'SESSION123'

/** The session of the payment, as the answer of the checkout names it. */
const SESSION_ID = 'SESSION-9876543210'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const TENANT_ID = '55555555-5555-4555-8555-555555555555'
const SUBSCRIPTION_ID = '66666666-6666-4666-8666-666666666666'
const PLATFORM_CONNECTION_ID = 'platform:upayments:sandbox'
const PLATFORM_LIVE_CONNECTION_ID = 'platform:upayments:live'
const PRIMARY_KEY = 'payment_primary_connector'
const MODE_KEY = 'payment_connector_mode'

function jsonResponse(payload: unknown, status = 200): GatewayHttpResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  }
}

/** The reference of the order of the checkout that is running. */
let currentOrderRef = ''

/** The result the provider answers about the transaction. */
let statusResult = 'CAPTURED'

/** The amount the provider answers about the transaction. */
let statusTotalPrice = '50.000'

/** The currency the provider answers about the transaction. */
let statusCurrency: string | undefined = 'KWD'

/** The reference of our order the provider answers about. */
let statusOrderRef: string | null = null

/**
 * The track id of the attempt that failed.
 *
 * The customer paid the same payment again with another attempt: the row
 * still carries the attempt that failed, and the provider answers about it.
 */
let failedAttemptTrackId: string | null = null

/** Whether the charge of the provider names a track id. */
let chargeNamesTrackId = true

/** Whether the charge of the provider names the session of the payment. */
let chargeNamesSessionId = false

/**
 * Whether a notification of the provider writes the reference of the attempt
 * into the row while the charge is still running.
 */
let chargeWritesProviderRefIntoRow = false

/** The body of the charge that was sent to the provider. */
let recordedCheckoutBody: Record<string, unknown> = {}

/** The urls the provider was asked about. */
let providerCalls: string[] = []

/**
 * The moment of the transaction, in the time of Kuwait.
 *
 * The provider writes its transactions in the time of its own country, and
 * the moment of the money is what the duplicate window is counted from.
 */
function kuwaitNow(): string {
  const moment = new Date(Date.now() + 3 * 60 * 60 * 1000)
  return moment.toISOString().slice(0, 19).replace('T', ' ')
}

/**
 * The answer of the provider about the transaction of our order.
 *
 * The provider answers about the transaction it was asked about, so the track
 * id of the answer is the track id of the request.
 */
function paymentStatusPayload(
  trackId: string = TRACK_ID,
  result: string = statusResult,
): Record<string, unknown> {
  const transaction: Record<string, unknown> = {
    track_id: trackId,
    merchant_requested_order_id: statusOrderRef ?? currentOrderRef,
    result,
    total_price: statusTotalPrice,
    transaction_date: kuwaitNow(),
  }
  if (statusCurrency !== undefined) transaction.currency_type = statusCurrency

  return { status: true, data: { transaction } }
}

/** The answer of the provider to a charge. */
function chargePayload(): Record<string, unknown> {
  const data: Record<string, unknown> = {
    id: 'charge-9c1f0b3a-4f2e-4a71-9d0e-2f6a5c8b1d34',
    // The documented answer of UPayments: the session of the payment is named
    // in the address of the checkout, and in no other field of the answer
    // (https://developers.upayments.com/reference/non-whitelabel).
    link: chargeNamesSessionId
      ? 'https://sandbox.upayments.com?session_id=' + SESSION_ID
      : 'https://sandbox.upayments.com/pay/charge-9c1f0b3a-4f2e-4a71-9d0e-2f6a5c8b1d34',
  }
  if (chargeNamesTrackId) data.track_id = TRACK_ID

  return { status: true, message: 'Charge created', data }
}

const fakeFetch: GatewayFetch = async (url, init) => {
  providerCalls.push(url)

  if (url.endsWith('/api/v1/charge') && init?.method === 'POST') {
    recordedCheckoutBody = JSON.parse(init.body ?? '{}') as Record<string, unknown>
    if (chargeWritesProviderRefIntoRow) {
      // The row of the order is written before the provider is called, so a
      // notification that arrives right now already finds it.
      const order = recordedCheckoutBody.order as Record<string, unknown>
      const orderRef = String(order?.id ?? '')
      await testDb
        .update(schema.gatewayTransactions)
        .set({ providerRef: WEBHOOK_TRACK_ID })
        .where(eq(schema.gatewayTransactions.orderRef, orderRef))
    }
    return jsonResponse(chargePayload())
  }
  if (url.includes('/api/v1/get-payment-status/')) {
    const trackId = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1))
    // The attempt that failed is known by the provider: the answer about it
    // says that the money was not taken. The session of the payment knows
    // the attempt that came after it.
    const result = trackId === failedAttemptTrackId ? 'NOT CAPTURED' : statusResult
    return jsonResponse(paymentStatusPayload(trackId, result))
  }
  if (url.includes('/api/v1/get-payment-status?session_id=')) {
    // The provider is asked about the session of the payment: the session id
    // is a query parameter, and the track id is the last part of the path.
    return jsonResponse(paymentStatusPayload(TRACK_ID))
  }
  return jsonResponse({}, 404)
}

/**
 * The signature of a webhook of UPayments, computed here from the string the
 * provider signs and not from the connector, so a change in the signed string
 * breaks this test.
 */
function signWebhook(
  rawBody: string,
  timestamp: string,
  secret = UPAYMENTS_SANDBOX_SECRET_KEY,
  notificationUrl = NOTIFICATION_URL,
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(timestamp + 'POST' + notificationUrl + rawBody, 'utf8')
    .digest('base64')
}

/** The body of the webhook of a transaction of UPayments. */
function upaymentsWebhook(overrides?: {
  trackId?: string
  orderId?: string
  result?: string
  /**
   * Whether the provider says that nothing will change any more.
   *
   * A session that is not over may still be paid with another attempt.
   */
  terminal?: boolean
}): Record<string, unknown> {
  return {
    track_id: overrides?.trackId ?? TRACK_ID,
    // The provider names the order by an id of its own and echoes our own
    // reference in another field.
    order_id: overrides?.orderId ?? PROVIDER_ORDER_ID,
    requested_order_id: currentOrderRef,
    result: overrides?.result ?? 'CAPTURED',
    payment_id: 'PAY-987654',
    isTerminalStatus: overrides?.terminal ?? true,
  }
}

function buildCheckoutRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/billing/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function deliverWebhook(
  payload: Record<string, unknown>,
  options?: { signature?: string; secret?: string; timestamp?: string },
) {
  const rawBody = JSON.stringify(payload)
  const timestamp = options?.timestamp ?? String(Math.floor(Date.now() / 1000))
  const signature =
    options?.signature ??
    signWebhook(rawBody, timestamp, options?.secret ?? UPAYMENTS_SANDBOX_SECRET_KEY)

  return webhookPost(
    new NextRequest('http://localhost/api/billing/webhook/upayments', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Timestamp': timestamp,
        'X-Signature': signature,
      },
      body: rawBody,
    }),
    { params: Promise.resolve({ provider: 'upayments' }) },
  )
}

describe('the card checkout of the platform with UPayments (PGlite)', () => {
  const envKeys = [
    'MYFATOORAH_API_KEY',
    'MYFATOORAH_WEBHOOK_SECRET',
    'MYFATOORAH_MODE',
    'MYFATOORAH_BASE_CURRENCY',
    'TAP_SECRET_KEY',
    'TAP_SANDBOX_SECRET_KEY',
    'TAP_LIVE_SECRET_KEY',
    'TAP_MODE',
    'TAP_BASE_CURRENCY',
    'UPAYMENTS_SANDBOX_API_KEY',
    'UPAYMENTS_SANDBOX_SECRET_KEY',
    'UPAYMENTS_LIVE_API_KEY',
    'UPAYMENTS_LIVE_SECRET_KEY',
    'UPAYMENTS_MODE',
    'UPAYMENTS_BASE_CURRENCY',
    'NEXT_PUBLIC_APP_URL',
  ] as const

  /** The environment of the worker before this file changed it. */
  const savedEnv: Record<string, string | undefined> = {}

  beforeAll(async () => {
    for (const key of envKeys) {
      savedEnv[key] = process.env[key]
    }

    // UPayments is the only provider of this file: the other ones are not
    // configured, so the platform offers UPayments.
    delete process.env.MYFATOORAH_API_KEY
    delete process.env.MYFATOORAH_WEBHOOK_SECRET
    delete process.env.MYFATOORAH_MODE
    delete process.env.MYFATOORAH_BASE_CURRENCY
    delete process.env.TAP_SECRET_KEY
    delete process.env.TAP_SANDBOX_SECRET_KEY
    delete process.env.TAP_LIVE_SECRET_KEY
    delete process.env.TAP_MODE
    delete process.env.TAP_BASE_CURRENCY

    process.env.UPAYMENTS_SANDBOX_API_KEY = UPAYMENTS_SANDBOX_API_KEY
    process.env.UPAYMENTS_SANDBOX_SECRET_KEY = UPAYMENTS_SANDBOX_SECRET_KEY
    delete process.env.UPAYMENTS_LIVE_API_KEY
    delete process.env.UPAYMENTS_LIVE_SECRET_KEY
    process.env.UPAYMENTS_MODE = 'sandbox'
    process.env.UPAYMENTS_BASE_CURRENCY = 'KWD'
    // The url of the application decides where the provider sends its
    // webhook, and the signature of a notification covers it.
    process.env.NEXT_PUBLIC_APP_URL = APP_URL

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
          rowMode === 'array' ? { rowMode: 'array' } : undefined,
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
      // The account saved English: an account created without a language of
      // its own is Arabic now.
      language: 'en',
    })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'UPayments Checkout Store',
      slug: 'upayments-checkout-store',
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

    // The environment of the worker goes back to what it was: another file
    // that runs in the same worker must not find a provider of UPayments.
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }

    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue({ user: { accountId: ACCOUNT_ID } })
    currentOrderRef = ''
    statusResult = 'CAPTURED'
    statusTotalPrice = '50.000'
    statusCurrency = 'KWD'
    statusOrderRef = null
    failedAttemptTrackId = null
    chargeNamesTrackId = true
    chargeNamesSessionId = false
    chargeWritesProviderRefIntoRow = false
    recordedCheckoutBody = {}
    providerCalls = []

    await testDb.delete(schema.gatewayTransactions)
    await testDb.delete(schema.paymentDeposits)
    await testDb.delete(schema.pendingCompanies)
    await testDb.delete(schema.systemSettings)

    // The platform pays with one connector only: the one the super admin
    // chose as the primary one. There is no fallback.
    await testDb.insert(schema.systemSettings).values({
      key: PRIMARY_KEY,
      value: { provider: 'upayments' },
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
      })
      .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))
  })

  /** The checkout of the plan, and the reference of the order it made. */
  async function checkoutAndOrder() {
    const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { orderRef: string }
    currentOrderRef = body.orderRef
    return body.orderRef
  }

  describe('POST /api/billing/checkout', () => {
    it('starts the payment with UPayments and writes the row of the order', async () => {
      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))

      expect(res.status).toBe(200)
      const body = (await res.json()) as { redirectUrl?: string; orderRef?: string }
      expect(body.redirectUrl).toBe(
        'https://sandbox.upayments.com/pay/charge-9c1f0b3a-4f2e-4a71-9d0e-2f6a5c8b1d34',
      )

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(1)
      expect(rows[0].provider).toBe('upayments')
      expect(rows[0].connectionId).toBe(PLATFORM_CONNECTION_ID)
      expect(rows[0].providerRef).toBe(TRACK_ID)
      expect(rows[0].amount).toBe('50.000')
      expect(rows[0].currency).toBe('KWD')
      expect(rows[0].status).toBe('pending')

      // The body of the payment is the body the provider publishes.
      expect(recordedCheckoutBody.order).toEqual({
        id: body.orderRef,
        reference: body.orderRef,
        description: 'PosPay yearly plan',
        currency: 'KWD',
        amount: 50,
      })
      expect(recordedCheckoutBody.reference).toEqual({ id: body.orderRef })
      expect(recordedCheckoutBody.language).toBe('en')
      expect(recordedCheckoutBody.notificationUrl).toBe(NOTIFICATION_URL)
      expect(recordedCheckoutBody.returnUrl).toContain('/api/billing/return?orderRef=')
      expect(recordedCheckoutBody.customer).toEqual({
        uniqueId: body.orderRef,
        name: 'Billing Owner',
        email: 'billing@example.com',
        mobile: '+96550000001',
      })
    })

    it('writes no track id when the provider names none yet', async () => {
      chargeNamesTrackId = false

      await checkoutAndOrder()

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(1)
      expect(rows[0].providerRef).toBeNull()
    })

    it('keeps the reference a notification wrote while the charge was running', async () => {
      chargeWritesProviderRefIntoRow = true

      await checkoutAndOrder()

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(1)
      // The reference of the notification is never replaced by the one of
      // the answer of the charge.
      expect(rows[0].providerRef).toBe(WEBHOOK_TRACK_ID)
    })

    it('answers 503 when the connector of UPayments is not configured', async () => {
      delete process.env.UPAYMENTS_SANDBOX_API_KEY
      delete process.env.UPAYMENTS_SANDBOX_SECRET_KEY

      try {
        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(503)
        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('CARD_PAYMENT_UNAVAILABLE')

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows).toHaveLength(0)
      } finally {
        process.env.UPAYMENTS_SANDBOX_API_KEY = UPAYMENTS_SANDBOX_API_KEY
        process.env.UPAYMENTS_SANDBOX_SECRET_KEY = UPAYMENTS_SANDBOX_SECRET_KEY
      }
    })

    it('uses the live environment of the connector when the admin switched to it', async () => {
      process.env.UPAYMENTS_LIVE_API_KEY = UPAYMENTS_LIVE_API_KEY
      process.env.UPAYMENTS_LIVE_SECRET_KEY = UPAYMENTS_LIVE_SECRET_KEY
      await testDb.insert(schema.systemSettings).values({
        key: MODE_KEY,
        value: { upayments: 'live' },
      })

      try {
        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows).toHaveLength(1)
        expect(rows[0].connectionId).toBe(PLATFORM_LIVE_CONNECTION_ID)

        // The live environment talks to the live host of the provider.
        expect(
          providerCalls.some((url) => url.startsWith('https://uapi.upayments.com/')),
        ).toBe(true)
      } finally {
        delete process.env.UPAYMENTS_LIVE_API_KEY
        delete process.env.UPAYMENTS_LIVE_SECRET_KEY
      }
    })

    it('refuses the live environment while the keys of the live environment are missing', async () => {
      await testDb.insert(schema.systemSettings).values({
        key: MODE_KEY,
        value: { upayments: 'live' },
      })

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(503)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(0)
    })
  })

  describe('POST /api/billing/webhook/upayments', () => {
    it('applies a paid payment: the plan runs for a year and the company is unlocked', async () => {
      await checkoutAndOrder()

      const res = await deliverWebhook(upaymentsWebhook())
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')
      expect(rows[0].providerRef).toBe(TRACK_ID)

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('active')
      expect(subscription?.isPaid).toBe(true)
      expect(subscription?.subscribedPriceYearly).toBe('50.000')
      expect(subscription?.currentPeriodEnd).not.toBeNull()

      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.id, TENANT_ID),
      })
      expect(tenant?.status).toBe('active')
    })

    it('writes the track id of a payment the row knew nothing about', async () => {
      chargeNamesTrackId = false
      await checkoutAndOrder()

      const res = await deliverWebhook(upaymentsWebhook())
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')
      expect(rows[0].providerRef).toBe(TRACK_ID)
    })

    it('pays the attempt that carried the money, not the attempt the row knew', async () => {
      // The checkout is an attempt of its own: the row keeps its track id.
      await checkoutAndOrder()

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].providerRef).toBe(TRACK_ID)

      // The customer tried again and paid with another attempt: the
      // notification carries the track id of the attempt that paid.
      const res = await deliverWebhook(upaymentsWebhook({ trackId: TRACK_ID_B }))
      expect(res.status).toBe(200)

      const after = await testDb.select().from(schema.gatewayTransactions)
      expect(after[0].status).toBe('success')
      // The row now names the attempt the money came from.
      expect(after[0].providerRef).toBe(TRACK_ID_B)

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('active')
    })

    it('refuses a forged webhook with 401 and changes nothing', async () => {
      await checkoutAndOrder()

      const res = await deliverWebhook(upaymentsWebhook(), { signature: 'forged-signature' })
      expect(res.status).toBe(401)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
      expect(subscription?.currentPeriodEnd).toBeNull()
    })

    it('refuses a notification of another moment with 401', async () => {
      await checkoutAndOrder()

      const stale = String(Math.floor(Date.now() / 1000) - 301)
      const res = await deliverWebhook(upaymentsWebhook(), { timestamp: stale })
      expect(res.status).toBe(401)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')
    })

    it('fails a payment whose amount is not the amount of the order, and activates nothing', async () => {
      await checkoutAndOrder()
      statusTotalPrice = '49.999'

      const res = await deliverWebhook(upaymentsWebhook())
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('failed')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
      expect(subscription?.currentPeriodEnd).toBeNull()
    })

    it('flags a payment the provider says was refunded, and never fails it', async () => {
      await checkoutAndOrder()

      // The notification says the payment was captured, but the server of
      // the provider says the money went back: the server is the authority.
      statusResult = 'REFUND'
      const res = await deliverWebhook(upaymentsWebhook())
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      // The money was taken and given back: the row waits for a person,
      // it is never pushed into a failure.
      expect(rows[0].status).toBe('pending')
      expect(rows[0].reviewRequired).toBe(true)
      expect(rows[0].reviewReason).toBe('refund')
      expect(rows[0].activationBlocked).toBe(true)

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
    })

    it('writes the provider reference of a payment that waits for a review', async () => {
      await checkoutAndOrder()
      await testDb
        .update(schema.gatewayTransactions)
        .set({
          providerRef: null,
          activationBlocked: true,
          activationBlockedReason: 'refund',
        })
        .where(eq(schema.gatewayTransactions.orderRef, currentOrderRef))

      const res = await deliverWebhook(upaymentsWebhook())
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('needs_review')
      // The row knows now which attempt paid, so a person may settle it.
      expect(rows[0].providerRef).toBe(TRACK_ID)
    })

    it('names the attempt that paid when a payment waits for a review, not the attempt the row knew', async () => {
      await checkoutAndOrder()
      await testDb
        .update(schema.gatewayTransactions)
        .set({
          providerRef: TRACK_ID,
          activationBlocked: true,
          activationBlockedReason: 'refund',
        })
        .where(eq(schema.gatewayTransactions.orderRef, currentOrderRef))

      const res = await deliverWebhook(upaymentsWebhook({ trackId: TRACK_ID_B }))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('needs_review')
      expect(rows[0].providerRef).toBe(TRACK_ID_B)
    })

    it('closes the checkout of a payment the provider refused, and pays nothing', async () => {
      // The provider says that nothing will change any more: the session is
      // over, so the checkout is closed and the customer may start another
      // one. No money was taken, so nothing is granted.
      await checkoutAndOrder()
      statusResult = 'NOT CAPTURED'

      const res = await deliverWebhook(upaymentsWebhook())
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('cancelled')
      expect(rows[0].succeededAt).toBeNull()

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
    })

    it('never pays a payment the provider did not capture', async () => {
      await checkoutAndOrder()
      statusResult = 'PENDING'

      const res = await deliverWebhook(upaymentsWebhook())
      expect(res.status).toBe(200)

      // The session is over and the money was not taken: the checkout is
      // closed and nothing is granted.
      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('cancelled')
      expect(rows[0].succeededAt).toBeNull()

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
    })

    it('fails a payment whose currency is not the currency of the order', async () => {
      await checkoutAndOrder()
      statusCurrency = 'USD'

      const res = await deliverWebhook(upaymentsWebhook())
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('failed')
    })

    it('verifies a payment of the sandbox with the key of the sandbox, after the platform moved to the live environment', async () => {
      await checkoutAndOrder()

      process.env.UPAYMENTS_LIVE_API_KEY = UPAYMENTS_LIVE_API_KEY
      process.env.UPAYMENTS_LIVE_SECRET_KEY = UPAYMENTS_LIVE_SECRET_KEY
      await testDb.insert(schema.systemSettings).values({
        key: MODE_KEY,
        value: { upayments: 'live' },
      })

      try {
        const res = await deliverWebhook(upaymentsWebhook())
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('success')
        expect(rows[0].connectionId).toBe(PLATFORM_CONNECTION_ID)
      } finally {
        delete process.env.UPAYMENTS_LIVE_API_KEY
        delete process.env.UPAYMENTS_LIVE_SECRET_KEY
      }
    })
  })

  describe('the refund of UPayments (owner decision of 2026-12-06)', () => {
    it('flags the row of the charge for review and never changes its status', async () => {
      await checkoutAndOrder()
      await deliverWebhook(upaymentsWebhook())

      statusResult = 'REFUND'
      const res = await deliverWebhook(upaymentsWebhook({ result: 'REFUND' }))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(1)
      expect(rows[0].status).toBe('success')
      expect(rows[0].reviewRequired).toBe(true)
      expect(rows[0].reviewReason).toBe('refund')
      expect(rows[0].reviewFlaggedAt).not.toBeNull()
      expect(rows[0].activationBlocked).toBe(true)
      expect(rows[0].activationBlockedReason).toBe('refund')
      expect(rows[0].activationBlockedAt).not.toBeNull()
    })

    it('flags the row of a charge that carried no provider reference', async () => {
      // The charge named no track id, so the row of the order carries none.
      chargeNamesTrackId = false
      await checkoutAndOrder()

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].providerRef).toBeNull()

      // The refund is confirmed by the provider, and the provider names the
      // order of ours: the row is found by it.
      statusResult = 'REFUND'
      const res = await deliverWebhook(upaymentsWebhook({ result: 'REFUND' }))
      expect(res.status).toBe(200)

      const after = await testDb.select().from(schema.gatewayTransactions)
      expect(after).toHaveLength(1)
      expect(after[0].reviewRequired).toBe(true)
      expect(after[0].reviewReason).toBe('refund')
      expect(after[0].activationBlocked).toBe(true)
    })

    it('answers 503 when the connector is not set up for a refund', async () => {
      await checkoutAndOrder()
      delete process.env.UPAYMENTS_SANDBOX_API_KEY

      try {
        statusResult = 'REFUND'
        const res = await deliverWebhook(upaymentsWebhook({ result: 'REFUND' }))

        // The connector is not set up: the provider is asked again later.
        expect(res.status).toBe(503)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].reviewRequired).toBe(false)
        expect(rows[0].activationBlocked).toBe(false)
      } finally {
        process.env.UPAYMENTS_SANDBOX_API_KEY = UPAYMENTS_SANDBOX_API_KEY
      }
    })

    it('never flags a row of the live environment with a refund of the sandbox', async () => {
      process.env.UPAYMENTS_LIVE_API_KEY = UPAYMENTS_LIVE_API_KEY
      process.env.UPAYMENTS_LIVE_SECRET_KEY = UPAYMENTS_LIVE_SECRET_KEY
      process.env.UPAYMENTS_MODE = 'live'

      try {
        await checkoutAndOrder()

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].connectionId).toBe(PLATFORM_LIVE_CONNECTION_ID)

        // The refund is signed with the key of the sandbox: it says nothing
        // about a payment of the live environment.
        statusResult = 'REFUND'
        const res = await deliverWebhook(upaymentsWebhook({ result: 'REFUND' }))
        expect(res.status).toBe(401)

        const after = await testDb.select().from(schema.gatewayTransactions)
        expect(after[0].reviewRequired).toBe(false)
        expect(after[0].activationBlocked).toBe(false)
      } finally {
        delete process.env.UPAYMENTS_LIVE_API_KEY
        delete process.env.UPAYMENTS_LIVE_SECRET_KEY
        process.env.UPAYMENTS_MODE = 'sandbox'
      }
    })

    it('refuses a refund the provider does not confirm, and writes nothing', async () => {
      await checkoutAndOrder()
      await deliverWebhook(upaymentsWebhook())

      // The provider says the transaction was captured, not refunded: the
      // event is refused like an event of an unknown reference.
      statusResult = 'CAPTURED'
      const res = await deliverWebhook(upaymentsWebhook({ result: 'REFUND' }))
      expect(res.status).toBe(401)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].reviewRequired).toBe(false)
      expect(rows[0].activationBlocked).toBe(false)
    })

    it('refuses a forged refund without ever asking the provider', async () => {
      await checkoutAndOrder()
      await deliverWebhook(upaymentsWebhook())
      providerCalls = []

      const rawBody = JSON.stringify(upaymentsWebhook({ result: 'REFUND' }))
      const outcome = await handleGatewayWebhook(
        envWebhookConnectionSource,
        rawBody,
        new Headers({ 'X-Timestamp': String(Math.floor(Date.now() / 1000)), 'X-Signature': 'forged' }),
        {
          provider: 'upayments',
          ownerScope: 'platform',
          connectionIds: platformConnectionIds('upayments'),
        },
      )

      expect(outcome.kind).toBe('invalid_signature')
      expect(providerCalls).toHaveLength(0)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].reviewRequired).toBe(false)
      expect(rows[0].activationBlocked).toBe(false)
    })
  })

  describe('a payment that another payment already covered', () => {
    it('is a duplicate when another connector of the same environment paid for the plan', async () => {
      // Two connectors of one environment are two ways of paying for the same
      // plan: the second payment of the plan is a duplicate.
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'myfatoorah',
        ownerScope: 'platform',
        connectionId: 'platform:myfatoorah:sandbox',
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef: 'PP-MYFATOORAH-SANDBOX-ORDER',
        providerRef: 'inv-mf-sandbox-1',
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'success',
        succeededAt: new Date(),
      })

      await checkoutAndOrder()

      const res = await deliverWebhook(upaymentsWebhook())
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      const upayments = rows.find((row) => row.provider === 'upayments')!
      expect(upayments.status).toBe('duplicate')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
      expect(subscription?.currentPeriodEnd).toBeNull()
    })
  })

  describe('GET /api/billing/return', () => {
    it('asks the provider about the track id of the return url and applies the payment', async () => {
      chargeNamesTrackId = false
      await checkoutAndOrder()

      const res = await returnGet(
        new NextRequest(
          'http://localhost/api/billing/return?orderRef=' +
            encodeURIComponent(currentOrderRef) +
            '&track_id=' +
            TRACK_ID,
        ),
      )

      expect(res.status).toBe(307)
      const location = res.headers.get('location') ?? ''
      expect(location).toContain('payment=success')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')
      expect(rows[0].providerRef).toBe(TRACK_ID)
    })

    it('asks about the attempt of the return url, not the one the row knows', async () => {
      await checkoutAndOrder()

      const res = await returnGet(
        new NextRequest(
          'http://localhost/api/billing/return?orderRef=' +
            encodeURIComponent(currentOrderRef) +
            '&track_id=' +
            TRACK_ID_B,
        ),
      )

      expect(res.status).toBe(307)
      const location = res.headers.get('location') ?? ''
      expect(location).toContain('payment=success')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')
      expect(rows[0].providerRef).toBe(TRACK_ID_B)
    })

    it('never asks the provider about the payment id of the return url', async () => {
      // The status endpoint of UPayments takes a track id, a session id or an
      // encrypted invoice id. The payment id of the return url names no
      // attempt, and asking the provider about it answers "no such payment"
      // for a payment that exists.
      chargeNamesTrackId = false
      await checkoutAndOrder()

      const res = await returnGet(
        new NextRequest(
          'http://localhost/api/billing/return?orderRef=' +
            encodeURIComponent(currentOrderRef) +
            '&payment_id=PAY-987654&result=CAPTURED',
        ),
      )

      expect(res.status).toBe(307)

      // The provider was not asked about the payment id.
      expect(statusCalls().some((url) => url.includes('PAY-987654'))).toBe(false)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')
    })

    it('asks the provider about the session of the order when the row names no attempt', async () => {
      // The customer paid and the webhook never arrived: the row carries no
      // attempt, and the session of the payment is the reference the provider
      // can be asked with.
      chargeNamesTrackId = false
      chargeNamesSessionId = true
      await checkoutAndOrder()

      const res = await returnGet(
        new NextRequest(
          'http://localhost/api/billing/return?orderRef=' +
            encodeURIComponent(currentOrderRef),
        ),
      )

      expect(res.status).toBe(307)
      const location = res.headers.get('location') ?? ''
      expect(location).toContain('payment=success')

      // The provider was asked about the session of the payment.
      expect(statusCalls().some((url) => url.includes('session_id=' + SESSION_ID))).toBe(true)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')
      expect(rows[0].providerRef).toBe(TRACK_ID)
      // The session was read out of the address of the checkout, and it is
      // what the provider was asked about.
      expect(rows[0].providerSessionId).toBe(SESSION_ID)
    })

    it('reserves nothing when the provider is not asked at all', async () => {
      // The row carries no track id and the return url carries none: there
      // is nothing to ask the provider about.
      chargeNamesTrackId = false
      await checkoutAndOrder()

      const res = await returnGet(
        new NextRequest(
          'http://localhost/api/billing/return?orderRef=' +
            encodeURIComponent(currentOrderRef),
        ),
      )

      expect(res.status).toBe(307)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')
      // The throttle is not spent on a visit that asks nothing.
      expect(rows[0].lastCheckedAt).toBeNull()
    })

    it('writes nothing when the provider answers about another order', async () => {
      chargeNamesTrackId = false
      await checkoutAndOrder()
      statusOrderRef = 'PP-ANOTHER-ORDER'

      const res = await returnGet(
        new NextRequest(
          'http://localhost/api/billing/return?orderRef=' +
            encodeURIComponent(currentOrderRef) +
            '&track_id=' +
            TRACK_ID,
        ),
      )

      expect(res.status).toBe(307)
      const location = res.headers.get('location') ?? ''
      expect(location).toContain('payment=processing')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')
      expect(rows[0].providerRef).toBeNull()
    })

    /**
     * The url UPayments sends the customer back with after a payment.
     *
     * The parameters are glued to the reference of the order with a question
     * mark instead of being joined to the query with an ampersand, and the
     * reference of the attempt is named `track_id`.
     */
    function malformedReturnUrl(orderRef: string, attemptRef: string): string {
      return (
        'http://localhost/api/billing/return?orderRef=' +
        orderRef +
        '?track_id=' +
        attemptRef +
        '&result=CAPTURED&post_date=20261212'
      )
    }

    /** The urls the provider was asked about for the status of a payment. */
    function statusCalls(): string[] {
      return providerCalls.filter((url) => url.includes('/api/v1/get-payment-status'))
    }

    it('finds the order of a return url that glues its parameters to the reference', async () => {
      // The row carries no track id: the reference of the attempt only exists
      // in the return url, glued to the reference of the order.
      chargeNamesTrackId = false
      await checkoutAndOrder()

      const res = await returnGet(
        new NextRequest(malformedReturnUrl(currentOrderRef, SESSION_TRACK_ID)),
      )

      expect(res.status).toBe(307)
      const location = res.headers.get('location') ?? ''
      expect(location).toContain('payment=success')
      // The customer goes back to the page of the order, never to the whole
      // text of the url.
      expect(location).toContain('orderRef=' + currentOrderRef)

      // The provider was asked once, about the attempt the url named, and the
      // status it answered with is the status that was applied.
      expect(statusCalls()).toHaveLength(1)
      expect(statusCalls()[0]).toContain(SESSION_TRACK_ID)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')
      expect(rows[0].providerRef).toBe(SESSION_TRACK_ID)

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('active')
      expect(subscription?.currentPeriodEnd).not.toBeNull()

      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.id, TENANT_ID),
      })
      expect(tenant?.status).toBe('active')
    })

    it('never takes the status of the return url for the status of the payment', async () => {
      chargeNamesTrackId = false
      await checkoutAndOrder()
      // The url claims a captured payment; the provider says the attempt was
      // not captured.
      statusResult = 'NOT CAPTURED'

      const res = await returnGet(
        new NextRequest(malformedReturnUrl(currentOrderRef, SESSION_TRACK_ID)),
      )

      expect(res.status).toBe(307)
      const location = res.headers.get('location') ?? ''
      // The session is not over: the customer may pay the same checkout
      // again with another attempt, so the page says that the payment is
      // still open.
      expect(location).toContain('payment=processing')

      // The provider was asked, and its answer is the only status that counts.
      expect(statusCalls()).toHaveLength(1)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')
      expect(rows[0].succeededAt).toBeNull()

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
      expect(subscription?.currentPeriodEnd).toBeNull()

      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.id, TENANT_ID),
      })
      expect(tenant?.status).toBe('locked')
    })

    /**
     * The url UPayments sends the customer back with when the payment was
     * cancelled or failed.
     *
     * The stray question mark sits inside the value of the LAST parameter of
     * the query, and not inside the reference of the order.
     */
    function malformedCancelReturnUrl(orderRef: string, attemptRef: string): string {
      return (
        'http://localhost/api/billing/return?orderRef=' +
        orderRef +
        '&status=cancelled?track_id=' +
        attemptRef
      )
    }

    it('reads the attempt of a cancelled return url and never pays it', async () => {
      // The row carries no track id: the reference of the attempt only exists
      // in the return url, glued to the value of the last parameter.
      chargeNamesTrackId = false
      await checkoutAndOrder()
      // The provider says the attempt was not captured. The url says so too,
      // but only the answer of the provider decides.
      statusResult = 'CANCELED'

      const res = await returnGet(
        new NextRequest(malformedCancelReturnUrl(currentOrderRef, SESSION_TRACK_ID)),
      )

      expect(res.status).toBe(307)
      const location = res.headers.get('location') ?? ''
      // The attempt was cancelled, but the session is not over: the customer
      // may pay the same checkout again, so the page says that the payment
      // is still open.
      expect(location).toContain('payment=processing')
      // The customer goes back to the page of the order, never to the whole
      // text of the url.
      expect(location).toContain('orderRef=' + currentOrderRef)

      // The provider was asked once, about the attempt the url named.
      expect(statusCalls()).toHaveLength(1)
      expect(statusCalls()[0]).toContain(SESSION_TRACK_ID)

      // The row is open and never paid: nothing was activated.
      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')
      expect(rows[0].succeededAt).toBeNull()

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
      expect(subscription?.currentPeriodEnd).toBeNull()

      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.id, TENANT_ID),
      })
      expect(tenant?.status).toBe('locked')
    })

    it('pays a cancelled return url only when the provider captured the attempt', async () => {
      // The url says the payment was cancelled and the provider says the
      // money was captured: the answer of the provider is the only status
      // that counts.
      chargeNamesTrackId = false
      await checkoutAndOrder()
      statusResult = 'CAPTURED'

      const res = await returnGet(
        new NextRequest(malformedCancelReturnUrl(currentOrderRef, SESSION_TRACK_ID)),
      )

      expect(res.status).toBe(307)
      expect(res.headers.get('location') ?? '').toContain('payment=success')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')
      expect(rows[0].providerRef).toBe(SESSION_TRACK_ID)
    })
  })
  describe('a payment of the platform, attempt by attempt (review round 4)', () => {
    it('keeps the checkout of the platform open when one attempt failed', async () => {
      // UPayments names every attempt of a payment with a reference of its
      // own: a failed attempt is not a failed payment, and the customer of
      // the platform may pay the same checkout again with another attempt.
      await checkoutAndOrder()
      statusResult = 'NOT CAPTURED'

      const res = await deliverWebhook(
        upaymentsWebhook({ result: 'NOT CAPTURED', terminal: false }),
      )
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')

      // The plan is not paid and the company stays locked.
      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
    })

    it('asks the provider about the session of the payment when the attempt of the row failed', async () => {
      // The customer paid the checkout again after a failed attempt: the row
      // still carries the attempt that failed, and the provider is asked
      // about the session of the payment, which knows the attempt that paid.
      chargeNamesTrackId = true
      chargeNamesSessionId = true
      await checkoutAndOrder()

      await testDb
        .update(schema.gatewayTransactions)
        .set({ providerRef: TRACK_ID_B })
        .where(eq(schema.gatewayTransactions.orderRef, currentOrderRef))

      // The attempt that failed is known by the provider.
      failedAttemptTrackId = TRACK_ID_B

      const res = await returnGet(
        new NextRequest(
          'http://localhost/api/billing/return?orderRef=' + encodeURIComponent(currentOrderRef),
        ),
      )

      expect(res.status).toBe(307)
      expect(res.headers.get('location') ?? '').toContain('payment=success')

      // The provider was asked about the session of the payment, and not
      // about the attempt that failed.
      const statusUrls = providerCalls.filter((url) => url.includes('/api/v1/get-payment-status'))
      expect(statusUrls.some((url) => url.includes('session_id=' + SESSION_ID))).toBe(true)
      expect(statusUrls.some((url) => url.endsWith(TRACK_ID_B))).toBe(false)

      // The money of the customer is the plan of the company now.
      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')
      expect(rows[0].providerRef).toBe(TRACK_ID)

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('active')
    })
  })

})
