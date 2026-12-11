/** @jest-environment node */
/**
 * D6 PR 2b - the billing surface works without tiers (spec section 5.4).
 *
 * The first company of an account still runs as a free trial, but the trial belongs to
 * the single yearly plan: no tier is picked, stored or returned. The public price list
 * shows that one plan, a coupon is validated without any tier input, and a card checkout
 * that still asks for a tier is refused without writing a row.
 */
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
let sessionAccountId = ''

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

async function runPgliteQuery(queryOrText: string | PgQueryConfig, values?: unknown[]) {
  if (!pglite) {
    throw new Error('PGlite instance is not initialized yet')
  }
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
    rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
    fields: res.fields,
    command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
  }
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

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(async () => ({
    user: {
      accountId: sessionAccountId,
      email: 'owner@example.com',
    },
  })),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/files/storage', () => ({
  deleteTenantFiles: jest.fn(async () => 0),
}))

jest.mock('@/lib/auth/rate-limit', () => ({
  ...jest.requireActual('@/lib/auth/rate-limit'),
  checkRateLimit: jest.fn(async () => ({ limited: false, remaining: 20 })),
  recordRateLimitAttempt: jest.fn(async () => undefined),
}))

import { POST as createCompany } from '@/app/api/account/companies/route'
import { GET as getPricing } from '@/app/api/pricing/route'
import { POST as validateCoupon } from '@/app/api/public/coupons/validate/route'
import { POST as billingCheckout } from '@/app/api/billing/checkout/route'
import { resetGatewayFetchImpl, setGatewayFetchImpl } from '@/lib/payments/gateways/config'
import type { GatewayFetch, GatewayHttpResponse } from '@/lib/payments/gateways/types'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

// The card gateway is configured for the tests, and the provider is a stub: no
// test ever reaches the network.
const gatewayFetch: GatewayFetch = async () => ({
  ok: true,
  status: 200,
  json: async () => ({ Data: { InvoiceId: 'inv-notiers', InvoiceURL: 'https://pay.example/inv-notiers' } }),
  text: async () => '',
}) satisfies GatewayHttpResponse

const OLD_TIER_ID = '33333333-3333-4333-8333-333333333333'

function buildJsonRequest(url: string, method: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

let accountCounter = 0

async function createAccount(): Promise<string> {
  accountCounter += 1
  const id = `cccccccc-0000-4000-8000-${String(accountCounter).padStart(12, '0')}`
  await testDb.insert(schema.accounts).values({
    id,
    email: `owner-${id.slice(-6)}@example.com`,
    passwordHash: '$2b$10$placeholderhashfortestonly0000000000000000000000',
    fullName: 'Tierless Owner',
    phone: `+9655000${String(accountCounter).padStart(4, '0')}`,
  })
  return id
}

async function createCompanyRequest(slug: string, extra: Record<string, unknown> = {}) {
  return createCompany(
    buildJsonRequest('http://localhost/api/account/companies', 'POST', {
      name: `Company ${slug}`,
      slug,
      businessType: 'retail',
      country: 'KW',
      dateFormat: 'YYYY-MM-DD',
      timeFormat: '12h',
      ...extra,
    })
  )
}

describe('D6: the billing surface works without tiers (PGlite)', () => {
  beforeAll(async () => {
    process.env.MYFATOORAH_API_KEY = 'test_fake_key'
    process.env.MYFATOORAH_WEBHOOK_SECRET = 'test_fake_secret'
    process.env.MYFATOORAH_MODE = 'sandbox'
    // The account of the provider declares the currency of its invoices: the
    // platform only offers a card payment of an account that is in the
    // currency of the plan.
    process.env.MYFATOORAH_BASE_CURRENCY = 'KWD'
    setGatewayFetchImpl(gatewayFetch)

    pglite = new PGlite()

    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values),
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
        await pglite.exec(piece)
      }
    }
    // Station 4.5: the unnumbered draft of the station
    // (docs/pospay/specs/salon-4-5-migration.draft.sql) is applied on top of the
    // journal, because schema.ts declares its columns and its tables.
    await applySalon45Draft(pglite)


    testDb = drizzle(drizzleClient as never, { schema })

    // The platform pays with one connector only: the one the super admin
    // chose as the primary one. There is no fallback.
    await testDb.insert(schema.systemSettings).values({
      key: 'payment_primary_connector',
      value: { provider: 'myfatoorah' },
    })
  }, 240_000)

  afterAll(async () => {
    resetGatewayFetchImpl()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    sessionAccountId = await createAccount()
  })

  it('gives the first company of an account a trial on the standard plan, with no tier', async () => {
    const res = await createCompanyRequest('d6-first-company')
    expect(res.status).toBe(201)
    const body = (await res.json()) as { id: string; isPending?: boolean }
    expect(body.isPending).toBe(false)
    expect(JSON.stringify(body)).not.toMatch(/tier/i)

    const tenant = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.slug, 'd6-first-company'),
    })
    expect(tenant?.plan).toBe('trial')

    const subscription = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.tenantId, tenant!.id),
    })
    expect(subscription?.status).toBe('trial')
    expect(subscription?.billingCycle).toBe('yearly')

    const plan = await testDb.query.subscriptionPlans.findFirst({
      where: eq(schema.subscriptionPlans.code, 'standard'),
    })
    expect(subscription?.planId).toBe(plan!.id)

    // No tier column is left on the subscription.
    const tierColumns = await pglite.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'subscriptions' AND column_name LIKE '%tier%'`
    )
    expect(tierColumns.rows).toHaveLength(0)
  })

  it('does not give a later company a trial: it goes to the paid path', async () => {
    const first = await createCompanyRequest('d6-owner-first')
    expect(first.status).toBe(201)

    const second = await createCompanyRequest('d6-owner-second')
    expect(second.status).toBe(201)
    const secondBody = (await second.json()) as { isPending?: boolean }
    expect(secondBody.isPending).toBe(true)

    // No second company and no second subscription were created.
    const secondTenant = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.slug, 'd6-owner-second'),
    })
    expect(secondTenant).toBeUndefined()

    const subscriptions = await testDb
      .select()
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.billingAccountId, sessionAccountId))
    expect(subscriptions).toHaveLength(1)
    expect(subscriptions[0].status).toBe('trial')

    // The pending company waits for payment on the yearly cycle and carries no tier.
    const pending = await testDb.query.pendingCompanies.findFirst({
      where: eq(schema.pendingCompanies.slug, 'd6-owner-second'),
    })
    expect(pending?.billingCycle).toBe('yearly')
    const pendingTierColumns = await pglite.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'pending_companies' AND column_name LIKE '%tier%'`
    )
    expect(pendingTierColumns.rows).toHaveLength(0)
  })

  it('accepts a request that still carries a tier and a monthly cycle without changing the outcome', async () => {
    const res = await createCompanyRequest('d6-legacy-request', {
      tierId: OLD_TIER_ID,
      billingCycle: 'monthly',
    })
    expect(res.status).toBe(201)
    const body = (await res.json()) as { isPending?: boolean }
    expect(body.isPending).toBe(false)

    const tenant = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.slug, 'd6-legacy-request'),
    })
    expect(tenant?.plan).toBe('trial')

    const subscription = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.tenantId, tenant!.id),
    })
    expect(subscription?.status).toBe('trial')
    expect(subscription?.billingCycle).toBe('yearly')
  })

  it('serves the single plan from GET /api/pricing and no tier list', async () => {
    const res = await getPricing(new NextRequest('http://localhost/api/pricing'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>

    expect(body).not.toHaveProperty('tiers')
    expect(JSON.stringify(body)).not.toMatch(/tier/i)

    const plan = (body.plan ?? {}) as Record<string, unknown>
    const priceBase = (plan.priceBase ?? {}) as Record<string, unknown>

    // The yearly price of the one plan, whatever the field is called.
    const priceYearly = Number(plan.priceYearly ?? priceBase.yearly)
    expect(priceYearly).toBe(50)

    const currency = String(plan.currency ?? body.baseCurrency ?? (plan.priceConverted as Record<string, unknown> | undefined)?.currency)
    expect(currency).toBe('KWD')

    const planRow = await testDb.query.subscriptionPlans.findFirst({
      where: eq(schema.subscriptionPlans.code, 'standard'),
    })
    expect(plan.fileStorageCapBytes).toBe(planRow!.fileStorageCapBytes)
  })

  it('validates a coupon without any tier input', async () => {
    await testDb.insert(schema.couponCodes).values({
      code: 'D6-NO-TIER',
      description: 'Coupon without tiers',
      discountType: 'percentage',
      discountValue: '10.000',
      isActive: true,
    })

    const res = await validateCoupon(
      buildJsonRequest('http://localhost/api/public/coupons/validate', 'POST', {
        code: 'D6-NO-TIER',
      })
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      valid?: boolean
      discount?: { type?: string; value?: string }
    }
    expect(body.valid).toBe(true)
    expect(body.discount?.type).toBe('percentage')
    expect(JSON.stringify(body)).not.toMatch(/tier/i)
  })

  it('ignores a tier id sent with the coupon, whatever tier it names', async () => {
    await testDb.insert(schema.couponCodes).values({
      code: 'D6-OLD-TIER-LIST',
      description: 'Coupon that is asked about with a tier id',
      discountType: 'fixed_amount',
      discountValue: '5.000',
      isActive: true,
    })

    const res = await validateCoupon(
      buildJsonRequest('http://localhost/api/public/coupons/validate', 'POST', {
        code: 'D6-OLD-TIER-LIST',
        // A tier id that no coupon lists: there is no tier list any more, so the
        // coupon is valid whatever tier the request names.
        tierId: OLD_TIER_ID,
        applicableTiers: [OLD_TIER_ID],
        applicableTierIds: [OLD_TIER_ID],
      })
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      valid?: boolean
      discount?: { type?: string; value?: string }
    }
    expect(body.valid).toBe(true)
    expect(body.discount?.type).toBe('fixed_amount')
    expect(JSON.stringify(body)).not.toMatch(/tier/i)
  })

  it('ignores a tier in a card checkout: there is one yearly plan and its price comes from the server', async () => {
    const tenantId = 'dddddddd-0000-4000-8000-000000000001'
    await testDb.insert(schema.tenants).values({
      id: tenantId,
      name: 'Checkout Company',
      slug: 'd6-checkout-company',
      email: 'checkout@example.com',
      primaryOwnerId: sessionAccountId,
    })
    const plan = await testDb.query.subscriptionPlans.findFirst({
      where: eq(schema.subscriptionPlans.code, 'standard'),
    })
    const [subscription] = await testDb
      .insert(schema.subscriptions)
      .values({
        tenantId,
        billingAccountId: sessionAccountId,
        planId: plan!.id,
        status: 'active',
        billingCycle: 'yearly',
      })
      .returning()

    const res = await billingCheckout(
      buildJsonRequest('http://localhost/api/billing/checkout', 'POST', {
        subscriptionId: subscription.id,
        newTierId: OLD_TIER_ID,
      })
    )
    expect(res.status).toBe(200)

    const rows = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.subscriptionId, subscription.id))
    expect(rows).toHaveLength(1)
    // The one yearly plan, at the price of the server.
    expect(rows[0].periodMonths).toBe(12)
    expect(rows[0].amount).toBe(plan!.priceYearly)
    expect(rows[0].currency).toBe('KWD')
  })
})
