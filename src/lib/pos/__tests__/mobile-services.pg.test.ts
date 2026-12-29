/** @jest-environment node */

/**
 * T034/T035 (037-E2 US4, FR-017) — PostgreSQL contention suite for the
 * specialized service invoice, work-order invoice and vehicle sale writers.
 *
 * Every case runs the real mobile services route handler against a disposable
 * local PostgreSQL database (`TEST_PG_URL` on localhost) with the real
 * migrations and the mobile foundation fixture. Two participants race on real
 * row locks: the first is paused by a barrier AFTER its matching
 * `SELECT ... FOR UPDATE` has resolved (so the lock is genuinely held by its
 * backend), the second is started and must be observed waiting in
 * `pg_stat_activity` with the first backend among its `pg_blocking_pids`, and
 * only then is the first resumed. Each participant is a different member with
 * its own mobile session, so the wait is on the shared entity row and never on
 * a session row.
 *
 * Cases:
 * - two competing service invoices of one arrived appointment: one sale, one
 *   item line, one performer share; both answers carry the same invoice;
 * - two competing work-order invoices of one completed work order: one sale,
 *   one work-order link;
 * - two competing vehicle sales of one available inventory vehicle with the
 *   same attempt: one sale, one sale-detail row, one sold inventory row, both
 *   answers replay the same invoice; any other attempt is VEHICLE_SOLD.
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
import { MOBILE_HOST, PASSWORD, seedMobileFoundation } from '@/lib/db/test-support/mobile-foundation'

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const SERVICES = '/api/mobile/services'

// The demo routes answer only for the isolated pospay_android_demo database
// (verifyDemoDatabase). A throwaway database has another name, so the shared
// pool answers that one probe with the demo database name (as the PGlite
// mobile suites do); every other statement runs against the real database.
const DEMO_DATABASE = 'pospay_android_demo'

// The real row locks the barriers pause on, matched against the emitted SQL.
const APPOINTMENT_LOCK = /from "service_appointments"[\s\S]*for update/i
const WORK_ORDER_LOCK = /from "work_orders"[\s\S]*for update/i
const VEHICLE_LOCK = /from "vehicle_inventory"[\s\S]*for update/i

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
let servicesPost: Handler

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
  return servicesPost(request(SERVICES, { method: 'POST', token, body: { action: name, input } }))
}

interface Fixture {
  tenantId: string
  branchId: string
  warehouseId: string
  ownerEmail: string
  managerEmail: string
  appointmentId: string
  appointmentServiceId: string
  appointmentCustomerId: string
  appointmentPerformerId: string
  workOrderId: string
  workOrderCustomerId: string
  inventoryId: string
  inventoryCustomerId: string
}

describeIf('mobile services invoice and vehicle sale writers contend without duplicates (PostgreSQL)', () => {
  let adminPool: Pool
  let observerPool: Pool
  let databaseName: string | undefined
  let passwordHash: string
  const fixtures = new Map<string, Fixture>()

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

  /** One service business with one owner and one manager, and the records each contention case needs. */
  async function seedBusiness(pool: Pool, kind: 'salon' | 'auto_service' | 'dealership'): Promise<Fixture> {
    const tenantId = randomUUID()
    const activityId = randomUUID()
    const branchId = randomUUID()
    const warehouseId = randomUUID()
    await pool.query(
      `INSERT INTO tenants (id, name, slug, email, country, currency, business_type, timezone, plan_expires_at)
       VALUES ($1, $2, $3, $4, 'KW', 'KWD', $5, 'UTC', now() + interval '30 days')`,
      [tenantId, `${kind} Race`, `${kind}-race-${tenantId.slice(0, 8)}`, `${kind}.race@mobile-fixture.test`, kind])
    await pool.query(
      `INSERT INTO activities (id, tenant_id, name, name_ar, business_type, is_default) VALUES ($1, $2, $3, $3, $4, true)`,
      [activityId, tenantId, kind, kind])
    await pool.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, name_ar, code, timezone, is_default, is_active)
       VALUES ($1, $2, $3, 'Main', 'الفرع الرئيسي', 'MAIN', 'UTC', true, true)`,
      [branchId, tenantId, activityId])
    await pool.query(
      `INSERT INTO warehouses (id, tenant_id, name, code, is_default, is_active, branch_id)
       VALUES ($1, $2, 'Main Store', 'MAIN', true, true, $3)`,
      [warehouseId, tenantId, branchId])

    const ownerEmail = `owner.${tenantId.slice(0, 8)}@mobile-fixture.test`
    const managerEmail = `manager.${tenantId.slice(0, 8)}@mobile-fixture.test`
    await seedMember(pool, tenantId, 'owner', 'Race Owner', ownerEmail)
    const managerId = await seedMember(pool, tenantId, 'manager', 'Race Manager', managerEmail)

    const customerId = randomUUID()
    await pool.query(`INSERT INTO customers (id, tenant_id, name) VALUES ($1, $2, 'Race Customer')`, [customerId, tenantId])

    // Salon: a service item and an arrived appointment recorded on the shared tables.
    const serviceItemId = randomUUID()
    await pool.query(
      `INSERT INTO items (id, tenant_id, name, kind, duration_minutes, track_stock, selling_price)
       VALUES ($1, $2, 'Haircut', 'service', 30, false, '5.000')`,
      [serviceItemId, tenantId])
    const appointmentId = randomUUID()
    const day = '2099-01-05'
    await pool.query(
      `INSERT INTO service_appointments (id, tenant_id, branch_id, staff_user_id, customer_id, created_by,
         status, scheduled_date, scheduled_time, time_zone, offset_minutes, starts_at, blocked_until,
         duration_minutes, buffer_minutes, version)
       VALUES ($1, $2, $3, $4, $5, $6, 'arrived', $7::date, time '09:00', 'UTC', 0,
         ($7::date + time '09:00') AT TIME ZONE 'UTC', ($7::date + time '09:00') AT TIME ZONE 'UTC' + interval '30 minutes',
         30, 0, 1)`,
      [appointmentId, tenantId, branchId, managerId, customerId, managerId, day])
    await pool.query(
      `INSERT INTO service_appointment_lines (tenant_id, appointment_id, item_id, position, service_name, duration_minutes, buffer_minutes)
       VALUES ($1, $2, $3, 1, 'Haircut', 30, 0)`,
      [tenantId, appointmentId, serviceItemId])

    // Workshop: a completed work order with one labour line on the shared tables.
    const workOrderId = randomUUID()
    await pool.query(
      `INSERT INTO work_orders (id, tenant_id, order_no, customer_id, branch_id, status, odometer_in, subtotal, total, created_by)
       VALUES ($1, $2, $3, $4, $5, 'completed', 47000, '6.000', '6.000', $6)`,
      [workOrderId, tenantId, `WO-RACE-${workOrderId.slice(0, 8)}`, customerId, branchId, managerId])
    await pool.query(
      `INSERT INTO work_order_services (tenant_id, work_order_id, description, hours, rate, amount)
       VALUES ($1, $2, 'Brake service', 1.50, '4.000', '6.000')`,
      [tenantId, workOrderId])

    // Dealership: one available inventory vehicle on the branch stock location.
    const makeId = randomUUID()
    const modelId = randomUUID()
    const inventoryId = randomUUID()
    await pool.query(`INSERT INTO vehicle_makes (id, name) VALUES ($1, 'Honda')`, [makeId])
    await pool.query(`INSERT INTO vehicle_models (id, make_id, name) VALUES ($1, $2, 'Civic')`, [modelId, makeId])
    await pool.query(
      `INSERT INTO vehicle_inventory (id, tenant_id, vin, stock_no, make_id, model_id, year, asking_price, status, warehouse_id, is_active)
       VALUES ($1, $2, $3, 'STK-RACE', $4, $5, 2022, '4500.000', 'available', $6, true)`,
      [inventoryId, tenantId, `VIN-${inventoryId.slice(0, 8)}`, makeId, modelId, warehouseId])

    const fixture: Fixture = {
      tenantId, branchId, warehouseId, ownerEmail, managerEmail, appointmentId,
      appointmentServiceId: serviceItemId, appointmentCustomerId: customerId, appointmentPerformerId: managerId,
      workOrderId, workOrderCustomerId: customerId, inventoryId, inventoryCustomerId: customerId,
    }
    fixtures.set(kind, fixture)
    return fixture
  }

  async function seedMember(pool: Pool, tenantId: string, role: string, fullName: string, email: string): Promise<string> {
    const accountId = randomUUID()
    const userId = randomUUID()
    await pool.query(
      `INSERT INTO accounts (id, email, password_hash, full_name, language) VALUES ($1, $2, $3, $4, 'en')`,
      [accountId, email, passwordHash, fullName])
    await pool.query(
      `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at) VALUES ($1, $2, $3, false, now())`,
      [accountId, tenantId, role])
    await pool.query(
      `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
       VALUES ($1, $2, $3, $4, '', $5, $6, 'company')`,
      [userId, accountId, tenantId, email, fullName, role])
    return userId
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

  async function counts(tenantId: string) {
    const result = await observerPool.query<{
      sales: number; lines: number; performers: number; vehicleSales: number; soldInventory: number
    }>(
      `SELECT (SELECT count(*)::int FROM sales WHERE tenant_id = $1) AS sales,
              (SELECT count(*)::int FROM sale_items WHERE tenant_id = $1) AS lines,
              (SELECT count(*)::int FROM sale_item_performers WHERE tenant_id = $1) AS performers,
              (SELECT count(*)::int FROM vehicle_sale_details WHERE tenant_id = $1) AS "vehicleSales",
              (SELECT count(*)::int FROM vehicle_inventory WHERE tenant_id = $1 AND status = 'sold') AS "soldInventory"`,
      [tenantId],
    )
    return result.rows[0]
  }

  beforeAll(async () => {
    process.env.MOBILE_API_HOST = MOBILE_HOST
    process.env.DATABASE_APP_ROLE = 'app_user'
    process.env.NEXTAUTH_SECRET = 'test-only-mobile-services-pg-secret-037e'
    process.env.POSPAY_MOBILE_DEMO = '1'
    __resetAppRoleCheckForTests()

    passwordHash = await bcrypt.hash(PASSWORD, 4)

    const url = new URL(testPgUrl!)
    adminPool = new Pool({ connectionString: url.toString(), max: 2, connectionTimeoutMillis: 10_000 })
    const name = 'qa_mobile_services_' + randomUUID().replaceAll('-', '')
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
    // Each business type gets its own tenant so the accounts of one kind do
    // not collide on the email of the other; the owner/manager emails are
    // per-run unique so the rates and sessions of repeated runs stay isolated.
    await seedBusiness(observerPool, 'salon')
    await seedBusiness(observerPool, 'auto_service')
    await seedBusiness(observerPool, 'dealership')

    sessionPost = (await import('@/app/api/mobile/session/route')).POST
    contextGet = (await import('@/app/api/mobile/context/route')).GET
    servicesPost = (await import('@/app/api/mobile/services/route')).POST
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

  afterEach(() => {
    harness.reset()
  })

  it('writes one service invoice, one line and one performer share for two concurrent invoices of the same appointment', async () => {
    const fixture = fixtures.get('salon')!
    const firstToken = await login(fixture.ownerEmail)
    const secondToken = await login(fixture.managerEmail)
    expect(await bindContext(firstToken)).toMatchObject({ tenantId: fixture.tenantId, branchId: fixture.branchId })
    expect(await bindContext(secondToken)).toMatchObject({ tenantId: fixture.tenantId, branchId: fixture.branchId })

    const input = {
      appointmentId: fixture.appointmentId,
      lines: [{
        itemId: fixture.appointmentServiceId, quantity: 1,
        performers: [{ userId: fixture.appointmentPerformerId, shareBps: 10000 }],
      }],
    }
    const barrier = armBarrier('first', APPOINTMENT_LOCK)
    const { first, second } = await contended(
      barrier,
      () => action(firstToken, 'serviceInvoice', input),
      () => action(secondToken, 'serviceInvoice', input),
    )

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    const firstSale = await first.json() as { saleId: string; invoiceNo: string; total: string; appointmentId: string }
    const secondSale = await second.json() as { saleId: string; invoiceNo: string; total: string; appointmentId: string }
    expect(firstSale).toMatchObject({ appointmentId: fixture.appointmentId, total: '5.000' })
    expect(secondSale.saleId).toBe(firstSale.saleId)
    expect(secondSale.invoiceNo).toBe(firstSale.invoiceNo)
    // One invoice in the shared records, one item line and one performer share.
    expect(await counts(fixture.tenantId)).toEqual({
      sales: 1, lines: 1, performers: 1, vehicleSales: 0, soldInventory: 0,
    })
    const shares = await observerPool.query<{ share_bps: number; user_id: string }>(
      'SELECT share_bps, user_id FROM sale_item_performers WHERE tenant_id = $1', [fixture.tenantId])
    expect(shares.rows).toEqual([{ share_bps: 10000, user_id: fixture.appointmentPerformerId }])
  }, 60_000)

  it('writes one work-order invoice and one shared sale link for two concurrent invoices of the same completion', async () => {
    const fixture = fixtures.get('auto_service')!
    const firstToken = await login(fixture.ownerEmail)
    const secondToken = await login(fixture.managerEmail)
    expect(await bindContext(firstToken)).toMatchObject({ tenantId: fixture.tenantId, branchId: fixture.branchId })
    expect(await bindContext(secondToken)).toMatchObject({ tenantId: fixture.tenantId, branchId: fixture.branchId })
    const before = await action(firstToken, 'state')
    expect(before.status).toBe(200)
    const state = await before.json() as { workOrders: Array<{ workOrderId: string; updatedAt: string }> }
    const order = state.workOrders.find((entry) => entry.workOrderId === fixture.workOrderId)
    expect(order).toBeDefined()
    const input = { workOrderId: fixture.workOrderId, expectedUpdatedAt: order!.updatedAt }

    const barrier = armBarrier('first', WORK_ORDER_LOCK)
    const { first, second } = await contended(
      barrier,
      () => action(firstToken, 'workOrderInvoice', input),
      () => action(secondToken, 'workOrderInvoice', input),
    )

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    const firstSale = await first.json() as { saleId: string; invoiceNo: string; total: string; workOrderId: string }
    const secondSale = await second.json() as { saleId: string; invoiceNo: string; total: string; workOrderId: string }
    expect(firstSale).toMatchObject({ workOrderId: fixture.workOrderId, total: '6.000' })
    expect(secondSale.saleId).toBe(firstSale.saleId)
    expect(secondSale.invoiceNo).toBe(firstSale.invoiceNo)
    const count = await observerPool.query<{ sales: number; linked: number; status: string; sale_id: string | null }>(
      `SELECT (SELECT count(*)::int FROM sales WHERE tenant_id = $1) AS sales,
              (SELECT count(*)::int FROM work_orders WHERE tenant_id = $1 AND sale_id IS NOT NULL) AS linked,
              (SELECT status FROM work_orders WHERE id = $2) AS status,
              (SELECT sale_id FROM work_orders WHERE id = $2) AS sale_id`,
      [fixture.tenantId, fixture.workOrderId])
    expect(count.rows[0]).toEqual({ sales: 1, linked: 1, status: 'invoiced', sale_id: firstSale.saleId })
  }, 60_000)

  it('sells one vehicle once for two concurrent sales on the same attempt and refuses any other attempt', async () => {
    const fixture = fixtures.get('dealership')!
    const first = await login(fixture.ownerEmail)
    const second = await login(fixture.managerEmail)
    expect(await bindContext(first)).toMatchObject({ tenantId: fixture.tenantId, branchId: fixture.branchId })
    expect(await bindContext(second)).toMatchObject({ tenantId: fixture.tenantId, branchId: fixture.branchId })

    const attemptId = randomUUID()
    const input = {
      vehicleInventoryId: fixture.inventoryId, customerId: fixture.inventoryCustomerId,
      askingPrice: '4500.000', attemptId,
    }
    const barrier = armBarrier('first', VEHICLE_LOCK)
    const raced = await contended(
      barrier,
      () => action(first, 'vehicleSale', input),
      () => action(second, 'vehicleSale', input),
    )

    expect(raced.first.status).toBe(200)
    expect(raced.second.status).toBe(200)
    const firstSale = await raced.first.json() as { saleId: string; invoiceNo: string; total: string; vehicleInventoryId: string }
    const secondSale = await raced.second.json() as { saleId: string; invoiceNo: string; total: string; vehicleInventoryId: string }
    expect(firstSale).toMatchObject({ vehicleInventoryId: fixture.inventoryId, total: '4500.000' })
    expect(secondSale.saleId).toBe(firstSale.saleId)
    expect(secondSale.invoiceNo).toBe(firstSale.invoiceNo)
    expect(await counts(fixture.tenantId)).toEqual({
      sales: 1, lines: 0, performers: 0, vehicleSales: 1, soldInventory: 1,
    })
    const inventory = await observerPool.query<{ status: string; sale_id: string | null; sold_price: string }>(
      'SELECT status, sale_id, sold_price::text AS sold_price FROM vehicle_inventory WHERE id = $1', [fixture.inventoryId])
    expect(inventory.rows[0]).toEqual({ status: 'sold', sale_id: firstSale.saleId, sold_price: '4500.000' })

    // Any other attempt on the sold vehicle is VEHICLE_SOLD and writes nothing.
    const other = await action(second, 'vehicleSale', { ...input, attemptId: randomUUID() })
    expect(other.status).toBe(409)
    expect(await other.json()).toEqual({ error: 'VEHICLE_SOLD' })
    expect(await counts(fixture.tenantId)).toEqual({
      sales: 1, lines: 0, performers: 0, vehicleSales: 1, soldInventory: 1,
    })
  }, 60_000)
})
