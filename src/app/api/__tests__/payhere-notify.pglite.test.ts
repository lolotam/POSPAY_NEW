/** @jest-environment node */
import crypto from 'crypto'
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
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/billing/activate-company', () => ({
  activateCompanyFromPending: jest.fn(),
}))

import { POST as payhereNotifyPost } from '@/app/api/payhere/notify/route'
import { PAYHERE_CONFIG } from '@/lib/payhere/config'
import { logError } from '@/lib/ai/error-logger'
import { activateCompanyFromPending } from '@/lib/billing/activate-company'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const TIER_BASIC_ID = '33333333-3333-4333-8333-333333333331'
const TIER_PRO_ID = '33333333-3333-4333-8333-333333333332'
const TIER_FREE_ID = '33333333-3333-4333-8333-333333333330'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'

function computeMd5Sig(
  orderId: string,
  amount: string,
  currency: string,
  statusCode: string
): string {
  const secretHash = crypto
    .createHash('md5')
    .update(PAYHERE_CONFIG.merchantSecret)
    .digest('hex')
    .toUpperCase()

  return crypto
    .createHash('md5')
    .update(PAYHERE_CONFIG.merchantId + orderId + amount + currency + statusCode + secretHash)
    .digest('hex')
    .toUpperCase()
}

function buildWebhookRequest(params: {
  orderId: string
  amount: string
  currency?: string
  statusCode?: string
  md5sig?: string
  paymentId?: string
  method?: string
}): NextRequest {
  const currency = params.currency ?? 'LKR'
  const statusCode = params.statusCode ?? '2'
  const md5sig =
    params.md5sig ?? computeMd5Sig(params.orderId, params.amount, currency, statusCode)

  const formData = new FormData()
  formData.set('order_id', params.orderId)
  formData.set('payhere_amount', params.amount)
  formData.set('payhere_currency', currency)
  formData.set('status_code', statusCode)
  formData.set('md5sig', md5sig)
  formData.set('payment_id', params.paymentId ?? 'PH-PAY-001')
  formData.set('method', params.method ?? 'VISA')

  return new NextRequest('http://localhost/api/payhere/notify', {
    method: 'POST',
    body: formData,
  })
}

describe('POST /api/payhere/notify duplicate payment handling (PGlite)', () => {
  let originalMerchantId: string
  let originalMerchantSecret: string

  beforeAll(async () => {
    originalMerchantId = PAYHERE_CONFIG.merchantId
    originalMerchantSecret = PAYHERE_CONFIG.merchantSecret
    PAYHERE_CONFIG.merchantId = 'TEST_MERCHANT'
    PAYHERE_CONFIG.merchantSecret = 'test-secret-not-real'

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
      walletBalance: '100.00',
    })

    await testDb.insert(schema.pricingTiers).values([
      {
        id: TIER_FREE_ID,
        name: 'free-test',
        displayName: 'Free',
        priceMonthly: '0.00',
        priceYearly: '0.00',
      },
      {
        id: TIER_BASIC_ID,
        name: 'basic',
        displayName: 'Basic',
        priceMonthly: '20.00',
        priceYearly: '200.00',
      },
      {
        id: TIER_PRO_ID,
        name: 'pro',
        displayName: 'Pro',
        priceMonthly: '40.00',
        priceYearly: '400.00',
      },
    ])

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'PayHere Test Store',
      slug: 'payhere-test-store',
      email: 'store@example.com',
      primaryOwnerId: ACCOUNT_ID,
    })
  }, 240_000)

  afterAll(async () => {
    PAYHERE_CONFIG.merchantId = originalMerchantId
    PAYHERE_CONFIG.merchantSecret = originalMerchantSecret
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    await testDb.delete(schema.creditTransactions)
    await testDb.delete(schema.payhereTransactions)
    await testDb.delete(schema.pendingCompanies)
    await testDb.delete(schema.subscriptions)
    await testDb
      .update(schema.accounts)
      .set({ walletBalance: '100.00' })
      .where(eq(schema.accounts.id, ACCOUNT_ID))
    await testDb
      .update(schema.tenants)
      .set({ status: 'active', lockedAt: null, lockedReason: null })
      .where(eq(schema.tenants.id, TENANT_ID))
  })

  it('duplicate upgrade credits card amount to wallet and leaves subscription unchanged', async () => {
    const periodStart = new Date('2026-01-01T00:00:00.000Z')
    const periodEnd = new Date('2026-02-01T00:00:00.000Z')

    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_PRO_ID,
      status: 'active',
      billingCycle: 'monthly',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    })

    const subBefore = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })

    const orderId = 'ORD-DUP-UPGRADE-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount: '30.00',
      currency: 'LKR',
      status: 'pending',
      billingCycle: 'monthly',
      newTierId: TIER_PRO_ID,
      walletCreditApplied: '10.00',
    })

    const res = await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '30.00' }))
    expect(res.status).toBe(200)

    const txRow = await testDb.query.payhereTransactions.findFirst({
      where: eq(schema.payhereTransactions.orderId, orderId),
    })
    expect(txRow?.status).toBe('success')

    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(account?.walletBalance)).toBe(130)

    const credits = await testDb
      .select()
      .from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].type).toBe('credit')
    expect(credits[0].amount).toBe('30.000')
    expect(credits[0].description).toContain(orderId)

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.tierId).toBe(TIER_PRO_ID)
    expect(sub?.status).toBe('active')
    expect(sub?.currentPeriodStart?.toISOString()).toBe(subBefore?.currentPeriodStart?.toISOString())
    expect(sub?.currentPeriodEnd?.toISOString()).toBe(subBefore?.currentPeriodEnd?.toISOString())
  })

  it('newer paid sibling credits renewal amount to wallet and keeps subscription dates unchanged', async () => {
    const periodStart = new Date('2026-01-01T00:00:00.000Z')
    const periodEnd = new Date('2026-02-01T00:00:00.000Z')

    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_BASIC_ID,
      status: 'active',
      billingCycle: 'monthly',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    })

    const subBefore = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })

    const olderTime = new Date(Date.now() - 60 * 60 * 1000)
    const newerTime = new Date(Date.now() - 5 * 60 * 1000)
    const olderOrderId = 'ORD-OLDER-RENEW-1'

    await testDb.insert(schema.payhereTransactions).values([
      {
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderId: olderOrderId,
        amount: '30.00',
        currency: 'LKR',
        status: 'pending',
        billingCycle: 'monthly',
        newTierId: null,
        createdAt: olderTime,
      },
      {
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderId: 'ORD-NEWER-PAID-2',
        amount: '30.00',
        currency: 'LKR',
        status: 'success',
        billingCycle: 'monthly',
        newTierId: null,
        createdAt: newerTime,
      },
    ])

    const res = await payhereNotifyPost(buildWebhookRequest({ orderId: olderOrderId, amount: '30.00' }))
    expect(res.status).toBe(200)

    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(account?.walletBalance)).toBe(130)

    const credits = await testDb
      .select()
      .from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].type).toBe('credit')
    expect(credits[0].amount).toBe('30.000')

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.currentPeriodStart?.toISOString()).toBe(subBefore?.currentPeriodStart?.toISOString())
    expect(sub?.currentPeriodEnd?.toISOString()).toBe(subBefore?.currentPeriodEnd?.toISOString())
  })

  it('trial upgrade activates subscription with fresh period and does not credit wallet', async () => {
    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_PRO_ID,
      status: 'trial',
      billingCycle: 'monthly',
      currentPeriodStart: null,
      currentPeriodEnd: null,
    })

    const orderId = 'ORD-TRIAL-UPGRADE-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount: '30.00',
      currency: 'LKR',
      status: 'pending',
      billingCycle: 'monthly',
      newTierId: TIER_PRO_ID,
      walletCreditApplied: '0.00',
    })

    const res = await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '30.00' }))
    expect(res.status).toBe(200)

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.status).toBe('active')
    expect(sub?.tierId).toBe(TIER_PRO_ID)
    expect(sub?.currentPeriodStart).not.toBeNull()
    expect(sub?.currentPeriodEnd).not.toBeNull()

    // The company login checks the tenant's plan expiry, so it follows the new period end
    const tenant = await testDb.query.tenants.findFirst({ where: eq(schema.tenants.id, TENANT_ID) })
    expect(tenant?.planExpiresAt?.getTime()).toBe(sub?.currentPeriodEnd?.getTime())

    const credits = await testDb
      .select()
      .from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(0)

    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(account?.walletBalance)).toBe(100)
  })

  it('normal paid upgrade changes tier and debits applied wallet credit', async () => {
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

    const orderId = 'ORD-NORMAL-UPGRADE-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount: '30.00',
      currency: 'LKR',
      status: 'pending',
      billingCycle: 'monthly',
      newTierId: TIER_PRO_ID,
      walletCreditApplied: '10.00',
    })

    const res = await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '30.00' }))
    expect(res.status).toBe(200)

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.tierId).toBe(TIER_PRO_ID)

    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(account?.walletBalance)).toBe(90)

    const credits = await testDb
      .select()
      .from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].type).toBe('debit')
    expect(credits[0].amount).toBe('10.000')
  })

  it('second delivery of duplicate upgrade notification is idempotent', async () => {
    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_PRO_ID,
      status: 'active',
      billingCycle: 'monthly',
      currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-02-01T00:00:00.000Z'),
    })

    const orderId = 'ORD-IDEMPOTENT-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount: '30.00',
      currency: 'LKR',
      status: 'pending',
      billingCycle: 'monthly',
      newTierId: TIER_PRO_ID,
      walletCreditApplied: '10.00',
    })

    const firstRes = await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '30.00' }))
    const secondRes = await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '30.00' }))

    expect(firstRes.status).toBe(200)
    expect(secondRes.status).toBe(200)

    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(account?.walletBalance)).toBe(130)

    const credits = await testDb
      .select()
      .from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].type).toBe('credit')
  })

  it('bad signature returns 403 and leaves transaction pending and wallet unchanged', async () => {
    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_BASIC_ID,
      status: 'active',
      billingCycle: 'monthly',
    })

    const orderId = 'ORD-BAD-SIG-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount: '30.00',
      currency: 'LKR',
      status: 'pending',
      billingCycle: 'monthly',
      newTierId: TIER_PRO_ID,
      walletCreditApplied: '10.00',
    })

    const res = await payhereNotifyPost(
      buildWebhookRequest({ orderId, amount: '30.00', md5sig: 'BAD_SIGNATURE' })
    )
    expect(res.status).toBe(403)

    const txRow = await testDb.query.payhereTransactions.findFirst({
      where: eq(schema.payhereTransactions.orderId, orderId),
    })
    expect(txRow?.status).toBe('pending')

    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(account?.walletBalance)).toBe(100)
  })

  it('late upgrade whose reserved wallet credit was spent credits card amount to wallet and keeps plan and tenant lock', async () => {
    await testDb
      .update(schema.accounts)
      .set({ walletBalance: '5.00' })
      .where(eq(schema.accounts.id, ACCOUNT_ID))

    await testDb
      .update(schema.tenants)
      .set({
        status: 'locked',
        lockedAt: new Date('2026-01-15T00:00:00.000Z'),
        lockedReason: 'subscription_expired',
      })
      .where(eq(schema.tenants.id, TENANT_ID))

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

    const subBefore = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })

    const orderId = 'ORD-LATE-UPGRADE-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount: '30.00',
      currency: 'LKR',
      status: 'pending',
      billingCycle: 'monthly',
      newTierId: TIER_PRO_ID,
      walletCreditApplied: '10.00',
    })

    const res = await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '30.00' }))
    expect(res.status).toBe(200)

    const txRow = await testDb.query.payhereTransactions.findFirst({
      where: eq(schema.payhereTransactions.orderId, orderId),
    })
    expect(txRow?.status).toBe('success')

    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(account?.walletBalance)).toBe(35)

    const credits = await testDb
      .select()
      .from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].type).toBe('credit')
    expect(credits[0].amount).toBe('30.000')
    expect(credits[0].description).toContain(orderId)

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.tierId).toBe(TIER_BASIC_ID)
    expect(sub?.status).toBe('active')
    expect(sub?.currentPeriodStart?.toISOString()).toBe(subBefore?.currentPeriodStart?.toISOString())
    expect(sub?.currentPeriodEnd?.toISOString()).toBe(subBefore?.currentPeriodEnd?.toISOString())

    const tenant = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.id, TENANT_ID),
    })
    expect(tenant?.status).toBe('locked')
    expect(tenant?.lockedReason).toBe('subscription_expired')
  })

  // PGlite runs queries on one connection, so this proves at-most-once processing through the atomic status transition, not row-lock behaviour under real concurrency.
  it('two concurrent deliveries of the same successful notify apply the payment once', async () => {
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

    const orderId = 'ORD-CONCURRENT-UPGRADE-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount: '40.00',
      currency: 'LKR',
      status: 'pending',
      billingCycle: 'monthly',
      newTierId: TIER_PRO_ID,
      walletCreditApplied: '0.00',
    })

    const [res1, res2] = await Promise.all([
      payhereNotifyPost(buildWebhookRequest({ orderId, amount: '40.00' })),
      payhereNotifyPost(buildWebhookRequest({ orderId, amount: '40.00' })),
    ])

    expect(res1.status).toBe(200)
    expect(res2.status).toBe(200)

    const txRow = await testDb.query.payhereTransactions.findFirst({
      where: eq(schema.payhereTransactions.orderId, orderId),
    })
    expect(txRow?.status).toBe('success')

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.tierId).toBe(TIER_PRO_ID)

    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(account?.walletBalance)).toBe(100)

    const credits = await testDb
      .select()
      .from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(0)
  })
  const DAY_MS = 24 * 60 * 60 * 1000

  test.each([
    {
      scenario: 'free first company running to 2099',
      periodEnd: new Date('2099-12-31T00:00:00.000Z'),
      billingCycle: 'monthly',
      amount: '40.00',
    },
    {
      scenario: 'free subscription from unused credit with a finite period',
      periodEnd: new Date(Date.now() + 25 * DAY_MS),
      billingCycle: 'monthly',
      amount: '40.00',
    },
    {
      scenario: 'free first company upgrading to a yearly plan',
      periodEnd: new Date('2099-12-31T00:00:00.000Z'),
      billingCycle: 'yearly',
      amount: '400.00',
    },
  ])('$scenario: card payment restarts the period from now and touches no wallet funds', async ({ periodEnd, billingCycle, amount }) => {
    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_FREE_ID,
      status: 'active',
      billingCycle: 'monthly',
      currentPeriodStart: new Date(Date.now() - 5 * DAY_MS),
      currentPeriodEnd: periodEnd,
    })

    const orderId = `ORD-FREE-UPGRADE-${billingCycle}-${periodEnd.getFullYear()}`
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount,
      currency: 'LKR',
      status: 'pending',
      billingCycle,
      newTierId: TIER_PRO_ID,
      walletCreditApplied: '0.00',
    })

    const res = await payhereNotifyPost(buildWebhookRequest({ orderId, amount }))
    expect(res.status).toBe(200)

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.status).toBe('active')
    expect(sub?.tierId).toBe(TIER_PRO_ID)
    expect(sub?.billingCycle).toBe(billingCycle)

    const start = sub?.currentPeriodStart as Date
    const end = sub?.currentPeriodEnd as Date
    // The timestamp columns carry no zone, so a read back can be shifted by the local UTC offset
    // (up to 14h); one day of tolerance still separates "now" from the old 2099 / 5-days-ago start.
    expect(Math.abs(start.getTime() - Date.now())).toBeLessThan(DAY_MS)
    const expectedEnd = new Date(start)
    if (billingCycle === 'yearly') expectedEnd.setFullYear(expectedEnd.getFullYear() + 1)
    else expectedEnd.setMonth(expectedEnd.getMonth() + 1)
    expect(end.getTime()).toBe(expectedEnd.getTime())

    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(account?.walletBalance)).toBe(100)
    const credits = await testDb
      .select()
      .from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(0)
  })

  it('paid to paid upgrade keeps the existing billing period dates', async () => {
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

    const subBefore = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })

    const orderId = 'ORD-PAID-TO-PAID-DATES-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount: '20.00',
      currency: 'LKR',
      status: 'pending',
      billingCycle: 'monthly',
      newTierId: TIER_PRO_ID,
      walletCreditApplied: '0.00',
    })

    const res = await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '20.00' }))
    expect(res.status).toBe(200)

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.tierId).toBe(TIER_PRO_ID)
    expect(sub?.currentPeriodStart?.toISOString()).toBe(subBefore?.currentPeriodStart?.toISOString())
    expect(sub?.currentPeriodEnd?.toISOString()).toBe(subBefore?.currentPeriodEnd?.toISOString())
  })

  it('unconfigured PayHere refuses a webhook signed with the empty secret (PB2)', async () => {
    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_BASIC_ID,
      status: 'active',
      billingCycle: 'monthly',
    })

    const orderId = 'ORD-UNCONFIGURED-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount: '30.00',
      currency: 'LKR',
      status: 'pending',
      billingCycle: 'monthly',
      newTierId: TIER_PRO_ID,
      walletCreditApplied: '10.00',
    })

    const prevMerchantId = PAYHERE_CONFIG.merchantId
    const prevMerchantSecret = PAYHERE_CONFIG.merchantSecret
    try {
      PAYHERE_CONFIG.merchantId = ''
      PAYHERE_CONFIG.merchantSecret = ''

      const res = await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '30.00' }))
      expect(res.status).toBe(503)
    } finally {
      PAYHERE_CONFIG.merchantId = prevMerchantId
      PAYHERE_CONFIG.merchantSecret = prevMerchantSecret
    }

    const txRow = await testDb.query.payhereTransactions.findFirst({
      where: eq(schema.payhereTransactions.orderId, orderId),
    })
    expect(txRow?.status).toBe('pending')

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.tierId).toBe(TIER_BASIC_ID)
    expect(sub?.status).toBe('active')

    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(account?.walletBalance)).toBe(100)
  })

  it('marks payment failed on one-minor-unit amount mismatch and leaves subscription and wallet unchanged', async () => {
    const periodStart = new Date('2026-01-01T00:00:00.000Z')
    const periodEnd = new Date('2026-02-01T00:00:00.000Z')

    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_BASIC_ID,
      status: 'active',
      billingCycle: 'monthly',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    })

    const subBefore = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })

    const orderId = 'ORD-AMT-MISMATCH-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount: '20.00',
      currency: 'LKR',
      status: 'pending',
      billingCycle: 'monthly',
      newTierId: TIER_PRO_ID,
      walletCreditApplied: '0.00',
    })

    await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '20.01', currency: 'LKR', statusCode: '2' }))

    const txRow = await testDb.query.payhereTransactions.findFirst({
      where: eq(schema.payhereTransactions.orderId, orderId),
    })
    expect(txRow?.status).toBe('failed')
    expect(txRow?.statusMessage).toMatch(/^Amount mismatch/)

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.tierId).toBe(TIER_BASIC_ID)
    expect(sub?.status).toBe('active')
    expect(sub?.currentPeriodStart?.toISOString()).toBe(subBefore?.currentPeriodStart?.toISOString())
    expect(sub?.currentPeriodEnd?.toISOString()).toBe(subBefore?.currentPeriodEnd?.toISOString())

    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(account?.walletBalance)).toBe(100)

    const credits = await testDb
      .select()
      .from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(0)
  })

  it('marks payment failed on currency mismatch and leaves subscription unchanged', async () => {
    const periodStart = new Date('2026-01-01T00:00:00.000Z')
    const periodEnd = new Date('2026-02-01T00:00:00.000Z')

    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_BASIC_ID,
      status: 'active',
      billingCycle: 'monthly',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    })

    const subBefore = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })

    const orderId = 'ORD-CCY-MISMATCH-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount: '20.00',
      currency: 'LKR',
      status: 'pending',
      billingCycle: 'monthly',
      newTierId: TIER_PRO_ID,
      walletCreditApplied: '0.00',
    })

    await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '20.00', currency: 'USD', statusCode: '2' }))

    const txRow = await testDb.query.payhereTransactions.findFirst({
      where: eq(schema.payhereTransactions.orderId, orderId),
    })
    expect(txRow?.status).toBe('failed')
    expect(txRow?.statusMessage).toMatch(/^Currency mismatch/)

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.tierId).toBe(TIER_BASIC_ID)
    expect(sub?.status).toBe('active')
    expect(sub?.currentPeriodStart?.toISOString()).toBe(subBefore?.currentPeriodStart?.toISOString())
    expect(sub?.currentPeriodEnd?.toISOString()).toBe(subBefore?.currentPeriodEnd?.toISOString())
  })

  it('records chargeback after success renewal, logs error, and ignores replayed success notify', async () => {
    const periodStart = new Date('2026-01-01T00:00:00.000Z')
    const periodEnd = new Date('2026-02-01T00:00:00.000Z')

    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_BASIC_ID,
      status: 'active',
      billingCycle: 'monthly',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    })

    const orderId = 'ORD-CHARGEBACK-AFTER-SUCCESS-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount: '20.00',
      currency: 'LKR',
      status: 'pending',
      billingCycle: 'monthly',
      newTierId: null,
      walletCreditApplied: '0.00',
    })

    const successReq = buildWebhookRequest({ orderId, amount: '20.00', currency: 'LKR', statusCode: '2' })
    const successRes = await payhereNotifyPost(successReq)
    expect(successRes.status).toBe(200)

    const subAfterSuccess = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    const accountAfterSuccess = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    const creditsAfterSuccess = await testDb
      .select()
      .from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))

    ;(logError as jest.Mock).mockClear()

    const chargebackRes = await payhereNotifyPost(
      buildWebhookRequest({ orderId, amount: '20.00', currency: 'LKR', statusCode: '-3' })
    )
    expect(chargebackRes.status).toBe(200)

    const txAfterChargeback = await testDb.query.payhereTransactions.findFirst({
      where: eq(schema.payhereTransactions.orderId, orderId),
    })
    expect(txAfterChargeback?.status).toBe('charged_back')
    expect(logError).toHaveBeenCalled()

    const subAfterChargeback = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(subAfterChargeback?.tierId).toBe(subAfterSuccess?.tierId)
    expect(subAfterChargeback?.status).toBe(subAfterSuccess?.status)
    expect(subAfterChargeback?.currentPeriodStart?.toISOString()).toBe(
      subAfterSuccess?.currentPeriodStart?.toISOString()
    )
    expect(subAfterChargeback?.currentPeriodEnd?.toISOString()).toBe(
      subAfterSuccess?.currentPeriodEnd?.toISOString()
    )

    const accountAfterChargeback = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(accountAfterChargeback?.walletBalance)).toBe(Number(accountAfterSuccess?.walletBalance))

    // Replay the original success notification
    await payhereNotifyPost(
      buildWebhookRequest({ orderId, amount: '20.00', currency: 'LKR', statusCode: '2' })
    )

    const txAfterReplay = await testDb.query.payhereTransactions.findFirst({
      where: eq(schema.payhereTransactions.orderId, orderId),
    })
    expect(txAfterReplay?.status).toBe('charged_back')

    const subAfterReplay = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(subAfterReplay?.currentPeriodStart?.toISOString()).toBe(
      subAfterSuccess?.currentPeriodStart?.toISOString()
    )
    expect(subAfterReplay?.currentPeriodEnd?.toISOString()).toBe(
      subAfterSuccess?.currentPeriodEnd?.toISOString()
    )

    const accountAfterReplay = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(accountAfterReplay?.walletBalance)).toBe(Number(accountAfterSuccess?.walletBalance))

    const creditsAfterReplay = await testDb
      .select()
      .from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))
    expect(creditsAfterReplay).toHaveLength(creditsAfterSuccess.length)
  })

  it('retries activateCompanyFromPending on duplicate success notify only when pending company is pending_payment', async () => {
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000)

    const [pendingCompany] = await testDb
      .insert(schema.pendingCompanies)
      .values({
        accountId: ACCOUNT_ID,
        name: 'Pending Retry Co',
        slug: 'pending-retry-co',
        businessType: 'retail',
        country: 'LK',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '24h',
        tierId: TIER_BASIC_ID,
        billingCycle: 'monthly',
        status: 'pending_payment',
        expiresAt,
      })
      .returning()

    const orderIdPending = 'ORD-PENDING-RETRY-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      pendingCompanyId: pendingCompany.id,
      orderId: orderIdPending,
      amount: '20.00',
      currency: 'LKR',
      status: 'success',
      billingCycle: 'monthly',
    })

    await payhereNotifyPost(
      buildWebhookRequest({ orderId: orderIdPending, amount: '20.00', currency: 'LKR', statusCode: '2' })
    )
    expect(activateCompanyFromPending).toHaveBeenCalledTimes(1)

    ;(activateCompanyFromPending as jest.Mock).mockClear()

    const [approvedCompany] = await testDb
      .insert(schema.pendingCompanies)
      .values({
        accountId: ACCOUNT_ID,
        name: 'Already Approved Co',
        slug: 'already-approved-co',
        businessType: 'retail',
        country: 'LK',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '24h',
        tierId: TIER_BASIC_ID,
        billingCycle: 'monthly',
        status: 'approved',
        expiresAt,
      })
      .returning()

    const orderIdApproved = 'ORD-PENDING-RETRY-2'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      pendingCompanyId: approvedCompany.id,
      orderId: orderIdApproved,
      amount: '20.00',
      currency: 'LKR',
      status: 'success',
      billingCycle: 'monthly',
    })

    await payhereNotifyPost(
      buildWebhookRequest({ orderId: orderIdApproved, amount: '20.00', currency: 'LKR', statusCode: '2' })
    )
    expect(activateCompanyFromPending).not.toHaveBeenCalled()
  })

  it('leaves already charged_back payment unchanged when receiving success notify', async () => {
    const periodStart = new Date('2026-01-01T00:00:00.000Z')
    const periodEnd = new Date('2026-02-01T00:00:00.000Z')

    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_BASIC_ID,
      status: 'active',
      billingCycle: 'monthly',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    })

    const subBefore = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })

    const orderId = 'ORD-ALREADY-CHARGED-BACK-1'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderId,
      amount: '20.00',
      currency: 'LKR',
      status: 'charged_back',
      billingCycle: 'monthly',
      newTierId: TIER_PRO_ID,
      walletCreditApplied: '0.00',
    })

    await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '20.00', currency: 'LKR', statusCode: '2' }))

    const txRow = await testDb.query.payhereTransactions.findFirst({
      where: eq(schema.payhereTransactions.orderId, orderId),
    })
    expect(txRow?.status).toBe('charged_back')

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.tierId).toBe(TIER_BASIC_ID)
    expect(sub?.status).toBe('active')
    expect(sub?.currentPeriodStart?.toISOString()).toBe(subBefore?.currentPeriodStart?.toISOString())
    expect(sub?.currentPeriodEnd?.toISOString()).toBe(subBefore?.currentPeriodEnd?.toISOString())

    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_ID),
    })
    expect(Number(account?.walletBalance)).toBe(100)

    const credits = await testDb
      .select()
      .from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(0)
  })

  it('a pending notification does not reopen a checkout cancelled by migration 0134', async () => {
    const orderId = 'ORD-CANCELLED-BY-0134'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      orderId,
      amount: '4.646',
      currency: 'KWD',
      status: 'cancelled',
      billingCycle: 'monthly',
      walletCreditApplied: '0.931',
    })

    const res = await payhereNotifyPost(
      buildWebhookRequest({ orderId, amount: '4990.00', currency: 'LKR', statusCode: '0' })
    )
    expect(res.status).toBe(200)

    const txRow = await testDb.query.payhereTransactions.findFirst({
      where: eq(schema.payhereTransactions.orderId, orderId),
    })
    // Still cancelled, so it holds no wallet reservation
    expect(txRow?.status).toBe('cancelled')

    // A late success (in the old currency) neither reopens nor applies it
    await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '4990.00', currency: 'LKR', statusCode: '2' }))
    await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '4990.00', currency: 'LKR', statusCode: '0' }))
    const afterLate = await testDb.query.payhereTransactions.findFirst({
      where: eq(schema.payhereTransactions.orderId, orderId),
    })
    expect(afterLate?.status).toBe('cancelled')
    const account = await testDb.query.accounts.findFirst({ where: eq(schema.accounts.id, ACCOUNT_ID) })
    expect(Number(account?.walletBalance)).toBe(100)
  })

  it('a pending notification does not reopen a failed checkout detached from a deleted company', async () => {
    const orderId = 'ORD-DETACHED-FAILED'
    await testDb.insert(schema.payhereTransactions).values({
      accountId: ACCOUNT_ID,
      orderId,
      amount: '20.000',
      currency: 'KWD',
      status: 'failed',
      walletCreditApplied: '5.000',
    })

    await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '20.000', currency: 'KWD', statusCode: '0' }))
    // A late success has nothing to apply to: it is left for manual review, not marked paid
    ;(logError as jest.Mock).mockClear()
    await payhereNotifyPost(buildWebhookRequest({ orderId, amount: '20.000', currency: 'KWD', statusCode: '2' }))
    expect(logError).toHaveBeenCalledWith(
      'api/payhere/notify',
      expect.objectContaining({ message: expect.stringContaining('manual review') }),
    )

    const txRow = await testDb.query.payhereTransactions.findFirst({
      where: eq(schema.payhereTransactions.orderId, orderId),
    })
    expect(txRow?.status).toBe('failed')
    const account = await testDb.query.accounts.findFirst({ where: eq(schema.accounts.id, ACCOUNT_ID) })
    expect(Number(account?.walletBalance)).toBe(100)
  })

  // AC2 (owner decision 2026-12-02): switch at renewal
  describe('AC2 scheduled billing cycle renewal', () => {
    it('renewal success notification applies transaction billingCycle and clears pendingBillingCycle', async () => {
      const periodStart = new Date('2026-01-01T00:00:00.000Z')
      const periodEnd = new Date('2027-01-01T00:00:00.000Z')

      await testDb.insert(schema.subscriptions).values({
        id: SUBSCRIPTION_ID,
        tenantId: TENANT_ID,
        billingAccountId: ACCOUNT_ID,
        tierId: TIER_BASIC_ID,
        status: 'active',
        billingCycle: 'yearly',
        pendingBillingCycle: 'monthly',
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
      })

      const orderId = 'ORD-AC2-RENEWAL-SWITCH-1'
      await testDb.insert(schema.payhereTransactions).values({
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderId,
        amount: '20.00',
        currency: 'LKR',
        status: 'pending',
        billingCycle: 'monthly',
        newTierId: null,
        walletCreditApplied: '0.00',
      })

      const res = await payhereNotifyPost(
        buildWebhookRequest({ orderId, amount: '20.00', currency: 'LKR', statusCode: '2' })
      )
      expect(res.status).toBe(200)

      const txRow = await testDb.query.payhereTransactions.findFirst({
        where: eq(schema.payhereTransactions.orderId, orderId),
      })
      expect(txRow?.status).toBe('success')

      const sub = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(sub?.billingCycle).toBe('monthly')
      expect(sub?.pendingBillingCycle).toBeNull()
    })
  })
})
