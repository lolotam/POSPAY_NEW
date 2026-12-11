/** @jest-environment node */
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
  accountAuth: jest.fn(),
}))

jest.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      'x-forwarded-for': '203.0.113.10',
      'user-agent': 'jest-d6-yearly-plan-billing',
    }),
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
}))

jest.mock('@/lib/admin/session', () => ({
  ...jest.requireActual('@/lib/admin/session'),
  validateAdminSession: jest.fn(),
}))

jest.mock('@/lib/admin/rate-limit', () => ({
  ...jest.requireActual('@/lib/admin/rate-limit'),
  withRateLimit: jest.fn().mockResolvedValue(null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { accountAuth as auth } from '@/lib/auth/account-auth'
import { validateAdminSession } from '@/lib/admin/session'
import { getCurrentPlan, updatePlan } from '@/lib/billing/plan'
import { POST as submitDeposit } from '@/app/api/account/payments/route'
import { POST as billingCheckoutPost } from '@/app/api/billing/checkout/route'
import { resetGatewayFetchImpl, setGatewayFetchImpl } from '@/lib/payments/gateways/config'
import type { GatewayFetch, GatewayHttpResponse } from '@/lib/payments/gateways/types'
import { PUT as reviewDeposit } from '@/app/api/sys-control/payments/[id]/route'
import { GET as listSysPayments } from '@/app/api/sys-control/payments/route'
import { GET as getBilling } from '@/app/api/account/billing/route'
import { PUT as putSysPlan } from '@/app/api/sys-control/plan/route'
import { POST as createPendingCompany } from '@/app/api/account/pending-companies/route'
import { POST as createCompany } from '@/app/api/account/companies/route'
import { MAX_YEARLY_AMOUNT } from '@/lib/validation/schemas/common'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

const mockAuth = auth as jest.Mock
const mockValidateAdminSession = validateAdminSession as jest.Mock

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'
const SUPER_ADMIN_ID = '55555555-5555-4555-8555-555555555555'
let planId = ''
const DEPOSIT_ID = '66666666-6666-4666-8666-666666666666'
const PENDING_COMPANY_ID = '77777777-7777-4777-8777-777777777777'

function buildJsonRequest(url: string, method: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('D6 yearly plan charged amounts and billing_cycle (PGlite)', () => {
  // The card gateway is set up for the tests, and the provider is a stub: no
  // test ever reaches the network.
  const gatewayFetch: GatewayFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ Data: { InvoiceId: 'inv-d6', InvoiceURL: 'https://pay.example/inv-d6' } }),
    text: async () => '',
  }) satisfies GatewayHttpResponse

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
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    await pglite.exec('BEGIN')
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
    await pglite.exec('COMMIT')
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

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'billing@example.com',
      passwordHash: 'hash',
      fullName: 'Billing Owner',
      phone: '+96550000001',
    })

    await testDb.insert(schema.superAdmins).values({
      id: SUPER_ADMIN_ID,
      email: 'super@example.com',
      passwordHash: 'hash',
      fullName: 'Super Admin',
    })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Existing Store',
      slug: 'existing-store',
      email: 'store@example.com',
      primaryOwnerId: ACCOUNT_ID,
    })

    await testDb.insert(schema.accountTenants).values({
      accountId: ACCOUNT_ID,
      tenantId: TENANT_ID,
      role: 'owner',
      isOwner: true,
      isActive: true,
    })

    const standardPlan = await testDb.query.subscriptionPlans.findFirst({
      where: eq(schema.subscriptionPlans.code, 'standard'),
    })
    planId = standardPlan!.id

    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      planId,
      status: 'active',
      billingCycle: 'yearly',
      currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-12-31T00:00:00.000Z'),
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
    mockAuth.mockResolvedValue({ user: { accountId: ACCOUNT_ID } })
    mockValidateAdminSession.mockResolvedValue({
      superAdminId: SUPER_ADMIN_ID,
      email: 'super@example.com',
      fullName: 'Super Admin',
    })

    await testDb.delete(schema.accountNotifications)
    await testDb.delete(schema.gatewayTransactions)
    await testDb.delete(schema.payhereTransactions)
    // A wallet top-up approval writes a ledger row that points at the deposit
    await testDb.delete(schema.creditTransactions)
    await testDb.delete(schema.paymentDeposits)
    await testDb.delete(schema.pendingCompanies)
    await testDb.delete(schema.planPriceHistory)
    // Remove any tenants/subscriptions created by pending-company activation tests
    await pglite.exec(`
      BEGIN;
      SET LOCAL session_replication_role = 'replica';
      DELETE FROM tenant_usage WHERE tenant_id <> '${TENANT_ID}';
      DELETE FROM users WHERE tenant_id <> '${TENANT_ID}';
      DELETE FROM account_tenants WHERE tenant_id <> '${TENANT_ID}';
      DELETE FROM subscriptions WHERE id <> '${SUBSCRIPTION_ID}';
      DELETE FROM tenants WHERE id <> '${TENANT_ID}';
      COMMIT;
    `)
    await testDb
      .update(schema.accounts)
      .set({ walletBalance: '0' })
      .where(eq(schema.accounts.id, ACCOUNT_ID))
    await testDb
      .update(schema.subscriptionPlans)
      .set({ priceYearly: '50.125', version: 1 })
      .where(eq(schema.subscriptionPlans.code, 'standard'))
    await testDb
      .update(schema.subscriptions)
      .set({
        billingCycle: 'yearly',
        planId,
        subscribedPriceYearly: null,
        isPaid: false,
      })
      .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))
  })

  it('card checkout for a pending company stores exact 3-decimal plan price and a yearly period, reflecting price updates to 60.375', async () => {
    await testDb.insert(schema.pendingCompanies).values({
      id: PENDING_COMPANY_ID,
      accountId: ACCOUNT_ID,
      name: 'New Pending Shop',
      slug: 'new-pending-shop',
      businessType: 'retail',
      country: 'KW',
      dateFormat: 'YYYY-MM-DD',
      timeFormat: '12h',
      billingCycle: 'yearly',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    })

    const res1 = await billingCheckoutPost(
      buildJsonRequest('http://localhost/api/billing/checkout', 'POST', {
        pendingCompanyId: PENDING_COMPANY_ID,
      })
    )
    expect(res1.status).toBe(200)

    const rowsAfterFirst = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.pendingCompanyId, PENDING_COMPANY_ID))
    expect(rowsAfterFirst).toHaveLength(1)
    expect(rowsAfterFirst[0].amount).toBe('50.125')
    expect(rowsAfterFirst[0].periodMonths).toBe(12)
    expect(rowsAfterFirst[0].currency).toBe(PLATFORM_BILLING_CURRENCY)

    // The pending checkout of the first order holds the payment, so it is
    // cleared before the second one is started.
    await testDb.delete(schema.gatewayTransactions)
    await updatePlan({ priceYearly: '60.375', changedBy: SUPER_ADMIN_ID, expectedVersion: 1 })

    const res2 = await billingCheckoutPost(
      buildJsonRequest('http://localhost/api/billing/checkout', 'POST', {
        pendingCompanyId: PENDING_COMPANY_ID,
      })
    )
    expect(res2.status).toBe(200)

    const rowsAfterSecond = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.pendingCompanyId, PENDING_COMPANY_ID))
    expect(rowsAfterSecond).toHaveLength(1)
    expect(rowsAfterSecond[0].amount).toBe('60.375')
    expect(rowsAfterSecond[0].periodMonths).toBe(12)
  })

  it('card checkout for a renewal stores exact 3-decimal plan price and a yearly period, reflecting price updates to 60.375', async () => {
    const res1 = await billingCheckoutPost(
      buildJsonRequest('http://localhost/api/billing/checkout', 'POST', {
        subscriptionId: SUBSCRIPTION_ID,
      })
    )
    expect(res1.status).toBe(200)

    const [tx1] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.subscriptionId, SUBSCRIPTION_ID))
    expect(tx1.amount).toBe('50.125')
    expect(tx1.periodMonths).toBe(12)

    // Clear the pending checkout so a second renewal checkout can be created
    await testDb.delete(schema.gatewayTransactions)
    await updatePlan({ priceYearly: '60.375', changedBy: SUPER_ADMIN_ID, expectedVersion: 1 })

    const res2 = await billingCheckoutPost(
      buildJsonRequest('http://localhost/api/billing/checkout', 'POST', {
        subscriptionId: SUBSCRIPTION_ID,
      })
    )
    expect(res2.status).toBe(200)

    const [tx2] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.subscriptionId, SUBSCRIPTION_ID))
    expect(tx2.amount).toBe('60.375')
    expect(tx2.periodMonths).toBe(12)
  })

  it('approving a renewal deposit sets billing_cycle=yearly, plan_id=standard, and subscribed_price_yearly=deposit amount', async () => {
    await updatePlan({ priceYearly: '62.125', changedBy: SUPER_ADMIN_ID, expectedVersion: 1 })
    const standardPlan = await getCurrentPlan()

    await testDb.insert(schema.paymentDeposits).values({
      id: DEPOSIT_ID,
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      amount: '62.125',
      currency: PLATFORM_BILLING_CURRENCY,
      depositDate: '2026-12-01',
      periodMonths: 12,
      isWalletDeposit: false,
      status: 'pending',
    })

    const res = await reviewDeposit(
      buildJsonRequest(`http://localhost/api/sys-control/payments/${DEPOSIT_ID}`, 'PUT', {
        status: 'approved',
      }),
      { params: Promise.resolve({ id: DEPOSIT_ID }) }
    )
    expect(res!.status).toBe(200)

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.billingCycle).toBe('yearly')
    expect(sub?.planId).toBe(standardPlan.id)
    expect(sub?.subscribedPriceYearly).toBe('62.125')
    // The deposit was paid for, so the subscription is paid for.
    expect(sub?.isPaid).toBe(true)
  })

  it('renewal deposit approval also moves the tenant to the standard plan', async () => {
    await updatePlan({ priceYearly: '62.125', changedBy: SUPER_ADMIN_ID, expectedVersion: 1 })

    await testDb.insert(schema.paymentDeposits).values({
      id: DEPOSIT_ID,
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      amount: '62.125',
      currency: PLATFORM_BILLING_CURRENCY,
      depositDate: '2026-12-01',
      periodMonths: 12,
      isWalletDeposit: false,
      status: 'pending',
    })

    const res = await reviewDeposit(
      buildJsonRequest(`http://localhost/api/sys-control/payments/${DEPOSIT_ID}`, 'PUT', {
        status: 'approved',
      }),
      { params: Promise.resolve({ id: DEPOSIT_ID }) }
    )
    expect(res!.status).toBe(200)

    const tenant = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.id, TENANT_ID),
    })
    expect(tenant?.plan).toBe('standard')
  })

  it('a company built from a paid credit snapshots the amount that was paid, not today\'s price', async () => {
    const standardPlan = await getCurrentPlan()
    const creditAccountId = 'aaaaaaa1-0000-4000-8000-000000000001'

    // A fresh account that already used its free trial and holds a paid credit from a
    // deleted company: the next company it creates is built from that credit.
    await testDb.insert(schema.accounts).values({
      id: creditAccountId,
      email: 'credit-owner@example.com',
      passwordHash: 'hash',
      fullName: 'Credit Owner',
      phone: '+96550000999',
      trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
    await testDb.insert(schema.accountSubscriptionCredits).values({
      id: '99999999-9999-4999-8999-999999999999',
      accountId: creditAccountId,
      billingCycle: 'yearly',
      type: 'paid',
      remainingDays: 200,
      originalEnd: new Date(Date.now() + 200 * 86_400_000),
      // The amount the deleted company was paid for
      paidPriceYearly: '50.125',
    })

    mockAuth.mockResolvedValue({ user: { accountId: creditAccountId } })

    // The plan price moves on before the company is rebuilt: the rebuilt company keeps
    // the amount that was paid for, not the price of the day.
    await updatePlan({ priceYearly: '60.375', changedBy: SUPER_ADMIN_ID, expectedVersion: 1 })

    const res = await createCompany(
      buildJsonRequest('http://localhost/api/account/companies', 'POST', {
        name: 'Credit Company',
        slug: 'credit-company',
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
      })
    )
    expect(res.status).toBe(201)
    const created = (await res.json()) as { id: string; isPending?: boolean }
    expect(created.isPending).toBe(false)

    const tenant = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.slug, 'credit-company'),
    })
    expect(tenant?.plan).toBe('standard')

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.tenantId, tenant!.id),
    })
    expect(sub?.status).toBe('active')
    expect(sub?.planId).toBe(standardPlan.id)
    // The price that was paid for is snapshotted: not the plan price of the day.
    expect(sub?.subscribedPriceYearly).toBe('50.125')
    expect(sub?.priceLockedAt).not.toBeNull()
    // The company was paid for.
    expect(sub?.isPaid).toBe(true)
  })

  it('a company built from an old paid credit that does not know the amount is still paid', async () => {
    const standardPlan = await getCurrentPlan()
    const oldCreditAccountId = 'aaaaaaa1-0000-4000-8000-000000000002'

    // An account that already used its free trial and holds a paid credit from a deleted
    // company. The credit is old: it does not carry the amount that was paid.
    await testDb.insert(schema.accounts).values({
      id: oldCreditAccountId,
      email: 'old-credit-owner@example.com',
      passwordHash: 'hash',
      fullName: 'Old Credit Owner',
      phone: '+96550000998',
      trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
    await testDb.insert(schema.accountSubscriptionCredits).values({
      id: '99999999-9999-4999-8999-999999999998',
      accountId: oldCreditAccountId,
      billingCycle: 'yearly',
      type: 'paid',
      remainingDays: 200,
      originalEnd: new Date(Date.now() + 200 * 86_400_000),
      paidPriceYearly: null,
    })

    mockAuth.mockResolvedValue({ user: { accountId: oldCreditAccountId } })

    const res = await createCompany(
      buildJsonRequest('http://localhost/api/account/companies', 'POST', {
        name: 'Old Credit Company',
        slug: 'old-credit-company',
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
      })
    )
    expect(res.status).toBe(201)

    const tenant = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.slug, 'old-credit-company'),
    })
    expect(tenant?.plan).toBe('standard')

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.tenantId, tenant!.id),
    })
    expect(sub?.status).toBe('active')
    expect(sub?.planId).toBe(standardPlan.id)
    // The credit does not know the amount, so no price is snapshotted...
    expect(sub?.subscribedPriceYearly).toBeNull()
    // ...but the company was paid for, and it is billed as such.
    expect(sub?.isPaid).toBe(true)

    const billingRes = await getBilling()
    expect(billingRes.status).toBe(200)
    const billing = (await billingRes.json()) as {
      lineItems: Array<{ tenantId: string; isFree: boolean }>
      summary: { subtotal: number; total: number }
    }
    const item = billing.lineItems.find((entry) => entry.tenantId === tenant!.id)
    expect(item?.isFree).toBe(false)
    expect(billing.summary.subtotal).toBeGreaterThan(0)
  })

  it('POST /api/account/pending-companies stores billing_cycle=yearly even when monthly is requested', async () => {
    const res = await createPendingCompany(
      buildJsonRequest('http://localhost/api/account/pending-companies', 'POST', {
        name: 'Yearly Pending Co',
        slug: 'yearly-pending-co',
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
          billingCycle: 'monthly',
      })
    )
    expect(res.status).toBe(201)

    const created = (await res.json()) as { id: string }
    const pending = await testDb.query.pendingCompanies.findFirst({
      where: eq(schema.pendingCompanies.id, created.id),
    })
    expect(pending?.billingCycle).toBe('yearly')
  })

  it('POST /api/account/companies (pending company flow) stores billing_cycle=yearly even when monthly is requested', async () => {
    const res = await createCompany(
      buildJsonRequest('http://localhost/api/account/companies', 'POST', {
        name: 'Second Shop Pending',
        slug: 'second-shop-pending',
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
          billingCycle: 'monthly',
      })
    )
    expect(res.status).toBe(201)

    const created = (await res.json()) as { id: string; isPending?: boolean }
    expect(created.isPending).toBe(true)

    const pending = await testDb.query.pendingCompanies.findFirst({
      where: eq(schema.pendingCompanies.id, created.id),
    })
    expect(pending?.billingCycle).toBe('yearly')
  })

  it('POST /api/account/payments rejects non-wallet deposit with mismatched amount (49.999 vs 50.125) and inserts no row', async () => {
    const res = await submitDeposit(
      buildJsonRequest('http://localhost/api/account/payments', 'POST', {
        subscriptionId: SUBSCRIPTION_ID,
        amount: 49.999,
        depositDate: new Date().toISOString().slice(0, 10),
        periodMonths: 12,
      })
    )
    expect(res.status).toBe(400)
    const body = (await res.json()) as {
      code?: string
      expectedAmount?: string
      currency?: string
    }
    expect(body.code).toBe('DEPOSIT_AMOUNT_MISMATCH')
    expect(body.expectedAmount).toBe('50.125')
    expect(body.currency).toBe(PLATFORM_BILLING_CURRENCY)

    const rows = await testDb.select().from(schema.paymentDeposits)
    expect(rows).toHaveLength(0)
  })

  it('POST /api/account/payments accepts old price changed 3 days ago, refuses old price changed 20 days ago, and stores paid amount at 3 decimals', async () => {
    const plan = await getCurrentPlan()
    const now = new Date()
    const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)
    const twentyDaysAgo = new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000)

    await testDb
      .update(schema.subscriptionPlans)
      .set({ priceYearly: '60.375' })
      .where(eq(schema.subscriptionPlans.id, plan.id))

    await testDb.insert(schema.planPriceHistory).values([
      {
        planId: plan.id,
        field: 'price_yearly',
        oldValue: '40.000',
        newValue: '50.125',
        changedBy: SUPER_ADMIN_ID,
        changedAt: twentyDaysAgo,
      },
      {
        planId: plan.id,
        field: 'price_yearly',
        oldValue: '50.125',
        newValue: '60.375',
        changedBy: SUPER_ADMIN_ID,
        changedAt: threeDaysAgo,
      },
    ])

    const oldAcceptedRes = await submitDeposit(
      buildJsonRequest('http://localhost/api/account/payments', 'POST', {
        subscriptionId: SUBSCRIPTION_ID,
        amount: 50.125,
        depositDate: now.toISOString().slice(0, 10),
        periodMonths: 12,
      })
    )
    expect(oldAcceptedRes.status).toBe(200)
    const savedOld = (await oldAcceptedRes.json()) as { amount: string }
    expect(savedOld.amount).toBe('50.125')

    const tooOldRes = await submitDeposit(
      buildJsonRequest('http://localhost/api/account/payments', 'POST', {
        subscriptionId: SUBSCRIPTION_ID,
        amount: 40,
        depositDate: now.toISOString().slice(0, 10),
        periodMonths: 12,
      })
    )
    expect(tooOldRes.status).toBe(400)
    expect(((await tooOldRes.json()) as { code?: string }).code).toBe('DEPOSIT_AMOUNT_MISMATCH')
  })

  it('POST /api/account/payments stores periodMonths=12 and normalized 3-decimal amount for non-wallet deposits even when periodMonths=1 is sent', async () => {
    const res = await submitDeposit(
      buildJsonRequest('http://localhost/api/account/payments', 'POST', {
        subscriptionId: SUBSCRIPTION_ID,
        amount: 50.125,
        depositDate: new Date().toISOString().slice(0, 10),
        periodMonths: 1,
      })
    )
    expect(res.status).toBe(200)

    const rows = await testDb.select().from(schema.paymentDeposits)
    expect(rows).toHaveLength(1)
    expect(rows[0].periodMonths).toBe(12)
    expect(rows[0].amount).toBe('50.125')
    expect(rows[0].currency).toBe(PLATFORM_BILLING_CURRENCY)
  })

  it('renewal deposit approval snapshots subscribedPriceYearly from the paid deposit amount when plan price changed after submission', async () => {
    const submitRes = await submitDeposit(
      buildJsonRequest('http://localhost/api/account/payments', 'POST', {
        subscriptionId: SUBSCRIPTION_ID,
        amount: 50.125,
        depositDate: new Date().toISOString().slice(0, 10),
        periodMonths: 1,
      })
    )
    expect(submitRes.status).toBe(200)
    const submitted = (await submitRes.json()) as { id: string }

    // Plan price changes from 50.125 to 60.375 before admin approves
    await updatePlan({ priceYearly: '60.375', changedBy: SUPER_ADMIN_ID, expectedVersion: 1 })

    const approveRes = await reviewDeposit(
      buildJsonRequest(`http://localhost/api/sys-control/payments/${submitted.id}`, 'PUT', {
        status: 'approved',
      }),
      { params: Promise.resolve({ id: submitted.id }) }
    )
    expect(approveRes!.status).toBe(200)

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(sub?.subscribedPriceYearly).toBe('50.125')
    expect(sub?.billingCycle).toBe('yearly')
    // The deposit was paid for, so the new company is paid for.
    expect(sub?.isPaid).toBe(true)
  })

  it('pending-company deposit approval snapshots subscribedPriceYearly from the paid deposit amount when plan price changed after submission', async () => {
    await testDb.insert(schema.pendingCompanies).values({
      id: PENDING_COMPANY_ID,
      accountId: ACCOUNT_ID,
      name: 'Deposit Snapshot Co',
      slug: 'deposit-snapshot-co',
      businessType: 'retail',
      country: 'KW',
      dateFormat: 'YYYY-MM-DD',
      timeFormat: '12h',
      billingCycle: 'yearly',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    })

    const submitRes = await submitDeposit(
      buildJsonRequest('http://localhost/api/account/payments', 'POST', {
        pendingCompanyId: PENDING_COMPANY_ID,
        amount: 50.125,
        depositDate: new Date().toISOString().slice(0, 10),
        periodMonths: 1,
      })
    )
    expect(submitRes.status).toBe(200)
    const submitted = (await submitRes.json()) as { id: string; periodMonths: number }
    expect(submitted.periodMonths).toBe(12)

    await updatePlan({ priceYearly: '60.375', changedBy: SUPER_ADMIN_ID, expectedVersion: 1 })

    const approveRes = await reviewDeposit(
      buildJsonRequest(`http://localhost/api/sys-control/payments/${submitted.id}`, 'PUT', {
        status: 'approved',
      }),
      { params: Promise.resolve({ id: submitted.id }) }
    )
    expect(approveRes!.status).toBe(200)

    const tenant = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.slug, 'deposit-snapshot-co'),
    })
    expect(tenant).toBeTruthy()
    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.tenantId, tenant!.id),
    })
    expect(sub?.subscribedPriceYearly).toBe('50.125')
    expect(sub?.billingCycle).toBe('yearly')
    // The deposit was paid for, so the new company is paid for.
    expect(sub?.isPaid).toBe(true)
  })

  describe('PUT /api/sys-control/payments/[id] LEGACY_DEPOSIT guards (B)', () => {
    it.each([
      { label: 'periodMonths !== 12', periodMonths: 1, currency: PLATFORM_BILLING_CURRENCY, amount: '50.125' },
      { label: 'non-platform currency', periodMonths: 12, currency: 'LKR', amount: '50.125' },
      { label: 'zero amount', periodMonths: 12, currency: PLATFORM_BILLING_CURRENCY, amount: '0.000' },
    ])('refuses pending-company approval ($label) with 409 LEGACY_DEPOSIT and activates nothing', async ({
      periodMonths,
      currency,
      amount,
    }) => {
      await testDb.insert(schema.pendingCompanies).values({
        id: PENDING_COMPANY_ID,
        accountId: ACCOUNT_ID,
        name: 'Legacy Pending Co',
        slug: 'legacy-pending-co',
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
          billingCycle: 'yearly',
        status: 'pending_approval',
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
      })

      await testDb.insert(schema.paymentDeposits).values({
        id: DEPOSIT_ID,
        accountId: ACCOUNT_ID,
        pendingCompanyId: PENDING_COMPANY_ID,
        amount,
        currency,
        depositDate: '2026-12-01',
        periodMonths,
        isWalletDeposit: false,
        status: 'pending',
      })

      const res = await reviewDeposit(
        buildJsonRequest(`http://localhost/api/sys-control/payments/${DEPOSIT_ID}`, 'PUT', {
          status: 'approved',
        }),
        { params: Promise.resolve({ id: DEPOSIT_ID }) }
      )
      expect(res!.status).toBe(409)
      expect(await res!.json()).toEqual({
        code: 'LEGACY_DEPOSIT',
        error: 'Settle this deposit manually',
      })

      const deposit = await testDb.query.paymentDeposits.findFirst({
        where: eq(schema.paymentDeposits.id, DEPOSIT_ID),
      })
      expect(deposit?.status).toBe('pending')

      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.slug, 'legacy-pending-co'),
      })
      expect(tenant).toBeUndefined()
    })

    it.each([
      { label: 'periodMonths !== 12', periodMonths: 1, currency: PLATFORM_BILLING_CURRENCY, amount: '50.125' },
      { label: 'non-platform currency', periodMonths: 12, currency: 'LKR', amount: '50.125' },
      { label: 'zero amount', periodMonths: 12, currency: PLATFORM_BILLING_CURRENCY, amount: '0.000' },
    ])('refuses renewal approval ($label) with 409 LEGACY_DEPOSIT and leaves subscription unchanged', async ({
      periodMonths,
      currency,
      amount,
    }) => {
      const beforeSub = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })

      await testDb.insert(schema.paymentDeposits).values({
        id: DEPOSIT_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        amount,
        currency,
        depositDate: '2026-12-01',
        periodMonths,
        isWalletDeposit: false,
        status: 'pending',
      })

      const res = await reviewDeposit(
        buildJsonRequest(`http://localhost/api/sys-control/payments/${DEPOSIT_ID}`, 'PUT', {
          status: 'approved',
        }),
        { params: Promise.resolve({ id: DEPOSIT_ID }) }
      )
      expect(res!.status).toBe(409)
      expect(await res!.json()).toEqual({
        code: 'LEGACY_DEPOSIT',
        error: 'Settle this deposit manually',
      })

      const deposit = await testDb.query.paymentDeposits.findFirst({
        where: eq(schema.paymentDeposits.id, DEPOSIT_ID),
      })
      expect(deposit?.status).toBe('pending')

      const afterSub = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
      })
      expect(afterSub?.billingCycle).toBe(beforeSub?.billingCycle)
      expect(afterSub?.subscribedPriceYearly).toBeNull()
      expect(afterSub?.currentPeriodEnd?.getTime()).toBe(beforeSub?.currentPeriodEnd?.getTime())
    })
  })

  it('plan saved at MAX_YEARLY_AMOUNT (99,999,999.999) allows a deposit of that exact amount (E)', async () => {
    const planRes = await putSysPlan(
      buildJsonRequest('http://localhost/api/sys-control/plan', 'PUT', {
        priceYearly: String(MAX_YEARLY_AMOUNT),
        expectedVersion: 1,
      })
    )
    expect(planRes.status).toBe(200)

    const depositRes = await submitDeposit(
      buildJsonRequest('http://localhost/api/account/payments', 'POST', {
        subscriptionId: SUBSCRIPTION_ID,
        amount: MAX_YEARLY_AMOUNT,
        depositDate: new Date().toISOString().slice(0, 10),
        periodMonths: 12,
      })
    )
    expect(depositRes.status).toBe(200)
    const saved = (await depositRes.json()) as { amount: string }
    expect(saved.amount).toBe('99999999.999')
  })


  describe('GET /api/sys-control/payments expected amount (admin payments screen)', () => {
    it('reports the current yearly plan price as the expected amount, exactly at 3 decimals', async () => {
      await testDb.insert(schema.paymentDeposits).values({
        id: DEPOSIT_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        amount: '50.125',
        currency: PLATFORM_BILLING_CURRENCY,
        depositDate: '2026-12-01',
        periodMonths: 12,
        isWalletDeposit: false,
        status: 'pending',
      })

      const res = await listSysPayments(
        new NextRequest('http://localhost/api/sys-control/payments?status=pending')
      )
      expect(res.status).toBe(200)

      const body = (await res.json()) as Array<{
        id: string
        expectedAmount: string | null
        amountMatches: boolean | null
        planLabel: string
      }>
      const row = body.find((entry) => entry.id === DEPOSIT_ID)
      expect(row?.expectedAmount).toBe('50.125')
      expect(row?.amountMatches).toBe(true)
      expect(row?.planLabel).toBe('Standard')
    })

    it('marks a deposit that differs from the plan price as a mismatch without any tolerance', async () => {
      await testDb.insert(schema.paymentDeposits).values({
        id: DEPOSIT_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        amount: '50.000',
        currency: PLATFORM_BILLING_CURRENCY,
        depositDate: '2026-12-01',
        periodMonths: 12,
        isWalletDeposit: false,
        status: 'pending',
      })

      const res = await listSysPayments(
        new NextRequest('http://localhost/api/sys-control/payments?status=pending')
      )
      const body = (await res.json()) as Array<{
        id: string
        expectedAmount: string | null
        amountMatches: boolean | null
      }>
      const row = body.find((entry) => entry.id === DEPOSIT_ID)
      expect(row?.expectedAmount).toBe('50.125')
      expect(row?.amountMatches).toBe(false)
    })

    it('has no expected amount for a wallet deposit', async () => {
      await testDb.insert(schema.paymentDeposits).values({
        id: DEPOSIT_ID,
        accountId: ACCOUNT_ID,
        amount: '25.000',
        currency: PLATFORM_BILLING_CURRENCY,
        depositDate: '2026-12-01',
        periodMonths: 0,
        isWalletDeposit: true,
        status: 'pending',
      })

      const res = await listSysPayments(
        new NextRequest('http://localhost/api/sys-control/payments?status=pending')
      )
      const body = (await res.json()) as Array<{
        id: string
        expectedAmount: string | null
        amountMatches: boolean | null
      }>
      const row = body.find((entry) => entry.id === DEPOSIT_ID)
      expect(row?.expectedAmount).toBeNull()
      expect(row?.amountMatches).toBeNull()
    })

    it('keeps the price a deposit was accepted for, even after the plan price moved on', async () => {
      const submitRes = await submitDeposit(
        buildJsonRequest('http://localhost/api/account/payments', 'POST', {
          subscriptionId: SUBSCRIPTION_ID,
          amount: 50.125,
          depositDate: new Date().toISOString().slice(0, 10),
          periodMonths: 12,
        })
      )
      expect(submitRes.status).toBe(200)
      const submitted = (await submitRes.json()) as { id: string }

      // The deposit carries the price it was accepted for.
      const stored = await testDb.query.paymentDeposits.findFirst({
        where: eq(schema.paymentDeposits.id, submitted.id),
      })
      expect(stored?.expectedAmount).toBe('50.125')
      expect(stored?.amountMatched).toBe(true)

      // The plan price moves on and the accepted price falls out of the 14-day window.
      await testDb
        .update(schema.subscriptionPlans)
        .set({ priceYearly: '60.375' })
        .where(eq(schema.subscriptionPlans.code, 'standard'))

      const res = await listSysPayments(
        new NextRequest('http://localhost/api/sys-control/payments?status=pending')
      )
      const body = (await res.json()) as Array<{
        id: string
        expectedAmount: string | null
        amountMatches: boolean | null
      }>
      const row = body.find((entry) => entry.id === submitted.id)
      // The stored match wins: the deposit was accepted at 50.125 and still matches.
      expect(row?.expectedAmount).toBe('50.125')
      expect(row?.amountMatches).toBe(true)

      // A legacy row without the stored values falls back to the price history of the
      // day it was created.
      const legacyId = '66666666-6666-4666-8666-6666666666aa'
      await testDb.insert(schema.paymentDeposits).values({
        id: legacyId,
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        amount: '50.125',
        currency: PLATFORM_BILLING_CURRENCY,
        depositDate: '2026-12-01',
        periodMonths: 12,
        isWalletDeposit: false,
        status: 'pending',
      })

      const legacyRes = await listSysPayments(
        new NextRequest('http://localhost/api/sys-control/payments?status=pending')
      )
      const legacyBody = (await legacyRes.json()) as Array<{
        id: string
        expectedAmount: string | null
        amountMatches: boolean | null
      }>
      const legacyRow = legacyBody.find((entry) => entry.id === legacyId)
      expect(legacyRow?.expectedAmount).toBe('60.375')
      expect(legacyRow?.amountMatches).toBe(false)
    })

    it('shows the price a deposit was accepted at, even when the plan price moved on inside the 14-day window', async () => {
      const plan = await getCurrentPlan()
      const now = new Date()
      const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)

      // The plan price moves on three days ago: the old price is still inside the window,
      // so the deposit is accepted at it.
      await testDb
        .update(schema.subscriptionPlans)
        .set({ priceYearly: '60.375' })
        .where(eq(schema.subscriptionPlans.id, plan.id))
      await testDb.insert(schema.planPriceHistory).values({
        planId: plan.id,
        field: 'price_yearly',
        oldValue: '50.125',
        newValue: '60.375',
        changedBy: SUPER_ADMIN_ID,
        changedAt: threeDaysAgo,
      })

      const submitRes = await submitDeposit(
        buildJsonRequest('http://localhost/api/account/payments', 'POST', {
          subscriptionId: SUBSCRIPTION_ID,
          amount: 50.125,
          depositDate: now.toISOString().slice(0, 10),
          periodMonths: 12,
        })
      )
      expect(submitRes.status).toBe(200)
      const submitted = (await submitRes.json()) as { id: string }

      // The deposit carries the price it was accepted for.
      const stored = await testDb.query.paymentDeposits.findFirst({
        where: eq(schema.paymentDeposits.id, submitted.id),
      })
      expect(stored?.expectedAmount).toBe('50.125')
      expect(stored?.amountMatched).toBe(true)

      // The admin list shows that accepted price, not the price of the day.
      const res = await listSysPayments(
        new NextRequest('http://localhost/api/sys-control/payments?status=pending')
      )
      expect(res.status).toBe(200)
      const body = (await res.json()) as Array<{
        id: string
        expectedAmount: string | null
        amountMatches: boolean | null
      }>
      const row = body.find((entry) => entry.id === submitted.id)
      expect(row?.expectedAmount).toBe('50.125')
      expect(row?.amountMatches).toBe(true)
    })
    it('labels a pending company deposit with the company name', async () => {
      await testDb.insert(schema.pendingCompanies).values({
        id: PENDING_COMPANY_ID,
        accountId: ACCOUNT_ID,
        name: 'Waiting Company',
        slug: 'waiting-company',
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
        billingCycle: 'yearly',
        status: 'pending_payment',
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
      })

      await testDb.insert(schema.paymentDeposits).values({
        id: DEPOSIT_ID,
        accountId: ACCOUNT_ID,
        pendingCompanyId: PENDING_COMPANY_ID,
        amount: '50.125',
        currency: PLATFORM_BILLING_CURRENCY,
        depositDate: '2026-12-01',
        periodMonths: 12,
        isWalletDeposit: false,
        status: 'pending',
      })

      const res = await listSysPayments(
        new NextRequest('http://localhost/api/sys-control/payments?status=pending')
      )
      const body = (await res.json()) as Array<{ id: string; planLabel: string }>
      const row = body.find((entry) => entry.id === DEPOSIT_ID)
      expect(row?.planLabel).toBe('Waiting Company')
    })
  })

  describe('POST /api/account/payments pauses wallet top-ups (owner decision 2026-12-05)', () => {
    it('refuses a wallet top-up with 400 WALLET_TOPUP_PAUSED and writes no row', async () => {
      const res = await submitDeposit(
        buildJsonRequest('http://localhost/api/account/payments', 'POST', {
          amount: 25,
          depositDate: new Date().toISOString().slice(0, 10),
          periodMonths: 0,
          isWalletDeposit: true,
        })
      )
      expect(res.status).toBe(400)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('WALLET_TOPUP_PAUSED')

      const rows = await testDb.select().from(schema.paymentDeposits)
      expect(rows).toHaveLength(0)
    })

    it('still accepts a subscription deposit and a pending-company deposit', async () => {
      const subRes = await submitDeposit(
        buildJsonRequest('http://localhost/api/account/payments', 'POST', {
          subscriptionId: SUBSCRIPTION_ID,
          amount: 50.125,
          depositDate: new Date().toISOString().slice(0, 10),
          periodMonths: 12,
        })
      )
      expect(subRes.status).toBe(200)

      await testDb.insert(schema.pendingCompanies).values({
        id: PENDING_COMPANY_ID,
        accountId: ACCOUNT_ID,
        name: 'Topup Pause Co',
        slug: 'topup-pause-co',
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
        billingCycle: 'yearly',
        status: 'pending_payment',
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
      })
      const pendingRes = await submitDeposit(
        buildJsonRequest('http://localhost/api/account/payments', 'POST', {
          pendingCompanyId: PENDING_COMPANY_ID,
          amount: 50.125,
          depositDate: new Date().toISOString().slice(0, 10),
          periodMonths: 12,
        })
      )
      expect(pendingRes.status).toBe(200)

      const rows = await testDb.select().from(schema.paymentDeposits)
      expect(rows).toHaveLength(2)
      expect(rows.every((row) => row.isWalletDeposit === false)).toBe(true)
    })

    it('lets an admin approve a wallet top-up that was submitted before the pause', async () => {
      await testDb.insert(schema.paymentDeposits).values({
        id: DEPOSIT_ID,
        accountId: ACCOUNT_ID,
        amount: '25.000',
        currency: PLATFORM_BILLING_CURRENCY,
        depositDate: '2026-12-01',
        periodMonths: 0,
        isWalletDeposit: true,
        status: 'pending',
      })

      const res = await reviewDeposit(
        buildJsonRequest(`http://localhost/api/sys-control/payments/${DEPOSIT_ID}`, 'PUT', {
          status: 'approved',
        }),
        { params: Promise.resolve({ id: DEPOSIT_ID }) }
      )
      expect(res!.status).toBe(200)

      const account = await testDb.query.accounts.findFirst({
        where: eq(schema.accounts.id, ACCOUNT_ID),
      })
      expect(Number(account?.walletBalance)).toBe(25)
    })
  })

  describe('GET /api/account/billing shows the current price and skips free subscriptions', () => {
    it('prices every company at the current yearly plan price, not at the paid snapshot', async () => {
      await testDb
        .update(schema.subscriptions)
        .set({ subscribedPriceYearly: '40.000', priceLockedAt: new Date(), isPaid: true })
        .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))

      const res = await getBilling()
      expect(res.status).toBe(200)
      const body = (await res.json()) as {
        lineItems: Array<{ tenantId: string; priceYearly: number; isFree: boolean }>
      }
      const item = body.lineItems.find((entry) => entry.tenantId === TENANT_ID)
      expect(item?.priceYearly).toBe(50.125)
      expect(item?.isFree).toBe(false)
    })

    it('leaves a free subscription out of the totals', async () => {
      // The subscription runs 'active' but carries no paid snapshot: nothing was paid for it.
      const res = await getBilling()
      expect(res.status).toBe(200)
      const body = (await res.json()) as {
        lineItems: Array<{ tenantId: string; isFree: boolean }>
        summary: { subtotal: number; total: number }
      }
      const item = body.lineItems.find((entry) => entry.tenantId === TENANT_ID)
      expect(item?.isFree).toBe(true)
      expect(body.summary.subtotal).toBe(0)
      expect(body.summary.total).toBe(0)
    })
  })
})
