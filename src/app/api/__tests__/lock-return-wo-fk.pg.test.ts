/** @jest-environment node */

/**
 * LOCK-RETURN-WO-FK: the return of an invoice of a work order and the
 * cancellation of that work order used to meet on two rows in the opposite
 * order.
 *
 *   Return   POST /api/sales with `returnAgainst` and the `workOrderId` of the
 *            invoice: it used to lock the ORIGINAL invoice FOR UPDATE and to
 *            insert the return row afterwards. That row carries the same
 *            `workOrderId` (src/app/api/sales/route.ts:3498) and therefore takes
 *            a FOR KEY SHARE on the work order through the foreign key
 *            `sales_work_order_id_work_orders_id_fk`
 *            (drizzle/0000_naive_warpath.sql:738, src/lib/db/schema.ts:2585).
 *            It now locks that work order itself, FOR KEY SHARE, BEFORE the
 *            invoice (src/app/api/sales/route.ts:2554, then :2566).
 *
 *   Cancel   PUT /api/work-orders/[id] with status 'cancelled': it locks the
 *            work order FOR UPDATE (src/app/api/work-orders/[id]/route.ts:499)
 *            and only then the invoice, through the reference of the stored
 *            link (src/lib/validation/tenant-references.ts:567).
 *
 * The two requests used to ask for the same two rows in the opposite order:
 * the return held the invoice and waited for the work order (KEY SHARE against
 * the FOR UPDATE of the cancellation), the cancellation held the work order
 * and waited for the invoice. PostgreSQL answered one of them with 40P01.
 *
 * The suite is a real race on PostgreSQL (constitution III, rule K2): PGlite
 * hands the same session to every checkout, so the two transactions could never
 * interleave there. It reuses the harness of
 * src/app/api/__tests__/wo-cancel-two-customers.pg.test.ts. Without
 * SERVICE_APPOINTMENTS_TEST_DATABASE_URL the suite is skipped.
 *
 * The interleave:
 *
 *   1. the return runs on its own connection and is stopped by the pool hook
 *      right AFTER the statement that locked the original invoice returned;
 *   2. the cancellation runs on a second connection and is left to wait for
 *      the row the return holds: pg_stat_activity proves it waits inside the
 *      statement that locks it (the query text is cut at 1024 characters, so
 *      the first columns of the table are matched as well);
 *   3. the return is released and inserts its row, whose foreign key asks for
 *      the work order the return already holds.
 *
 * The suite passes only when no error carries 40P01 or 55P03 and both requests
 * are answered.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient } from 'pg'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { POST as createSale } from '@/app/api/sales/route'
import { PUT as updateWorkOrder } from '@/app/api/work-orders/[id]/route'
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

/** Any statement that locks a row of the sales table. */
const SALE_ROW_LOCK = /from "sales"[\s\S]*for (?:update|no key update|share)/i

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

run('a return against the invoice of a work order and its cancellation (PostgreSQL)', () => {
  let pool: Pool
  let tenantId: string
  let actor: string
  let branchId: string
  let warehouseId: string
  let itemId: string
  let customerId: string
  let orderId: string
  let saleId: string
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
    saleId = randomUUID()
    const activityId = randomUUID()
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
      await admin.query("insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock) values ($1,$2,'Bolt Pack','BOLT-1','0.330','0.100',false)",
        [itemId, tenantId])
      await admin.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids','*',true)", [tenantId])
      await admin.query(`insert into work_orders (id, tenant_id, order_no, customer_id, branch_id, warehouse_id, status, created_by)
        values ($1,$2,'WO-RETURN-FK',$3,$4,$5,'invoiced',$6)`,
      [orderId, tenantId, customerId, branchId, warehouseId, actor])
      await admin.query(`insert into sales (id, tenant_id, invoice_no, work_order_id, customer_id, branch_id, warehouse_id, status, is_return,
        subtotal, discount_amount, tax_amount, total, paid_amount, payment_method, created_by)
        values ($1,$2,'INV-RETURN-FK',$3,$4,$5,$6,'completed',false,'0.330','0.000','0.000','0.330','0.330','cash',$7)`,
      [saleId, tenantId, orderId, customerId, branchId, warehouseId, actor])
      await admin.query(`insert into sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, discount, tax_amount, tax_rate, total)
        values ($1,$2,$3,'Bolt Pack','1.000','0.330','0.000','0.000','0','0.330')`,
      [tenantId, saleId, itemId])
      await admin.query('update work_orders set sale_id=$2 where id=$1', [orderId, saleId])
      await admin.query('COMMIT')
    } finally { await admin.query('ROLLBACK').finally(() => admin.release()) }
  }, 30000)

  afterEach(async () => {
    // Every case seeds a fresh random tenant, and nothing is swallowed here: a
    // delete that fails inside the transaction aborts it (25P02), so a caught
    // error would roll the whole cleanup back and leave the rows of the case
    // behind without a word.
    const admin = await pool.connect()
    try {
      await admin.query('BEGIN')
      await admin.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids','*',true)", [tenantId])
      for (const table of ['activity_logs', 'refunds', 'payments', 'sale_items', 'sales', 'customer_credit_transactions',
        'stock_movements', 'work_order_parts', 'work_orders', 'items', 'warehouses', 'customers', 'users', 'branches',
        'activities', 'document_counters']) {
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
    throw new Error('Expected the cancellation to wait for a row lock of the return')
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
  function trackedClient(client: PoolClient, hold?: () => Promise<void>, pattern: RegExp = SALE_ROW_LOCK) {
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
   * The return of the invoice of the work order, on the connection of the
   * client. The hook stops the request right AFTER the first statement that
   * locks a row of the sales table, which is the lock of the original invoice.
   */
  function returnRoute(client: PoolClient, hold?: () => Promise<void>): Tracked {
    jest.mocked(authWithCompany).mockResolvedValue(owner() as unknown as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(actor)
    const tracked = trackedClient(client, hold, SALE_ROW_LOCK)
    const request = new NextRequest('https://example.test/api/sales', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({
        customerId,
        warehouseId,
        cartItems: [{ itemId, name: 'Bolt Pack', quantity: -1, unitPrice: 0.33 }],
        subtotal: 0.33,
        discount: 0,
        tax: 0,
        total: 0.33,
        isReturn: true,
        returnAgainst: saleId,
        refundAmount: 0.33,
        refundMethod: 'credit',
        // The return row carries the work order of the invoice, so the insert
        // takes a FOR KEY SHARE on the work order through the foreign key.
        workOrderId: orderId,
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

  /** The cancellation of the work order, on the connection of the client. */
  function cancelRoute(client: PoolClient): Tracked {
    jest.mocked(authWithCompany).mockResolvedValue(owner() as unknown as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(actor)
    const tracked = trackedClient(client)
    const request = new NextRequest('https://example.test/api/work-orders/' + orderId, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1' },
      body: JSON.stringify({ status: 'cancelled', cancellationReason: 'The customer left' }),
    })
    return {
      response: pinned.run(tracked.proxy, () => updateWorkOrder(request, { params: Promise.resolve({ id: orderId }) })),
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

  it('a return and the cancellation of its work order do not wait on each other (no 40P01)', async () => {
    const clients: { a?: PoolClient; b?: PoolClient; observer?: PoolClient } = {}
    let release: (() => void) | undefined
    let first: ReturnType<typeof trackPostgresCompetitor> | undefined
    let second: ReturnType<typeof trackPostgresCompetitor> | undefined
    let firstSettled: Promise<Settled> | undefined
    let secondSettled: Promise<Settled> | undefined
    let runReturn: Tracked | undefined
    let runCancel: Tracked | undefined
    try {
      const a = clients.a = await pool.connect()
      const b = clients.b = await pool.connect()
      const observer = clients.observer = await pool.connect()
      const pid = async (client: PoolClient) => (await client.query('select pg_backend_pid() as pid')).rows[0].pid as number
      const pidReturn = await pid(a)
      const pidCancel = await pid(b)
      first = trackPostgresCompetitor(observer, pidReturn)
      second = trackPostgresCompetitor(observer, pidCancel)

      let ready!: () => void
      const reached = new Promise<void>(resolve => { ready = resolve })
      const gate = new Promise<void>(resolve => { release = resolve })

      // The return holds the original invoice and has not inserted its row yet.
      runReturn = returnRoute(a, async () => { ready(); await gate })
      const attemptReturn = first.track(runReturn.response)
      firstSettled = attemptReturn.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
      await within(Promise.race([
        reached,
        firstSettled.then(() => { throw new Error('The return finished before it locked the original invoice') }),
      ]), 'the return up to its lock of the original invoice')

      // The pause fell on the lock of the ORIGINAL invoice: the statement
      // names the invoice the return answers.
      expect(runReturn.pausedOn()).toMatch(SALE_ROW_LOCK)
      expect(runReturn.pausedValues()).toEqual(expect.arrayContaining([saleId]))

      // The cancellation locks the work order (which the return has not asked
      // for yet) and then waits for the invoice the return holds.
      runCancel = cancelRoute(b)
      const attemptCancel = second.track(runCancel.response)
      secondSettled = attemptCancel.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
      const waitingIn = await blocked(observer, pidReturn, pidCancel)
      // pg_stat_activity cuts the query text at track_activity_query_size
      // (1024 by default), so the wide sales select loses its FROM; its first
      // column is matched instead.
      // With the fix the return already holds the work order (FOR KEY SHARE), so
      // the cancellation waits on its work_orders lock; on the old order it held
      // the work order and waited on the sale.
      expect(waitingIn).toMatch(/from "sales"|^select "restaurant_bill_part_id"|from "work_orders"|^select "id", "tenant_id", "order_no"/i)
      expect(await waitingLocks(observer, pidReturn)).toBe(0)

      // The return inserts its row, which takes a KEY SHARE on the work order
      // the cancellation holds, while the cancellation waits for the invoice.
      release?.()
      const returned = await within(firstSettled, 'the return')
      const cancelled = await within(secondSettled, 'the cancellation')

      const states = [
        ...(returned.ok ? [] : sqlStatesOf(returned.error)),
        ...(cancelled.ok ? [] : sqlStatesOf(cancelled.error)),
        ...jest.mocked(logError).mock.calls.flatMap(call => sqlStatesOf(call[1])),
      ]
      expect(states).not.toContain('40P01')
      expect(states).not.toContain('55P03')
      expect(returned.ok).toBe(true)
      expect(cancelled.ok).toBe(true)
      if (!returned.ok || !cancelled.ok) throw new Error('Both requests are answered')

      expect(returned.value.status).toBe(200)
      // The cancellation that waited for the invoice is answered as well: it
      // either voids it (when it read no return) or refuses it because the
      // return it waited for is now posted against that invoice.
      expect([200, 409]).toContain(cancelled.value.status)

      expect(runReturn?.overlaps()).toBe(0)
      expect(runCancel?.overlaps()).toBe(0)
      expect(runReturn?.clientErrors()).toEqual([])
      expect(runCancel?.clientErrors()).toEqual([])
    } finally {
      await finish({
        release,
        trackers: [first, second],
        requests: [firstSettled, secondSettled],
        connections: [
          { client: clients.a, inFlight: () => runReturn?.inFlight() ?? 0, detach: () => runReturn?.detach() },
          { client: clients.b, inFlight: () => runCancel?.inFlight() ?? 0, detach: () => runCancel?.detach() },
        ],
        observer: clients.observer,
      })
    }
  }, 90000)
})
