/** @jest-environment node */

/**
 * T019 (037-D US2, FR-009/FR-012) — PostgreSQL contention suite for the
 * fenced sale confirmation.
 *
 * Every case runs the real mobile route handlers (session, context, draft
 * binding, operation reserve/confirm/close and the demo shift close) against a
 * disposable local PostgreSQL database with the real migrations, the mobile
 * foundation fixture and the deployed mobile_demo schema. Two participants
 * race on real row locks: the first is paused by a barrier AFTER its matching
 * `SELECT ... FOR UPDATE` has resolved (so the lock is genuinely held by its
 * backend), the second is started and must be observed waiting in
 * `pg_stat_activity` with the first backend among its `pg_blocking_pids`, and
 * only then is the first resumed. No locking is mocked.
 *
 * Cases:
 * - two competing confirmations of one operation: one sale, one stock
 *   deduction, one drawer movement, one output intent; the second replays the
 *   stored result;
 * - a close that wins the generation seals it and the late confirmation is
 *   refused OPERATION_STALE; a confirmation that wins is reported unchanged by
 *   the waiting close;
 * - a permission or membership revoked while a confirmation waits on the
 *   slot-0 fence refuses it, and the same confirmation succeeds once restored;
 * - two cashiers competing for stock that covers only one cart: one commits,
 *   the other is refused INSUFFICIENT_STOCK with no effect;
 * - a shift close that wins refuses the waiting confirmation SHIFT_NOT_OPEN;
 *   a confirmation that holds the shift lock first is counted exactly once in
 *   the waiting close.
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
import { ALPHA, MOBILE_HOST, PASSWORD, STAFF, seedMobileFoundation } from '@/lib/db/test-support/mobile-foundation'
import { POST as sessionPost } from '@/app/api/mobile/session/route'
import { GET as contextGet } from '@/app/api/mobile/context/route'
import { POST as draftBindPost } from '@/app/api/mobile/drafts/bind/route'
import { POST as operationsPost } from '@/app/api/mobile/operations/route'
import { POST as confirmPost } from '@/app/api/mobile/operations/[id]/confirm/route'
import { POST as closeOperationPost } from '@/app/api/mobile/operations/[id]/close/route'
import { POST as closeShiftPost } from '@/app/api/mobile/pos/close/route'

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const BIND = '/api/mobile/drafts/bind'
const OPERATIONS = '/api/mobile/operations'
const INSTALLATION = '37000000-0000-4000-8000-0000000000e1'

// The demo routes answer only for the isolated pospay_android_demo database
// (verifyDemoDatabase). A throwaway database has another name, so the shared
// pool answers that one probe with the demo database name (as the PGlite
// mobile suite does); every other statement runs against the real database.
const DEMO_DATABASE = 'pospay_android_demo'

const ITEM_A = '37000000-0000-4000-8000-000000000051'
const ITEM_B = '37000000-0000-4000-8000-000000000052'

// The real row locks the barriers pause on, matched against the emitted SQL.
const SLOT_ZERO_LOCK = /from "mobile_operations"[\s\S]*for update/i
const ITEM_LOCK = /from "mobile_demo"\."demo_items"[\s\S]*for update/i
const SHIFT_LOCK = /from "mobile_demo"\."demo_shifts"[\s\S]*for update/i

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

interface WrappedClient {
  query(query: unknown, values?: unknown[]): Promise<unknown>
  release(err?: boolean | Error): void
}

/** Wraps one pooled connection: records its backend pid and runs the barrier after each statement. */
function wrapClient(client: PoolClient): WrappedClient {
  const realQuery = client.query.bind(client) as (query: unknown, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>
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

function draftDigest(shiftId: string, customerId: string | null, lines: CartLine[]): string {
  const canonical = `${shiftId}\n${customerId ?? '-'}\n${[...lines]
    .sort((left, right) => (left.itemId < right.itemId ? -1 : left.itemId > right.itemId ? 1 : 0))
    .map((line) => `${line.itemId}|${line.quantity}|${line.price}\n`)
    .join('')}`
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

function reserveBody(binding: DraftBinding, options: { shiftId: string; lines: CartLine[]; proposedOperationId: string }): Record<string, unknown> {
  return {
    installationId: binding.installationId,
    binding: binding.binding,
    kind: 'sale',
    proposedOperationId: options.proposedOperationId,
    workRef: randomUUID(),
    revision: 1,
    termsFingerprint: draftDigest(options.shiftId, null, options.lines),
    shiftId: options.shiftId,
    lines: options.lines,
  }
}

function confirmBody(binding: DraftBinding, options: { shiftId: string; lines: CartLine[]; tenders: unknown[] }): Record<string, unknown> {
  return {
    installationId: binding.installationId,
    binding: binding.binding,
    revision: 1,
    generation: 1,
    termsFingerprint: draftDigest(options.shiftId, null, options.lines),
    shiftId: options.shiftId,
    lines: options.lines,
    tenders: options.tenders,
  }
}

describeIf('mobile sale confirmation serializes under contention (PostgreSQL)', () => {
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

  /** Starts one participant under the first role and returns once the barrier paused it, holding its lock. */
  async function startPaused<T>(barrier: Barrier, run: () => Promise<T>): Promise<{ result: Promise<T> }> {
    const running = harness.roleStorage.run('first', run)
    const reached = await Promise.race([
      barrier.paused.then(() => true),
      running.then(() => false, () => false),
    ])
    if (!reached) {
      barrier.disarm()
      throw new Error('The request left before reaching the contention barrier')
    }
    return { result: running }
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

  async function bound(token: string): Promise<DraftBinding> {
    const response = await draftBindPost(request(BIND, { method: 'POST', token, body: { installationId: INSTALLATION } }))
    expect(response.status).toBe(200)
    expectPrivate(response)
    return response.json()
  }

  function reserve(token: string, body: unknown) {
    return operationsPost(request(OPERATIONS, { method: 'POST', token, body }))
  }

  function confirm(token: string, id: string, body: unknown) {
    return confirmPost(request(`${OPERATIONS}/${id}/confirm`, { method: 'POST', token, body }), {
      params: Promise.resolve({ id }),
    })
  }

  function closeOperation(token: string, id: string) {
    return closeOperationPost(request(`${OPERATIONS}/${id}/close`, { method: 'POST', token }), {
      params: Promise.resolve({ id }),
    })
  }

  function closeShift(token: string, shiftId: string, countedCash: string) {
    return closeShiftPost(request('/api/mobile/pos/close', {
      method: 'POST', token, body: { shiftId, countedCash },
    }))
  }

  async function openCashier(): Promise<{ token: string; binding: DraftBinding }> {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token)
    return { token, binding }
  }

  async function seedMember(email: string): Promise<{ id: string; userId: string; email: string }> {
    const id = randomUUID()
    const userId = randomUUID()
    const hash = await bcrypt.hash(PASSWORD, 4)
    await observerPool.query(
      `INSERT INTO accounts (id, email, password_hash, full_name, language) VALUES ($1, $2, $3, 'Second Cashier', 'en')`,
      [id, email, hash],
    )
    await observerPool.query(
      `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at) VALUES ($1, $2, 'cashier', false, now())`,
      [id, ALPHA.id],
    )
    await observerPool.query(
      `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
       VALUES ($1, $2, $3, $4, '', 'Second Cashier', 'cashier', 'scoped')`,
      [userId, id, ALPHA.id, email],
    )
    await observerPool.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)', [
      ALPHA.id, userId, ALPHA.branchId,
    ])
    return { id, userId, email }
  }

  async function openShift(userId: string): Promise<string> {
    const id = randomUUID()
    await observerPool.query(
      `INSERT INTO mobile_demo.demo_shifts (id, tenant_id, branch_id, user_id, opening_cash, expected_cash)
       VALUES ($1, $2, $3, $4, '0.000', '0.000')`,
      [id, ALPHA.id, ALPHA.branchId, userId],
    )
    return id
  }

  async function seedDemoCatalog(stock = 10) {
    await observerPool.query(
      `INSERT INTO mobile_demo.demo_items (id, tenant_id, branch_id, name, price, stock)
       VALUES ($1, $3, $4, 'Demo Water', '1.500', $5), ($2, $3, $4, 'Demo Juice', '2.250', 5)`,
      [ITEM_A, ITEM_B, ALPHA.id, ALPHA.branchId, stock],
    )
  }

  async function reserveOperation(token: string, binding: DraftBinding, shiftId: string, lines: CartLine[]): Promise<string> {
    const operationId = randomUUID()
    const response = await reserve(token, reserveBody(binding, { shiftId, lines, proposedOperationId: operationId }))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ status: 'reserved', operationId })
    return operationId
  }

  async function demoStock(itemId: string): Promise<number | undefined> {
    const result = await observerPool.query<{ stock: number }>('SELECT stock FROM mobile_demo.demo_items WHERE id = $1', [itemId])
    return result.rows[0]?.stock
  }

  async function demoCounts() {
    const result = await observerPool.query<{
      demoSales: number; demoSaleLines: number; demoSaleTenders: number; demoOutputIntents: number; sales: number; payments: number
    }>(
      `SELECT (SELECT count(*)::int FROM mobile_demo.demo_sales) AS "demoSales",
              (SELECT count(*)::int FROM mobile_demo.demo_sale_lines) AS "demoSaleLines",
              (SELECT count(*)::int FROM mobile_demo.demo_sale_tenders) AS "demoSaleTenders",
              (SELECT count(*)::int FROM mobile_demo.demo_output_intents) AS "demoOutputIntents",
              (SELECT count(*)::int FROM sales) AS sales,
              (SELECT count(*)::int FROM payments) AS payments`,
    )
    return result.rows[0]
  }

  const NO_EFFECTS = { demoSales: 0, demoSaleLines: 0, demoSaleTenders: 0, demoOutputIntents: 0, sales: 0, payments: 0 }
  const ONE_SALE = { demoSales: 1, demoSaleLines: 1, demoSaleTenders: 1, demoOutputIntents: 1, sales: 0, payments: 0 }

  async function operationRow(id: string): Promise<{ state: string; result_ref: string | null }> {
    const result = await observerPool.query<{ state: string; result_ref: string | null }>(
      'SELECT state, result_ref FROM mobile_operations WHERE id = $1', [id])
    return result.rows[0]
  }

  async function shiftState(id: string): Promise<{ status: string; expected_cash: string }> {
    const result = await observerPool.query<{ status: string; expected_cash: string }>(
      'SELECT status, expected_cash::text AS expected_cash FROM mobile_demo.demo_shifts WHERE id = $1', [id])
    return result.rows[0]
  }

  async function deadlockCount(): Promise<number> {
    const result = await adminPool.query<{ deadlocks: string }>(
      'SELECT deadlocks FROM pg_stat_database WHERE datname = $1', [databaseName])
    return Number(result.rows[0]?.deadlocks ?? 0)
  }

  beforeAll(async () => {
    process.env.MOBILE_API_HOST = MOBILE_HOST
    process.env.DATABASE_APP_ROLE = 'app_user'
    process.env.NEXTAUTH_SECRET = 'test-only-mobile-confirm-secret-037d'
    process.env.POSPAY_MOBILE_DEMO = '1'
    __resetAppRoleCheckForTests()

    const url = new URL(testPgUrl!)
    adminPool = new Pool({ connectionString: url.toString(), max: 2, connectionTimeoutMillis: 10_000 })
    const name = 'qa_mobile_confirm_' + randomUUID().replaceAll('-', '')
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
    // The deployed demo schema as bootstrap.mjs applies it: provision.sql, then
    // the idempotent mobile_demo DDL and app_user grants of pos.sql.
    const deployDir = path.join(process.cwd(), 'deploy', 'mobile-demo')
    await observerPool.query(fs.readFileSync(path.join(deployDir, 'provision.sql'), 'utf8'))
    await observerPool.query(fs.readFileSync(path.join(deployDir, 'pos.sql'), 'utf8'))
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

  beforeEach(async () => {
    harness.reset()
    await observerPool.query('TRUNCATE mobile_management_results, mobile_operations, pos_payment_attempts, account_sessions, rate_limit_attempts')
    await observerPool.query(
      'TRUNCATE mobile_demo.demo_sale_lines, mobile_demo.demo_sale_tenders, mobile_demo.demo_sales, ' +
      'mobile_demo.demo_output_intents, mobile_demo.demo_shifts, mobile_demo.demo_items, ' +
      'mobile_demo.demo_customers CASCADE',
    )
    await observerPool.query(
      `DELETE FROM role_permission_overrides WHERE tenant_id = $1 AND role = 'cashier' AND permission_key = 'createSales'`,
      [ALPHA.id],
    )
    await observerPool.query('UPDATE account_tenants SET is_active = true WHERE tenant_id = $1', [ALPHA.id])
    await seedDemoCatalog()
  })

  afterEach(() => {
    harness.reset()
  })

  it('commits one sale, one stock deduction and one drawer movement under two competing confirmations', async () => {
    const { token, binding } = await openCashier()
    const shiftId = await openShift(STAFF.userId)
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const operationId = await reserveOperation(token, binding, shiftId, lines)
    const body = confirmBody(binding, { shiftId, lines, tenders: [{ method: 'cash', amount: '1.500' }] })
    const deadlocksBefore = await deadlockCount()

    const barrier = armBarrier('first', SLOT_ZERO_LOCK)
    const { first, second } = await contended(
      barrier,
      () => confirm(token, operationId, body),
      () => confirm(token, operationId, body),
    )

    expect(first.status).toBe(200)
    expectPrivate(first)
    expect(second.status).toBe(200)
    expectPrivate(second)
    const firstView = await first.json()
    const secondView = await second.json()
    expect(firstView).toMatchObject({
      operationId, state: 'committed', revision: 1, generation: 1,
      outputIntent: { kind: 'receipt', documentId: firstView.resultRef, revision: 1, state: 'unclaimed', created: true },
      settledAttempt: null,
    })
    expect(secondView).toMatchObject({
      operationId, state: 'committed', revision: 1, generation: 1,
      outputIntent: { kind: 'receipt', documentId: firstView.resultRef, revision: 1, state: 'unclaimed', created: false },
      settledAttempt: null,
    })
    expect(secondView.resultRef).toBe(firstView.resultRef)
    expect(secondView.receipt).toEqual(firstView.receipt)
    expect(secondView.tenders).toEqual(firstView.tenders)

    // The single atomic effect: one sale, line, tender, output intent, stock deduction and drawer movement.
    expect(await demoCounts()).toEqual(ONE_SALE)
    expect(await demoStock(ITEM_A)).toBe(9)
    expect(await shiftState(shiftId)).toEqual({ status: 'open', expected_cash: '1.500' })
    expect(await operationRow(operationId)).toMatchObject({ state: 'committed', result_ref: firstView.resultRef })
    expect(await deadlockCount()).toBe(deadlocksBefore)
  }, 60_000)

  it('refuses a late confirmation of a generation that a concurrent close sealed first', async () => {
    const { token, binding } = await openCashier()
    const shiftId = await openShift(STAFF.userId)
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const operationId = await reserveOperation(token, binding, shiftId, lines)
    const body = confirmBody(binding, { shiftId, lines, tenders: [{ method: 'cash', amount: '1.500' }] })
    const deadlocksBefore = await deadlockCount()

    const barrier = armBarrier('first', SLOT_ZERO_LOCK)
    const { first, second } = await contended(
      barrier,
      () => closeOperation(token, operationId),
      () => confirm(token, operationId, body),
    )

    expect(first.status).toBe(200)
    expectPrivate(first)
    expect(await first.json()).toEqual({ operationId, status: 'closed_no_effect', generation: 1, resultRef: null })
    await expectError(second, 400, 'OPERATION_STALE')

    expect(await demoCounts()).toEqual(NO_EFFECTS)
    expect(await demoStock(ITEM_A)).toBe(10)
    expect(await shiftState(shiftId)).toEqual({ status: 'open', expected_cash: '0.000' })
    expect(await operationRow(operationId)).toMatchObject({ state: 'closed_no_effect', result_ref: null })
    expect(await deadlockCount()).toBe(deadlocksBefore)
  }, 60_000)

  it('reports the committed result unchanged to a close that waited for the confirming sale', async () => {
    const { token, binding } = await openCashier()
    const shiftId = await openShift(STAFF.userId)
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const operationId = await reserveOperation(token, binding, shiftId, lines)
    const body = confirmBody(binding, { shiftId, lines, tenders: [{ method: 'cash', amount: '1.500' }] })
    const deadlocksBefore = await deadlockCount()

    const barrier = armBarrier('first', SLOT_ZERO_LOCK)
    const { first, second } = await contended(
      barrier,
      () => confirm(token, operationId, body),
      () => closeOperation(token, operationId),
    )

    expect(first.status).toBe(200)
    const view = await first.json()
    expect(view.state).toBe('committed')
    expect(second.status).toBe(200)
    expectPrivate(second)
    expect(await second.json()).toEqual({
      operationId, status: 'committed', generation: 1, resultRef: view.resultRef,
    })

    expect(await demoCounts()).toEqual(ONE_SALE)
    expect(await demoStock(ITEM_A)).toBe(9)
    expect(await operationRow(operationId)).toMatchObject({ state: 'committed', result_ref: view.resultRef })
    expect(await deadlockCount()).toBe(deadlocksBefore)
  }, 60_000)

  it('refuses a confirmation whose createSales permission or membership is revoked while it waits on the fence', async () => {
    const { token, binding } = await openCashier()
    const shiftId = await openShift(STAFF.userId)
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const tenders = [{ method: 'cash', amount: '1.500' }]

    // 1. The role permission is revoked while the confirmation holds the slot-0 lock.
    const permissionOp = await reserveOperation(token, binding, shiftId, lines)
    const permissionBody = confirmBody(binding, { shiftId, lines, tenders })
    const permissionBarrier = armBarrier('first', SLOT_ZERO_LOCK)
    const permissionRun = await startPaused(permissionBarrier, () => confirm(token, permissionOp, permissionBody))
    await observerPool.query(
      `INSERT INTO role_permission_overrides (tenant_id, role, permission_key, is_granted)
       VALUES ($1, 'cashier', 'createSales', false)`, [ALPHA.id])
    permissionBarrier.resume()
    let permissionRefusal: Response
    try {
      permissionRefusal = await permissionRun.result
    } finally {
      permissionBarrier.disarm()
      await observerPool.query(
        `DELETE FROM role_permission_overrides WHERE tenant_id = $1 AND role = 'cashier' AND permission_key = 'createSales'`,
        [ALPHA.id])
    }
    await expectError(permissionRefusal, 403, 'MOBILE_NOT_ALLOWED')
    expect(await demoCounts()).toEqual(NO_EFFECTS)
    expect(await demoStock(ITEM_A)).toBe(10)
    expect(await operationRow(permissionOp)).toMatchObject({ state: 'reserved', result_ref: null })

    // 2. The company membership is deactivated while the confirmation holds the slot-0 lock.
    const membershipOp = await reserveOperation(token, binding, shiftId, lines)
    const membershipBody = confirmBody(binding, { shiftId, lines, tenders })
    const membershipBarrier = armBarrier('first', SLOT_ZERO_LOCK)
    const membershipRun = await startPaused(membershipBarrier, () => confirm(token, membershipOp, membershipBody))
    await observerPool.query(
      'UPDATE account_tenants SET is_active = false WHERE tenant_id = $1 AND account_id = $2', [ALPHA.id, STAFF.id])
    membershipBarrier.resume()
    let membershipRefusal: Response
    try {
      membershipRefusal = await membershipRun.result
    } finally {
      membershipBarrier.disarm()
      await observerPool.query(
        'UPDATE account_tenants SET is_active = true WHERE tenant_id = $1 AND account_id = $2', [ALPHA.id, STAFF.id])
    }
    await expectError(membershipRefusal, 403, 'BRANCH_DENIED')
    expect(await demoCounts()).toEqual(NO_EFFECTS)
    expect(await demoStock(ITEM_A)).toBe(10)
    expect(await operationRow(membershipOp)).toMatchObject({ state: 'reserved', result_ref: null })

    // Once restored, the same confirmations commit exactly once each.
    const restoredPermission = await confirm(token, permissionOp, permissionBody)
    expect(restoredPermission.status).toBe(200)
    expect((await restoredPermission.json()).state).toBe('committed')
    const restoredMembership = await confirm(token, membershipOp, membershipBody)
    expect(restoredMembership.status).toBe(200)
    expect((await restoredMembership.json()).state).toBe('committed')
    expect(await demoCounts()).toEqual({
      demoSales: 2, demoSaleLines: 2, demoSaleTenders: 2, demoOutputIntents: 2, sales: 0, payments: 0,
    })
    expect(await demoStock(ITEM_A)).toBe(8)
  }, 60_000)

  it('refuses the second of two competing confirmations when stock covers only one cart', async () => {
    // Stock 3 covers one cart of two, not two carts: the loser is refused INSUFFICIENT_STOCK with no effect.
    await observerPool.query('UPDATE mobile_demo.demo_items SET stock = 3 WHERE id = $1', [ITEM_A])

    const firstCashier = await openCashier()
    const firstShift = await openShift(STAFF.userId)
    const secondMember = await seedMember(`second.${randomUUID().slice(0, 8)}@mobile-fixture.test`)
    const secondToken = await login(secondMember.email)
    await bindContext(secondToken)
    const secondBinding = await bound(secondToken)
    const secondShift = await openShift(secondMember.userId)

    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 2, price: '1.500' }]
    const tenders = [{ method: 'cash', amount: '3.000' }]
    const firstOp = await reserveOperation(firstCashier.token, firstCashier.binding, firstShift, lines)
    const secondOp = await reserveOperation(secondToken, secondBinding, secondShift, lines)
    const firstBody = confirmBody(firstCashier.binding, { shiftId: firstShift, lines, tenders })
    const secondBody = confirmBody(secondBinding, { shiftId: secondShift, lines, tenders })
    const deadlocksBefore = await deadlockCount()

    // The first cashier holds the demo item row lock; the second waits on the very same row.
    const barrier = armBarrier('first', ITEM_LOCK)
    const { first, second } = await contended(
      barrier,
      () => confirm(firstCashier.token, firstOp, firstBody),
      () => confirm(secondToken, secondOp, secondBody),
    )

    expect(first.status).toBe(200)
    expect((await first.json()).state).toBe('committed')
    await expectError(second, 400, 'INSUFFICIENT_STOCK')

    expect(await demoCounts()).toEqual(ONE_SALE)
    expect(await demoStock(ITEM_A)).toBe(1)
    expect(await operationRow(firstOp)).toMatchObject({ state: 'committed' })
    expect(await operationRow(secondOp)).toMatchObject({ state: 'reserved', result_ref: null })
    expect(await shiftState(firstShift)).toEqual({ status: 'open', expected_cash: '3.000' })
    expect(await shiftState(secondShift)).toEqual({ status: 'open', expected_cash: '0.000' })
    expect(await deadlockCount()).toBe(deadlocksBefore)
  }, 60_000)

  it('refuses a confirmation that waits for a shift close that commits first', async () => {
    const { token, binding } = await openCashier()
    const shiftId = await openShift(STAFF.userId)
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const operationId = await reserveOperation(token, binding, shiftId, lines)
    const body = confirmBody(binding, { shiftId, lines, tenders: [{ method: 'cash', amount: '1.500' }] })
    const deadlocksBefore = await deadlockCount()

    const barrier = armBarrier('first', SHIFT_LOCK)
    const { first, second } = await contended(
      barrier,
      () => closeShift(token, shiftId, '0.000'),
      () => confirm(token, operationId, body),
    )

    expect(first.status).toBe(200)
    expectPrivate(first)
    expect(await first.json()).toEqual({ expectedCash: '0.000', countedCash: '0.000', variance: '0.000' })
    await expectError(second, 400, 'SHIFT_NOT_OPEN')

    expect(await demoCounts()).toEqual(NO_EFFECTS)
    expect(await demoStock(ITEM_A)).toBe(10)
    expect(await operationRow(operationId)).toMatchObject({ state: 'reserved', result_ref: null })
    expect(await shiftState(shiftId)).toEqual({ status: 'closed', expected_cash: '0.000' })
    expect(await deadlockCount()).toBe(deadlocksBefore)
  }, 60_000)

  it('counts the cash of a confirmation that holds the shift lock first exactly once in the waiting close', async () => {
    const { token, binding } = await openCashier()
    const shiftId = await openShift(STAFF.userId)
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const operationId = await reserveOperation(token, binding, shiftId, lines)
    const body = confirmBody(binding, { shiftId, lines, tenders: [{ method: 'cash', amount: '1.500' }] })
    const deadlocksBefore = await deadlockCount()

    const barrier = armBarrier('first', SHIFT_LOCK)
    const { first, second } = await contended(
      barrier,
      () => confirm(token, operationId, body),
      () => closeShift(token, shiftId, '1.500'),
    )

    expect(first.status).toBe(200)
    expect((await first.json()).state).toBe('committed')
    expect(second.status).toBe(200)
    expectPrivate(second)
    expect(await second.json()).toEqual({ expectedCash: '1.500', countedCash: '1.500', variance: '0.000' })

    expect(await demoCounts()).toEqual(ONE_SALE)
    expect(await demoStock(ITEM_A)).toBe(9)
    expect(await operationRow(operationId)).toMatchObject({ state: 'committed' })
    expect(await shiftState(shiftId)).toEqual({ status: 'closed', expected_cash: '1.500' })
    expect(await deadlockCount()).toBe(deadlocksBefore)
  }, 60_000)
})
