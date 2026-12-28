/** @jest-environment node */

/**
 * WORKORDER-BOOKING-LOCK-INVERSION: the two ordinary business transactions of
 * the company that lock the same two rows. They now take them in ONE order.
 *
 *   A  the cancellation of a work order
 *      src/app/api/work-orders/[id]/route.ts:404  ->  customer, lock 'update'
 *      src/app/api/work-orders/[id]/route.ts:410  ->  user, lock 'share' (default)
 *      src/lib/validation/tenant-references.ts    ->  users     ... FOR SHARE
 *                                                     customers ... FOR UPDATE
 *      order:  user (U)  ->  customer (C)
 *
 *   B  the creation of a salon booking
 *      src/lib/appointments/booking/transaction.ts:8  users     ... FOR NO KEY UPDATE
 *      src/lib/appointments/booking/create.ts:122     customers ... FOR SHARE
 *      order:  user (U)  ->  customer (C)
 *
 * The OLD order of A was customer (C) -> user (U): the cancellation locked the
 * customer for update and then asked for the user with FOR SHARE, while the
 * booking held the user with FOR NO KEY UPDATE and asked for the customer with
 * FOR SHARE. The two met on the two rows in the opposite order, and PostgreSQL
 * answered one of them with SQLSTATE 40P01.
 *
 * The suite is a real race on PostgreSQL (constitution III, rule K2): PGlite
 * hands the same session to every checkout, so the two transactions could
 * never interleave there. It reuses the harness of calendar.pg.test.ts: the
 * connection string, the migration replay and the competitor tracker of
 * ../test-support/postgres, the fixtures, the pinned-client pool mock and the
 * route-driving style. Without SERVICE_APPOINTMENTS_TEST_DATABASE_URL the suite
 * is skipped.
 *
 * The interleave is deliberately ORDER-AGNOSTIC, so the suite guards the fix:
 *
 *   1. the cancellation runs on its own connection and is stopped by the pool
 *      hook right AFTER its FIRST lock on a customer or a user row returned,
 *      whichever table its own lock order reaches first;
 *   2. the booking runs on a second connection and is left to wait for the row
 *      the cancellation holds (pg_stat_activity proves the wait);
 *   3. the cancellation is released and asks for its second row.
 *
 * With the shared order the two meet on the user row: the cancellation takes
 * the customer, commits, and the booking follows. Both are answered.
 * With the old order the cancellation held the customer at the pause, the
 * booking held the user and waited for that customer, and the release closed
 * the cycle: PostgreSQL aborts one of the two with 40P01 and the suite fails.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient } from 'pg'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { PUT as updateWorkOrder } from '@/app/api/work-orders/[id]/route'
import { __resetAppRoleCheckForTests, type TenantDb } from '@/lib/db/tenant-context'
import { createBookingAccess } from '../access'
import { createBookingWriter, previewBooking } from '../create'
import { createBookingReceiptWriter } from '../http'
import { deleteServiceAppointments } from '../cleanup'
import { seedBookingCompany, seedBookingShift } from '../test-support/fixtures'
import { connectionString, setupDatabase, trackPostgresCompetitor } from '../test-support/postgres'

const pinned = new AsyncLocalStorage<PoolClient>()
let mockSharedPool: Pool | undefined

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(), resolveUserIdRequired: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => ({ connect: async () => pinned.getStore() }),
  getSharedPool: () => {
    if (!mockSharedPool) throw new Error('The shared pool of the suite is not ready')
    return mockSharedPool
  },
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(), logAndBroadcast: jest.fn(), notifyUserScopeChanged: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn(async () => undefined) }))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null), invalidateStorageCache: jest.fn(),
}))
jest.mock('@/lib/files/r2', () => ({
  uploadToR2: jest.fn(async () => 'https://r2.test/object'),
  deleteFromR2: jest.fn(async () => true),
  getFromR2: jest.fn(async () => null),
  existsInR2: jest.fn(async () => false),
  listByPrefix: jest.fn(async () => []),
  deleteManyFromR2: jest.fn(async () => 0),
  cdnUrl: jest.fn((key: string) => 'https://r2.test/' + key),
  keyFromUrl: jest.fn(() => null),
  isR2PublicUrlConfigured: jest.fn(() => true),
}))
jest.mock('@/lib/files/thumbnail', () => ({ generateThumbnail: jest.fn(async () => null) }))
jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditWorkOrderInvoiceIntegrity: jest.fn(), auditSaleIntegrity: jest.fn(),
}))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))

const run = connectionString === undefined ? describe.skip : describe
const day = '2099-01-02'
const authorize = createBookingAccess(async () => true)
const receipt = createBookingReceiptWriter(async () => true)
const create = createBookingWriter(authorize, receipt)

/**
 * The FIRST statement of the cancellation that locks a customer or a user row.
 * The pattern names both tables on purpose: the pause has to fall on whichever
 * of the two the lock order of the validator reaches first, so the suite
 * answers for the order the code really has.
 */
const FIRST_ROW_LOCK = /from "(customers|users)"[\s\S]*for (?:update|share)/i

/** The SQLSTATE codes of an error, wherever the driver or the ORM kept them. */
function sqlStatesOf(error: unknown): string[] {
  const states: string[] = []
  const seen = new Set<unknown>()
  let candidate: unknown = error
  while (candidate && typeof candidate === 'object' && !seen.has(candidate)) {
    seen.add(candidate)
    const code = (candidate as { code?: unknown }).code
    if (typeof code === 'string') states.push(code)
    candidate = (candidate as { cause?: unknown }).cause
  }
  return states
}

/** A promise that gives up after a while, so a silent wait is a named failure. */
function within<T>(work: Promise<T>, label: string, timeoutMs = 20_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expiry = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The ' + label + ' did not finish in time')), timeoutMs)
  })
  return Promise.race([work, expiry]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

/** One request of the race, and the way it ended. */
type Settled = { ok: true; value: Response } | { ok: false; error: unknown }

run('work-order cancel against salon booking create (PostgreSQL)', () => {
  let pool: Pool
  let company: Awaited<ReturnType<typeof seedBookingCompany>>
  let workOrderId: string
  let previousAppRole: string | undefined

  beforeAll(async () => {
    previousAppRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    pool = new Pool({ connectionString, max: 4, statement_timeout: 15000, connectionTimeoutMillis: 5000 })
    mockSharedPool = pool
    const admin = await pool.connect()
    try { await setupDatabase(admin) } finally { admin.release() }
  }, 120000)

  beforeEach(async () => {
    jest.mocked(logError).mockClear()
    const admin = await pool.connect()
    try {
      await admin.query('BEGIN')
      company = await seedBookingCompany(admin.query.bind(admin))
      await seedBookingShift(admin.query.bind(admin), company)
      await admin.query("update users set role='owner' where id=$1", [company.actor])
      await admin.query("update users set role='cashier' where id=$1", [company.staff])
      await admin.query("update tenants set currency='KWD' where id=$1", [company.tenantId])
      // The company runs two activities: the salon of the fixture and a garage.
      // The work order hangs on the garage branch, the booking on the salon one.
      const garageActivity = randomUUID()
      const garageBranch = randomUUID()
      await admin.query("insert into activities (id, tenant_id, name, business_type, is_default) values ($1,$2,'Auto Service','auto_service',false)",
        [garageActivity, company.tenantId])
      await admin.query("insert into branches (id, tenant_id, activity_id, name, code) values ($1,$2,$3,'Garage','garage')",
        [garageBranch, company.tenantId, garageActivity])
      // The cancellable work order of the customer C, assigned to the user U.
      workOrderId = randomUUID()
      await admin.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids','*',true)", [company.tenantId])
      await admin.query(`insert into work_orders (id, tenant_id, order_no, customer_id, branch_id, status, assigned_to, created_by)
        values ($1,$2,'WO-LOCK-INVERSION',$3,$4,'confirmed',$5,$6)`,
      [workOrderId, company.tenantId, company.customer, garageBranch, company.staff, company.actor])
      await admin.query('COMMIT')
    } finally { await admin.query('ROLLBACK').finally(() => admin.release()) }
  })

  afterEach(async () => {
    const admin = await pool.connect()
    try {
      await admin.query('BEGIN')
      await deleteServiceAppointments(admin, company.tenantId)
      for (const table of ['idempotency_keys', 'activity_logs', 'work_order_assignment_history', 'work_orders',
        'payroll_runs', 'leave_movements', 'leave_events', 'leave_dates', 'leave_requests',
        'leave_allowances', 'leave_types', 'attendance_occurrences', 'attendance_shift_definitions', 'user_scopes',
        'employee_profiles', 'customers', 'items', 'item_units', 'units_of_measure', 'users', 'branches', 'activities']) {
        await admin.query('delete from ' + table + ' where tenant_id=$1', [company.tenantId])
      }
      await admin.query('delete from tenants where id=$1', [company.tenantId])
      await admin.query('COMMIT')
    } finally { await admin.query('ROLLBACK').finally(() => admin.release()) }
  })

  afterAll(async () => {
    try { await pool?.end() }
    finally {
      mockSharedPool = undefined
      if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
      else process.env.DATABASE_APP_ROLE = previousAppRole
      __resetAppRoleCheckForTests()
    }
  })

  const owner = () => ({ user: { id: company.actor, tenantId: company.tenantId, tenantSlug: company.tenantId, role: 'owner', name: 'Owner' } })
  const operator = () => ({ user: { id: company.otherStaff, tenantId: company.tenantId } })
  const intent = () => ({ branchId: company.east, staffUserId: company.staff, customerId: company.customer,
    serviceItemIds: [company.item], scheduledDate: day, scheduledTime: '09:00' })

  async function begin(client: PoolClient) {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    await client.query('SET LOCAL ROLE app_user')
    await client.query("select set_config('app.tenant_id',$1,true),set_config('app.branch_ids','*',true)", [company.tenantId])
    expect((await client.query('select current_user')).rows).toEqual([{ current_user: 'app_user' }])
    return drizzle(client) as unknown as TenantDb
  }

  async function draft(tx: TenantDb) {
    const input = intent()
    const response = await previewBooking(tx, operator(), COMPANY_SCOPE, input, authorize)
    expect(response.status).toBe(200)
    return { ...input, previewRevision: (await response.json()).previewRevision as string }
  }

  /** The backend of `waiter` is blocked by `blocker` on a lock. */
  async function blocked(observer: PoolClient, blocker: number, waiter: number) {
    const deadline = performance.now() + 4000
    while (performance.now() < deadline) {
      const { rows: [waiting] } = await observer.query(`select query, wait_event_type from pg_stat_activity
        where pid=$2 and $1::int=any(pg_blocking_pids(pid))`, [blocker, waiter])
      if (waiting?.wait_event_type === 'Lock') return
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    throw new Error('Expected the booking to wait for a row lock of the cancellation')
  }

  /** The locks a backend waits for, right now. */
  async function waitingLocks(observer: PoolClient, pid: number) {
    const { rows: [row] } = await observer.query('select count(*)::int as rows from pg_locks where pid=$1 and not granted', [pid])
    return row.rows as number
  }

  /**
   * The cancellation of the work order, on the connection of the client: the
   * pool mock hands this very connection to `withTenant` of the route. The
   * hook stops the request right AFTER the first statement that locked a
   * customer or a user row, so the transaction holds exactly the first row of
   * its own lock order and has not asked for the second one yet.
   */
  function cancelRoute(client: PoolClient, hold?: () => Promise<void>) {
    jest.mocked(authWithCompany).mockResolvedValue(owner() as unknown as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(company.actor)
    const proxy = Object.create(client) as PoolClient
    proxy.release = () => {}
    let held = false
    proxy.query = ((...args: unknown[]) => {
      const query = args[0]
      const text = typeof query === 'string' ? query : (query as { text?: string } | undefined)?.text
      const pending = Reflect.apply(client.query, client, args) as Promise<unknown>
      // The pause comes after the statement: the transaction holds that row.
      if (hold && !held && text && FIRST_ROW_LOCK.test(text)) {
        held = true
        return pending.then(async (value: unknown) => { await hold(); return value })
      }
      return pending
    }) as PoolClient['query']
    const request = new NextRequest('https://example.test/api/work-orders/' + workOrderId, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1' },
      body: JSON.stringify({
        status: 'cancelled', customerId: company.customer, assignedTo: company.staff,
        cancellationReason: 'The customer left',
      }),
    })
    return pinned.run(proxy, () => updateWorkOrder(request, { params: Promise.resolve({ id: workOrderId }) }))
  }

  it('work-order cancel and booking create share one lock order (no 40P01)', async () => {
    const clients: { a?: PoolClient; b?: PoolClient; observer?: PoolClient } = {}
    let release: (() => void) | undefined
    let canceller: ReturnType<typeof trackPostgresCompetitor> | undefined
    let booker: ReturnType<typeof trackPostgresCompetitor> | undefined
    let cancelSettled: Promise<Settled> | undefined
    let bookingSettled: Promise<Settled> | undefined
    try {
      const a = clients.a = await pool.connect()
      const b = clients.b = await pool.connect()
      const observer = clients.observer = await pool.connect()
      const pid = async (client: PoolClient) => (await client.query('select pg_backend_pid() as pid')).rows[0].pid as number
      const pidA = await pid(a)
      const pidB = await pid(b)
      // Each request is tracked, so a backend that is still running when the
      // suite gives up is cancelled instead of holding its locks for ever.
      canceller = trackPostgresCompetitor(observer, pidA)
      booker = trackPostgresCompetitor(observer, pidB)

      // The booking reads its preview before anything is locked.
      const right = await begin(b)
      const input = await draft(right)

      let ready!: () => void
      const reached = new Promise<void>(resolve => { ready = resolve })
      const gate = new Promise<void>(resolve => { release = resolve })

      // A: the cancellation holds the FIRST row of its own lock order, then stops.
      const first = canceller.track(cancelRoute(a, async () => { ready(); await gate }))
      cancelSettled = first.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
      await within(Promise.race([
        reached,
        cancelSettled.then(() => { throw new Error('The cancellation finished before it locked a customer or a user') }),
      ]), 'cancellation up to its first row lock')

      // B: the booking takes its own first lock and then waits for the row A
      // holds. The table of that row is whatever the two orders agree on: the
      // user with the shared order, the customer with the old one.
      const attempt = booker.track(create(right, operator(), COMPANY_SCOPE, randomUUID(), input))
      bookingSettled = attempt.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
      await blocked(observer, pidA, pidB)

      // No cycle yet: the cancellation waits for no lock while the booking waits.
      expect(await waitingLocks(observer, pidA)).toBe(0)

      // A asks for its second row. With one shared order both finish; with the
      // old order the two asks close a cycle and PostgreSQL aborts one of them.
      release?.()
      const cancel = await within(cancelSettled, 'the cancellation')
      const booking = await within(bookingSettled, 'the booking')

      const states = [
        ...(cancel.ok ? [] : sqlStatesOf(cancel.error)),
        ...(booking.ok ? [] : sqlStatesOf(booking.error)),
        ...jest.mocked(logError).mock.calls.flatMap(call => sqlStatesOf(call[1])),
      ]
      expect(states).not.toContain('40P01')
      expect(states).not.toContain('55P03')
      expect(cancel.ok).toBe(true)
      expect(booking.ok).toBe(true)
      if (!cancel.ok || !booking.ok) throw new Error('Both requests are answered')

      // The cancellation is answered, and the booking is created.
      expect(cancel.value.status).toBe(200)
      expect(booking.value.status).toBe(201)
      await b.query('COMMIT')
      const { id } = await booking.value.json()
      expect((await observer.query('select id, staff_user_id from service_appointments where tenant_id=$1', [company.tenantId])).rows)
        .toEqual([{ id, staff_user_id: company.staff }])
      expect((await observer.query('select status from work_orders where id=$1', [workOrderId])).rows)
        .toEqual([{ status: 'cancelled' }])
    } finally {
      release?.()
      // The cancellation may still be running when the suite gives up: its
      // backend is cancelled, and both requests are awaited before the
      // connections are rolled back.
      await canceller?.cancelAndWait().catch(() => undefined)
      await booker?.cancelAndWait().catch(() => undefined)
      await Promise.allSettled([cancelSettled, bookingSettled])
      await clients.a?.query('ROLLBACK').catch(() => undefined)
      await clients.b?.query('ROLLBACK').catch(() => undefined)
      clients.a?.release()
      clients.b?.release()
      clients.observer?.release()
    }
  }, 30000)
})
