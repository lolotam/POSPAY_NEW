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

// Follow payhere-checkout.pglite.test.ts: enable PayHere for KWD during tests
jest.mock('@/lib/payhere', () => {
  const actual = jest.requireActual('@/lib/payhere')
  return {
    ...actual,
    isPayhereConfigured: () => true,
    canPayhereCharge: () => true,
  }
})

import { accountAuth as auth } from '@/lib/auth/account-auth'
import { validateAdminSession } from '@/lib/admin/session'
import { PAYHERE_CONFIG } from '@/lib/payhere/config'
import { getCurrentPlan, updatePlan } from '@/lib/billing/plan'
import { POST as submitDeposit } from '@/app/api/account/payments/route'
import { POST as payhereCheckoutPost } from '@/app/api/payhere/checkout/route'
import { PUT as reviewDeposit } from '@/app/api/sys-control/payments/[id]/route'
import { PUT as putSysPlan } from '@/app/api/sys-control/plan/route'
import { POST as createPendingCompany } from '@/app/api/account/pending-companies/route'
import { POST as createCompany } from '@/app/api/account/companies/route'
import { MAX_YEARLY_AMOUNT } from '@/lib/validation/schemas/common'

const mockAuth = auth as jest.Mock
const mockValidateAdminSession = validateAdminSession as jest.Mock

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const TIER_ID = '33333333-3333-4333-8333-333333333331'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'
const SUPER_ADMIN_ID = '55555555-5555-4555-8555-555555555555'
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
  const originalMerchantId = PAYHERE_CONFIG.merchantId
  const originalMerchantSecret = PAYHERE_CONFIG.merchantSecret

  beforeAll(async () => {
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

    testDb = drizzle(drizzleClient as never, { schema })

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

    await testDb.insert(schema.pricingTiers).values({
      id: TIER_ID,
      name: 'standard',
      displayName: 'Standard',
      priceMonthly: '20.000',
      priceYearly: '200.000',
      isActive: true,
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

    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_ID,
      status: 'active',
      billingCycle: 'monthly',
      currentPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-12-31T00:00:00.000Z'),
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
    PAYHERE_CONFIG.merchantId = 'TEST_MERCHANT'
    PAYHERE_CONFIG.merchantSecret = 'test-secret-not-real'
    mockAuth.mockResolvedValue({ user: { accountId: ACCOUNT_ID } })
    mockValidateAdminSession.mockResolvedValue({
      superAdminId: SUPER_ADMIN_ID,
      email: 'super@example.com',
      fullName: 'Super Admin',
    })

    await testDb.delete(schema.accountNotifications)
    await testDb.delete(schema.payhereTransactions)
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
      .update(schema.subscriptionPlans)
      .set({ priceYearly: '50.125', version: 1 })
      .where(eq(schema.subscriptionPlans.code, 'standard'))
    await testDb
      .update(schema.subscriptions)
      .set({
        billingCycle: 'monthly',
        planId: null,
        subscribedPriceMonthly: '20.000',
        subscribedPriceYearly: null,
      })
      .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))
  })

  it('PayHere checkout for a pending company stores exact 3-decimal plan price and yearly cycle, reflecting price updates to 60.375', async () => {
    await testDb.insert(schema.pendingCompanies).values({
      id: PENDING_COMPANY_ID,
      accountId: ACCOUNT_ID,
      name: 'New Pending Shop',
      slug: 'new-pending-shop',
      businessType: 'retail',
      country: 'KW',
      dateFormat: 'YYYY-MM-DD',
      timeFormat: '12h',
      tierId: TIER_ID,
      billingCycle: 'yearly',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    })

    const res1 = await payhereCheckoutPost(
      buildJsonRequest('http://localhost/api/payhere/checkout', 'POST', {
        pendingCompanyId: PENDING_COMPANY_ID,
        billingCycle: 'monthly',
      })
    )
    expect(res1.status).toBe(200)

    const rowsAfterFirst = await testDb
      .select()
      .from(schema.payhereTransactions)
      .where(eq(schema.payhereTransactions.pendingCompanyId, PENDING_COMPANY_ID))
    expect(rowsAfterFirst).toHaveLength(1)
    expect(rowsAfterFirst[0].amount).toBe('50.125')
    expect(rowsAfterFirst[0].billingCycle).toBe('yearly')

    await updatePlan({ priceYearly: '60.375', changedBy: SUPER_ADMIN_ID, expectedVersion: 1 })

    const res2 = await payhereCheckoutPost(
      buildJsonRequest('http://localhost/api/payhere/checkout', 'POST', {
        pendingCompanyId: PENDING_COMPANY_ID,
        billingCycle: 'monthly',
      })
    )
    expect(res2.status).toBe(200)

    const rowsAfterSecond = await testDb
      .select()
      .from(schema.payhereTransactions)
      .where(eq(schema.payhereTransactions.pendingCompanyId, PENDING_COMPANY_ID))
    expect(rowsAfterSecond).toHaveLength(2)
    expect(rowsAfterSecond[1].amount).toBe('60.375')
    expect(rowsAfterSecond[1].billingCycle).toBe('yearly')
  })

  it('PayHere checkout for a renewal stores exact 3-decimal plan price and yearly cycle, reflecting price updates to 60.375', async () => {
    const res1 = await payhereCheckoutPost(
      buildJsonRequest('http://localhost/api/payhere/checkout', 'POST', {
        subscriptionId: SUBSCRIPTION_ID,
        billingCycle: 'monthly',
      })
    )
    expect(res1.status).toBe(200)

    const [tx1] = await testDb
      .select()
      .from(schema.payhereTransactions)
      .where(eq(schema.payhereTransactions.subscriptionId, SUBSCRIPTION_ID))
    expect(tx1.amount).toBe('50.125')
    expect(tx1.billingCycle).toBe('yearly')

    // Clear the pending reservation so a second renewal checkout can be created
    await testDb.delete(schema.payhereTransactions)
    await updatePlan({ priceYearly: '60.375', changedBy: SUPER_ADMIN_ID, expectedVersion: 1 })

    const res2 = await payhereCheckoutPost(
      buildJsonRequest('http://localhost/api/payhere/checkout', 'POST', {
        subscriptionId: SUBSCRIPTION_ID,
        billingCycle: 'monthly',
      })
    )
    expect(res2.status).toBe(200)

    const [tx2] = await testDb
      .select()
      .from(schema.payhereTransactions)
      .where(eq(schema.payhereTransactions.subscriptionId, SUBSCRIPTION_ID))
    expect(tx2.amount).toBe('60.375')
    expect(tx2.billingCycle).toBe('yearly')
  })

  it('approving a renewal deposit sets billing_cycle=yearly, plan_id=standard, subscribedPriceMonthly=null, and subscribed_price_yearly=deposit amount', async () => {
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
    expect(sub?.subscribedPriceMonthly).toBeNull()
    expect(sub?.subscribedPriceYearly).toBe('62.125')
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
        tierId: TIER_ID,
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
        tierId: TIER_ID,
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
    expect(sub?.subscribedPriceMonthly).toBeNull()
    expect(sub?.billingCycle).toBe('yearly')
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
      tierId: TIER_ID,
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
    expect(sub?.subscribedPriceMonthly).toBeNull()
    expect(sub?.billingCycle).toBe('yearly')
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
        tierId: TIER_ID,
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
})
