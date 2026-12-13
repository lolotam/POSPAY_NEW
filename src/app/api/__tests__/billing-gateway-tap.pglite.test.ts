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
import createChargeFixture from '@/lib/payments/gateways/__tests__/fixtures/tap/create-charge.json'
import chargeCapturedFixture from '@/lib/payments/gateways/__tests__/fixtures/tap/charge-captured.json'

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
import {
  envWebhookConnectionSource,
  platformConnectionIds,
} from '@/lib/payments/gateways/connections'
import { handleGatewayWebhook } from '@/lib/payments/gateways/webhook'
import type { GatewayFetch, GatewayHttpResponse } from '@/lib/payments/gateways/types'

// The fixtures of this file are the payloads Tap publishes in its own
// documentation, so a fixture can never drift into agreeing with our own
// mistakes:
// - Create a charge: https://developers.tap.company/reference/create-a-charge
// - Retrieve a charge: https://developers.tap.company/reference/retrieve-a-charges
// - Webhook and its signature: https://developers.tap.company/docs/webhook

// The keys are fake ones: no test ever reaches the provider.
const TAP_SANDBOX_SECRET_KEY = 'sk_test_fake_key_for_the_tests_only'
const TAP_LIVE_SECRET_KEY = 'sk_live_fake_key_for_the_tests_only'
const CHARGE_ID = 'chg_9BC7BDB6F8B4A8B'
const OTHER_CHARGE_ID = 'chg_0000000000000OTHER'
const REFUND_ID = 'rfd_4M7N2P'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'
const PLATFORM_CONNECTION_ID = 'platform:tap:sandbox'
const PLATFORM_LIVE_CONNECTION_ID = 'platform:tap:live'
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

let statusPayload: unknown = chargeCapturedFixture
let recordedCheckoutBody: Record<string, unknown> = {}
/** The reference of the order of the checkout that is running. */
let currentOrderRef = ''

/**
 * The answer of the provider for a captured charge of our own order.
 *
 * The reference of the order is the one of the checkout that is running: the
 * pipeline refuses a payment that the provider answers about another order.
 */
function capturedCharge(amount = 50): Record<string, unknown> {
  const fixture = chargeCapturedFixture as unknown as Record<string, unknown>
  return {
    ...fixture,
    amount,
    reference: {
      ...(fixture.reference as Record<string, unknown>),
      order: currentOrderRef,
    },
  }
}

/**
 * The answer of the provider about a charge that was captured right now.
 *
 * The moment of the capture is the moment of the money, and the window of
 * the duplicate payment is counted from it.
 */
function capturedChargeNow(amount = 50): Record<string, unknown> {
  const fixture = chargeCapturedFixture as unknown as Record<string, unknown>
  return {
    ...fixture,
    amount,
    reference: {
      ...(fixture.reference as Record<string, unknown>),
      order: currentOrderRef,
    },
    activities: [
      {
        id: 'act_2',
        created: Date.now(),
        status: 'CAPTURED',
        amount,
        currency: 'KWD',
      },
    ],
  }
}

/**
 * The answer of the provider about a refund.
 *
 * The charge of a refund is only ever read from this answer: the body of the
 * webhook is signed, and the charge it names is not part of the signature.
 */
let refundAnswer: { status: number; payload: unknown } = {
  status: 200,
  payload: {
    id: REFUND_ID,
    object: 'refund',
    charge_id: CHARGE_ID,
    status: 'REFUNDED',
    amount: 50,
    currency: 'KWD',
  },
}

/** The urls the provider was asked about. */
let providerCalls: string[] = []

const fakeFetch: GatewayFetch = async (url, init) => {
  providerCalls.push(url)
  // The other provider of the platform, used by the tests that make it the
  // primary one. It is never reached by the other tests.
  if (url.endsWith('/SendPayment')) {
    recordedCheckoutBody = JSON.parse(init?.body ?? '{}') as Record<string, unknown>
    return jsonResponse({
      IsSuccess: true,
      Data: { InvoiceId: 'inv-mf-1', InvoiceURL: 'https://pay.example/inv-mf-1' },
    })
  }
  if (url.endsWith('/GetPaymentStatus')) {
    return jsonResponse({
      IsSuccess: true,
      Data: {
        InvoiceId: 'inv-mf-1',
        InvoiceStatus: 'Paid',
        InvoiceValue: 50,
        CustomerReference: currentOrderRef,
      },
    })
  }
  if (url.endsWith('/charges') && init?.method === 'POST') {
    recordedCheckoutBody = JSON.parse(init.body ?? '{}') as Record<string, unknown>
    return jsonResponse(createChargeFixture)
  }
  if (url.includes('/charges/')) {
    return jsonResponse(statusPayload)
  }
  if (url.includes('/refunds/')) {
    return jsonResponse(refundAnswer.payload, refundAnswer.status)
  }
  return jsonResponse({}, 404)
}

/**
 * The signature of a webhook of Tap, computed here from the field order the
 * provider publishes and not from the connector, so a change in the canonical
 * string breaks this test.
 */
function signTapPayload(fields: {
  id: string
  amount: string
  currency: string
  gatewayReference: string
  paymentReference: string
  status: string
  created: string
}, secret = TAP_SANDBOX_SECRET_KEY): string {
  const canonical =
    'x_id' +
    fields.id +
    'x_amount' +
    fields.amount +
    'x_currency' +
    fields.currency +
    'x_gateway_reference' +
    fields.gatewayReference +
    'x_payment_reference' +
    fields.paymentReference +
    'x_status' +
    fields.status +
    'x_created' +
    fields.created
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex')
}

/** The body of the webhook of a charge of Tap. */
function tapWebhook(overrides?: {
  object?: string
  id?: string
  amount?: number
  status?: string
}): Record<string, unknown> {
  return {
    id: overrides?.id ?? CHARGE_ID,
    object: overrides?.object ?? 'charge',
    status: overrides?.status ?? 'CAPTURED',
    amount: overrides?.amount ?? 50,
    currency: 'KWD',
    reference: {
      gateway: 'gw_3S2D1F',
      payment: 'pay_9KJ8H2',
      order: 'PP-ORDER-1',
    },
    transaction: { created: 1730000000000 },
    activities: [
      { id: 'act_2', created: 1730000060000, status: 'CAPTURED', amount: 50, currency: 'KWD' },
    ],
  }
}

/**
 * The body of the webhook of a refund of Tap.
 *
 * The body carries the charge of the refund in a field the signature does not
 * cover: the charge of a refund is only ever read from the provider.
 */
function refundWebhook(overrides?: {
  id?: string
  chargeId?: string
  status?: string
}): Record<string, unknown> {
  return {
    id: overrides?.id ?? REFUND_ID,
    object: 'refund',
    status: overrides?.status ?? 'REFUNDED',
    amount: 50,
    currency: 'KWD',
    reference: {
      gateway: 'gw_3S2D1F',
      payment: 'pay_9KJ8H2',
    },
    created: 1730000090000,
    charge_id: overrides?.chargeId ?? CHARGE_ID,
  }
}

/** The signature of the body of a webhook. */
function signWebhook(
  payload: Record<string, unknown>,
  secret = TAP_SANDBOX_SECRET_KEY,
): string {
  const reference = (payload.reference ?? {}) as Record<string, unknown>
  const transaction = (payload.transaction ?? {}) as Record<string, unknown>
  const created = transaction.created ?? payload.created ?? ''
  return signTapPayload(
    {
      id: String(payload.id),
      // The amount is signed at the decimals of the currency.
      amount: String(payload.amount).split('.')[0] + '.000',
      currency: String(payload.currency),
      gatewayReference: typeof reference.gateway === 'string' ? reference.gateway : '',
      paymentReference: typeof reference.payment === 'string' ? reference.payment : '',
      status: String(payload.status),
      created: String(created),
    },
    secret,
  )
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
  signature?: string,
  provider = 'tap',
) {
  return webhookPost(
    new NextRequest('http://localhost/api/billing/webhook/' + provider, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'hashstring': signature ?? signWebhook(payload),
      },
      body: JSON.stringify(payload),
    }),
    { params: Promise.resolve({ provider }) },
  )
}

describe('the card checkout of the platform with Tap (PGlite)', () => {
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
  ] as const

  /** The environment of the worker before this file changed it. */
  const savedEnv: Record<string, string | undefined> = {}

  beforeAll(async () => {
    for (const key of envKeys) {
      savedEnv[key] = process.env[key]
    }

    // Tap is the only provider of this file: MyFatoorah is not configured, so
    // the platform offers Tap.
    delete process.env.MYFATOORAH_API_KEY
    delete process.env.MYFATOORAH_WEBHOOK_SECRET
    delete process.env.MYFATOORAH_MODE
    delete process.env.MYFATOORAH_BASE_CURRENCY

    process.env.TAP_SANDBOX_SECRET_KEY = TAP_SANDBOX_SECRET_KEY
    delete process.env.TAP_SECRET_KEY
    delete process.env.TAP_LIVE_SECRET_KEY
    process.env.TAP_MODE = 'sandbox'
    process.env.TAP_BASE_CURRENCY = 'KWD'

    // UPayments is not set up in this file: no webhook of it can be
    // verified, and the platform offers Tap alone.
    delete process.env.UPAYMENTS_SANDBOX_API_KEY
    delete process.env.UPAYMENTS_SANDBOX_SECRET_KEY
    delete process.env.UPAYMENTS_LIVE_API_KEY
    delete process.env.UPAYMENTS_LIVE_SECRET_KEY
    delete process.env.UPAYMENTS_MODE
    delete process.env.UPAYMENTS_BASE_CURRENCY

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
    })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Tap Checkout Store',
      slug: 'tap-checkout-store',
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
    // that runs in the same worker must not find a provider of Tap.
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
    statusPayload = chargeCapturedFixture
    recordedCheckoutBody = {}
    providerCalls = []
    currentOrderRef = ''
    refundAnswer = {
      status: 200,
      payload: {
        id: REFUND_ID,
        object: 'refund',
        charge_id: CHARGE_ID,
        status: 'REFUNDED',
        amount: 50,
        currency: 'KWD',
      },
    }

    await testDb.delete(schema.gatewayTransactions)
    await testDb.delete(schema.paymentDeposits)
    await testDb.delete(schema.pendingCompanies)
    await testDb.delete(schema.systemSettings)

    // The platform pays with one connector only: the one the super admin
    // chose as the primary one. There is no fallback.
    await testDb.insert(schema.systemSettings).values({
      key: PRIMARY_KEY,
      value: { provider: 'tap' },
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
    statusPayload = capturedCharge()
    return body.orderRef
  }

  describe('POST /api/billing/checkout', () => {
    it('starts the payment with the primary connector', async () => {
      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))

      expect(res.status).toBe(200)
      const body = (await res.json()) as { redirectUrl?: string; orderRef?: string }
      expect(body.redirectUrl).toBe('https://tap.company/pay/chg_9BC7BDB6F8B4A8B')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(1)
      expect(rows[0].provider).toBe('tap')
      expect(rows[0].connectionId).toBe(PLATFORM_CONNECTION_ID)
      expect(rows[0].providerRef).toBe(CHARGE_ID)
      expect(rows[0].amount).toBe('50.000')
      expect(rows[0].currency).toBe('KWD')
      expect(rows[0].status).toBe('pending')

      // The body of the payment is the body the provider publishes.
      expect(recordedCheckoutBody.amount).toBe(50)
      expect(recordedCheckoutBody.currency).toBe('KWD')
      expect(recordedCheckoutBody.source).toEqual({ id: 'src_all' })
      expect(recordedCheckoutBody.reference).toEqual({ order: body.orderRef })
      expect(recordedCheckoutBody.post).toEqual({
        url: 'http://localhost:3000/api/billing/webhook/tap',
      })
    })

    it('answers 503 when no primary connector was chosen', async () => {
      await testDb.delete(schema.systemSettings)

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(503)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('CARD_PAYMENT_UNAVAILABLE')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(0)
    })

    it('answers 503 when the primary connector is hidden from the customers', async () => {
      await testDb.insert(schema.systemSettings).values({
        key: 'payment_connector_visibility',
        value: { tap: false },
      })

      const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
      expect(res.status).toBe(503)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('CARD_PAYMENT_UNAVAILABLE')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(0)
    })

    it('never falls back to another connector when the primary one is not configured', async () => {
      // MyFatoorah is set up and visible, but Tap is the primary connector and
      // Tap has no key of its environment.
      process.env.MYFATOORAH_API_KEY = 'legacy_fake_key'
      process.env.MYFATOORAH_WEBHOOK_SECRET = 'legacy_fake_secret'
      process.env.MYFATOORAH_MODE = 'sandbox'
      process.env.MYFATOORAH_BASE_CURRENCY = 'KWD'
      delete process.env.TAP_SANDBOX_SECRET_KEY

      try {
        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(503)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows).toHaveLength(0)
      } finally {
        delete process.env.MYFATOORAH_API_KEY
        delete process.env.MYFATOORAH_WEBHOOK_SECRET
        delete process.env.MYFATOORAH_MODE
        delete process.env.MYFATOORAH_BASE_CURRENCY
        process.env.TAP_SANDBOX_SECRET_KEY = TAP_SANDBOX_SECRET_KEY
      }
    })

    it('uses the other connector when the admin made it the primary one', async () => {
      process.env.MYFATOORAH_API_KEY = 'legacy_fake_key'
      process.env.MYFATOORAH_WEBHOOK_SECRET = 'legacy_fake_secret'
      process.env.MYFATOORAH_MODE = 'sandbox'
      process.env.MYFATOORAH_BASE_CURRENCY = 'KWD'
      await testDb
        .update(schema.systemSettings)
        .set({ value: { provider: 'myfatoorah' } })
        .where(eq(schema.systemSettings.key, PRIMARY_KEY))

      try {
        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows).toHaveLength(1)
        expect(rows[0].provider).toBe('myfatoorah')
        expect(rows[0].connectionId).toBe('platform:myfatoorah:sandbox')
      } finally {
        delete process.env.MYFATOORAH_API_KEY
        delete process.env.MYFATOORAH_WEBHOOK_SECRET
        delete process.env.MYFATOORAH_MODE
        delete process.env.MYFATOORAH_BASE_CURRENCY
      }
    })

    it('answers 503 when the key of Tap belongs to another environment', async () => {
      const previous = process.env.TAP_SANDBOX_SECRET_KEY
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_live_fake_key_for_the_tests_only'
      try {
        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(503)
        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('CARD_PAYMENT_UNAVAILABLE')
      } finally {
        process.env.TAP_SANDBOX_SECRET_KEY = previous
      }

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows).toHaveLength(0)
    })

    it('uses the live environment of the connector when the admin switched to it', async () => {
      const previousAppUrl = process.env.NEXT_PUBLIC_APP_URL
      process.env.TAP_LIVE_SECRET_KEY = TAP_LIVE_SECRET_KEY
      // The live environment needs a real return url: the sandbox falls back
      // to the local one.
      process.env.NEXT_PUBLIC_APP_URL = 'https://pospay.example.com'
      await testDb.insert(schema.systemSettings).values({
        key: MODE_KEY,
        value: { tap: 'live' },
      })

      try {
        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].connectionId).toBe(PLATFORM_LIVE_CONNECTION_ID)
      } finally {
        delete process.env.TAP_LIVE_SECRET_KEY
        if (previousAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL
        else process.env.NEXT_PUBLIC_APP_URL = previousAppUrl
      }
    })
  })

  describe('POST /api/billing/webhook/[provider]', () => {
    it('applies a paid payment: the plan runs for a year and the company is unlocked', async () => {
      await checkoutAndOrder()

      const res = await deliverWebhook(tapWebhook())
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')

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

    it('refuses a forged webhook with 401 and changes nothing', async () => {
      await checkoutAndOrder()

      const res = await deliverWebhook(tapWebhook(), 'forged-signature')
      expect(res.status).toBe(401)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
      expect(subscription?.currentPeriodEnd).toBeNull()
    })

    it('fails a payment whose amount is not the amount of the order, and activates nothing', async () => {
      await checkoutAndOrder()
      statusPayload = capturedCharge(49.999)

      const res = await deliverWebhook(tapWebhook())
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('failed')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
      expect(subscription?.currentPeriodEnd).toBeNull()
    })

    it('answers 404 for a provider the platform does not know', async () => {
      const res = await deliverWebhook(tapWebhook(), undefined, 'nope')
      expect(res.status).toBe(404)
    })

    it('answers 503 for a provider that is not configured', async () => {
      // UPayments is implemented, but this file sets up no key of it: without
      // a secret no signature of it can be verified.
      const res = await deliverWebhook(tapWebhook(), undefined, 'upayments')
      expect(res.status).toBe(503)
    })

    it('verifies a payment of a row whose connection carries the old name of the sandbox', async () => {
      // The rows of PR #103 carry `platform:tap:test` in the id of their
      // connection: they keep resolving after the rename.
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'tap',
        ownerScope: 'platform',
        connectionId: 'platform:tap:test',
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef: 'PP-OLD-ID-ORDER',
        providerRef: CHARGE_ID,
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'pending',
      })

      currentOrderRef = 'PP-OLD-ID-ORDER'
      statusPayload = capturedCharge()

      const res = await deliverWebhook(tapWebhook())
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')
    })

    it('verifies a payment of the sandbox with the key of the sandbox, after the platform moved to the live environment', async () => {
      await checkoutAndOrder()

      // The admin switches the connector to the live environment while the
      // payment of the sandbox is still on its way.
      process.env.TAP_LIVE_SECRET_KEY = TAP_LIVE_SECRET_KEY
      await testDb.insert(schema.systemSettings).values({
        key: MODE_KEY,
        value: { tap: 'live' },
      })

      try {
        const res = await deliverWebhook(tapWebhook())
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows[0].status).toBe('success')
        expect(rows[0].connectionId).toBe(PLATFORM_CONNECTION_ID)
      } finally {
        delete process.env.TAP_LIVE_SECRET_KEY
      }
    })
  })

  describe('the refund of Tap (owner decision of 2026-12-06)', () => {
    it('flags the row of the charge for review and never changes its status', async () => {
      await checkoutAndOrder()
      await deliverWebhook(tapWebhook())

      const res = await deliverWebhook(refundWebhook())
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

      // The event is in the trail of the row.
      const events = (rows[0].events ?? []) as Array<Record<string, unknown>>
      expect(events.some((entry) => entry.outcome === 'refund')).toBe(true)

      // The charge of the refund was read from the provider, never from the
      // body of the webhook.
      expect(providerCalls.some((url) => url.includes('/refunds/' + REFUND_ID))).toBe(true)
    })

    it('believes the charge of the provider, not the one the body names', async () => {
      await checkoutAndOrder()
      await deliverWebhook(tapWebhook())

      // A second row of another payment of ours.
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'tap',
        ownerScope: 'platform',
        connectionId: PLATFORM_CONNECTION_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: null,
        orderRef: 'PP-OTHER-ORDER',
        providerRef: OTHER_CHARGE_ID,
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'success',
      })

      // The body of the webhook names another charge: the field is not signed,
      // so it never picks the row.
      const res = await deliverWebhook(refundWebhook({ chargeId: OTHER_CHARGE_ID }))
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      const flagged = rows.find((row) => row.orderRef !== 'PP-OTHER-ORDER')!
      const untouched = rows.find((row) => row.orderRef === 'PP-OTHER-ORDER')!

      expect(flagged.reviewRequired).toBe(true)
      expect(flagged.activationBlocked).toBe(true)
      expect(untouched.reviewRequired).toBe(false)
      expect(untouched.activationBlocked).toBe(false)
      expect(untouched.reviewFlaggedAt).toBeNull()
    })

    it('answers 401 and writes nothing when the provider names no charge', async () => {
      await checkoutAndOrder()
      await deliverWebhook(tapWebhook())

      refundAnswer = { status: 404, payload: {} }

      const res = await deliverWebhook(refundWebhook())
      expect(res.status).toBe(401)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].reviewRequired).toBe(false)
      expect(rows[0].activationBlocked).toBe(false)
      expect(rows[0].status).toBe('success')
    })

    it('answers 401 and writes nothing when the provider answers without a charge', async () => {
      await checkoutAndOrder()
      await deliverWebhook(tapWebhook())

      refundAnswer = {
        status: 200,
        payload: { id: REFUND_ID, object: 'refund', status: 'REFUNDED', amount: 50 },
      }

      const res = await deliverWebhook(refundWebhook())
      expect(res.status).toBe(401)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].reviewRequired).toBe(false)
      expect(rows[0].activationBlocked).toBe(false)
    })

    it('answers 401 and never asks the provider when the signature is forged', async () => {
      await checkoutAndOrder()
      await deliverWebhook(tapWebhook())
      providerCalls = []

      const res = await deliverWebhook(refundWebhook(), 'forged-signature')
      expect(res.status).toBe(401)

      expect(providerCalls.some((url) => url.includes('/refunds/'))).toBe(false)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].reviewRequired).toBe(false)
      expect(rows[0].activationBlocked).toBe(false)
    })

    it('never flags a row of the live environment with a refund of the sandbox', async () => {
      // The refund is signed with the key of the sandbox, so it belongs to
      // the sandbox. A row of the live environment is never touched by it,
      // even when the charge of the refund is the same.
      process.env.TAP_LIVE_SECRET_KEY = TAP_LIVE_SECRET_KEY

      try {
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'tap',
          ownerScope: 'platform',
          connectionId: PLATFORM_LIVE_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-LIVE-ORDER',
          providerRef: CHARGE_ID,
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'success',
        })

        const res = await deliverWebhook(refundWebhook())
        expect(res.status).toBe(401)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        const live = rows.find((row) => row.connectionId === PLATFORM_LIVE_CONNECTION_ID)!
        expect(live.reviewRequired).toBe(false)
        expect(live.activationBlocked).toBe(false)
        expect(live.reviewFlaggedAt).toBeNull()
      } finally {
        delete process.env.TAP_LIVE_SECRET_KEY
      }
    })

    it('flags the row of the environment that signed the refund, and only that one', async () => {
      process.env.TAP_LIVE_SECRET_KEY = TAP_LIVE_SECRET_KEY

      try {
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'tap',
          ownerScope: 'platform',
          connectionId: PLATFORM_LIVE_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-LIVE-ORDER',
          providerRef: CHARGE_ID,
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'success',
        })

        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'tap',
          ownerScope: 'platform',
          connectionId: PLATFORM_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-SANDBOX-ORDER',
          providerRef: CHARGE_ID,
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'success',
        })

        // The refund is signed with the key of the live environment.
        const payload = refundWebhook()
        const res = await deliverWebhook(
          payload,
          signWebhook(payload, TAP_LIVE_SECRET_KEY),
        )
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        const live = rows.find((row) => row.connectionId === PLATFORM_LIVE_CONNECTION_ID)!
        const sandbox = rows.find((row) => row.connectionId === PLATFORM_CONNECTION_ID)!

        expect(live.reviewRequired).toBe(true)
        expect(live.activationBlocked).toBe(true)
        expect(sandbox.reviewRequired).toBe(false)
        expect(sandbox.activationBlocked).toBe(false)
      } finally {
        delete process.env.TAP_LIVE_SECRET_KEY
      }
    })

    it('refuses a forged refund as a forged event, and never as an event of an unknown charge', async () => {
      // A provider that resolves the charge of a refund itself owns the
      // path of that refund: when no connection of it verifies the
      // signature, the event is refused there and never falls through to the
      // path that looks for a row by the references of an unsigned body.
      const payload = refundWebhook()
      const rawBody = JSON.stringify(payload)

      const outcome = await handleGatewayWebhook(
        envWebhookConnectionSource,
        rawBody,
        new Headers({ 'hashstring': 'forged-signature' }),
        {
          provider: 'tap',
          ownerScope: 'platform',
          connectionIds: platformConnectionIds('tap'),
        },
      )

      expect(outcome.kind).toBe('invalid_signature')

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows.every((row) => row.reviewRequired === false)).toBe(true)
    })

    it('keeps the first reason and the first moment when it is delivered again', async () => {
      // A delivery that comes later never rewrites the reason of the first
      // one: the trail of the row says what happened first.
      await checkoutAndOrder()
      await deliverWebhook(tapWebhook())

      const first = await deliverWebhook(refundWebhook())
      expect(first.status).toBe(200)

      const rowsAfterFirst = await testDb.select().from(schema.gatewayTransactions)
      const flaggedAt = rowsAfterFirst[0].reviewFlaggedAt
      const blockedAt = rowsAfterFirst[0].activationBlockedAt
      expect(rowsAfterFirst[0].reviewReason).toBe('refund')

      const second = await deliverWebhook(refundWebhook())
      expect(second.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].reviewReason).toBe('refund')
      expect(rows[0].activationBlockedReason).toBe('refund')
      expect(rows[0].reviewFlaggedAt).toEqual(flaggedAt)
      expect(rows[0].activationBlockedAt).toEqual(blockedAt)
    })

    it('is idempotent: the same refund delivered twice flags the row once', async () => {
      await checkoutAndOrder()
      await deliverWebhook(tapWebhook())

      const first = await deliverWebhook(refundWebhook())
      expect(first.status).toBe(200)

      const rowsAfterFirst = await testDb.select().from(schema.gatewayTransactions)
      expect(rowsAfterFirst[0].reviewRequired).toBe(true)

      const second = await deliverWebhook(refundWebhook())
      expect(second.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')
      expect(rows[0].reviewRequired).toBe(true)
      expect(rows[0].reviewReason).toBe('refund')
      expect(rows[0].activationBlocked).toBe(true)
      expect(rows[0].activationBlockedReason).toBe('refund')

      // The second delivery changes nothing of the state of the row: the flag
      // is the same flag, and both deliveries are in the trail.
      const events = (rows[0].events ?? []) as Array<Record<string, unknown>>
      expect(events.filter((entry) => entry.outcome === 'refund')).toHaveLength(2)
    })
  })

  describe('a payment that another payment already covered', () => {
    it('is a duplicate when another connector of the same environment paid for the plan', async () => {
      // Two connectors of the live environment are two ways of paying for
      // the same plan. The second payment of the plan is a duplicate: it
      // never adds months and never credits the wallet.
      process.env.TAP_LIVE_SECRET_KEY = TAP_LIVE_SECRET_KEY

      try {
        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'myfatoorah',
          ownerScope: 'platform',
          connectionId: 'platform:myfatoorah:live',
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-MYFATOORAH-LIVE-ORDER',
          providerRef: 'inv-mf-live-1',
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'success',
          succeededAt: new Date(),
        })

        await testDb.insert(schema.gatewayTransactions).values({
          provider: 'tap',
          ownerScope: 'platform',
          connectionId: PLATFORM_LIVE_CONNECTION_ID,
          accountId: ACCOUNT_ID,
          subscriptionId: SUBSCRIPTION_ID,
          orderRef: 'PP-TAP-LIVE-ORDER',
          providerRef: CHARGE_ID,
          amount: '50.000',
          currency: 'KWD',
          periodMonths: 12,
          status: 'pending',
        })

        currentOrderRef = 'PP-TAP-LIVE-ORDER'
        statusPayload = capturedChargeNow()

        const payload = {
          ...tapWebhook(),
          reference: {
            gateway: 'gw_3S2D1F',
            payment: 'pay_9KJ8H2',
            order: 'PP-TAP-LIVE-ORDER',
          },
        }

        const res = await deliverWebhook(payload, signWebhook(payload, TAP_LIVE_SECRET_KEY))
        expect(res.status).toBe(200)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        const tap = rows.find((row) => row.provider === 'tap')!
        expect(tap.status).toBe('duplicate')

        // The plan was not extended a second time.
        const subscription = await testDb.query.subscriptions.findFirst({
          where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
        })
        expect(subscription?.status).toBe('trial')
        expect(subscription?.currentPeriodEnd).toBeNull()
      } finally {
        delete process.env.TAP_LIVE_SECRET_KEY
      }
    })

    it('is a duplicate of a row that carries the old name of the sandbox', async () => {
      // The rows of the payments that started before the rename still carry
      // the old name of the sandbox. They are rows of the sandbox, so a
      // payment of the sandbox is a duplicate of them.
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'tap',
        ownerScope: 'platform',
        connectionId: 'platform:tap:test',
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef: 'PP-OLD-TEST-ORDER',
        providerRef: 'chg_OLDTESTCHARGE',
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'success',
        succeededAt: new Date(),
      })

      await checkoutAndOrder()
      statusPayload = capturedChargeNow()

      const res = await deliverWebhook(tapWebhook())
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      const sandbox = rows.find((row) => row.connectionId === PLATFORM_CONNECTION_ID)!
      expect(sandbox.status).toBe('duplicate')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
      expect(subscription?.currentPeriodEnd).toBeNull()
    })
  })

  describe('the currency of a payment', () => {
    it('fails a payment whose currency is not the currency of the order', async () => {
      // The amount of a dollar is signed at two decimals and the amount of
      // a dinar at three. The signature of the webhook is verified, and the
      // currency of the charge is then compared with the currency of the
      // order: a charge in dollars is not a payment of the plan.
      await checkoutAndOrder()

      const payload = { ...tapWebhook(), currency: 'USD' }
      const signature = signTapPayload({
        id: CHARGE_ID,
        amount: '50.00',
        currency: 'USD',
        gatewayReference: 'gw_3S2D1F',
        paymentReference: 'pay_9KJ8H2',
        status: 'CAPTURED',
        created: '1730000000000',
      })

      statusPayload = { ...capturedChargeNow(), currency: 'USD' }

      const res = await deliverWebhook(payload, signature)
      expect(res.status).toBe(200)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('failed')

      const subscription = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(subscription?.status).toBe('trial')
      expect(subscription?.currentPeriodEnd).toBeNull()
    })
  })

  describe('the provider of the webhook', () => {
    it('answers 503 when the environment of the connector cannot be read', async () => {
      // The environment of the connector is the environment of the account
      // that takes the money. A settings table that cannot be read leaves
      // it unknown, and an unknown environment takes no money at all.
      const settings = await import('@/lib/payments/gateways/settings')
      const spy = jest.spyOn(settings, 'readConnectorMode').mockResolvedValue(null)

      try {
        const res = await checkoutPost(buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID }))
        expect(res.status).toBe(503)

        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('CARD_PAYMENT_UNAVAILABLE')

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows).toHaveLength(0)
      } finally {
        spy.mockRestore()
      }
    })

    it('answers 503 when no webhook of Tap can be verified with the key of the sandbox', async () => {
      // A key of the live environment in the variable of the sandbox is a
      // key of another merchant: no signature can be verified with it, so
      // the provider is not configured for webhooks.
      const previous = process.env.TAP_SANDBOX_SECRET_KEY
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_live_fake_key_for_the_tests_only'
      delete process.env.TAP_LIVE_SECRET_KEY

      try {
        const res = await deliverWebhook(tapWebhook())
        expect(res.status).toBe(503)

        const rows = await testDb.select().from(schema.gatewayTransactions)
        expect(rows).toHaveLength(0)
      } finally {
        process.env.TAP_SANDBOX_SECRET_KEY = previous
      }
    })
  })

  describe('GET /api/billing/return', () => {
    it('redirects without asking the provider when the row has no provider reference yet', async () => {
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'tap',
        ownerScope: 'platform',
        connectionId: PLATFORM_CONNECTION_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef: 'PP-NO-PROVIDER-REF',
        providerRef: null,
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'pending',
      })

      const res = await returnGet(
        new NextRequest('http://localhost/api/billing/return?orderRef=PP-NO-PROVIDER-REF'),
      )

      expect(res.status).toBe(307)
      const location = res.headers.get('location') ?? ''
      expect(location).toContain('payment=processing')
      expect(location).toContain('orderRef=PP-NO-PROVIDER-REF')

      // Tap cannot look a payment up by our own reference: the provider is
      // never asked, and the row is not touched.
      expect(providerCalls).toHaveLength(0)
      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('pending')
      expect(rows[0].providerRef).toBeNull()
    })

    it('applies the payment of a return url that carries tap_id', async () => {
      const orderRef = await checkoutAndOrder()

      const res = await returnGet(
        new NextRequest(
          'http://localhost/api/billing/return?orderRef=' + orderRef + '&tap_id=' + CHARGE_ID,
        ),
      )

      expect(res.status).toBe(307)
      const location = res.headers.get('location') ?? ''
      expect(location).toContain('payment=success')
      expect(location).toContain('orderRef=' + orderRef)

      // Tap names the payment itself, not every attempt: the provider is
      // asked by the reference of the row, and the parameter of the url
      // changes nothing.
      expect(providerCalls.some((url) => url.includes('/charges/' + CHARGE_ID))).toBe(true)

      const rows = await testDb.select().from(schema.gatewayTransactions)
      expect(rows[0].status).toBe('success')
      expect(rows[0].providerRef).toBe(CHARGE_ID)
    })
  })
})
