/** @jest-environment node */
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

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
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(),
}))

// PayHere cannot charge KWD (D6), so the real route refuses every card checkout. The
// reservation and pricing logic below is still live until PayHere is removed (D6 PR 4),
// so these tests let PayHere "accept" the platform currency; the last test does not.
let mockPayhereAcceptsPlatformCurrency = true
jest.mock('@/lib/payhere', () => {
  const actual = jest.requireActual('@/lib/payhere')
  return {
    ...actual,
    isPayhereConfigured: () => true,
    canPayhereCharge: (currency: string) => mockPayhereAcceptsPlatformCurrency || actual.canPayhereCharge(currency),
  }
})

import { POST as payhereCheckoutPost } from '@/app/api/payhere/checkout/route'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { PAYHERE_CONFIG } from '@/lib/payhere/config'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const TIER_BASIC_ID = '33333333-3333-4333-8333-333333333331'
const TIER_PRO_ID = '33333333-3333-4333-8333-333333333332'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'
const TRIAL_TENANT_ID = '22222222-2222-4222-8222-222222222223'
const TRIAL_SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444445'

function buildCheckoutRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/payhere/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** The merchant credentials the checkout hash is computed with in this test. */
const MERCHANT_ID = 'TEST_MERCHANT'
const MERCHANT_SECRET = 'test-secret-not-real'

/**
 * The PayHere checkout hash, computed here from the provider's specification
 * (md5 of merchantId + orderId + amount + currency + md5 of the merchant secret) and not
 * from the module under test, so a change in the wire format or in the hash breaks it.
 */
function computePayhereCheckoutHash(orderId: string, amount: string, currency: string): string {
  const secretHash = createHash('md5').update(MERCHANT_SECRET).digest('hex').toUpperCase()

  return createHash('md5')
    .update(MERCHANT_ID + orderId + amount + currency + secretHash)
    .digest('hex')
    .toUpperCase()
}

describe('POST /api/payhere/checkout pending reservation guard (PGlite)', () => {
  beforeAll(async () => {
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
      phone: '+94770000001',
    })

    await testDb.insert(schema.pricingTiers).values({
      id: TIER_BASIC_ID,
      name: 'basic',
      displayName: 'Basic',
      priceMonthly: '20.00',
      priceYearly: '200.00',
    })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'PayHere Checkout Test Store',
      slug: 'payhere-checkout-test-store',
      email: 'store@example.com',
      primaryOwnerId: ACCOUNT_ID,
    })

    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_BASIC_ID,
      status: 'active',
      billingCycle: 'monthly',
      currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-02-01T00:00:00.000Z'),
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue({ user: { accountId: ACCOUNT_ID } })
    await testDb.delete(schema.payhereTransactions)
  })

  it('second checkout for a subscription with a pending checkout is refused with 409 PAYMENT_IN_PROGRESS', async () => {
    const firstRes = await payhereCheckoutPost(
      buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID, billingCycle: 'monthly' })
    )
    expect(firstRes.status).toBe(200)

    const pendingAfterFirst = await testDb
      .select()
      .from(schema.payhereTransactions)
      .where(eq(schema.payhereTransactions.subscriptionId, SUBSCRIPTION_ID))
    expect(pendingAfterFirst).toHaveLength(1)
    expect(pendingAfterFirst[0].status).toBe('pending')

    const secondRes = await payhereCheckoutPost(
      buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID, billingCycle: 'monthly' })
    )
    expect(secondRes.status).toBe(409)

    const body = (await secondRes.json()) as {
      code?: string
      retryAfterSeconds?: unknown
    }
    expect(body.code).toBe('PAYMENT_IN_PROGRESS')
    expect(typeof body.retryAfterSeconds).toBe('number')
    expect(body.retryAfterSeconds as number).toBeGreaterThan(0)
    expect(body.retryAfterSeconds as number).toBeLessThanOrEqual(24 * 3600)

    const pendingAfterSecond = await testDb
      .select()
      .from(schema.payhereTransactions)
      .where(eq(schema.payhereTransactions.subscriptionId, SUBSCRIPTION_ID))
    expect(pendingAfterSecond).toHaveLength(1)
  })

  it('pending checkout older than the 24h reservation window does not block a new checkout', async () => {
    const expiredCreatedAt = new Date(Date.now() - 25 * 60 * 60 * 1000)

    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId: 'ORD-EXPIRED-PENDING-1',
      amount: '20.00',
      currency: 'LKR',
      status: 'pending',
      billingCycle: 'monthly',
      createdAt: expiredCreatedAt,
    })

    const res = await payhereCheckoutPost(
      buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID, billingCycle: 'monthly' })
    )
    expect(res.status).toBe(200)

    const rows = await testDb
      .select()
      .from(schema.payhereTransactions)
      .where(eq(schema.payhereTransactions.subscriptionId, SUBSCRIPTION_ID))
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.status === 'pending')).toBe(true)
  })

  it('trial subscription upgrade is charged the full new-tier price by card and reserves no wallet credit', async () => {
    await testDb.insert(schema.pricingTiers).values({
      id: TIER_PRO_ID,
      name: 'pro',
      displayName: 'Pro',
      priceMonthly: '40.00',
      priceYearly: '400.00',
      isActive: true,
    })

    await testDb.insert(schema.tenants).values({
      id: TRIAL_TENANT_ID,
      name: 'PayHere Trial Upgrade Store',
      slug: 'payhere-trial-upgrade-store',
      email: 'trial-store@example.com',
      primaryOwnerId: ACCOUNT_ID,
    })

    await testDb.insert(schema.subscriptions).values({
      id: TRIAL_SUBSCRIPTION_ID,
      tenantId: TRIAL_TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_BASIC_ID,
      status: 'trial',
      billingCycle: 'monthly',
    })

    await testDb
      .update(schema.accounts)
      .set({ walletBalance: '50.00' })
      .where(eq(schema.accounts.id, ACCOUNT_ID))

    const originalMerchantId = PAYHERE_CONFIG.merchantId
    const originalMerchantSecret = PAYHERE_CONFIG.merchantSecret

    try {
      PAYHERE_CONFIG.merchantId = MERCHANT_ID
      PAYHERE_CONFIG.merchantSecret = MERCHANT_SECRET

      const res = await payhereCheckoutPost(
        buildCheckoutRequest({
          subscriptionId: TRIAL_SUBSCRIPTION_ID,
          billingCycle: 'monthly',
          newTierId: TIER_PRO_ID,
        })
      )
      expect(res.status).toBe(200)

      const body = (await res.json()) as {
        orderId: string
        params: { amount: string; currency: string; hash: string }
      }

      // The wire string keeps the provider's two decimals, while the stored row keeps three.
      expect(body.params.amount).toBe('40.00')
      expect(body.params.currency).toBe(PLATFORM_BILLING_CURRENCY)
      // The hash signs the two-decimal wire amount, not the three-decimal stored one.
      expect(body.params.hash).toBe(
        computePayhereCheckoutHash(body.orderId, '40.00', PLATFORM_BILLING_CURRENCY),
      )
      expect(body.params.hash).not.toBe(
        computePayhereCheckoutHash(body.orderId, '40.000', PLATFORM_BILLING_CURRENCY),
      )

      const rows = await testDb
        .select()
        .from(schema.payhereTransactions)
        .where(eq(schema.payhereTransactions.subscriptionId, TRIAL_SUBSCRIPTION_ID))
      expect(rows).toHaveLength(1)
      expect(rows[0].status).toBe('pending')
      expect(rows[0].amount).toBe('40.000')
      expect(rows[0].walletCreditApplied).toBe('0.000')
      expect(rows[0].newTierId).toBe(TIER_PRO_ID)
    } finally {
      PAYHERE_CONFIG.merchantId = originalMerchantId
      PAYHERE_CONFIG.merchantSecret = originalMerchantSecret
      await testDb
        .update(schema.accounts)
        .set({ walletBalance: '0.00' })
        .where(eq(schema.accounts.id, ACCOUNT_ID))
    }
  })
  describe('free (zero-price) subscription upgrade', () => {
    const FREE_TIER_ID = '33333333-3333-4333-8333-333333333330'
    const FAR_FUTURE_END = new Date('2099-12-31T00:00:00.000Z')
    const DAY_MS = 24 * 60 * 60 * 1000

    async function seedFreeSubscription(periodEnd: Date): Promise<string> {
      await testDb.insert(schema.pricingTiers).values({
        id: FREE_TIER_ID,
        name: 'free-test',
        displayName: 'Free',
        priceMonthly: '0.00',
        priceYearly: '0.00',
      }).onConflictDoNothing()
      await testDb.insert(schema.pricingTiers).values({
        id: TIER_PRO_ID,
        name: 'pro',
        displayName: 'Pro',
        priceMonthly: '40.00',
        priceYearly: '400.00',
        isActive: true,
      }).onConflictDoNothing()

      const tenantId = randomUUID()
      const subscriptionId = randomUUID()
      await testDb.insert(schema.tenants).values({
        id: tenantId,
        name: `Free Store ${tenantId}`,
        slug: `free-store-${tenantId}`,
        email: `free-${tenantId}@example.com`,
        primaryOwnerId: ACCOUNT_ID,
      })
      await testDb.insert(schema.subscriptions).values({
        id: subscriptionId,
        tenantId,
        billingAccountId: ACCOUNT_ID,
        tierId: FREE_TIER_ID,
        status: 'active',
        billingCycle: 'monthly',
        currentPeriodStart: new Date(Date.now() - 5 * DAY_MS),
        currentPeriodEnd: periodEnd,
      })
      return subscriptionId
    }

    test.each([
      { scenario: 'free first company running to 2099', periodEnd: FAR_FUTURE_END },
      { scenario: 'free subscription from unused credit with a finite period', periodEnd: new Date(Date.now() + 25 * DAY_MS) },
    ])('$scenario: charged the full new-tier price by card and reserves no wallet credit', async ({ periodEnd }) => {
      const subscriptionId = await seedFreeSubscription(periodEnd)
      await testDb
        .update(schema.accounts)
        .set({ walletBalance: '100.00' })
        .where(eq(schema.accounts.id, ACCOUNT_ID))

      try {
        const res = await payhereCheckoutPost(
          buildCheckoutRequest({ subscriptionId, billingCycle: 'monthly', newTierId: TIER_PRO_ID })
        )
        expect(res.status).toBe(200)

        const rows = await testDb
          .select()
          .from(schema.payhereTransactions)
          .where(eq(schema.payhereTransactions.subscriptionId, subscriptionId))
        expect(rows).toHaveLength(1)
        expect(rows[0].amount).toBe('40.000')
        expect(rows[0].walletCreditApplied).toBe('0.000')
        expect(rows[0].newTierId).toBe(TIER_PRO_ID)
      } finally {
        await testDb
          .update(schema.accounts)
          .set({ walletBalance: '0.00' })
          .where(eq(schema.accounts.id, ACCOUNT_ID))
      }
    })

    it('paid subscription upgrade is still prorated and may use wallet credit', async () => {
      const subscriptionId = await seedFreeSubscription(new Date(Date.now() + 25 * DAY_MS))
      await testDb
        .update(schema.subscriptions)
        .set({ tierId: TIER_BASIC_ID })
        .where(eq(schema.subscriptions.id, subscriptionId))
      await testDb
        .update(schema.accounts)
        .set({ walletBalance: '5.00' })
        .where(eq(schema.accounts.id, ACCOUNT_ID))

      try {
        const res = await payhereCheckoutPost(
          buildCheckoutRequest({ subscriptionId, billingCycle: 'monthly', newTierId: TIER_PRO_ID })
        )
        expect(res.status).toBe(200)

        const rows = await testDb
          .select()
          .from(schema.payhereTransactions)
          .where(eq(schema.payhereTransactions.subscriptionId, subscriptionId))
        expect(rows).toHaveLength(1)
        expect(rows[0].walletCreditApplied).toBe('5.000')
        // Basic -> Pro difference is 20.00 per cycle, prorated over a 30-day period: well under the full 40.00
        const cardAmount = Number(rows[0].amount)
        expect(cardAmount).toBeGreaterThan(0)
        expect(cardAmount + 5).toBeLessThan(20)
      } finally {
        await testDb
          .update(schema.accounts)
          .set({ walletBalance: '0.00' })
          .where(eq(schema.accounts.id, ACCOUNT_ID))
      }
    })
  })

  // D6 (owner decision 2026-12-05): one yearly plan; a scheduled monthly switch no longer applies
  describe('renewal is yearly at the current plan price', () => {
    it('renewal checkout is yearly at the plan price even with a scheduled monthly switch', async () => {
      await testDb
        .update(schema.subscriptions)
        .set({ billingCycle: 'yearly', pendingBillingCycle: 'monthly' })
        .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))

      try {
        const res = await payhereCheckoutPost(
          buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID, billingCycle: 'yearly' })
        )
        expect(res.status).toBe(200)

        const rows = await testDb
          .select()
          .from(schema.payhereTransactions)
          .where(eq(schema.payhereTransactions.subscriptionId, SUBSCRIPTION_ID))
        expect(rows).toHaveLength(1)
        expect(rows[0].billingCycle).toBe('yearly')
        expect(rows[0].amount).toBe('50.000')
        expect(rows[0].newTierId).toBeNull()
      } finally {
        await testDb
          .update(schema.subscriptions)
          .set({ billingCycle: 'monthly', pendingBillingCycle: null })
          .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))
      }
    })
  })

  describe('card checkout while PayHere cannot charge the billing currency (KWD)', () => {
    afterEach(() => {
      mockPayhereAcceptsPlatformCurrency = true
    })

    it('refuses with 503 CARD_PAYMENT_UNAVAILABLE and writes no checkout row', async () => {
      mockPayhereAcceptsPlatformCurrency = false
      const before = await testDb.select().from(schema.payhereTransactions)

      const res = await payhereCheckoutPost(
        buildCheckoutRequest({ subscriptionId: SUBSCRIPTION_ID, billingCycle: 'monthly' })
      )

      expect(res.status).toBe(503)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('CARD_PAYMENT_UNAVAILABLE')
      const after = await testDb.select().from(schema.payhereTransactions)
      expect(after).toHaveLength(before.length)
    })
  })
})
