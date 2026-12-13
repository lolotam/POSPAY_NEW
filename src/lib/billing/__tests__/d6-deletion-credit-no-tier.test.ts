/** @jest-environment node */
/**
 * D6 PR 2b - deleting a paid company leaves a credit that knows no tier.
 *
 * The credit is the unused part of the paid year: the days left of the period the owner
 * paid for (subscribed_price_yearly is the price snapshot of that year). The credit row
 * carries the remaining days and the original end, and nothing about a plan or a tier.
 */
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
const YEARLY_PRICE = '50.000'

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

// The delete route needs a superuser connection; the PGlite driver stands in for it.
jest.mock('pg', () => ({
  Pool: jest.fn().mockImplementation(() => ({
    on: jest.fn(),
    connect: jest.fn(async () => ({
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values),
      release: () => {},
    })),
  })),
}))

import { DELETE as deleteCompany } from '@/app/api/account/companies/route'
import { computeDeletionCredit, isUsableCredit } from '@/lib/billing/deletion-credit'

function buildDeleteRequest(tenantId: string, password: string): NextRequest {
  return new NextRequest('http://localhost/api/account/companies', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tenantId, password }),
  })
}

describe('deleting a paid company leaves a tierless credit (PGlite)', () => {
  let originalAdminUrl: string | undefined

  beforeAll(async () => {
    originalAdminUrl = process.env.DATABASE_URL_ADMIN
    if (!process.env.DATABASE_URL_ADMIN && !process.env.DATABASE_URL) {
      process.env.DATABASE_URL_ADMIN = 'postgres://pglite-mock'
    }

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

    testDb = drizzle(drizzleClient as never, { schema })

    const passwordHash = await bcrypt.hash(TEST_PASSWORD, 4)
    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      passwordHash,
      fullName: 'Paid Owner',
      phone: '+96550000001',
    })

    await testDb.delete(schema.subscriptionPlans)
    await testDb.insert(schema.subscriptionPlans).values({
      id: PLAN_ID,
      code: 'standard',
      priceYearly: YEARLY_PRICE,
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAdminUrl === undefined) {
      delete process.env.DATABASE_URL_ADMIN
    } else {
      process.env.DATABASE_URL_ADMIN = originalAdminUrl
    }
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    await pglite.exec(`
      BEGIN;
      SET LOCAL session_replication_role = 'replica';
      DELETE FROM account_subscription_credits;
      DELETE FROM account_tenants;
      DELETE FROM subscriptions;
      DELETE FROM tenant_usage;
      DELETE FROM tenants;
      COMMIT;
    `)
  })

  async function seedPaidCompanyMidYear() {
    const periodEnd = new Date(Date.now() + 200 * DAY_MS)
    const periodStart = new Date(periodEnd.getTime() - 365 * DAY_MS)

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Paid Company',
      slug: 'paid-company-d6',
      email: 'paid@example.com',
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
      // The price the owner paid for this year.
      subscribedPriceYearly: YEARLY_PRICE,
      isPaid: true,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    })

    return { periodEnd, periodStart }
  }

  it('writes a paid credit for the days left of the paid year when a paid company is deleted', async () => {
    const { periodEnd } = await seedPaidCompanyMidYear()
    const expectedRemainingDays = Math.max(0, Math.ceil((periodEnd.getTime() - Date.now()) / DAY_MS))

    const res = await deleteCompany(buildDeleteRequest(TENANT_ID, TEST_PASSWORD))
    expect(res.status).toBe(200)

    const credits = await testDb
      .select()
      .from(schema.accountSubscriptionCredits)
      .where(eq(schema.accountSubscriptionCredits.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].type).toBe('paid')
    expect(credits[0].remainingDays).toBe(expectedRemainingDays)
    // The credit covers the unused part of the year the owner paid for.
    expect(credits[0].remainingDays).toBeGreaterThan(0)
    expect(credits[0].remainingDays).toBeLessThan(366)
    expect(credits[0].billingCycle).toBe('yearly')

    // The credit keeps the end of the paid period, stored as the UTC wall clock.
    const originalEndRes = await pglite.query<{ original_end: string }>(
      `SELECT original_end::text AS original_end FROM account_subscription_credits WHERE id = $1`,
      [credits[0].id]
    )
    expect(originalEndRes.rows[0]?.original_end.slice(0, 19)).toBe(
      periodEnd.toISOString().slice(0, 19).replace('T', ' ')
    )
  })

  it('writes a trial credit when the paid subscription carries no paid snapshot', async () => {
    const { periodEnd } = await seedPaidCompanyMidYear()

    // The company runs 'active' but nothing was ever paid for it: no snapshot.
    await testDb
      .update(schema.subscriptions)
      .set({ subscribedPriceYearly: null, isPaid: false })
      .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))

    const res = await deleteCompany(buildDeleteRequest(TENANT_ID, TEST_PASSWORD))
    expect(res.status).toBe(200)

    const credits = await testDb
      .select()
      .from(schema.accountSubscriptionCredits)
      .where(eq(schema.accountSubscriptionCredits.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].type).toBe('trial')
    expect(credits[0].remainingDays).toBeGreaterThan(0)
    expect(periodEnd).toBeDefined()
  })

  it('writes a trial credit when the paid subscription carries a zero paid snapshot', async () => {
    await seedPaidCompanyMidYear()

    await testDb
      .update(schema.subscriptions)
      .set({ subscribedPriceYearly: '0.000', isPaid: false })
      .where(eq(schema.subscriptions.id, SUBSCRIPTION_ID))

    const res = await deleteCompany(buildDeleteRequest(TENANT_ID, TEST_PASSWORD))
    expect(res.status).toBe(200)

    const credits = await testDb
      .select()
      .from(schema.accountSubscriptionCredits)
      .where(eq(schema.accountSubscriptionCredits.accountId, ACCOUNT_ID))
    expect(credits).toHaveLength(1)
    expect(credits[0].type).toBe('trial')
  })

  it('stores no tier with the credit: the column is gone from account_subscription_credits', async () => {
    await seedPaidCompanyMidYear()

    const res = await deleteCompany(buildDeleteRequest(TENANT_ID, TEST_PASSWORD))
    expect(res.status).toBe(200)

    const columns = await pglite.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'account_subscription_credits'
         AND column_name LIKE '%tier%'`
    )
    expect(columns.rows).toHaveLength(0)
  })

  it('computes the credit without any plan or tier: only the type, the days and the end', () => {
    const now = new Date('2026-06-01T12:00:00.000Z')
    const credit = computeDeletionCredit(
      {
        status: 'active',
        trialEndsAt: null,
        currentPeriodEnd: new Date(now.getTime() + 9 * DAY_MS + 1000),
      },
      now
    )

    expect(credit).not.toBeNull()
    expect(credit?.type).toBe('paid')
    expect(credit?.remainingDays).toBe(10)
    expect(Object.keys(credit!).sort()).toEqual(['originalEnd', 'remainingDays', 'type'])
  })

  it('still refuses a credit that has run out and a credit without an end date', () => {
    const now = new Date('2026-06-01T12:00:00.000Z')

    expect(
      computeDeletionCredit(
        {
          status: 'active',
          trialEndsAt: null,
          currentPeriodEnd: new Date(now.getTime() - 1000),
        },
        now
      )
    ).toBeNull()

    expect(isUsableCredit({ type: 'paid', originalEnd: null }, now)).toBe(true)
    expect(isUsableCredit({ type: 'trial', originalEnd: null }, now)).toBe(false)
  })
})
