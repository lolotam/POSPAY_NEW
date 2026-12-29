/** @jest-environment node */

/**
 * T033 (037-E1 US4, FR-008/FR-016) — PostgreSQL contention suite for the
 * restaurant kitchen send.
 *
 * One case runs the real mobile restaurant route handler against a disposable
 * local PostgreSQL database (`TEST_PG_URL` on localhost) with the real
 * migrations and the mobile foundation fixture. Two concurrent sends of the
 * same open order race on the row lock the send takes on the shared
 * restaurant order: the first is paused by a barrier AFTER its matching
 * `SELECT ... FOR UPDATE` has resolved (so the lock is genuinely held by its
 * backend), the second is started and must be observed waiting in
 * `pg_stat_activity` with the first backend among its `pg_blocking_pids`, and
 * only then is the first resumed.
 *
 * The shared kitchen records hold one routed set after the race: one
 * kitchen_orders batch, one kitchen_station_portions row per station and one
 * kitchen_order_items row per order line; the second answer repeats the same
 * station tickets without a second batch.
 *
 * The suite runs only on a local throwaway PostgreSQL (`TEST_PG_URL` on
 * localhost). Without it the suite is skipped and provides no PG evidence.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient } from 'pg'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { BETA, MOBILE_HOST, OWNER, PASSWORD, seedMobileFoundation } from '@/lib/db/test-support/mobile-foundation'

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const RESTAURANT = '/api/mobile/restaurant'

// The demo routes answer only for the isolated pospay_android_demo database
// (verifyDemoDatabase). A throwaway database has another name, so the shared
// pool answers that one probe with the demo database name (as the PGlite
// mobile suites do); every other statement runs against the real database.
const DEMO_DATABASE = 'pospay_android_demo'

// The real row lock the barrier pauses on, matched against the emitted SQL.
const ORDER_LOCK = /from "restaurant_orders"[\s\S]*for update/i

type Role = 'first' | 'second'

const harness = {
  roleStorage: new AsyncLocalStorage<Role>(),
  pids: new Map<Role, Set<number>>(),
  afterQuery: undefined as ((role: Role, sql: string, pid: number) => Promise<void>) | undefined,
  record(role: Role, pid: number) {
    let set = harness.pids.get(role)
    if (!set) harness.pids.set(role, (set = new Set()))
    set.add(pid)
  },
  reset() {
    harness.pids.clear()
    harness.afterQuery = undefined
  },
}

interface Barrier {
  paused: Promise<void>
  resume: () => void
  pids: () => number[]
  disarm: () => void
}

/** Pauses the first participant right after the matching locked statement resolved. */
function armBarrier(role: Role, pattern: RegExp): Barrier {
  const paused = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  let fired = false
  harness.afterQuery = async (candidate, sql, _pid) => {
    if (fired || candidate !== role || !pattern.test(sql)) return
    fired = true
    paused.resolve()
    await resume.promise
  }
  return {
    paused: paused.promise,
    resume: () => resume.resolve(),
    pids: () => [...(harness.pids.get(role) ?? [])],
    disarm: () => {
      harness.afterQuery = undefined
      resume.resolve()
    },
  }
}

let mockPool: Pool

jest.mock('next-auth', () => ({
  __esModule: true,
  default: () => ({ handlers: {}, auth: jest.fn(async () => null) }),
}))

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => ({ connect: () => mockPool.connect() }),
  closeSharedPool: jest.fn(async () => undefined),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

interface WrappedClient {
  query(query: unknown, values?: unknown[]): Promise<unknown>
  release(err?: boolean | Error): void
}

/** Wraps one pooled connection: records its backend pid and runs the barrier after each statement. */
function wrapClient(client: PoolClient): WrappedClient {
  const realQuery = client.query.bind(client) as (
    query: unknown, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>
  let pidPromise: Promise<number | undefined> | undefined
  const backendPid = () => {
    pidPromise ??= realQuery('SELECT pg_backend_pid() AS pid')
      .then((result) => Number(result.rows[0]?.pid))
      .catch(() => undefined)
    return pidPromise
  }
  return {
    async query(query: unknown, values?: unknown[]) {
      const text = typeof query === 'string' ? query : String((query as { text?: unknown } | null)?.text ?? '')
      const result = await realQuery(query, values)
      const role = harness.roleStorage.getStore()
      if (role !== undefined) {
        const pid = await backendPid()
        if (pid !== undefined) harness.record(role, pid)
        if (harness.afterQuery) await harness.afterQuery(role, text, pid ?? 0)
      }
      return result
    },
    release(err?: boolean | Error) {
      client.release(err)
    },
  }
}

function textOf(query: unknown): string {
  return typeof query === 'string' ? query : String((query as { text?: unknown } | null)?.text ?? '')
}

const testPgUrl = process.env.TEST_PG_URL
const describeIf = testPgUrl ? describe : describe.skip

const originalEnv = {
  host: process.env.MOBILE_API_HOST,
  role: process.env.DATABASE_APP_ROLE,
  secret: process.env.NEXTAUTH_SECRET,
  demo: process.env.POSPAY_MOBILE_DEMO,
}

type Handler = (request: NextRequest) => Promise<Response>
let sessionPost: Handler
let contextGet: Handler
let restaurantPost: Handler

function request(url: string, options: { method?: string; token?: string; body?: unknown } = {}): NextRequest {
  const headers = new Headers()
  headers.set('Host', MOBILE_HOST)
  headers.set(VERSION, '1')
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`)
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')
  return new NextRequest(`https://${MOBILE_HOST}${url}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

function action(token: string, name: string, input: unknown = {}) {
  return restaurantPost(request(RESTAURANT, { method: 'POST', token, body: { action: name, input } }))
}

describeIf('mobile restaurant kitchen send serializes under contention (PostgreSQL)', () => {
  let adminPool: Pool
  let observerPool: Pool
  let databaseName: string | undefined

  async function applyMigrations(pool: Pool) {
    const migrations = readMigrationFiles({ migrationsFolder: path.join(process.cwd(), 'drizzle') })
    for (const migration of migrations) {
      for (const statement of migration.sql) {
        if (!statement.trim()) continue
        try {
          await pool.query(statement)
        } catch (error) {
          throw new Error('Migration replay failed at ' + migration.folderMillis + ': ' + String(error), { cause: error })
        }
      }
    }
  }

  async function seedFoundation(pool: Pool) {
    // seedMobileFoundation drives a PGlite-style `db.transaction(tx => tx.query(...))`; this adapter gives it the same shape over pg.
    const adapter = {
      async transaction<T>(run: (tx: { query: (text: string, values?: unknown[]) => Promise<unknown> }) => Promise<T>): Promise<T> {
        const client = await pool.connect()
        try {
          await client.query('BEGIN')
          const result = await run({ query: (text, values) => client.query(text, values) })
          await client.query('COMMIT')
          return result
        } catch (error) {
          await client.query('ROLLBACK')
          throw error
        } finally {
          client.release()
        }
      },
    }
    await seedMobileFoundation(adapter as unknown as Parameters<typeof seedMobileFoundation>[0])
  }

  async function waitForLockWait(blockerPids: number[]): Promise<void> {
    if (blockerPids.length === 0) throw new Error('The first participant recorded no backend')
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      const { rows } = await adminPool.query<{ waiting: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM pg_stat_activity a
            WHERE a.datname = $1 AND a.wait_event_type = 'Lock'
              AND pg_blocking_pids(a.pid) && $2::int[]
         ) AS waiting`,
        [databaseName, blockerPids],
      )
      if (rows[0]?.waiting) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error('The second participant never waited on a lock held by the first')
  }

  /** Starts the first participant under its role, awaits the barrier, runs the second, proves the wait and resumes. */
  async function contended<T>(
    barrier: Barrier,
    first: () => Promise<T>,
    second: () => Promise<T>,
  ): Promise<{ first: T; second: T }> {
    const firstRun = harness.roleStorage.run('first', first)
    try {
      let early: T | undefined
      const outcome = await Promise.race([
        barrier.paused.then(() => 'paused' as const),
        firstRun.then(
          (value) => { early = value; return 'returned' as const },
          () => 'failed' as const,
        ),
      ])
      if (outcome !== 'paused') {
        const detail = early !== undefined && typeof early === 'object' && early !== null && 'status' in early
          ? `status ${String((early as { status: unknown }).status)}` : outcome
        throw new Error(`The first participant left before reaching the contention barrier (${detail})`)
      }
      const secondRun = harness.roleStorage.run('second', second)
      await waitForLockWait(barrier.pids())
      barrier.resume()
      const [firstResult, secondResult] = await Promise.all([firstRun, secondRun])
      return { first: firstResult, second: secondResult }
    } finally {
      barrier.disarm()
    }
  }

  async function login(email: string): Promise<string> {
    const response = await sessionPost(request(SESSION, { method: 'POST', body: { email, password: PASSWORD } }))
    expect(response.status).toBe(200)
    return (await response.json()).token
  }

  async function bindContext(token: string) {
    const response = await contextGet(request(CONTEXT, { token }))
    expect(response.status).toBe(200)
    return response.json()
  }

  async function kitchenCounts() {
    const result = await observerPool.query<{
      batches: number; portions: number; items: number
    }>(
      `SELECT (SELECT count(*)::int FROM kitchen_orders WHERE tenant_id = $1) AS batches,
              (SELECT count(*)::int FROM kitchen_station_portions WHERE tenant_id = $1) AS portions,
              (SELECT count(*)::int FROM kitchen_order_items WHERE tenant_id = $1) AS items`,
      [BETA.id],
    )
    return result.rows[0]
  }

  beforeAll(async () => {
    process.env.MOBILE_API_HOST = MOBILE_HOST
    process.env.DATABASE_APP_ROLE = 'app_user'
    process.env.NEXTAUTH_SECRET = 'test-only-mobile-restaurant-pg-secret-037e'
    process.env.POSPAY_MOBILE_DEMO = '1'
    __resetAppRoleCheckForTests()

    const url = new URL(testPgUrl!)
    adminPool = new Pool({ connectionString: url.toString(), max: 2, connectionTimeoutMillis: 10_000 })
    const name = 'qa_mobile_restaurant_' + randomUUID().replaceAll('-', '')
    await adminPool.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
    databaseName = name
    url.pathname = '/' + name
    mockPool = new Pool({ connectionString: url.toString(), max: 10, statement_timeout: 20_000, lock_timeout: 15_000 })
    observerPool = new Pool({ connectionString: url.toString(), max: 2, statement_timeout: 20_000 })

    const baseConnect = mockPool.connect.bind(mockPool)
    const connectWrapped = async () => wrapClient(await baseConnect())
    const pool = mockPool as unknown as {
      connect: () => Promise<WrappedClient>
      query: (query: unknown, values?: unknown[]) => Promise<unknown>
    }
    pool.connect = connectWrapped
    pool.query = async (query: unknown, values?: unknown[]) => {
      if (textOf(query).replace(/\s+/g, ' ').trim() === 'SELECT current_database() AS name') {
        return { rows: [{ name: DEMO_DATABASE }], rowCount: 1, fields: [], command: 'SELECT' }
      }
      const client = await connectWrapped()
      try {
        return await client.query(query, values)
      } finally {
        client.release()
      }
    }

    await applyMigrations(observerPool)
    await seedFoundation(observerPool)
    await observerPool.query(`UPDATE tenants SET currency = 'KWD' WHERE id = $1`, [BETA.id])

    sessionPost = (await import('@/app/api/mobile/session/route')).POST
    contextGet = (await import('@/app/api/mobile/context/route')).GET
    restaurantPost = (await import('@/app/api/mobile/restaurant/route')).POST
  }, 180_000)

  afterAll(async () => {
    try {
      if (mockPool) await mockPool.end()
      if (observerPool) await observerPool.end()
      if (databaseName && adminPool) await adminPool.query('DROP DATABASE IF EXISTS "' + databaseName + '"')
    } finally {
      if (adminPool) await adminPool.end()
    }
    if (originalEnv.host === undefined) delete process.env.MOBILE_API_HOST
    else process.env.MOBILE_API_HOST = originalEnv.host
    if (originalEnv.role === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalEnv.role
    if (originalEnv.secret === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = originalEnv.secret
    if (originalEnv.demo === undefined) delete process.env.POSPAY_MOBILE_DEMO
    else process.env.POSPAY_MOBILE_DEMO = originalEnv.demo
    __resetAppRoleCheckForTests()
  }, 120_000)

  afterEach(() => {
    harness.reset()
  })

  it('routes one kitchen batch and one station ticket set for two concurrent sends of the same order', async () => {
    const token = await login(OWNER.email)
    expect(await bindContext(token)).toMatchObject({ tenantId: BETA.id, branchId: BETA.branchId })

    const initial = await action(token, 'state')
    expect(initial.status).toBe(200)
    const state = await initial.json() as {
      tables: Array<{ id: string; name: string }>
      menu: Array<{ id: string; name: string }>
    }
    const table = state.tables.find((entry) => entry.name === 'T1')
    const burger = state.menu.find((entry) => entry.name === 'Burger')
    const tea = state.menu.find((entry) => entry.name === 'Tea')
    expect(table).toBeDefined()
    expect(burger).toBeDefined()
    expect(tea).toBeDefined()

    const created = await action(token, 'orderCreate', {
      orderType: 'dine_in', tableId: table!.id,
      items: [{ itemId: burger!.id, quantity: 1 }, { itemId: tea!.id, quantity: 2 }],
    })
    expect(created.status).toBe(200)
    const order = await created.json() as { orderId: string }
    expect(await kitchenCounts()).toEqual({ batches: 0, portions: 0, items: 0 })

    const barrier = armBarrier('first', ORDER_LOCK)
    const { first, second } = await contended(
      barrier,
      () => action(token, 'orderSend', { orderId: order.orderId }),
      () => action(token, 'orderSend', { orderId: order.orderId }),
    )

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    const firstView = await first.json() as { orderId: string; tickets: Array<{ ticketId: string; stationName: string }> }
    const secondView = await second.json() as { orderId: string; tickets: Array<{ ticketId: string; stationName: string }> }
    expect(firstView.orderId).toBe(order.orderId)
    expect(secondView.orderId).toBe(order.orderId)
    expect(firstView.tickets.map((ticket) => ticket.stationName).sort()).toEqual(['Drinks', 'Grill'])
    expect(secondView.tickets.map((ticket) => ticket.stationName).sort()).toEqual(['Drinks', 'Grill'])
    expect(secondView.tickets.map((ticket) => ticket.ticketId).sort())
      .toEqual(firstView.tickets.map((ticket) => ticket.ticketId).sort())

    // One routed set in the shared kitchen records: a single batch, one portion per station, one item per line.
    expect(await kitchenCounts()).toEqual({ batches: 1, portions: 2, items: 2 })
  }, 60_000)
})
