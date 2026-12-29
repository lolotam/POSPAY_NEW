/** @jest-environment node */

/**
 * T041 (037-G US6, FR-020) — PostgreSQL contention suite for the durable
 * mobile print jobs (authored before T044; see the contract header of
 * src/app/api/__tests__/mobile-print.pglite.test.ts for the tables, the
 * request/answer shapes and the refusal codes).
 *
 * Every case runs the real route handlers — the mobile session, context,
 * draft binding, operation reserve/confirm (which persists the original
 * receipt job), the mobile restaurant bridge (which persists the original
 * kitchen jobs per station portion), the mobile print-jobs claim route and
 * the browser POST /api/kitchen-orders/[id]/print — against a disposable
 * local PostgreSQL database (`TEST_PG_URL` on localhost) with the real
 * migrations and the deployed mobile_demo schema. Two participants race on
 * real row locks: the first is paused by a barrier AFTER its matching
 * statement has resolved (so the lock is genuinely held by its backend), the
 * second is started and must be observed waiting in `pg_stat_activity` with
 * the first backend among its `pg_blocking_pids`, and only then is the first
 * resumed. No locking is mocked.
 *
 * Contract points the races enforce:
 * - the claim locks the mobile_print_jobs row FOR UPDATE first; the unique
 *   index mobile_print_jobs_one_original (one original per tenant, branch,
 *   destination, document kind, document identity and revision WHERE copy =
 *   false) is the final fence;
 * - a kitchen claim stamps the shared original in the same transaction: the
 *   conditional UPDATE of kitchen_station_portions (printed_at IS NULL) that
 *   the browser route also uses;
 * - two devices claiming one receipt original at the same moment: exactly one
 *   answers 200 with the original, the other answers 409 PRINT_ALREADY_CLAIMED,
 *   one job row exists and it stays claimed once;
 * - mobile claim versus the browser kitchen claim on the same station portion,
 *   in both orders: the winner holds the single original, the loser either
 *   answers { copy: true } (browser after mobile) or 409 PRINT_ALREADY_CLAIMED
 *   with its job row left unclaimed (mobile after browser).
 *
 * The suite runs only on a local throwaway PostgreSQL (`TEST_PG_URL` on
 * localhost). Without it the suite is skipped and provides no PG evidence.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient } from 'pg'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import {
  ALPHA, BETA, MOBILE_HOST, OWNER, PASSWORD, STAFF, seedMobileFoundation,
} from '@/lib/db/test-support/mobile-foundation'

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const BIND = '/api/mobile/drafts/bind'
const OPERATIONS = '/api/mobile/operations'
const RESTAURANT = '/api/mobile/restaurant'
const PRINT_JOBS = '/api/mobile/print-jobs'

// The demo routes answer only for the isolated pospay_android_demo database
// (verifyDemoDatabase). A throwaway database has another name, so the shared
// pool answers that one probe with the demo database name (as the PGlite
// mobile suites do); every other statement runs against the real database.
const DEMO_DATABASE = 'pospay_android_demo'

const ITEM_A = '37000000-0000-4000-8000-000000000051'

// The real statements the barriers pause on, matched against the emitted SQL:
// the slot-0 lock of a claim on the job row, and the conditional stamp of the
// shared kitchen original (the same statement the browser print route runs).
const JOB_LOCK = /from "mobile_print_jobs"[\s\S]*for update/i
const PORTION_STAMP = /update "kitchen_station_portions" set "printed_at"/i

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

/** Pauses the first participant right after the matching statement resolved. */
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
let mockWebSession: unknown = null

jest.mock('next-auth', () => ({
  __esModule: true,
  default: () => ({ handlers: {}, auth: jest.fn(async () => null) }),
}))

jest.mock('@/lib/auth', () => ({
  // Defer the DB import until the session mock is available to withAuthTenant.
  get resolveUserIdRequired() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserIdRequired },
  get resolveUserId() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserId },
  authWithCompany: jest.fn(async () => mockWebSession),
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

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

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
type IdHandler = (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response>
let sessionPost: Handler
let contextGet: Handler
let bindPost: Handler
let operationsPost: Handler
let confirmPost: IdHandler
let restaurantPost: Handler
let printClaimPost: IdHandler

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

function expectPrivate(response: Response) {
  expect(response.headers.get('Cache-Control')).toMatch(/\bno-store\b/i)
  expect(response.headers.has('Set-Cookie')).toBe(false)
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status)
  expectPrivate(response)
  expect(await response.json()).toEqual({ error: code })
}

interface CartLine {
  itemId: string
  quantity: number
  price: string
}

interface DraftBinding {
  installationId: string
  binding: string
  tenantId: string
  branchId: string
  userId: string
}

function draftDigest(shiftId: string, customerId: string | null, lines: CartLine[]): string {
  const canonical = `${shiftId}\n${customerId ?? '-'}\n${[...lines]
    .sort((left, right) => (left.itemId < right.itemId ? -1 : left.itemId > right.itemId ? 1 : 0))
    .map((line) => `${line.itemId}|${line.quantity}|${line.price}\n`)
    .join('')}`
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

function claim(token: string, jobId: string, body: unknown) {
  return printClaimPost(request(`${PRINT_JOBS}/${jobId}/claim`, { method: 'POST', token, body }), {
    params: Promise.resolve({ id: jobId }),
  })
}

describeIf('mobile print jobs serialize original claims under contention (PostgreSQL)', () => {
  let adminPool: Pool
  let observerPool: Pool
  let databaseName: string | undefined
  let passwordHash: string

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
    expectPrivate(response)
    return (await response.json()).token
  }

  async function bindContext(token: string) {
    const response = await contextGet(request(CONTEXT, { token }))
    expect(response.status).toBe(200)
    return response.json()
  }

  async function bound(token: string, installationId: string): Promise<DraftBinding> {
    const response = await bindPost(request(BIND, { method: 'POST', token, body: { installationId } }))
    expect(response.status).toBe(200)
    expectPrivate(response)
    return response.json()
  }

  async function seedSecondCashier(): Promise<{ email: string; userId: string }> {
    const accountId = randomUUID()
    const userId = randomUUID()
    const email = `second-cashier.${accountId.slice(0, 8)}@mobile-fixture.test`
    await observerPool.query(
      `INSERT INTO accounts (id, email, password_hash, full_name, language) VALUES ($1, $2, $3, 'Second Cashier', 'en')`,
      [accountId, email, passwordHash],
    )
    await observerPool.query(
      `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at) VALUES ($1, $2, 'cashier', false, now())`,
      [accountId, ALPHA.id],
    )
    await observerPool.query(
      `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
       VALUES ($1, $2, $3, $4, '', 'Second Cashier', 'cashier', 'scoped')`,
      [userId, accountId, ALPHA.id, email],
    )
    await observerPool.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)', [
      ALPHA.id, userId, ALPHA.branchId,
    ])
    return { email, userId }
  }

  async function seedDestination(options: {
    tenantId: string; branchId: string; name: string; documentKind: 'receipt' | 'kitchen'; targetRef: string
  }): Promise<string> {
    const id = randomUUID()
    await observerPool.query(
      `INSERT INTO mobile_print_destinations
         (id, tenant_id, branch_id, name, document_kind, mode, transport, paper_mm, printable_dots,
          target_ref, active, capability_revision)
       VALUES ($1, $2, $3, $4, $5, 'automatic', 'lan', 80, 576, $6, true, 1)`,
      [id, options.tenantId, options.branchId, options.name, options.documentKind, options.targetRef],
    )
    return id
  }

  async function openShift(tenantId: string, branchId: string, userId: string): Promise<string> {
    const id = randomUUID()
    await observerPool.query(
      `INSERT INTO mobile_demo.demo_shifts (id, tenant_id, branch_id, user_id, opening_cash, expected_cash)
       VALUES ($1, $2, $3, $4, '0.000', '0.000')`,
      [id, tenantId, branchId, userId],
    )
    return id
  }

  async function seedDemoCatalog() {
    await observerPool.query(
      `INSERT INTO mobile_demo.demo_items (id, tenant_id, branch_id, name, price, stock)
       VALUES ($1, $2, $3, 'Demo Water', '1.500', 10)`,
      [ITEM_A, ALPHA.id, ALPHA.branchId],
    )
  }

  /** Reserves and confirms one scoped cash sale through the real handlers; returns the created original receipt job id. */
  async function confirmReceipt(token: string, binding: DraftBinding, shiftId: string): Promise<{ saleId: string; jobId: string }> {
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const operationId = randomUUID()
    const reserved = await operationsPost(request(OPERATIONS, {
      method: 'POST',
      token,
      body: {
        installationId: binding.installationId,
        binding: binding.binding,
        kind: 'sale',
        proposedOperationId: operationId,
        workRef: randomUUID(),
        revision: 1,
        termsFingerprint: draftDigest(shiftId, null, lines),
        shiftId,
        lines,
      },
    }))
    expect(reserved.status).toBe(200)
    expect(await reserved.json()).toMatchObject({ status: 'reserved', operationId })
    const confirmed = await confirmPost(request(`${OPERATIONS}/${operationId}/confirm`, {
      method: 'POST',
      token,
      body: {
        installationId: binding.installationId,
        binding: binding.binding,
        revision: 1,
        generation: 1,
        termsFingerprint: draftDigest(shiftId, null, lines),
        shiftId,
        lines,
        tenders: [{ method: 'cash', amount: '1.500' }],
      },
    }), { params: Promise.resolve({ id: operationId }) })
    expect(confirmed.status).toBe(200)
    expectPrivate(confirmed)
    const view = await confirmed.json() as { state: string; resultRef: string }
    expect(view.state).toBe('committed')
    const jobs = await observerPool.query<{ id: string }>(
      `SELECT id FROM mobile_print_jobs
        WHERE tenant_id = $1 AND document_kind = 'receipt' AND document_id = $2 AND copy = false`,
      [ALPHA.id, view.resultRef],
    )
    expect(jobs.rows).toHaveLength(1)
    return { saleId: view.resultRef, jobId: jobs.rows[0].id }
  }

  interface SentKitchen {
    batchId: string
    grillPortionId: string
    grillStationId: string
    grillJobId: string
    drinksPortionId: string
    drinksStationId: string
    drinksJobId: string
  }

  /** Creates and sends one dine-in order through the real mobile restaurant bridge; returns the station portions and their original kitchen jobs. */
  async function sentKitchenOrder(token: string): Promise<SentKitchen> {
    const stateResponse = await restaurantPost(request(RESTAURANT, { method: 'POST', token, body: { action: 'state', input: {} } }))
    expect(stateResponse.status).toBe(200)
    const state = await stateResponse.json() as {
      tables: Array<{ id: string; name: string }>
      menu: Array<{ id: string; name: string }>
    }
    const table = state.tables.find((entry) => entry.name === 'T1')
    const burger = state.menu.find((entry) => entry.name === 'Burger')
    const tea = state.menu.find((entry) => entry.name === 'Tea')
    expect(table).toBeDefined()
    expect(burger).toBeDefined()
    expect(tea).toBeDefined()
    const created = await restaurantPost(request(RESTAURANT, {
      method: 'POST',
      token,
      body: {
        action: 'orderCreate',
        input: {
          orderType: 'dine_in',
          tableId: table!.id,
          items: [{ itemId: burger!.id, quantity: 1 }, { itemId: tea!.id, quantity: 2 }],
        },
      },
    }))
    expect(created.status).toBe(200)
    const order = await created.json() as { orderId: string }
    const sent = await restaurantPost(request(RESTAURANT, {
      method: 'POST',
      token,
      body: { action: 'orderSend', input: { orderId: order.orderId } },
    }))
    expect(sent.status).toBe(200)
    const view = await sent.json() as { tickets: Array<{ ticketId: string; stationId: string; stationName: string }> }
    const grill = view.tickets.find((ticket) => ticket.stationName === 'Grill')!
    const drinks = view.tickets.find((ticket) => ticket.stationName === 'Drinks')!
    expect(grill).toBeDefined()
    expect(drinks).toBeDefined()
    const batch = await observerPool.query<{ id: string }>(
      'SELECT id FROM kitchen_orders WHERE tenant_id = $1 AND restaurant_order_id = $2',
      [BETA.id, order.orderId],
    )
    const jobs = await observerPool.query<{ id: string; document_id: string }>(
      `SELECT id, document_id FROM mobile_print_jobs
        WHERE tenant_id = $1 AND document_kind = 'kitchen' AND copy = false`,
      [BETA.id],
    )
    const jobFor = (portionId: string) => {
      const job = jobs.rows.find((row) => row.document_id === portionId)
      if (!job) throw new Error('No original kitchen job for portion ' + portionId)
      return job.id
    }
    return {
      batchId: batch.rows[0].id,
      grillPortionId: grill.ticketId,
      grillStationId: grill.stationId,
      grillJobId: jobFor(grill.ticketId),
      drinksPortionId: drinks.ticketId,
      drinksStationId: drinks.stationId,
      drinksJobId: jobFor(drinks.ticketId),
    }
  }

  async function portionStamp(portionId: string): Promise<{ printed_at: Date | null; printed_by: string | null; print_origin: string | null }> {
    const result = await observerPool.query<{ printed_at: Date | null; printed_by: string | null; print_origin: string | null }>(
      'SELECT printed_at, printed_by, print_origin FROM kitchen_station_portions WHERE id = $1',
      [portionId],
    )
    return result.rows[0]
  }

  async function jobRow(id: string): Promise<{
    state: string; copy: boolean; claimed_by: string | null; outcome_at: Date | null
  }> {
    const result = await observerPool.query<{
      state: string; copy: boolean; claimed_by: string | null; outcome_at: Date | null
    }>('SELECT state, copy, claimed_by, outcome_at FROM mobile_print_jobs WHERE id = $1', [id])
    return result.rows[0]
  }

  async function jobCount(tenantId: string): Promise<number> {
    const result = await observerPool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM mobile_print_jobs WHERE tenant_id = $1', [tenantId])
    return result.rows[0].count
  }

  beforeAll(async () => {
    process.env.MOBILE_API_HOST = MOBILE_HOST
    process.env.DATABASE_APP_ROLE = 'app_user'
    process.env.NEXTAUTH_SECRET = 'test-only-mobile-print-pg-secret-037g'
    process.env.POSPAY_MOBILE_DEMO = '1'
    __resetAppRoleCheckForTests()

    passwordHash = await bcrypt.hash(PASSWORD, 4)

    const url = new URL(testPgUrl!)
    adminPool = new Pool({ connectionString: url.toString(), max: 2, connectionTimeoutMillis: 10_000 })
    const name = 'qa_mobile_print_' + randomUUID().replaceAll('-', '')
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
    // The deployed demo schema as bootstrap.mjs applies it: provision.sql, then
    // the idempotent mobile_demo DDL and app_user grants of pos.sql.
    const deployDir = path.join(process.cwd(), 'deploy', 'mobile-demo')
    await observerPool.query(fs.readFileSync(path.join(deployDir, 'provision.sql'), 'utf8'))
    await observerPool.query(fs.readFileSync(path.join(deployDir, 'pos.sql'), 'utf8'))

    sessionPost = (await import('@/app/api/mobile/session/route')).POST
    contextGet = (await import('@/app/api/mobile/context/route')).GET
    bindPost = (await import('@/app/api/mobile/drafts/bind/route')).POST
    operationsPost = (await import('@/app/api/mobile/operations/route')).POST
    confirmPost = (await import('@/app/api/mobile/operations/[id]/confirm/route')).POST
    restaurantPost = (await import('@/app/api/mobile/restaurant/route')).POST
    // T044 route: resolved through a string variable so this suite lists and
    // fails at run time (not at compile time) until the handler exists.
    const claimModule = '@/app/api/mobile/print-jobs/[id]/claim/route'
    printClaimPost = (await import(claimModule)).POST
  }, 240_000)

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

  beforeEach(async () => {
    harness.reset()
    mockWebSession = null
    await observerPool.query(
      'TRUNCATE mobile_print_jobs, mobile_print_destinations, mobile_management_results, mobile_operations, ' +
      'pos_payment_attempts, account_sessions, rate_limit_attempts',
    )
    await observerPool.query(
      'TRUNCATE mobile_demo.demo_sale_lines, mobile_demo.demo_sale_tenders, mobile_demo.demo_sales, ' +
      'mobile_demo.demo_output_intents, mobile_demo.demo_shifts, mobile_demo.demo_items, ' +
      'mobile_demo.demo_customers CASCADE',
    )
    await observerPool.query('DELETE FROM restaurant_customer_collection_items WHERE tenant_id = $1', [BETA.id])
    await observerPool.query('DELETE FROM restaurant_customer_collections WHERE tenant_id = $1', [BETA.id])
    await observerPool.query('DELETE FROM restaurant_customer_display_readiness WHERE tenant_id = $1', [BETA.id])
    await observerPool.query('DELETE FROM kitchen_order_items WHERE tenant_id = $1', [BETA.id])
    await observerPool.query('DELETE FROM kitchen_station_portions WHERE tenant_id = $1', [BETA.id])
    await observerPool.query('DELETE FROM kitchen_orders WHERE tenant_id = $1', [BETA.id])
    // Release the running order as well as the table before the next race.
    const reset = await observerPool.connect()
    try {
      await reset.query('BEGIN')
      await reset.query('DELETE FROM restaurant_bill_part_lines WHERE tenant_id = $1', [BETA.id])
      await reset.query('DELETE FROM restaurant_bill_parts WHERE tenant_id = $1', [BETA.id])
      await reset.query('DELETE FROM restaurant_order_items WHERE tenant_id = $1', [BETA.id])
      await reset.query('DELETE FROM restaurant_orders WHERE tenant_id = $1', [BETA.id])
      await reset.query('COMMIT')
    } catch (error) {
      await reset.query('ROLLBACK')
      throw error
    } finally {
      reset.release()
    }
    await observerPool.query(
      `UPDATE restaurant_tables SET status = 'available', current_order_id = NULL, occupied_at = NULL WHERE tenant_id = $1`,
      [BETA.id],
    )
    await observerPool.query(`UPDATE branches SET kitchen_output = 'kds' WHERE tenant_id = $1`, [BETA.id])
    await seedDemoCatalog()
  })

  afterEach(() => {
    harness.reset()
  })

  it('issues one receipt original when two devices claim it at the same moment', async () => {
    const destinationId = await seedDestination({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, name: 'Front LAN', documentKind: 'receipt', targetRef: 'lan:10.0.0.5:9100',
    })
    const second = await seedSecondCashier()
    const firstToken = await login(STAFF.email)
    await bindContext(firstToken)
    const firstBinding = await bound(firstToken, randomUUID())
    const secondToken = await login(second.email)
    await bindContext(secondToken)
    await bound(secondToken, randomUUID())
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId)
    const { jobId } = await confirmReceipt(firstToken, firstBinding, shiftId)
    expect(await jobCount(ALPHA.id)).toBe(1)
    const body = { destinationId, transport: 'lan', paperMm: 80, capabilityRevision: 1 }

    const barrier = armBarrier('first', JOB_LOCK)
    const { first, second: loser } = await contended(
      barrier,
      () => claim(firstToken, jobId, body),
      () => claim(secondToken, jobId, body),
    )

    expect(first.status).toBe(200)
    expectPrivate(first)
    expect(await first.json()).toMatchObject({ jobId, copy: false, documentKind: 'receipt', document: { copy: false, mark: null } })
    await expectError(loser, 409, 'PRINT_ALREADY_CLAIMED')

    // One original row, claimed once by the winner, never duplicated.
    expect(await jobCount(ALPHA.id)).toBe(1)
    expect(await jobRow(jobId)).toMatchObject({ state: 'claimed', copy: false, claimed_by: STAFF.userId, outcome_at: null })
  }, 60_000)

  it('keeps one shared kitchen original when the mobile claim wins the station portion', async () => {
    const kitchenDestinationId = await seedDestination({
      tenantId: BETA.id, branchId: BETA.branchId, name: 'Kitchen LAN', documentKind: 'kitchen', targetRef: 'lan:10.0.0.9:9100',
    })
    const token = await login(OWNER.email)
    expect(await bindContext(token)).toMatchObject({ tenantId: BETA.id, branchId: BETA.branchId })
    const sent = await sentKitchenOrder(token)
    expect(await jobCount(BETA.id)).toBe(2)
    await observerPool.query(`UPDATE branches SET kitchen_output = 'kitchen_pc' WHERE tenant_id = $1 AND id = $2`, [BETA.id, BETA.branchId])
    mockWebSession = {
      user: {
        id: OWNER.userId, tenantId: BETA.id, accountId: OWNER.id, role: 'owner', isOwner: true, mode: 'company',
        tenantSlug: 'beta-fixture', businessType: 'restaurant', email: OWNER.email, name: 'Fixture Owner', sessionVersion: 0,
      },
    }
    const body = { destinationId: kitchenDestinationId, transport: 'lan', paperMm: 80, capabilityRevision: 1 }
    const webPrint = () => import('@/app/api/kitchen-orders/[id]/print/route')
      .then((module) => module.POST(
        new NextRequest(`https://${MOBILE_HOST}/api/kitchen-orders/${sent.batchId}/print`, {
          method: 'POST',
          headers: { host: MOBILE_HOST, 'content-type': 'application/json' },
          body: JSON.stringify({ branchId: BETA.branchId, screen: 'kds', stationId: sent.grillStationId }),
        }),
        { params: Promise.resolve({ id: sent.batchId }) },
      ))

    // The mobile claim stamps the shared original first and is held there; the
    // browser claim of the same portion waits on the portion row lock.
    const barrier = armBarrier('first', PORTION_STAMP)
    const { first: mobile, second: browser } = await contended(
      barrier,
      () => claim(token, sent.grillJobId, body),
      webPrint,
    )

    expect(mobile.status).toBe(200)
    expectPrivate(mobile)
    expect(await mobile.json()).toMatchObject({
      jobId: sent.grillJobId, copy: false, documentKind: 'kitchen', documentId: sent.grillPortionId,
      document: { kind: 'kitchen', copy: false, mark: null, stationId: sent.grillStationId, stationName: 'Grill' },
    })
    expect(browser.status).toBe(200)
    expect(await browser.json()).toEqual({ copy: true, stationId: sent.grillStationId, portionId: sent.grillPortionId })

    // One shared original: the portion carries the mobile stamp and the job stays claimed once.
    const stamp = await portionStamp(sent.grillPortionId)
    expect(stamp.printed_at).not.toBeNull()
    expect(stamp).toMatchObject({ printed_by: OWNER.userId, print_origin: 'online' })
    expect(await jobRow(sent.grillJobId)).toMatchObject({ state: 'claimed', copy: false, claimed_by: OWNER.userId })
    expect(await jobRow(sent.drinksJobId)).toMatchObject({ state: 'unclaimed', copy: false })
    expect(await jobCount(BETA.id)).toBe(2)
  }, 60_000)

  it('refuses the mobile kitchen claim when the browser stamps the station portion first', async () => {
    const kitchenDestinationId = await seedDestination({
      tenantId: BETA.id, branchId: BETA.branchId, name: 'Kitchen LAN', documentKind: 'kitchen', targetRef: 'lan:10.0.0.9:9100',
    })
    const token = await login(OWNER.email)
    expect(await bindContext(token)).toMatchObject({ tenantId: BETA.id, branchId: BETA.branchId })
    const sent = await sentKitchenOrder(token)
    await observerPool.query(`UPDATE branches SET kitchen_output = 'kitchen_pc' WHERE tenant_id = $1 AND id = $2`, [BETA.id, BETA.branchId])
    mockWebSession = {
      user: {
        id: OWNER.userId, tenantId: BETA.id, accountId: OWNER.id, role: 'owner', isOwner: true, mode: 'company',
        tenantSlug: 'beta-fixture', businessType: 'restaurant', email: OWNER.email, name: 'Fixture Owner', sessionVersion: 0,
      },
    }
    const body = { destinationId: kitchenDestinationId, transport: 'lan', paperMm: 80, capabilityRevision: 1 }
    const webPrint = () => import('@/app/api/kitchen-orders/[id]/print/route')
      .then((module) => module.POST(
        new NextRequest(`https://${MOBILE_HOST}/api/kitchen-orders/${sent.batchId}/print`, {
          method: 'POST',
          headers: { host: MOBILE_HOST, 'content-type': 'application/json' },
          body: JSON.stringify({ branchId: BETA.branchId, screen: 'kds', stationId: sent.grillStationId }),
        }),
        { params: Promise.resolve({ id: sent.batchId }) },
      ))

    // The browser stamps the portion first and is held; the mobile claim waits
    // on the same portion row lock inside its transaction.
    const barrier = armBarrier('first', PORTION_STAMP)
    const { first: browser, second: mobile } = await contended(
      barrier,
      webPrint,
      () => claim(token, sent.grillJobId, body),
    )

    expect(browser.status).toBe(200)
    expect(await browser.json()).toEqual({ copy: false, stationId: sent.grillStationId, portionId: sent.grillPortionId })
    await expectError(mobile, 409, 'PRINT_ALREADY_CLAIMED')

    // The browser holds the shared original; the refused mobile claim rolled
    // back and left its job row unclaimed with no copy row beside it.
    const stamp = await portionStamp(sent.grillPortionId)
    expect(stamp.printed_at).not.toBeNull()
    expect(stamp).toMatchObject({ printed_by: OWNER.userId, print_origin: 'online' })
    expect(await jobRow(sent.grillJobId)).toMatchObject({ state: 'unclaimed', copy: false, claimed_by: null, outcome_at: null })
    expect(await jobCount(BETA.id)).toBe(2)
  }, 60_000)
})
