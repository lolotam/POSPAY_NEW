/** @jest-environment node */
// Regression tests for AC11: bounded deposit amount, period and date (2026-12-02).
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

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const PLAN_ID = '33333333-3333-4333-8333-333333333331'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'
const SUPER_ADMIN_ID = '55555555-5555-4555-8555-555555555555'
const DEPOSIT_ID = '66666666-6666-4666-8666-666666666666'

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
  accountAuth: jest.fn(async () => ({
    user: {
      accountId: ACCOUNT_ID,
      email: 'owner@example.com',
    },
  })),
}))

jest.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      'x-forwarded-for': '203.0.113.10',
      'user-agent': 'jest-payment-deposit-bounds',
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

import { validateAdminSession } from '@/lib/admin/session'
import { POST as submitDeposit } from '@/app/api/account/payments/route'
import { PUT as reviewDeposit } from '@/app/api/sys-control/payments/[id]/route'

const mockValidateAdminSession = validateAdminSession as jest.Mock

function buildPostRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/account/payments', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function buildAdminPutRequest(id: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(`http://localhost/api/sys-control/payments/${id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function monthDiff(from: Date, to: Date): number {
  return (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth())
}

describe('AC11: payment deposit bounds on POST /api/account/payments and PUT /api/sys-control/payments/[id]', () => {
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
      email: 'owner@example.com',
      passwordHash: 'hash',
      fullName: 'Deposit Owner',
      phone: '+96550000002',
    })

    await testDb.delete(schema.subscriptionPlans)
    await testDb.insert(schema.subscriptionPlans).values({
      id: PLAN_ID,
      code: 'standard',
      priceYearly: '200.000',
    })

    await testDb.insert(schema.superAdmins).values({
      id: SUPER_ADMIN_ID,
      email: 'super@example.com',
      passwordHash: 'hash',
      fullName: 'Super Admin',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockValidateAdminSession.mockResolvedValue({
      superAdminId: SUPER_ADMIN_ID,
      email: 'super@example.com',
      fullName: 'Super Admin',
    })

    await pglite.exec(`
      BEGIN;
      SET LOCAL session_replication_role = 'replica';
      DELETE FROM admin_audit_logs;
      DELETE FROM credit_transactions;
      DELETE FROM gateway_transactions;
      DELETE FROM payment_deposits;
      DELETE FROM subscriptions;
      DELETE FROM tenants;
      UPDATE accounts SET wallet_balance = '0';
      COMMIT;
    `)
  })

  async function seedTenantAndSubscription(currentPeriodEnd: Date) {
    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Deposit Test Co',
      slug: 'deposit-test-ac11',
      email: 'co@example.com',
      primaryOwnerId: ACCOUNT_ID,
    })

    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      planId: PLAN_ID,
      status: 'active',
      billingCycle: 'yearly',
      currentPeriodStart: new Date(),
      currentPeriodEnd,
    })
  }

  test('POST with periodMonths 1200 returns 400 and inserts no payment_deposits row', async () => {
    await seedTenantAndSubscription(new Date(Date.now() + 10 * 86_400_000))

    const res = await submitDeposit(
      buildPostRequest({
        subscriptionId: SUBSCRIPTION_ID,
        amount: 2000,
        depositDate: new Date().toISOString().slice(0, 10),
        periodMonths: 1200,
      })
    )

    expect(res).toBeDefined()
    expect(res!.status).toBe(400)
    const rows = await testDb.select().from(schema.paymentDeposits)
    expect(rows).toHaveLength(0)
  })

  test('POST subscription deposit with periodMonths 0 returns 400 and inserts no row', async () => {
    await seedTenantAndSubscription(new Date(Date.now() + 10 * 86_400_000))

    const res = await submitDeposit(
      buildPostRequest({
        subscriptionId: SUBSCRIPTION_ID,
        amount: 2000,
        depositDate: new Date().toISOString().slice(0, 10),
        periodMonths: 0,
      })
    )

    expect(res).toBeDefined()
    expect(res!.status).toBe(400)
    const rows = await testDb.select().from(schema.paymentDeposits)
    expect(rows).toHaveLength(0)
  })

  test('POST with depositDate "garbage" returns 400 (not 500) and inserts no row', async () => {
    await seedTenantAndSubscription(new Date(Date.now() + 10 * 86_400_000))

    const res = await submitDeposit(
      buildPostRequest({
        subscriptionId: SUBSCRIPTION_ID,
        amount: 2000,
        depositDate: 'garbage',
        periodMonths: 1,
      })
    )

    expect(res).toBeDefined()
    expect(res!.status).toBe(400)
    const rows = await testDb.select().from(schema.paymentDeposits)
    expect(rows).toHaveLength(0)
  })

  test('POST valid subscription deposit (periodMonths 12) returns 200 and stores periodMonths 12', async () => {
    await seedTenantAndSubscription(new Date(Date.now() + 10 * 86_400_000))

    const res = await submitDeposit(
      buildPostRequest({
        subscriptionId: SUBSCRIPTION_ID,
        amount: 200,
        bankReference: 'REF-AC11-12M',
        depositDate: new Date().toISOString().slice(0, 10),
        periodMonths: 12,
      })
    )

    expect(res).toBeDefined()
    expect(res!.status).toBe(200)
    const rows = await testDb.select().from(schema.paymentDeposits)
    expect(rows).toHaveLength(1)
    expect(rows[0].periodMonths).toBe(12)
    expect(rows[0].status).toBe('pending')
  })

  test('PUT approve on seeded pending deposit with periodMonths 1200 returns 409 LEGACY_DEPOSIT and leaves row pending and subscription unchanged', async () => {
    const initialEnd = new Date('2026-12-15T00:00:00.000Z')
    await seedTenantAndSubscription(initialEnd)
    const beforeSub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })

    await testDb.insert(schema.paymentDeposits).values({
      id: DEPOSIT_ID,
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      amount: '500.00',
      currency: PLATFORM_BILLING_CURRENCY,
      depositDate: '2026-12-01',
      periodMonths: 1200,
      isWalletDeposit: false,
      status: 'pending',
    })

    const res = await reviewDeposit(
      buildAdminPutRequest(DEPOSIT_ID, { status: 'approved' }),
      { params: Promise.resolve({ id: DEPOSIT_ID }) }
    )

    expect(res).toBeDefined()
    expect(res!.status).toBe(409)
    expect(await res!.json()).toEqual({
      code: 'LEGACY_DEPOSIT',
      error: 'Settle this deposit manually',
    })

    const deposit = await testDb.query.paymentDeposits.findFirst({
      where: eq(schema.paymentDeposits.id, DEPOSIT_ID),
    })
    expect(deposit?.status).toBe('pending')

    const subscription = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(subscription?.currentPeriodEnd?.getTime()).toBe(beforeSub?.currentPeriodEnd?.getTime())
  })

  test('PUT approve on seeded pending deposit with periodMonths 12 returns 200, approves row, and extends currentPeriodEnd by 12 months', async () => {
    const initialEnd = new Date(Date.now() + 10 * 86_400_000)
    await seedTenantAndSubscription(initialEnd)

    await testDb.insert(schema.paymentDeposits).values({
      id: DEPOSIT_ID,
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      amount: '240.00',
      currency: PLATFORM_BILLING_CURRENCY,
      depositDate: '2026-12-01',
      periodMonths: 12,
      isWalletDeposit: false,
      status: 'pending',
    })

    const res = await reviewDeposit(
      buildAdminPutRequest(DEPOSIT_ID, { status: 'approved' }),
      { params: Promise.resolve({ id: DEPOSIT_ID }) }
    )

    expect(res).toBeDefined()
    expect(res!.status).toBe(200)

    const deposit = await testDb.query.paymentDeposits.findFirst({
      where: eq(schema.paymentDeposits.id, DEPOSIT_ID),
    })
    expect(deposit?.status).toBe('approved')

    const subscription = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(subscription?.currentPeriodEnd).toBeTruthy()
    expect(monthDiff(initialEnd, subscription!.currentPeriodEnd!)).toBe(12)
  })

  test('PUT approve on a pending wallet deposit credits the wallet once and writes one ledger row', async () => {
    await testDb.insert(schema.paymentDeposits).values({
      id: DEPOSIT_ID,
      accountId: ACCOUNT_ID,
      amount: '12.345',
      currency: PLATFORM_BILLING_CURRENCY,
      depositDate: '2026-12-01',
      periodMonths: 0,
      isWalletDeposit: true,
      status: 'pending',
    })

    const res = await reviewDeposit(
      buildAdminPutRequest(DEPOSIT_ID, { status: 'approved' }),
      { params: Promise.resolve({ id: DEPOSIT_ID }) }
    )
    expect(res!.status).toBe(200)

    const account = await testDb.query.accounts.findFirst({ where: eq(schema.accounts.id, ACCOUNT_ID) })
    expect(account?.walletBalance).toBe('12.345')

    const ledger = await testDb.select().from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))
    expect(ledger).toHaveLength(1)
    expect(ledger[0]).toMatchObject({
      type: 'credit',
      amount: '12.345',
      currency: PLATFORM_BILLING_CURRENCY,
      balanceAfter: '12.345',
      paymentDepositId: DEPOSIT_ID,
    })

    // A second approval is refused and credits nothing more
    const again = await reviewDeposit(
      buildAdminPutRequest(DEPOSIT_ID, { status: 'approved' }),
      { params: Promise.resolve({ id: DEPOSIT_ID }) }
    )
    expect(again!.status).toBe(400)
    const after = await testDb.query.accounts.findFirst({ where: eq(schema.accounts.id, ACCOUNT_ID) })
    expect(after?.walletBalance).toBe('12.345')
  })

  test('PUT reject on a pending wallet deposit leaves the wallet untouched', async () => {
    await testDb.insert(schema.paymentDeposits).values({
      id: DEPOSIT_ID,
      accountId: ACCOUNT_ID,
      amount: '5.000',
      currency: PLATFORM_BILLING_CURRENCY,
      depositDate: '2026-12-01',
      periodMonths: 0,
      isWalletDeposit: true,
      status: 'pending',
    })

    const res = await reviewDeposit(
      buildAdminPutRequest(DEPOSIT_ID, { status: 'rejected' }),
      { params: Promise.resolve({ id: DEPOSIT_ID }) }
    )
    expect(res!.status).toBe(200)
    const account = await testDb.query.accounts.findFirst({ where: eq(schema.accounts.id, ACCOUNT_ID) })
    expect(account?.walletBalance).toBe('0.000')
    const ledger = await testDb.select().from(schema.creditTransactions)
    expect(ledger).toHaveLength(0)
  })

  test('PUT approve refuses a wallet deposit in another currency and credits nothing', async () => {
    await testDb.insert(schema.paymentDeposits).values({
      id: DEPOSIT_ID, accountId: ACCOUNT_ID, amount: '5.000', currency: 'USD',
      depositDate: '2026-12-01', periodMonths: 0, isWalletDeposit: true, status: 'pending',
    })

    const res = await reviewDeposit(
      buildAdminPutRequest(DEPOSIT_ID, { status: 'approved' }),
      { params: Promise.resolve({ id: DEPOSIT_ID }) }
    )
    expect(res!.status).toBe(400)
    const deposit = await testDb.query.paymentDeposits.findFirst({ where: eq(schema.paymentDeposits.id, DEPOSIT_ID) })
    expect(deposit?.status).toBe('pending')
    const account = await testDb.query.accounts.findFirst({ where: eq(schema.accounts.id, ACCOUNT_ID) })
    expect(account?.walletBalance).toBe('0.000')
  })

  test('PUT approve refuses a deposit detached from its deleted company and leaves it pending', async () => {
    // What deleting the company leaves behind: a subscription deposit with no subscription
    await testDb.insert(schema.paymentDeposits).values({
      id: DEPOSIT_ID, accountId: ACCOUNT_ID, amount: '20.000', currency: PLATFORM_BILLING_CURRENCY,
      depositDate: '2026-12-01', periodMonths: 1, isWalletDeposit: false, status: 'pending',
    })

    const res = await reviewDeposit(
      buildAdminPutRequest(DEPOSIT_ID, { status: 'approved' }),
      { params: Promise.resolve({ id: DEPOSIT_ID }) }
    )
    expect(res!.status).toBe(409)
    expect(((await res!.json()) as { code?: string }).code).toBe('DEPOSIT_DETACHED')
    const deposit = await testDb.query.paymentDeposits.findFirst({ where: eq(schema.paymentDeposits.id, DEPOSIT_ID) })
    expect(deposit?.status).toBe('pending')
  })

  test('PUT approve refuses a deposit that crosses a card payment of the same plan', async () => {
    const initialEnd = new Date(Date.now() + 10 * 86_400_000)
    await seedTenantAndSubscription(initialEnd)

    // The customer paid the same plan by card in the same window.
    await testDb.insert(schema.gatewayTransactions).values({
      provider: 'myfatoorah',
      ownerScope: 'platform',
      connectionId: 'platform:myfatoorah',
      accountId: ACCOUNT_ID,
      subscriptionId: SUBSCRIPTION_ID,
      orderRef: 'PP-CARD-PAYMENT',
      providerRef: '300034',
      amount: '50.000',
      currency: PLATFORM_BILLING_CURRENCY,
      periodMonths: 12,
      status: 'success',
    })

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

    const before = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })

    const res = await reviewDeposit(
      buildAdminPutRequest(DEPOSIT_ID, { status: 'approved' }),
      { params: Promise.resolve({ id: DEPOSIT_ID }) }
    )

    expect(res!.status).toBe(409)
    const body = (await res!.json()) as { code?: string; orderRef?: string }
    expect(body.code).toBe('GATEWAY_PAYMENT_EXISTS')
    expect(body.orderRef).toBe('PP-CARD-PAYMENT')

    // The deposit stays pending and the plan is not granted twice.
    const deposit = await testDb.query.paymentDeposits.findFirst({
      where: eq(schema.paymentDeposits.id, DEPOSIT_ID),
    })
    expect(deposit?.status).toBe('pending')

    const subscription = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.id, SUBSCRIPTION_ID),
    })
    expect(subscription?.currentPeriodEnd?.getTime()).toBe(before?.currentPeriodEnd?.getTime())
  })

  test('POST refuses a wallet deposit that is also for a subscription and inserts no row', async () => {
    await seedTenantAndSubscription(new Date(Date.now() + 10 * 86_400_000))

    const res = await submitDeposit(
      buildPostRequest({
        subscriptionId: SUBSCRIPTION_ID,
        isWalletDeposit: true,
        amount: 20,
        depositDate: new Date().toISOString().slice(0, 10),
        periodMonths: 1,
      })
    )

    expect(res!.status).toBe(400)
    const rows = await testDb.select().from(schema.paymentDeposits)
    expect(rows).toHaveLength(0)
  })

  test('POST refuses a deposit for both a subscription and a pending company and inserts no row', async () => {
    await seedTenantAndSubscription(new Date(Date.now() + 10 * 86_400_000))

    const res = await submitDeposit(
      buildPostRequest({
        subscriptionId: SUBSCRIPTION_ID,
        pendingCompanyId: '00000000-0000-4000-8000-0000000000ee',
        amount: 20,
        depositDate: new Date().toISOString().slice(0, 10),
        periodMonths: 1,
      })
    )

    expect(res!.status).toBe(400)
    const rows = await testDb.select().from(schema.paymentDeposits)
    expect(rows).toHaveLength(0)
  })

  test('POST refuses an amount that rounds to zero at three decimals', async () => {
    const res = await submitDeposit(
      buildPostRequest({
        isWalletDeposit: true,
        amount: 0.0004,
        depositDate: new Date().toISOString().slice(0, 10),
      })
    )

    expect(res!.status).toBe(400)
    const rows = await testDb.select().from(schema.paymentDeposits)
    expect(rows).toHaveLength(0)
  })

  test('PUT approve refuses a stored zero wallet deposit and credits nothing', async () => {
    await testDb.insert(schema.paymentDeposits).values({
      id: DEPOSIT_ID, accountId: ACCOUNT_ID, amount: '0.000', currency: PLATFORM_BILLING_CURRENCY,
      depositDate: '2026-12-01', periodMonths: 0, isWalletDeposit: true, status: 'pending',
    })

    const res = await reviewDeposit(
      buildAdminPutRequest(DEPOSIT_ID, { status: 'approved' }),
      { params: Promise.resolve({ id: DEPOSIT_ID }) }
    )

    expect(res!.status).toBe(400)
    const deposit = await testDb.query.paymentDeposits.findFirst({ where: eq(schema.paymentDeposits.id, DEPOSIT_ID) })
    expect(deposit?.status).toBe('pending')
    const ledger = await testDb.select().from(schema.creditTransactions)
    expect(ledger).toHaveLength(0)
  })
})
