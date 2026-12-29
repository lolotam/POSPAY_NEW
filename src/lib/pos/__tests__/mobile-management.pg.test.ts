/** @jest-environment node */

/**
 * T037 (037-F US5, FR-018) — PostgreSQL contention suite for the daily
 * management bridge (POST /api/mobile/management { action, input }).
 *
 * Every case runs the real mobile management route handler against a
 * disposable local PostgreSQL database (`TEST_PG_URL` on localhost) with the
 * real migrations. Two participants race on real row locks: the first is
 * paused by a barrier AFTER its matching stock or invoice lock has resolved
 * (so the lock is genuinely held by its backend), the second is started and
 * must be observed waiting in `pg_stat_activity` with the first backend among
 * its `pg_blocking_pids`, and only then is the first resumed. Each participant
 * is a different member with its own mobile session (or the same member for
 * the replay case), so the wait is on the shared business row and never on a
 * session row.
 *
 * Contract points the races enforce (see the PGlite suite for the full
 * contract):
 * - two distinct operationIds may hold reservations on the same warehouse
 *   balance (or the same invoice) at once; the balance comparison at
 *   confirmation is the fence (STOCK_CHANGED / COLLECTION_CHANGED);
 * - conflicting stock adjustments on one balance: one commits, the other is
 *   refused 409 STOCK_CHANGED, the balance holds the winner's value and one
 *   stock_movements row exists;
 * - duplicate collection on one invoice with two operationIds: one commits
 *   and one is refused 409 (COLLECTION_CHANGED or OPERATION_CONFLICT), the
 *   invoice is paid once, exactly one new payment row and one advance row
 *   exist;
 * - two concurrent confirmations of the SAME collect operationId: both answer
 *   200 with the identical single receipt and one payment row exists.
 *
 * The suite runs only on a local throwaway PostgreSQL (`TEST_PG_URL` on
 * localhost). Without it the suite is skipped and provides no PG evidence.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient } from 'pg'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { MOBILE_HOST, PASSWORD } from '@/lib/db/test-support/mobile-foundation'

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const MANAGEMENT = '/api/mobile/management'

// The demo routes answer only for the isolated pospay_android_demo database
// (verifyDemoDatabase). A throwaway database has another name, so the shared
// pool answers that one probe with the demo database name (as the PGlite
// mobile suites do); every other statement runs against the real database.
const DEMO_DATABASE = 'pospay_android_demo'

// The real row locks the barriers pause on, matched against the emitted SQL:
// the stock row of an adjustment (locked FOR UPDATE or updated in place) and
// the invoice row of a collection (locked FOR UPDATE or updated in place).
const STOCK_LOCK = /(from "warehouse_stock"[\s\S]*for update|update "warehouse_stock")/i
const SALE_LOCK = /(from "sales"[\s\S]*for update|update "sales")/i
const OPERATION_LOCK = /from "mobile_operations"[\s\S]*for update/i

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
let contextPost: Handler
let managementPost: Handler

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
  return managementPost(request(MANAGEMENT, { method: 'POST', token, body: { action: name, input } }))
}

interface RaceFixture {
  tenantId: string
  mainBranchId: string
  warehouseId: string
  backroomId: string
  ownerEmail: string
  managerEmail: string
  ownerUserId: string
  managerUserId: string
  itemId: string
  customerId: string
  invoiceId: string
}

describeIf('mobile management stock and collection writers contend without duplicates (PostgreSQL)', () => {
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

  async function seedMember(
    pool: Pool, tenantId: string, role: string, fullName: string, email: string,
    options: { accessMode: 'company' | 'scoped'; branchIds?: string[]; isOwner?: boolean },
  ): Promise<string> {
    const accountId = randomUUID()
    const userId = randomUUID()
    await pool.query(
      `INSERT INTO accounts (id, email, password_hash, full_name, language) VALUES ($1, $2, $3, $4, 'en')`,
      [accountId, email, passwordHash, fullName])
    await pool.query(
      `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at) VALUES ($1, $2, $3, $4, now())`,
      [accountId, tenantId, role, options.isOwner === true])
    await pool.query(
      `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
       VALUES ($1, $2, $3, $4, '', $5, $6, $7)`,
      [userId, accountId, tenantId, email, fullName, role, options.accessMode])
    for (const branchId of options.branchIds ?? []) {
      await pool.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)', [tenantId, userId, branchId])
    }
    return userId
  }

  /** One two-branch retail company with an owner, a branch manager, an item, a balance and an open invoice. */
  async function seedFixture(pool: Pool, balance: string): Promise<RaceFixture> {
    const tenantId = randomUUID()
    const activityId = randomUUID()
    const mainBranchId = randomUUID()
    const marinaBranchId = randomUUID()
    const warehouseId = randomUUID()
    const backroomId = randomUUID()
    const marinaStoreId = randomUUID()
    const label = tenantId.slice(0, 8)

    await pool.query(
      `INSERT INTO tenants (id, name, slug, email, country, currency, business_type, timezone, plan_expires_at)
       VALUES ($1, 'Management Race', $2, $3, 'KW', 'KWD', 'retail', 'UTC', now() + interval '30 days')`,
      [tenantId, `management-race-${label}`, `management.race.${label}@mobile-fixture.test`])
    await pool.query(
      `INSERT INTO activities (id, tenant_id, name, name_ar, business_type, is_default) VALUES ($1, $2, 'Retail', 'تجزئة', 'retail', true)`,
      [activityId, tenantId])
    await pool.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, name_ar, code, timezone, is_default, is_active)
       VALUES ($1, $2, $3, 'Main', 'الفرع الرئيسي', 'MAIN', 'UTC', true, true),
              ($4, $2, $3, 'Marina', 'فرع المارينا', 'MARINA', 'UTC', false, true)`,
      [mainBranchId, tenantId, activityId, marinaBranchId])
    await pool.query(
      `INSERT INTO warehouses (id, tenant_id, name, code, is_default, is_active, branch_id)
       VALUES ($1, $2, 'Main Store', 'MAIN', true, true, $3),
              ($4, $2, 'Main Backroom', 'BACK', false, true, $3),
              ($5, $2, 'Marina Store', 'MARINA', false, true, $6)`,
      [warehouseId, tenantId, mainBranchId, backroomId, marinaStoreId, marinaBranchId])

    const ownerEmail = `owner.${label}@mobile-fixture.test`
    const managerEmail = `manager.${label}@mobile-fixture.test`
    const ownerUserId = await seedMember(pool, tenantId, 'owner', 'Race Owner', ownerEmail, { accessMode: 'company', isOwner: true })
    const managerUserId = await seedMember(pool, tenantId, 'manager', 'Race Manager', managerEmail, {
      accessMode: 'scoped', branchIds: [mainBranchId],
    })

    const itemId = randomUUID()
    await pool.query(
      `INSERT INTO items (id, tenant_id, name, sku, kind, track_stock, selling_price)
       VALUES ($1, $2, 'Race Tea', 'RACE-01', 'product', true, '1.250')`,
      [itemId, tenantId])
    await pool.query(
      `INSERT INTO warehouse_stock (tenant_id, warehouse_id, item_id, current_stock, reserved_stock)
       VALUES ($1, $2, $3, $4, 0)`,
      [tenantId, warehouseId, itemId, balance])

    const customerId = randomUUID()
    await pool.query(
      `INSERT INTO customers (id, tenant_id, name, phone) VALUES ($1, $2, 'Race Customer', '55500100')`,
      [customerId, tenantId])
    const invoiceId = randomUUID()
    await pool.query(
      `INSERT INTO sales (id, tenant_id, branch_id, invoice_no, customer_id, customer_name, subtotal, total,
         paid_amount, status, payment_method, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, 'Race Customer', '5.000', '5.000', '2.000', 'partial', 'cash', $6, '2026-12-30T10:00:00Z'::timestamp)`,
      [invoiceId, tenantId, mainBranchId, `INV-RACE-${label}`, customerId, ownerUserId])
    await pool.query(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Race Tea', '4.000', '1.250', '5.000')`,
      [tenantId, invoiceId, itemId])
    await pool.query(
      `INSERT INTO payments (tenant_id, sale_id, branch_id, amount, applied_amount, method, received_by, created_at)
       VALUES ($1, $2, $3, '1.000', '1.000', 'cash', $4, '2026-12-30T10:00:00Z'::timestamp),
              ($1, $2, $3, '1.000', '1.000', 'cash', $4, '2026-12-30T10:01:00Z'::timestamp)`,
      [tenantId, invoiceId, mainBranchId, ownerUserId])

    return {
      tenantId, mainBranchId, warehouseId, backroomId, ownerEmail, managerEmail,
      ownerUserId, managerUserId, itemId, customerId, invoiceId,
    }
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

  async function signIn(email: string, tenantId: string, branchId: string): Promise<string> {
    const response = await sessionPost(request(SESSION, { method: 'POST', body: { email, password: PASSWORD } }))
    expect(response.status).toBe(200)
    const token = (await response.json()).token as string
    // The company-scoped owner has two eligible branches, so the login alone
    // leaves the session without an operating branch: the context selection
    // binds the branch the management actions run in (a scoped member with
    // one branch would auto-bind the same way).
    const context = await contextPost(request(CONTEXT, { method: 'POST', token, body: { tenantId, branchId } }))
    expect(context.status).toBe(200)
    expect(await context.json()).toMatchObject({ tenantId, branchId })
    return token
  }

  async function operationCounts(tenantId: string) {
    const result = await observerPool.query<{ committed: number; pending: number }>(
      `SELECT (SELECT count(*)::int FROM mobile_operations WHERE tenant_id = $1 AND state = 'committed') AS committed,
              (SELECT count(*)::int FROM mobile_operations WHERE tenant_id = $1
                 AND state IN ('reserved', 'in_progress', 'manual_review')) AS pending`,
      [tenantId])
    return result.rows[0]
  }

  beforeAll(async () => {
    process.env.MOBILE_API_HOST = MOBILE_HOST
    process.env.DATABASE_APP_ROLE = 'app_user'
    process.env.NEXTAUTH_SECRET = 'test-only-mobile-management-pg-secret-037f'
    process.env.POSPAY_MOBILE_DEMO = '1'
    __resetAppRoleCheckForTests()

    passwordHash = await bcrypt.hash(PASSWORD, 4)

    const url = new URL(testPgUrl!)
    adminPool = new Pool({ connectionString: url.toString(), max: 2, connectionTimeoutMillis: 10_000 })
    const name = 'qa_mobile_management_' + randomUUID().replaceAll('-', '')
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

    sessionPost = (await import('@/app/api/mobile/session/route')).POST
    contextPost = (await import('@/app/api/mobile/context/route')).POST
    managementPost = (await import('@/app/api/mobile/management/route')).POST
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
    await mockPool.query('TRUNCATE account_sessions, rate_limit_attempts')
  })

  afterEach(() => {
    harness.reset()
  })

  it('serializes two conflicting stock adjustments on one balance: one effect, the loser is STOCK_CHANGED', async () => {
    const fixture = await seedFixture(observerPool, '5.000')
    const firstToken = await signIn(fixture.ownerEmail, fixture.tenantId, fixture.mainBranchId)
    const secondToken = await signIn(fixture.managerEmail, fixture.tenantId, fixture.mainBranchId)

    const firstOp = randomUUID()
    const secondOp = randomUUID()
    const firstInput = { operationId: firstOp, warehouseId: fixture.warehouseId, itemId: fixture.itemId, newQuantity: 8, reason: 'First count' }
    const secondInput = { operationId: secondOp, warehouseId: fixture.warehouseId, itemId: fixture.itemId, newQuantity: 9, reason: 'Second count' }

    // Both operations reserve against the same current balance of 5 before either confirms.
    const firstReserved = await action(firstToken, 'stockAdjust', firstInput)
    expect(firstReserved.status).toBe(200)
    expect(await firstReserved.json()).toMatchObject({
      operationId: firstOp, state: 'reserved', revision: 1,
      terms: { warehouseId: fixture.warehouseId, itemId: fixture.itemId, currentQuantity: 5, newQuantity: 8 },
    })
    const secondReserved = await action(secondToken, 'stockAdjust', secondInput)
    expect(secondReserved.status).toBe(200)
    expect(await secondReserved.json()).toMatchObject({
      operationId: secondOp, state: 'reserved', revision: 1,
      terms: { warehouseId: fixture.warehouseId, itemId: fixture.itemId, currentQuantity: 5, newQuantity: 9 },
    })

    const barrier = armBarrier('first', STOCK_LOCK)
    const { first, second } = await contended(
      barrier,
      () => action(firstToken, 'stockAdjust', { ...firstInput, reviewedRevision: 1 }),
      () => action(secondToken, 'stockAdjust', { ...secondInput, reviewedRevision: 1 }),
    )

    expect(first.status).toBe(200)
    const committed = await first.json() as { operationId: string; state: string; result: Record<string, unknown> }
    expect(committed).toMatchObject({
      operationId: firstOp, state: 'committed',
      result: { warehouseId: fixture.warehouseId, itemId: fixture.itemId, previousQuantity: 5, newQuantity: 8 },
    })
    expect(second.status).toBe(409)
    expect(await second.json()).toEqual({ error: 'STOCK_CHANGED' })

    // One business effect: the winner's balance, one movement row, one committed operation, nothing pending.
    const balance = await observerPool.query<{ current_stock: string }>(
      'SELECT current_stock::text AS current_stock FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
      [fixture.tenantId, fixture.warehouseId, fixture.itemId])
    expect(balance.rows[0].current_stock).toBe('8.000')
    const movements = await observerPool.query<{ quantity: string; type: string }>(
      `SELECT quantity::text AS quantity, type::text AS type FROM stock_movements WHERE tenant_id = $1`,
      [fixture.tenantId])
    expect(movements.rows).toEqual([{ quantity: '3.000', type: 'adjustment' }])
    expect(await operationCounts(fixture.tenantId)).toEqual({ committed: 1, pending: 0 })
  }, 60_000)

  it('serializes two collections of one invoice under distinct operations: one receipt, the loser is refused', async () => {
    const fixture = await seedFixture(observerPool, '5.000')
    const firstToken = await signIn(fixture.ownerEmail, fixture.tenantId, fixture.mainBranchId)
    const secondToken = await signIn(fixture.managerEmail, fixture.tenantId, fixture.mainBranchId)

    const firstOp = randomUUID()
    const secondOp = randomUUID()
    const firstInput = {
      operationId: firstOp, customerId: fixture.customerId, invoiceId: fixture.invoiceId, amount: '3.000', method: 'knet',
    }
    const secondInput = { ...firstInput, operationId: secondOp }

    const firstReserved = await action(firstToken, 'collect', firstInput)
    expect(firstReserved.status).toBe(200)
    expect(await firstReserved.json()).toMatchObject({
      operationId: firstOp, state: 'reserved', revision: 1,
      terms: { invoiceId: fixture.invoiceId, remaining: '3.000', amount: '3.000', toAdvances: '0.000', method: 'knet' },
    })
    const secondReserved = await action(secondToken, 'collect', secondInput)
    expect(secondReserved.status).toBe(200)
    expect(await secondReserved.json()).toMatchObject({
      operationId: secondOp, state: 'reserved', revision: 1,
      terms: { invoiceId: fixture.invoiceId, remaining: '3.000', amount: '3.000', toAdvances: '0.000', method: 'knet' },
    })

    const barrier = armBarrier('first', SALE_LOCK)
    const { first, second } = await contended(
      barrier,
      () => action(firstToken, 'collect', { ...firstInput, reviewedRevision: 1 }),
      () => action(secondToken, 'collect', { ...secondInput, reviewedRevision: 1 }),
    )

    expect(first.status).toBe(200)
    const receipt = await first.json() as { operationId: string; state: string; result: Record<string, unknown> }
    expect(receipt).toMatchObject({
      operationId: firstOp, state: 'committed',
      result: {
        customerId: fixture.customerId, invoiceId: fixture.invoiceId, branchId: fixture.mainBranchId,
        amount: '3.000', appliedAmount: '3.000', advancesAmount: '0.000', method: 'knet',
        receiptId: expect.any(String), receiptNo: expect.any(String),
      },
    })
    expect(second.status).toBe(409)
    const refusal = await second.json() as { error?: string }
    expect(['COLLECTION_CHANGED', 'OPERATION_CONFLICT']).toContain(refusal.error)

    // One business effect: the invoice paid once, one new payment row, no advance row, one committed operation.
    const sale = await observerPool.query<{ paid_amount: string; status: string }>(
      'SELECT paid_amount::text AS paid_amount, status::text AS status FROM sales WHERE id = $1', [fixture.invoiceId])
    expect(sale.rows[0]).toEqual({ paid_amount: '5.000', status: 'completed' })
    const payments = await observerPool.query<{ amount: string; applied_amount: string; method: string }>(
      `SELECT amount::text AS amount, applied_amount::text AS applied_amount, method::text AS method
         FROM payments WHERE tenant_id = $1 AND sale_id = $2 ORDER BY amount, id`,
      [fixture.tenantId, fixture.invoiceId])
    expect(payments.rows).toEqual([
      { amount: '1.000', applied_amount: '1.000', method: 'cash' },
      { amount: '1.000', applied_amount: '1.000', method: 'cash' },
      { amount: '3.000', applied_amount: '3.000', method: 'knet' },
    ])
    const credits = await observerPool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM customer_credit_transactions WHERE tenant_id = $1', [fixture.tenantId])
    expect(credits.rows[0].count).toBe(0)
    expect(await operationCounts(fixture.tenantId)).toEqual({ committed: 1, pending: 0 })
  }, 60_000)

  it('answers two concurrent confirmations of the same collect operation with the identical single receipt', async () => {
    const fixture = await seedFixture(observerPool, '5.000')
    const token = await signIn(fixture.ownerEmail, fixture.tenantId, fixture.mainBranchId)

    const operationId = randomUUID()
    const input = {
      operationId, customerId: fixture.customerId, invoiceId: fixture.invoiceId, amount: '4.000', method: 'knet',
    }
    const reserved = await action(token, 'collect', input)
    expect(reserved.status).toBe(200)
    expect(await reserved.json()).toMatchObject({
      operationId, state: 'reserved', revision: 1,
      terms: { remaining: '3.000', amount: '4.000', toAdvances: '1.000', method: 'knet' },
    })

    // Two synchronous taps of the same confirmation: the second waits on the
    // slot-0 operation row and replays the committed receipt.
    const barrier = armBarrier('first', OPERATION_LOCK)
    const { first, second } = await contended(
      barrier,
      () => action(token, 'collect', { ...input, reviewedRevision: 1 }),
      () => action(token, 'collect', { ...input, reviewedRevision: 1 }),
    )

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    const firstBody = await first.json() as { operationId: string; state: string; result: Record<string, unknown> }
    const secondBody = await second.json() as { operationId: string; state: string; result: Record<string, unknown> }
    expect(firstBody).toMatchObject({
      operationId, state: 'committed',
      result: { amount: '4.000', appliedAmount: '3.000', advancesAmount: '1.000', method: 'knet' },
    })
    expect(secondBody).toEqual(firstBody)

    // One receipt and one advance effect: one new payment row, one overpayment row.
    const payments = await observerPool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM payments WHERE tenant_id = $1 AND sale_id = $2',
      [fixture.tenantId, fixture.invoiceId])
    expect(payments.rows[0].count).toBe(3)
    const credits = await observerPool.query<{ type: string; amount: string; balance_after: string }>(
      `SELECT type, amount::text AS amount, balance_after::text AS balance_after
         FROM customer_credit_transactions WHERE tenant_id = $1 AND customer_id = $2`,
      [fixture.tenantId, fixture.customerId])
    expect(credits.rows).toEqual([{ type: 'overpayment', amount: '1.000', balance_after: '1.000' }])
    const customer = await observerPool.query<{ balance: string }>(
      'SELECT balance::text AS balance FROM customers WHERE id = $1', [fixture.customerId])
    expect(customer.rows[0].balance).toBe('1.000')
    expect(await operationCounts(fixture.tenantId)).toEqual({ committed: 1, pending: 0 })
  }, 60_000)
})
