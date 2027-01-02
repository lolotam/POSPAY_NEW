/** @jest-environment node */
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import type { Pool, PoolClient } from 'pg'
import * as schema from '@/lib/db/schema'
import {
  validateDepositPgTarget,
  withDepositPgDatabase,
} from '@/lib/appointments/test-support/service-deposit-postgres'

/**
 * 036 T020 / US6-1 (N-8) — real PostgreSQL 18 concurrency proof for
 * POST /api/account/companies. Opt-in only through `TEST_PG_URL` pointing at a
 * local disposable PostgreSQL 18 database; the existing service-deposit PG18
 * harness creates and drops an isolated database per test. This file is never
 * run by the independent test author.
 *
 * PM disposition A5: one shared cap of 5 inside the accounts-first locked
 * transaction on both writes. Scenarios:
 *  - unpaid trial: both refuse 403, zero pending rows, zero deadlocks;
 *  - paid with 2 free slots: both succeed, exactly 5 pending rows;
 *  - paid with 1 free slot: one wins, one refuses at cap 5.
 */

type PgDb = ReturnType<typeof drizzle<typeof schema>>

let testDb: PgDb | null = null

function getTestDb(): PgDb {
  if (!testDb) {
    throw new Error('PostgreSQL testDb is not initialized yet')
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
      cb(getTestDb()),
    ),
    withTenantTransaction: jest.fn(
      async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
        getTestDb().transaction((tx) => cb(tx) as never),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/files/storage', () => ({
  collectTenantFileKeys: jest.fn(async () => []),
  deleteTenantFileKeys: jest.fn(async () => 0),
}))

import { POST as createCompany } from '@/app/api/account/companies/route'
import { accountAuth } from '@/lib/auth/account-auth'

const target = validateDepositPgTarget(process.env.TEST_PG_URL)
const run = target === undefined ? describe.skip : describe

jest.setTimeout(180_000)

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const PLAN_ID = '44444444-4444-4444-8444-444444444444'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const DAY_MS = 86_400_000
const UPGRADE_REQUIRED_BODY = {
  error: 'Your first company must be upgraded before you can start another one.',
  code: 'COMPANY_UPGRADE_REQUIRED',
}

function jsonRequest(slug: string): NextRequest {
  return new NextRequest('http://localhost/api/account/companies', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: `Race Company ${slug}`,
      slug,
      businessType: 'retail',
      country: 'KW',
      dateFormat: 'YYYY-MM-DD',
      timeFormat: '12h',
    }),
  })
}

async function resetAndSeed(db: PgDb, pool: Pool, input: { paid: boolean; existingPendings: number }) {
  jest.clearAllMocks()
  ;(accountAuth as unknown as jest.Mock).mockResolvedValue({
    user: { accountId: ACCOUNT_ID, email: 'race@example.com' },
  })

  await pool.query('TRUNCATE TABLE accounts, tenants, subscription_plans CASCADE')
  await db.insert(schema.subscriptionPlans).values({
    id: PLAN_ID,
    code: 'standard',
    priceYearly: '50.000',
    currency: 'KWD',
    fileStorageCapBytes: 5368709120,
    version: 1,
  })
  await db.insert(schema.accounts).values({
    id: ACCOUNT_ID,
    email: 'race@example.com',
    passwordHash: 'hash',
    fullName: 'Race Owner',
    phone: null,
    trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
  })
  await db.insert(schema.tenants).values({
    id: TENANT_ID,
    name: 'First Company',
    slug: 'first-company',
    email: 'first-company@example.com',
    primaryOwnerId: ACCOUNT_ID,
    status: 'active',
    plan: input.paid ? 'standard' : 'trial',
  })
  await db.insert(schema.accountTenants).values({
    accountId: ACCOUNT_ID,
    tenantId: TENANT_ID,
    role: 'owner',
    isOwner: true,
    isActive: true,
  })
  const now = Date.now()
  await db.insert(schema.subscriptions).values({
    tenantId: TENANT_ID,
    billingAccountId: ACCOUNT_ID,
    planId: PLAN_ID,
    status: input.paid ? 'active' : 'trial',
    isPaid: input.paid,
    subscribedPriceYearly: input.paid ? '50.000' : null,
    billingCycle: 'yearly',
    currentPeriodStart: new Date(now - DAY_MS),
    currentPeriodEnd: new Date(now + 30 * DAY_MS),
    trialEndsAt: input.paid ? null : new Date(now + 30 * DAY_MS),
    priceLockedAt: input.paid ? new Date(now) : null,
  })

  for (let index = 0; index < input.existingPendings; index += 1) {
    const slug = `existing-pending-${index}`
    await db.insert(schema.pendingCompanies).values({
      accountId: ACCOUNT_ID,
      name: `Existing Pending ${index}`,
      slug,
      email: `${slug}@example.com`,
      phone: null,
      address: null,
      businessType: 'retail',
      country: 'KW',
      dateFormat: 'YYYY-MM-DD',
      timeFormat: '12h',
      billingCycle: 'yearly',
      status: 'pending_payment',
      expiresAt: new Date(now + 5 * DAY_MS + index * 1000),
    })
  }
}

async function readDeadlocks(pool: Pool): Promise<number> {
  const { rows } = await pool.query<{ deadlocks: string }>(
    'SELECT deadlocks::text AS deadlocks FROM pg_stat_database WHERE datname = current_database()',
  )
  return Number(rows[0]?.deadlocks ?? 0)
}

async function countTable(pool: Pool, table: string): Promise<number> {
  const { rows } = await pool.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM ${table}`,
  )
  return Number(rows[0]?.count ?? 0)
}

async function waitForBlockedRoutes(
  observer: PoolClient,
  blockerPid: number,
  settled: Promise<unknown>,
): Promise<number> {
  let isSettled = false
  void settled.then(
    () => {
      isSettled = true
    },
    () => {
      isSettled = true
    },
  )
  const deadline = Date.now() + 15_000
  let lastCount = 0
  while (Date.now() < deadline) {
    const { rows } = await observer.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM pg_stat_activity
        WHERE datname = current_database()
          AND $1::int = ANY(pg_blocking_pids(pid))`,
      [blockerPid],
    )
    lastCount = Number(rows[0]?.count ?? 0)
    if (lastCount >= 2) return lastCount
    if (isSettled) return lastCount
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return lastCount
}

async function runConcurrentCreations(pool: Pool, slugs: [string, string]) {
  const blocker = await pool.connect()
  const observer = await pool.connect()
  let blockerInTransaction = false
  try {
    await blocker.query('BEGIN')
    blockerInTransaction = true
    const blockerPidResult = await blocker.query<{ pid: number }>(
      'SELECT pg_backend_pid() AS pid',
    )
    const blockerPid = blockerPidResult.rows[0]!.pid
    // Both route calls must block on the account row lock before we release it.
    await blocker.query('SELECT id FROM accounts WHERE id = $1 FOR UPDATE', [ACCOUNT_ID])

    const settled = Promise.all([
      createCompany(jsonRequest(slugs[0])),
      createCompany(jsonRequest(slugs[1])),
    ])
    const blockedCount = await waitForBlockedRoutes(observer, blockerPid, settled)
    await blocker.query('ROLLBACK')
    blockerInTransaction = false
    const responses = await settled
    return { responses, blockedCount }
  } finally {
    if (blockerInTransaction) {
      await blocker.query('ROLLBACK').catch(() => undefined)
    }
    blocker.release()
    observer.release()
  }
}

run('US6-1 simultaneous second-company creation serializes on the account row (PostgreSQL 18)', () => {
  it('refuses both concurrent creations for an unpaid trial owner with zero pending rows and no deadlock', async () => {
    await withDepositPgDatabase(target!, async (pool) => {
      const db = drizzle(pool, { schema })
      testDb = db
      await resetAndSeed(db, pool, { paid: false, existingPendings: 0 })
      const deadlocksBefore = await readDeadlocks(pool)

      const { responses, blockedCount } = await runConcurrentCreations(pool, [
        'race-trial-a',
        'race-trial-b',
      ])

      expect(blockedCount).toBe(2)
      expect(responses.map((response) => response.status).sort()).toEqual([403, 403])
      for (const response of responses) {
        expect(await response.json()).toEqual(UPGRADE_REQUIRED_BODY)
      }
      const pendingCount = await countTable(pool, 'pending_companies')
      expect(pendingCount).toBe(0)
      expect(await countTable(pool, 'tenants')).toBe(1)
      expect(await readDeadlocks(pool)).toBe(deadlocksBefore)
    })
  })

  it('allows both concurrent creations when a paid account has two free pending slots', async () => {
    await withDepositPgDatabase(target!, async (pool) => {
      const db = drizzle(pool, { schema })
      testDb = db
      await resetAndSeed(db, pool, { paid: true, existingPendings: 3 })
      const deadlocksBefore = await readDeadlocks(pool)

      const { responses, blockedCount } = await runConcurrentCreations(pool, [
        'race-paid-a',
        'race-paid-b',
      ])

      expect(blockedCount).toBe(2)
      expect(responses.map((response) => response.status).sort()).toEqual([201, 201])
      const bodies = (await Promise.all(
        responses.map((response) => response.json()),
      )) as Array<{ id: string; slug: string; isPending: boolean }>
      expect(bodies.map((body) => body.slug).sort()).toEqual(['race-paid-a', 'race-paid-b'])
      expect(bodies.every((body) => body.isPending)).toBe(true)
      expect(new Set(bodies.map((body) => body.id)).size).toBe(2)

      expect(await countTable(pool, 'pending_companies')).toBe(5)
      const raced = await pool.query<{ slug: string }>(
        `SELECT slug FROM pending_companies
          WHERE slug = ANY($1::text[])
          ORDER BY slug`,
        [['race-paid-a', 'race-paid-b']],
      )
      expect(raced.rows.map((row) => row.slug)).toEqual(['race-paid-a', 'race-paid-b'])
      expect(await countTable(pool, 'tenants')).toBe(1)
      expect(await countTable(pool, 'subscriptions')).toBe(1)
      expect(await countTable(pool, 'gateway_transactions')).toBe(0)
      expect(await countTable(pool, 'payment_deposits')).toBe(0)
      expect(await readDeadlocks(pool)).toBe(deadlocksBefore)
    })
  })

  it('lets exactly one concurrent creation win the last pending slot at cap 5', async () => {
    await withDepositPgDatabase(target!, async (pool) => {
      const db = drizzle(pool, { schema })
      testDb = db
      await resetAndSeed(db, pool, { paid: true, existingPendings: 4 })
      const deadlocksBefore = await readDeadlocks(pool)

      const { responses, blockedCount } = await runConcurrentCreations(pool, [
        'race-slot-a',
        'race-slot-b',
      ])

      expect(blockedCount).toBe(2)
      const winners = responses.filter((response) => response.status === 201)
      const losers = responses.filter((response) => response.status !== 201)
      expect(winners).toHaveLength(1)
      expect(losers).toHaveLength(1)
      const winnerBody = (await winners[0]!.json()) as {
        slug: string
        isPending: boolean
      }
      expect(winnerBody.isPending).toBe(true)
      expect(['race-slot-a', 'race-slot-b']).toContain(winnerBody.slug)

      expect(losers[0]!.status).toBe(400)
      expect(await losers[0]!.json()).toMatchObject({
        error: expect.stringMatching(/Maximum 5 pending companies/i),
      })

      expect(await countTable(pool, 'pending_companies')).toBe(5)
      const raced = await pool.query<{ slug: string }>(
        `SELECT slug FROM pending_companies
          WHERE slug = ANY($1::text[])
          ORDER BY slug`,
        [['race-slot-a', 'race-slot-b']],
      )
      expect(raced.rows).toHaveLength(1)
      expect(raced.rows[0]?.slug).toBe(winnerBody.slug)
      expect(await countTable(pool, 'tenants')).toBe(1)
      expect(await countTable(pool, 'subscriptions')).toBe(1)
      expect(await countTable(pool, 'gateway_transactions')).toBe(0)
      expect(await countTable(pool, 'payment_deposits')).toBe(0)
      expect(await readDeadlocks(pool)).toBe(deadlocksBefore)
    })
  })
})
