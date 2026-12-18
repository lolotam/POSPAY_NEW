/** @jest-environment node */

/**
 * LOCK-WO-INVOICE-SHIFT: the invoice of a work order and a sale of the same
 * cashier in the same open shift meet on the shift and on the customer in the
 * opposite order.
 *
 *   WO invoice   POST /api/work-orders/[id]/invoice: it used to lock the work
 *                order first (src/app/api/work-orders/[id]/invoice/route.ts),
 *                then the customer (lockReferences), and only then the shift
 *                of the cashier (checkOpenShiftForCash).
 *
 *   Sale         POST /api/sales: it locks the shift of the cashier FOR UPDATE
 *                first (src/app/api/sales/route.ts:1103, findOpenShiftOfCashier)
 *                and the customer after it (src/app/api/sales/route.ts:2373).
 *
 * A payment takes the same two rows in the same order as the sale
 * (src/app/api/sales/[id]/payments/route.ts:560 findOpenShiftOfCashier, then
 * the customer of the invoice). The invoice therefore holds the customer and
 * waits for the shift while the other request holds the shift and waits for
 * the customer: PostgreSQL answers one of them with 40P01.
 *
 * The fix makes the invoice take the shift FOR UPDATE and the branch lock of
 * the open table bills BEFORE the work order, the order the sale and the
 * payment use.
 *
 * The suite is a real race on PostgreSQL (constitution III, rule K2): PGlite
 * hands the same session to every checkout, so the two transactions could never
 * interleave there. It reuses the harness of
 * src/app/api/__tests__/wo-cancel-two-customers.pg.test.ts. Without
 * SERVICE_APPOINTMENTS_TEST_DATABASE_URL the suite is skipped.
 *
 * The interleave:
 *
 *   1. the invoice runs on its own connection and is stopped by the pool hook
 *      right AFTER its first lock on the shift or on the customer returned;
 *   2. the sale runs on a second connection and is left to wait for the row
 *      the invoice holds (pg_stat_activity proves the wait);
 *   3. the invoice is released.
 *
 * The suite passes only when no error carries 40P01 or 55P03 and both requests
 * are answered with 200.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient } from 'pg'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as invoiceWorkOrder } from '@/app/api/work-orders/[id]/invoice/route'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import {
  connectionString,
  setupDatabase,
  trackPostgresCompetitor,
} from '@/lib/appointments/booking/test-support/postgres'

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

/** The first lock of the invoice on the shift of the cashier or on a customer. */
const FIRST_SHIFT_OR_CUSTOMER_LOCK = /from "(?:pos_opening_entries|customers)"[\s\S]*for (?:update|no key update|share|key share)/i

/**
 * The statements the sale may wait in, matched by the columns of the table they
 * lock: the search of the open shift of the cashier (`findOpenShiftOfCashier`,
 * id and branch) and the lock of the row of the customer (id and credit limit).
 * `pg_stat_activity` cuts the query text at `track_activity_query_size` (1024 by
 * default), so the FROM of a wide select may be lost; a generic `select "id"` is
 * never matched, because every id-only lock of the application answers it.
 */
const WAITING_ON_SHIFT_OR_CUSTOMER = /^select "id", "branch_id" from "pos_opening_entries"|^select "id", "credit_limit" from "customers"/i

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

run('the invoice of a work order and a sale of the same shift (PostgreSQL)', () => {
  let pool: Pool
  let tenantId: string
  let actor: string
  let branchId: string
  let warehouseId: string
  let itemId: string
  let customerId: string
  let orderId: string
  let previousAppRole: string | undefined

  beforeAll(async () => {
    previousAppRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    pool = new Pool({ connectionString, max: 6, statement_timeout: 15000, connectionTimeoutMillis: 5000 })
    mockSharedPool = pool
    const admin = await pool.connect()
    try { await setupDatabase(admin) } finally { admin.release() }
  }, 120000)

  beforeEach(async () => {
    jest.mocked(logError).mockClear()
    tenantId = randomUUID()
    actor = randomUUID()
    branchId = randomUUID()
    warehouseId = randomUUID()
    itemId = randomUUID()
    customerId = randomUUID()
    orderId = randomUUID()
    const activityId = randomUUID()
    const profileId = randomUUID()
    const shiftId = randomUUID()
    const admin = await pool.connect()
    try {
      await admin.query('BEGIN')
      await admin.query("insert into tenants (id, slug, name, email, business_type, timezone) values ($1,$2,$2,$3,'auto_service','UTC')",
        [tenantId, tenantId, tenantId + '@example.test'])
      await admin.query("update tenants set currency='KWD' where id=$1", [tenantId])
      await admin.query("insert into activities (id, tenant_id, name, business_type, is_default) values ($1,$2,'Auto Service','auto_service',true)",
        [activityId, tenantId])
      await admin.query("insert into branches (id, tenant_id, activity_id, name, code, is_default) values ($1,$2,$3,'Garage','garage',true)",
        [branchId, tenantId, activityId])
      await admin.query("insert into users (id, tenant_id, email, password_hash, full_name, role, access_mode) values ($1,$2,$3,'fixture','Owner','owner','company')",
        [actor, tenantId, actor + '@example.test'])
      await admin.query("insert into customers (id, tenant_id, name, balance) values ($1,$2,'Customer A','0.000')", [customerId, tenantId])
      await admin.query("insert into warehouses (id, tenant_id, branch_id, name, code, is_default) values ($1,$2,$3,'Main','main',true)",
        [warehouseId, tenantId, branchId])
      await admin.query("insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock) values ($1,$2,'Bolt Pack','BOLT-1','10.000','5.000',true)",
        [itemId, tenantId])
      await admin.query("insert into warehouse_stock (tenant_id, warehouse_id, item_id, current_stock) values ($1,$2,$3,'10.000')",
        [tenantId, warehouseId, itemId])
      await admin.query("insert into pos_profiles (id, tenant_id, name, branch_id, warehouse_id, is_default) values ($1,$2,'Register',$3,$4,true)",
        [profileId, tenantId, branchId, warehouseId])
      // The cashier is assigned to the register and the register takes cash,
      // so the resolver of the branch of the sale accepts this shift.
      await admin.query("insert into pos_profile_users (tenant_id, pos_profile_id, user_id, is_default) values ($1,$2,$3,true)",
        [tenantId, profileId, actor])
      await admin.query("insert into pos_profile_payment_methods (tenant_id, pos_profile_id, payment_method, is_default) values ($1,$2,'cash',true)",
        [tenantId, profileId])
      // The open shift of the cashier in the branch of the operation: both
      // requests take it, the sale FOR UPDATE and the invoice through the
      // rule of the cash.
      await admin.query(`insert into pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status)
        values ($1,$2,'SHIFT-1',$3,$4,$5,$6,'open')`,
      [shiftId, tenantId, profileId, actor, warehouseId, branchId])
      await admin.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids','*',true)", [tenantId])
      await admin.query(`insert into work_orders (id, tenant_id, order_no, customer_id, branch_id, warehouse_id, status, subtotal, total, created_by)
        values ($1,$2,'WO-INVOICE-SHIFT',$3,$4,$5,'confirmed','10.000','10.000',$6)`,
      [orderId, tenantId, customerId, branchId, warehouseId, actor])
      await admin.query(`insert into work_order_parts (tenant_id, work_order_id, item_id, quantity, unit_price, total)
        values ($1,$2,$3,'1.000','10.000','10.000')`,
      [tenantId, orderId, itemId])
      await admin.query('COMMIT')
    } finally { await admin.query('ROLLBACK').finally(() => admin.release()) }
  }, 30000)

  afterEach(async () => {
    // Every case seeds a fresh random tenant, and nothing is swallowed here: a
    // delete that fails inside the transaction aborts it (25P02), so a caught
    // error would roll the whole cleanup back and leave the rows of the case
    // behind without a word. The rows of the register (its users and its
    // payment methods) and the rows of the ledger come before the tables they
    // name.
    const admin = await pool.connect()
    try {
      await admin.query('BEGIN')
      await admin.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids','*',true)", [tenantId])
      for (const table of ['activity_logs', 'refunds', 'payments', 'sale_items', 'sales', 'customer_credit_transactions',
        'gl_entries', 'chart_of_accounts', 'fiscal_years', 'stock_movements', 'work_order_parts', 'work_orders',
        'pos_opening_entries', 'pos_profile_users', 'pos_profile_payment_methods', 'pos_profiles', 'warehouse_stock',
        'items', 'warehouses', 'customers', 'users', 'branches', 'activities', 'document_counters']) {
        await admin.query('delete from ' + table + ' where tenant_id=$1', [tenantId])
      }
      await admin.query('delete from tenants where id=$1', [tenantId])
      await admin.query('COMMIT')
    } finally { await admin.query('ROLLBACK').finally(() => admin.release()) }
  }, 30000)

  afterAll(async () => {
    try { await pool?.end() }
    finally {
      mockSharedPool = undefined
      if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
      else process.env.DATABASE_APP_ROLE = previousAppRole
      __resetAppRoleCheckForTests()
    }
  }, 30000)

  const owner = () => ({ user: { id: actor, tenantId, tenantSlug: tenantId, role: 'owner', name: 'Owner', businessType: 'retail' } })

  /** The backend of `waiter` is blocked by `blocker` on a lock; the statement it waits in. */
  async function blocked(observer: PoolClient, blocker: number, waiter: number): Promise<string> {
    const deadline = performance.now() + 8000
    while (performance.now() < deadline) {
      const { rows: [waiting] } = await observer.query(`select query, wait_event_type from pg_stat_activity
        where pid=$2 and $1::int=any(pg_blocking_pids(pid))`, [blocker, waiter])
      if (waiting?.wait_event_type === 'Lock') return waiting.query as string
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    throw new Error('Expected the sale to wait for a row lock of the invoice')
  }

  /** The locks a backend waits for, right now. */
  async function waitingLocks(observer: PoolClient, pid: number) {
    const { rows: [row] } = await observer.query('select count(*)::int as rows from pg_locks where pid=$1 and not granted', [pid])
    return row.rows as number
  }

  /** One request of the race, the statement it paused on, and its state. */
  type Tracked = {
    response: Promise<Response>
    pausedOn: () => string | undefined
    pausedValues: () => unknown[]
    inFlight: () => number
    overlaps: () => number
    clientErrors: () => unknown[]
    detach: () => void
  }

  /**
   * The connection the pool mock hands to `withTenant` of a route, with the
   * pause hook and a counter of the queries in flight. The counter keeps the
   * cleanup honest: a connection that still has a query in flight is never
   * given a second statement and is never handed back to the pool.
   */
  function trackedClient(client: PoolClient, hold?: () => Promise<void>, pattern: RegExp = FIRST_SHIFT_OR_CUSTOMER_LOCK) {
    const proxy = Object.create(client) as PoolClient
    proxy.release = () => {}
    let held = false
    let pausedOn: string | undefined
    let pausedValues: unknown[] = []
    let inFlight = 0
    let overlaps = 0
    const clientErrors: unknown[] = []
    const onError = (error: Error) => { clientErrors.push(error) }
    client.on('error', onError)
    proxy.query = ((...args: unknown[]) => {
      const query = args[0]
      const text = typeof query === 'string' ? query : (query as { text?: string } | undefined)?.text
      const values = Array.isArray(args[1])
        ? args[1] as unknown[]
        : (query as { values?: unknown[] } | undefined)?.values ?? []
      if (inFlight > 0) overlaps += 1
      inFlight += 1
      const pending = (Reflect.apply(client.query, client, args) as Promise<unknown>)
        .finally(() => { inFlight -= 1 })
      // The pause comes after the statement: the transaction holds that row.
      if (hold && !held && text && pattern.test(text)) {
        held = true
        pausedOn = text
        pausedValues = values
        return pending.then(async (value: unknown) => { await hold(); return value })
      }
      return pending
    }) as PoolClient['query']
    return {
      proxy,
      pausedOn: () => pausedOn,
      pausedValues: () => pausedValues,
      inFlight: () => inFlight,
      overlaps: () => overlaps,
      clientErrors: () => clientErrors,
      detach: () => { client.off('error', onError) },
    }
  }

  /**
   * The invoice of the work order, on the connection of the client. The hook
   * stops the request right AFTER its first lock on the shift or on a
   * customer: the customer on the old order, the shift on the fixed one.
   */
  function invoiceRoute(client: PoolClient, hold?: () => Promise<void>): Tracked {
    jest.mocked(authWithCompany).mockResolvedValue(owner() as unknown as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(actor)
    const tracked = trackedClient(client, hold, FIRST_SHIFT_OR_CUSTOMER_LOCK)
    const request = new NextRequest('https://example.test/api/work-orders/' + orderId + '/invoice', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1' },
      // The invoice is NOT paid in full, so it changes the debt of the customer
      // and locks the customer FOR UPDATE; it takes cash, so the rule of the
      // shift locks the shift of the cashier.
      body: JSON.stringify({ paymentMethod: 'cash', paidAmount: 5 }),
    })
    return {
      response: pinned.run(tracked.proxy, () => invoiceWorkOrder(request, { params: Promise.resolve({ id: orderId }) })),
      pausedOn: tracked.pausedOn,
      pausedValues: tracked.pausedValues,
      inFlight: tracked.inFlight,
      overlaps: tracked.overlaps,
      clientErrors: tracked.clientErrors,
      detach: tracked.detach,
    }
  }

  /** The sale of the same cashier in the same shift, on the connection of the client. */
  function saleRoute(client: PoolClient): Tracked {
    jest.mocked(authWithCompany).mockResolvedValue(owner() as unknown as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(actor)
    const tracked = trackedClient(client)
    const request = new NextRequest('https://example.test/api/sales', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1' },
      body: JSON.stringify({
        customerId,
        warehouseId,
        cartItems: [{ itemId, name: 'Bolt Pack', quantity: 1, unitPrice: 10 }],
        subtotal: 10,
        discount: 0,
        tax: 0,
        total: 10,
        paymentMethod: 'cash',
        amountPaid: 10,
      }),
    })
    return {
      response: pinned.run(tracked.proxy, () => createSale(request)),
      pausedOn: tracked.pausedOn,
      pausedValues: tracked.pausedValues,
      inFlight: tracked.inFlight,
      overlaps: tracked.overlaps,
      clientErrors: tracked.clientErrors,
      detach: tracked.detach,
    }
  }

  /**
   * The end of a case, in ONE order: the gate is opened, every backend is
   * cancelled, every request is awaited, and only then is a connection rolled
   * back. A connection that still has a query in flight is destroyed instead of
   * being handed back to the pool.
   */
  async function finish(input: {
    release?: () => void
    trackers: Array<ReturnType<typeof trackPostgresCompetitor> | undefined>
    requests: Array<Promise<unknown> | undefined>
    connections: Array<{ client?: PoolClient; inFlight: () => number; detach?: () => void }>
    observer?: PoolClient
  }): Promise<void> {
    input.release?.()
    for (const tracker of input.trackers) {
      if (!tracker) continue
      await within(tracker.cancelAndWait(), 'cancellation of a backend', 15_000).catch(() => undefined)
    }
    await within(Promise.allSettled(input.requests), 'the requests of the case', 15_000).catch(() => undefined)
    for (const { client, inFlight, detach } of input.connections) {
      if (!client) continue
      detach?.()
      if (inFlight() > 0) {
        client.release(true)
        continue
      }
      await client.query('ROLLBACK').catch(() => undefined)
      client.release()
    }
    input.observer?.release()
  }

  it('the invoice of a work order and a sale of the same shift do not wait on each other (no 40P01)', async () => {
    const clients: { a?: PoolClient; b?: PoolClient; observer?: PoolClient } = {}
    let release: (() => void) | undefined
    let first: ReturnType<typeof trackPostgresCompetitor> | undefined
    let second: ReturnType<typeof trackPostgresCompetitor> | undefined
    let firstSettled: Promise<Settled> | undefined
    let secondSettled: Promise<Settled> | undefined
    let runInvoice: Tracked | undefined
    let runSale: Tracked | undefined
    try {
      const a = clients.a = await pool.connect()
      const b = clients.b = await pool.connect()
      const observer = clients.observer = await pool.connect()
      const pid = async (client: PoolClient) => (await client.query('select pg_backend_pid() as pid')).rows[0].pid as number
      const pidInvoice = await pid(a)
      const pidSale = await pid(b)
      first = trackPostgresCompetitor(observer, pidInvoice)
      second = trackPostgresCompetitor(observer, pidSale)

      let ready!: () => void
      const reached = new Promise<void>(resolve => { ready = resolve })
      const gate = new Promise<void>(resolve => { release = resolve })

      runInvoice = invoiceRoute(a, async () => { ready(); await gate })
      const attemptInvoice = first.track(runInvoice.response)
      firstSettled = attemptInvoice.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
      await within(Promise.race([
        reached,
        firstSettled.then(() => { throw new Error('The invoice finished before it locked the shift or a customer') }),
      ]), 'the invoice up to its first lock on the shift or a customer')

      expect(runInvoice.pausedOn()).toMatch(FIRST_SHIFT_OR_CUSTOMER_LOCK)

      // The sale takes the shift of the cashier and then the customer: on the
      // old order it waits for the customer the invoice holds, on the fixed
      // order it waits for the shift the invoice holds.
      runSale = saleRoute(b)
      const attemptSale = second.track(runSale.response)
      secondSettled = attemptSale.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
      const waitingIn = await blocked(observer, pidInvoice, pidSale)
      expect(waitingIn).toMatch(WAITING_ON_SHIFT_OR_CUSTOMER)
      expect(await waitingLocks(observer, pidInvoice)).toBe(0)

      release?.()
      const invoiced = await within(firstSettled, 'the invoice of the work order')
      const sold = await within(secondSettled, 'the sale')

      const states = [
        ...(invoiced.ok ? [] : sqlStatesOf(invoiced.error)),
        ...(sold.ok ? [] : sqlStatesOf(sold.error)),
        ...jest.mocked(logError).mock.calls.flatMap(call => sqlStatesOf(call[1])),
      ]
      expect(states).not.toContain('40P01')
      expect(states).not.toContain('55P03')
      expect(invoiced.ok).toBe(true)
      expect(sold.ok).toBe(true)
      if (!invoiced.ok || !sold.ok) throw new Error('Both requests are answered')

      expect(invoiced.value.status).toBe(200)
      expect(sold.value.status).toBe(200)

      expect(runInvoice?.overlaps()).toBe(0)
      expect(runSale?.overlaps()).toBe(0)
      expect(runInvoice?.clientErrors()).toEqual([])
      expect(runSale?.clientErrors()).toEqual([])
    } finally {
      await finish({
        release,
        trackers: [first, second],
        requests: [firstSettled, secondSettled],
        connections: [
          { client: clients.a, inFlight: () => runInvoice?.inFlight() ?? 0, detach: () => runInvoice?.detach() },
          { client: clients.b, inFlight: () => runSale?.inFlight() ?? 0, detach: () => runSale?.detach() },
        ],
        observer: clients.observer,
      })
    }
  }, 90000)
})
