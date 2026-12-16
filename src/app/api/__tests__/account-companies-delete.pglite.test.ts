/** @jest-environment node */
// Regression tests for AC4: deletion credit written inside the delete transaction (2026-12-01).
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import bcrypt from 'bcryptjs'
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

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const PLAN_ID = '33333333-3333-4333-8333-333333333331'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'
const TEST_PASSWORD = 'test-password-123'
const DAY_MS = 86_400_000

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>
let shouldFailTenantDelete = false
// Runs just before the route's tenant lock, standing in for a concurrent delete that won the race.
let beforeTenantLock: (() => Promise<void>) | null = null

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

async function runPgliteQuery(queryOrText: string | PgQueryConfig, values?: unknown[], interceptTenantDelete = false) {
  if (!pglite) {
    throw new Error('PGlite instance is not initialized yet')
  }
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
  if (interceptTenantDelete && shouldFailTenantDelete && text.includes('DELETE FROM tenants WHERE id')) {
    throw new Error('Simulated tenant delete failure')
  }
  if (interceptTenantDelete && beforeTenantLock && text.includes('FROM tenants WHERE id = $1 FOR UPDATE')) {
    await beforeTenantLock()
  }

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

jest.mock('@/lib/files/storage', () => ({
  collectTenantFileKeys: jest.fn(async () => []),
  deleteTenantFileKeys: jest.fn(async () => 0),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('pg', () => ({
  Pool: jest.fn().mockImplementation(() => ({
    on: jest.fn(),
    connect: jest.fn(async () => ({
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values, true),
      release: () => {},
    })),
  })),
}))

import { DELETE as companiesDelete, POST as companiesCreate } from '@/app/api/account/companies/route'
import { collectTenantFileKeys, deleteTenantFileKeys } from '@/lib/files/storage'
import { Pool } from 'pg'

function buildCreateRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/account/companies', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function buildDeleteRequest(tenantId: string, password: string): NextRequest {
  return new NextRequest('http://localhost/api/account/companies', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tenantId, password }),
  })
}

describe('DELETE /api/account/companies (AC4: credit written inside the delete transaction, 2026-12-01)', () => {
  let originalAdminUrl: string | undefined

  beforeAll(async () => {
    originalAdminUrl = process.env.DATABASE_URL_ADMIN
    if (!process.env.DATABASE_URL_ADMIN && !process.env.DATABASE_URL) {
      process.env.DATABASE_URL_ADMIN = 'postgres://pglite-mock'
    }

    pglite = new PGlite()

    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values, false),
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

    testDb = drizzle(drizzleClient as never, { schema })

    const passwordHash = await bcrypt.hash(TEST_PASSWORD, 4)

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      passwordHash,
      fullName: 'Company Owner',
      phone: '+96550000001',
    })

    await testDb.delete(schema.subscriptionPlans)
    await testDb.insert(schema.subscriptionPlans).values({
      id: PLAN_ID,
      code: 'standard',
      priceYearly: '200.000',
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAdminUrl === undefined) {
      delete process.env.DATABASE_URL_ADMIN
    } else {
      process.env.DATABASE_URL_ADMIN = originalAdminUrl
    }
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    shouldFailTenantDelete = false
    beforeTenantLock = null

    await pglite.exec(`
      BEGIN;
      SET LOCAL session_replication_role = 'replica';
      DELETE FROM account_subscription_credits;
      DELETE FROM credit_transactions;
      DELETE FROM payment_deposits;
      DELETE FROM payhere_transactions;
      UPDATE accounts SET wallet_balance = '0';
      DELETE FROM account_tenants;
      DELETE FROM subscriptions;
      DELETE FROM tenant_usage;
      DELETE FROM tenants;
      COMMIT;
    `)
  })

  async function seedOwnedCompanyWithActiveSubscription() {
    const periodEnd = new Date(Date.now() + 10 * DAY_MS)

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Test Company',
      slug: 'test-company-ac4',
      email: 'company@example.com',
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
      planId: PLAN_ID,
      status: 'active',
      billingCycle: 'yearly',
      // A paid company carries the amount that was paid for.
      subscribedPriceYearly: '200.000',
      priceLockedAt: new Date(),
      isPaid: true,
      currentPeriodStart: new Date(),
      currentPeriodEnd: periodEnd,
    })

    return { periodEnd }
  }

  it('AC4: deletes company, writes one paid credit row, and second DELETE does not add another credit', async () => {
    const { periodEnd } = await seedOwnedCompanyWithActiveSubscription()
    const expectedRemainingDays = Math.max(0, Math.ceil((periodEnd.getTime() - Date.now()) / DAY_MS))

    const firstRes = await companiesDelete(buildDeleteRequest(TENANT_ID, TEST_PASSWORD))
    const firstBody = await firstRes.json()
    expect({ status: firstRes.status, body: firstBody }).toEqual({
      status: 200,
      body: { success: true },
    })
    expect(Pool).toHaveBeenCalledWith(expect.objectContaining({ options: '-c TimeZone=UTC' }))

    const creditsAfterFirst = await testDb
      .select()
      .from(schema.accountSubscriptionCredits)
      .where(eq(schema.accountSubscriptionCredits.accountId, ACCOUNT_ID))
    expect(creditsAfterFirst).toHaveLength(1)
    expect(creditsAfterFirst[0].type).toBe('paid')
    expect(creditsAfterFirst[0].remainingDays).toBe(expectedRemainingDays)

    const tenantAfterFirst = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.id, TENANT_ID),
    })
    expect(tenantAfterFirst).toBeUndefined()

    const secondRes = await companiesDelete(buildDeleteRequest(TENANT_ID, TEST_PASSWORD))
    expect(secondRes.status).not.toBe(200)

    const creditsAfterSecond = await testDb
      .select()
      .from(schema.accountSubscriptionCredits)
      .where(eq(schema.accountSubscriptionCredits.accountId, ACCOUNT_ID))
    expect(creditsAfterSecond).toHaveLength(1)
  })

  it('lists the files of the company while it still holds its business code, and removes them after the deletion', async () => {
    await seedOwnedCompanyWithActiveSubscription()

    const tenantRowsAtListing: number[] = []
    const tenantRowsAtDeletion: number[] = []

    const collectMock = collectTenantFileKeys as unknown as jest.Mock
    const deleteMock = deleteTenantFileKeys as unknown as jest.Mock
    collectMock.mockImplementation(async () => {
      const rows = await pglite.query('SELECT id FROM tenants WHERE id = $1', [TENANT_ID])
      tenantRowsAtListing.push(rows.rows.length)
      return ['test-company-ac4/ab/own.png']
    })
    deleteMock.mockImplementation(async () => {
      const rows = await pglite.query('SELECT id FROM tenants WHERE id = $1', [TENANT_ID])
      tenantRowsAtDeletion.push(rows.rows.length)
      return 1
    })

    try {
      const res = await companiesDelete(buildDeleteRequest(TENANT_ID, TEST_PASSWORD))
      expect(res.status).toBe(200)

      // The company still held its business code when its files were listed.
      expect(tenantRowsAtListing).toEqual([1])
      // The files are removed after the company is gone from the database.
      expect(tenantRowsAtDeletion).toEqual([0])
      // Exactly the keys of the listing are removed.
      expect(deleteMock).toHaveBeenCalledWith(['test-company-ac4/ab/own.png'])
    } finally {
      collectMock.mockImplementation(async () => [])
      deleteMock.mockImplementation(async () => 0)
    }
  })

  it('AC4: an active subscription that carries no paid snapshot leaves a trial credit', async () => {
    const { periodEnd } = await seedOwnedCompanyWithActiveSubscription()

    // Nothing was paid for this company, so it carries over as trial time.
    await testDb
      .update(schema.subscriptions)
      .set({ subscribedPriceYearly: null, priceLockedAt: null, isPaid: false })
      .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))

    const res = await companiesDelete(buildDeleteRequest(TENANT_ID, TEST_PASSWORD))
    expect(res.status).toBe(200)

    const credits = await testDb
      .select()
      .from(schema.accountSubscriptionCredits)
      .where(eq(schema.accountSubscriptionCredits.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].type).toBe('trial')
    expect(credits[0].remainingDays).toBe(
      Math.max(0, Math.ceil((periodEnd.getTime() - Date.now()) / DAY_MS))
    )
  })

  it('AC4: rolls back credit when delete transaction fails and leaves tenant intact', async () => {
    await seedOwnedCompanyWithActiveSubscription()
    shouldFailTenantDelete = true

    const res = await companiesDelete(buildDeleteRequest(TENANT_ID, TEST_PASSWORD))
    expect(res.status).toBe(500)

    const credits = await testDb
      .select()
      .from(schema.accountSubscriptionCredits)
      .where(eq(schema.accountSubscriptionCredits.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(0)

    const tenant = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.id, TENANT_ID),
    })
    expect(tenant).toBeDefined()
    expect(tenant?.id).toBe(TENANT_ID)
  })

  it('AC4: company removed by a concurrent delete before the lock returns 404 and writes no credit', async () => {
    await seedOwnedCompanyWithActiveSubscription()
    // PGlite has one connection, so this runs inside the route's transaction; it models the
    // state a losing request sees once the winning delete has committed.
    beforeTenantLock = async () => {
      await pglite.query('DELETE FROM tenants WHERE id = $1', [TENANT_ID])
    }

    const res = await companiesDelete(buildDeleteRequest(TENANT_ID, TEST_PASSWORD))
    const body = await res.json()
    expect({ status: res.status, code: body.code }).toEqual({ status: 404, code: 'COMPANY_NOT_FOUND' })

    const credits = await testDb
      .select()
      .from(schema.accountSubscriptionCredits)
      .where(eq(schema.accountSubscriptionCredits.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(0)
  })

  it('keeps the paid amount on the credit, and a company rebuilt from it snapshots that amount', async () => {
    await seedOwnedCompanyWithActiveSubscription()

    // The company was paid for at 50.125 a year.
    await testDb
      .update(schema.subscriptions)
      .set({ subscribedPriceYearly: '50.125' })
      .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))

    // The plan price moves on before the company is deleted.
    await testDb
      .update(schema.subscriptionPlans)
      .set({ priceYearly: '60.375' })
      .where(eq(schema.subscriptionPlans.id, PLAN_ID))

    const delRes = await companiesDelete(buildDeleteRequest(TENANT_ID, TEST_PASSWORD))
    expect(delRes.status).toBe(200)

    const credits = await testDb
      .select()
      .from(schema.accountSubscriptionCredits)
      .where(eq(schema.accountSubscriptionCredits.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].type).toBe('paid')
    // The credit keeps the amount that was paid, not the plan price of the day.
    expect(credits[0].paidPriceYearly).toBe('50.125')

    const createRes = await companiesCreate(
      buildCreateRequest({
        name: 'Rebuilt Company',
        slug: 'rebuilt-company',
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
      })
    )
    expect(createRes.status).toBe(201)

    const tenant = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.slug, 'rebuilt-company'),
    })
    expect(tenant).toBeDefined()

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.tenantId, tenant!.id),
    })
    expect(sub?.status).toBe('active')
    expect(sub?.subscribedPriceYearly).toBe('50.125')
  })

  it('a company rebuilt from an old paid credit that does not know the amount is paid, and deleting it again leaves a paid credit', async () => {
    // An old credit: it knows that the deleted company was paid for, but not the amount.
    await testDb.insert(schema.accountSubscriptionCredits).values({
      id: '77777777-7777-4777-8777-777777777777',
      accountId: ACCOUNT_ID,
      billingCycle: 'yearly',
      type: 'paid',
      remainingDays: 200,
      originalEnd: new Date(Date.now() + 200 * DAY_MS),
      paidPriceYearly: null,
    })

    const createRes = await companiesCreate(
      buildCreateRequest({
        name: 'Rebuilt From Old Credit',
        slug: 'rebuilt-from-old-credit',
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12h',
      })
    )
    expect(createRes.status).toBe(201)

    const tenant = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.slug, 'rebuilt-from-old-credit'),
    })
    expect(tenant).toBeDefined()

    const sub = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.tenantId, tenant!.id),
    })
    // The credit does not know the amount, so no price is snapshotted...
    expect(sub?.subscribedPriceYearly).toBeNull()
    // ...but the company was paid for.
    expect(sub?.isPaid).toBe(true)

    const delRes = await companiesDelete(buildDeleteRequest(tenant!.id, TEST_PASSWORD))
    expect(delRes.status).toBe(200)

    const credits = await testDb
      .select()
      .from(schema.accountSubscriptionCredits)
      .where(eq(schema.accountSubscriptionCredits.accountId, ACCOUNT_ID))
    // The old credit was consumed by the rebuild, and the delete leaves a new one.
    expect(credits).toHaveLength(2)
    const freshCredit = credits.find((credit) => credit.usedAt === null)
    // The company was paid for, so its time carries over as a paid credit.
    expect(freshCredit?.type).toBe('paid')
  })

  it('a trial that an admin re-activated leaves a trial credit: it was never paid for', async () => {
    await seedOwnedCompanyWithActiveSubscription()

    // An admin re-activated a trial: the subscription runs 'active', but nothing was
    // ever paid for it, so its time carries over as trial time.
    await testDb
      .update(schema.subscriptions)
      .set({ status: 'active', subscribedPriceYearly: null, priceLockedAt: null, isPaid: false })
      .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))

    const res = await companiesDelete(buildDeleteRequest(TENANT_ID, TEST_PASSWORD))
    expect(res.status).toBe(200)

    const credits = await testDb
      .select()
      .from(schema.accountSubscriptionCredits)
      .where(eq(schema.accountSubscriptionCredits.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].type).toBe('trial')
  })

  it('keeps the wallet ledger, deposits and card payments of a deleted company, detached from it', async () => {
    await seedOwnedCompanyWithActiveSubscription()
    // Wallet history tied to the subscription: a top-up, then a renewal debit
    await pglite.exec(`UPDATE accounts SET wallet_balance = '7.000' WHERE id = '${ACCOUNT_ID}'`)
    await testDb.insert(schema.creditTransactions).values([
      { accountId: ACCOUNT_ID, type: 'credit', amount: '10.000', description: 'Top up', balanceAfter: '10.000' },
      { accountId: ACCOUNT_ID, type: 'debit', amount: '3.000', description: 'Renewal', balanceAfter: '7.000', subscriptionId: SUBSCRIPTION_ID },
    ])
    await testDb.insert(schema.paymentDeposits).values({
      accountId: ACCOUNT_ID, subscriptionId: SUBSCRIPTION_ID, amount: '3.000', depositDate: '2026-12-01', status: 'approved',
    })
    await testDb.insert(schema.payhereTransactions).values([
      { accountId: ACCOUNT_ID, subscriptionId: SUBSCRIPTION_ID, orderId: 'DEL-PAID', amount: '3.000', status: 'success' },
      { accountId: ACCOUNT_ID, subscriptionId: SUBSCRIPTION_ID, orderId: 'DEL-OPEN', amount: '3.000', status: 'pending', walletCreditApplied: '1.000' },
    ])

    const res = await companiesDelete(buildDeleteRequest(TENANT_ID, TEST_PASSWORD))
    expect(res.status).toBe(200)

    // The ledger still adds up to the wallet balance
    const ledger = await testDb.select().from(schema.creditTransactions)
      .where(eq(schema.creditTransactions.accountId, ACCOUNT_ID))
    expect(ledger).toHaveLength(2)
    expect(ledger.every((row) => row.subscriptionId === null)).toBe(true)
    const net = ledger.reduce((sum, row) => sum + (row.type === 'credit' ? 1 : -1) * Number(row.amount), 0)
    const account = await testDb.query.accounts.findFirst({ where: eq(schema.accounts.id, ACCOUNT_ID) })
    expect(Number(account?.walletBalance)).toBe(net)

    const deposits = await testDb.select().from(schema.paymentDeposits)
      .where(eq(schema.paymentDeposits.accountId, ACCOUNT_ID))
    expect(deposits).toHaveLength(1)
    expect(deposits[0].subscriptionId).toBeNull()

    // Card payments stay on record; an open checkout no longer holds a wallet reservation
    const card = await testDb.select().from(schema.payhereTransactions)
      .where(eq(schema.payhereTransactions.accountId, ACCOUNT_ID))
    expect(card).toHaveLength(2)
    expect(card.every((row) => row.subscriptionId === null)).toBe(true)
    expect(card.find((row) => row.orderId === 'DEL-PAID')?.status).toBe('success')
    expect(card.find((row) => row.orderId === 'DEL-OPEN')?.status).toBe('cancelled')
  })
})
