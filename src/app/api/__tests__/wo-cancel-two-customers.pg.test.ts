/** @jest-environment node */

/**
 * WO-CANCEL-TWO-CUSTOMERS: two cancellations of two invoiced work orders of
 * the same company, whose requests name the CROSSED customers.
 *
 *   A  PUT /api/work-orders/[id] of work order 1, body customerId = customer A,
 *      while the invoice of work order 1 belongs to customer B.
 *   B  PUT /api/work-orders/[id] of work order 2, body customerId = customer B,
 *      while the invoice of work order 2 belongs to customer A.
 *
 * The two customer locks of ONE cancellation:
 *
 *   src/app/api/work-orders/[id]/route.ts:401-406  supplied customer, lock 'update'
 *   src/app/api/work-orders/[id]/route.ts:431      assertReferencesAvailable(supplied)
 *   src/lib/validation/tenant-references.ts:519-527
 *       select <all columns> from "customers" where tenant_id = $1 and id in ($2)
 *       order by "customers"."id" for update        <- the customer of the BODY
 *
 *   src/app/api/work-orders/[id]/route.ts:539      prepareSaleVoid(...)
 *   src/lib/accounting/void-sale-credit.ts:33-36
 *       select "balance", "loyalty_points" from "customers" where id = $1 ... for update
 *                                                   <- the customer of the INVOICE
 *
 * The route never compares the customer of the body with the customer of the
 * invoice (updateWorkOrderSchema accepts any optional uuid, and the update
 * writes it on the work order), so the two customers can be different rows.
 *
 * The OLD order took the customer of the body first and the customer of the
 * invoice second, so A took (A, B) and B took (B, A): the two asks closed a
 * cycle and PostgreSQL answered one of the two transactions with 40P01.
 *
 * The FIX reads the customer of the invoice without a lock, before the first
 * lock on a customers row, and names it as a second
 * `{ kind: 'customer', lock: 'update' }` reference of the SAME
 * assertReferencesAvailable call: the two customers are locked by ONE
 * statement, ordered by id, so A and B take the same two rows in the same
 * order. The statement of prepareSaleVoid is then a re-lock of a row the
 * transaction already holds.
 *
 * The suite is a real race on PostgreSQL (constitution III, rule K2): PGlite
 * hands the same session to every checkout, so the two transactions could
 * never interleave there. It reuses the harness of
 * src/lib/appointments/booking/__tests__/workorder-lock-inversion.pg.test.ts:
 * the connection string, the migration replay and the competitor tracker of
 * the booking test support, the pinned-client pool mock and the route-driving
 * style. Without SERVICE_APPOINTMENTS_TEST_DATABASE_URL the suite is skipped.
 *
 * The interleave:
 *
 *   1. A runs on its own connection and is stopped by the pool hook right
 *      AFTER its FIRST statement that locked a customers row returned, so it
 *      holds the customer of its body and has not asked for the customer of
 *      its invoice yet;
 *   2. B runs on a second connection and is left to wait for the row A holds:
 *      pg_stat_activity proves that B waits inside the batch of the validator,
 *      which is the statement that names both customers (on the old code B
 *      waited inside the statement of prepareSaleVoid instead);
 *   3. A is released and asks for the customer of its invoice.
 *
 * The suite passes only when no error carries 40P01 or 55P03 and both
 * cancellations are answered with 200. On the old code it fails twice over:
 * the paused batch of A names one customer only, and B waits inside the
 * statement of prepareSaleVoid.
 *
 * The second case is the other half of the same order (review round 1, P1):
 * the cancellation of a work order against the void of its own invoice
 * (PUT /api/sales/[id], which locks the invoice and then its customer). The
 * cancellation stops after its first lock on the invoice or on a customer, the
 * void waits for that row, and both are answered. When the cancellation locked
 * the customers before the invoice, the void held the invoice and waited for
 * the customer while the cancellation held the customer and waited for the
 * invoice: PostgreSQL answered one of the two with 40P01.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient } from 'pg'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { PUT as updateWorkOrder } from '@/app/api/work-orders/[id]/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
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

/** Any statement that locks a row of the customers table. */
const CUSTOMER_ROW_LOCK = /from "customers"[\s\S]*for (?:update|no key update|share)/i

/**
 * The statement of prepareSaleVoid (src/lib/accounting/void-sale-credit.ts:33-36):
 * it reads two columns only, so it cannot be confused with the lock of the
 * validator, which reads every column of the row.
 */
const INVOICE_CUSTOMER_LOCK = /"balance"[\s\S]{0,40}"loyalty_points"[\s\S]{0,40}from "customers"[\s\S]*for update/i

/**
 * The FIRST statement of the cancellation that locks a row of the invoice or
 * of a customer. With the order every writer of an invoice uses (the sale
 * first, then the customers) this is the row of the invoice.
 */
const FIRST_SALE_OR_CUSTOMER_LOCK = /from "(?:sales|customers)"[\s\S]*for (?:update|no key update|share)/i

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

run('two work-order cancels with crossed invoice customers (PostgreSQL)', () => {
  let pool: Pool
  let tenantId: string
  let actor: string
  let branchId: string
  let customerA: string
  let customerB: string
  let orderOne: string
  let orderTwo: string
  let saleOne: string
  let saleTwo: string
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
    customerA = randomUUID()
    customerB = randomUUID()
    orderOne = randomUUID()
    orderTwo = randomUUID()
    saleOne = randomUUID()
    saleTwo = randomUUID()
    const activityId = randomUUID()
    const admin = await pool.connect()
    try {
      await admin.query('BEGIN')
      await admin.query("insert into tenants (id, slug, name, email, business_type, timezone) values ($1,$2,$2,$3,'auto_service','UTC')",
        [tenantId, tenantId, tenantId + '@example.test'])
      await admin.query("update tenants set currency='KWD' where id=$1", [tenantId])
      await admin.query("insert into activities (id, tenant_id, name, business_type, is_default) values ($1,$2,'Auto Service','auto_service',true)",
        [activityId, tenantId])
      await admin.query("insert into branches (id, tenant_id, activity_id, name, code) values ($1,$2,$3,'Garage','garage')",
        [branchId, tenantId, activityId])
      await admin.query("insert into users (id, tenant_id, email, password_hash, full_name, role, access_mode) values ($1,$2,$3,'fixture','Owner','owner','company')",
        [actor, tenantId, actor + '@example.test'])
      await admin.query("insert into customers (id, tenant_id, name) values ($1,$2,'Customer A'),($3,$2,'Customer B')",
        [customerA, tenantId, customerB])
      await admin.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids','*',true)", [tenantId])
      // Two INVOICED work orders: the first belongs to customer A, the second
      // to customer B. Both requests send the customer of their own work order.
      await admin.query(`insert into work_orders (id, tenant_id, order_no, customer_id, branch_id, status, created_by)
        values ($1,$2,'WO-CANCEL-ONE',$3,$4,'invoiced',$5),($6,$2,'WO-CANCEL-TWO',$7,$4,'invoiced',$5)`,
      [orderOne, tenantId, customerA, branchId, actor, orderTwo, customerB])
      // The invoices are crossed: the invoice of the first work order belongs
      // to customer B, the invoice of the second one to customer A.
      await admin.query(`insert into sales (id, tenant_id, invoice_no, work_order_id, customer_id, branch_id, status, created_by)
        values ($1,$2,'INV-CANCEL-ONE',$3,$4,$5,'completed',$6),($7,$2,'INV-CANCEL-TWO',$8,$9,$5,'completed',$6)`,
      [saleOne, tenantId, orderOne, customerB, branchId, actor, saleTwo, orderTwo, customerA])
      await admin.query('update work_orders set sale_id=$2 where id=$1', [orderOne, saleOne])
      await admin.query('update work_orders set sale_id=$2 where id=$1', [orderTwo, saleTwo])
      await admin.query('COMMIT')
    } finally { await admin.query('ROLLBACK').finally(() => admin.release()) }
  }, 30000)

  afterEach(async () => {
    const admin = await pool.connect()
    try {
      await admin.query('BEGIN')
      await admin.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids','*',true)", [tenantId])
      for (const table of ['activity_logs', 'customer_credit_transactions', 'payments', 'sales',
        'work_order_assignment_history', 'work_orders', 'stock_movements', 'customers', 'users', 'branches', 'activities']) {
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

  const owner = () => ({ user: { id: actor, tenantId, tenantSlug: tenantId, role: 'owner', name: 'Owner' } })

  /** The backend of `waiter` is blocked by `blocker` on a lock; the statement it waits in. */
  async function blocked(observer: PoolClient, blocker: number, waiter: number): Promise<string> {
    const deadline = performance.now() + 8000
    while (performance.now() < deadline) {
      const { rows: [waiting] } = await observer.query(`select query, wait_event_type from pg_stat_activity
        where pid=$2 and $1::int=any(pg_blocking_pids(pid))`, [blocker, waiter])
      if (waiting?.wait_event_type === 'Lock') return waiting.query as string
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    throw new Error('Expected the second request to wait for a row lock of the first one')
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
    /** The queries that are in flight on the connection right now. */
    inFlight: () => number
    /** How many statements were issued while another one was still in flight. */
    overlaps: () => number
    /** The errors the driver raised on the connection itself. */
    clientErrors: () => unknown[]
    /** Removes the listener of the driver errors from the connection. */
    detach: () => void
  }

  /**
   * The connection the pool mock hands to `withTenant` of a route, with the
   * pause hook and a counter of the queries in flight.
   *
   * The counter is what keeps the cleanup honest: a connection that still has
   * a query in flight is never given a second statement and is never handed
   * back to the pool, because the next case would then run two queries on one
   * client and the driver would answer "unexpected commandComplete".
   */
  function trackedClient(client: PoolClient, hold?: () => Promise<void>, pattern: RegExp = CUSTOMER_ROW_LOCK) {
    const proxy = Object.create(client) as PoolClient
    proxy.release = () => {}
    let held = false
    let pausedOn: string | undefined
    let pausedValues: unknown[] = []
    let inFlight = 0
    let overlaps = 0
    const clientErrors: unknown[] = []
    // An error the driver raises on the connection itself (a response that
    // arrives when no statement is active, which is what two statements on one
    // client look like) is an unhandled 'error' event that kills the process.
    // It is kept here and asserted on, so the case fails by name instead.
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
   * The cancellation of one work order, on the connection of the client: the
   * pool mock hands this very connection to `withTenant` of the route. The
   * hook stops the request right AFTER the first statement that matches
   * `pattern`, so the transaction holds the rows of that statement and has
   * not asked for the next one yet.
   */
  function cancelRoute(
    client: PoolClient,
    orderId: string,
    bodyCustomerId: string,
    hold?: () => Promise<void>,
    pattern: RegExp = CUSTOMER_ROW_LOCK,
  ): Tracked {
    jest.mocked(authWithCompany).mockResolvedValue(owner() as unknown as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(actor)
    const tracked = trackedClient(client, hold, pattern)
    const request = new NextRequest('https://example.test/api/work-orders/' + orderId, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1' },
      body: JSON.stringify({
        status: 'cancelled', customerId: bodyCustomerId,
        cancellationReason: 'The customer left',
      }),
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
   * The void of the invoice (PUT /api/sales/[id]), on the connection of the
   * client. It locks the row of the invoice first and the row of its customer
   * after it, like every writer of an invoice.
   */
  function voidRoute(client: PoolClient, saleId: string): Tracked {
    jest.mocked(authWithCompany).mockResolvedValue(owner() as unknown as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(actor)
    const tracked = trackedClient(client)
    const request = new NextRequest('https://example.test/api/sales/' + saleId, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1' },
      body: JSON.stringify({ voidReason: 'The invoice was issued by mistake' }),
    })
    return {
      response: pinned.run(tracked.proxy, () => voidSale(request, { params: Promise.resolve({ id: saleId }) })),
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
   * back. A connection that still has a query in flight is destroyed instead
   * of being handed back to the pool.
   */
  async function finish(input: {
    release?: () => void
    trackers: Array<ReturnType<typeof trackPostgresCompetitor> | undefined>
    requests: Array<Promise<unknown> | undefined>
    connections: Array<{ client?: PoolClient; inFlight: () => number; detach?: () => void }>
    observer?: PoolClient
  }): Promise<void> {
    // 1. The gate is opened first, so a request that is paused can finish on
    //    its own instead of being cancelled half way through its transaction.
    input.release?.()
    // 2. Every backend that is still running is cancelled BEFORE any statement
    //    is sent to its connection, so no lock of the case outlives the case.
    for (const tracker of input.trackers) {
      if (!tracker) continue
      await within(tracker.cancelAndWait(), 'cancellation of a backend', 15_000).catch(() => undefined)
    }
    // 3. Every request is awaited (bounded), so no statement of a request can
    //    still be in flight when a connection is rolled back.
    await within(Promise.allSettled(input.requests), 'the requests of the case', 15_000).catch(() => undefined)
    // 4. A connection is rolled back ONLY when it is idle. A connection that
    //    still has a statement in flight is destroyed instead of being handed
    //    back: a client returned to the pool in that state runs two statements
    //    at once in the next case and the driver answers "unexpected
    //    commandComplete", which is an unhandled error that kills the process.
    for (const { client, inFlight, detach } of input.connections) {
      if (!client) continue
      // The listener of the driver errors is removed before the connection is
      // handed back, so no connection of the pool keeps a listener of a case
      // that is over.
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

  it('two cancels with crossed invoice customers do not wait on each other (no 40P01)', async () => {
    const clients: { a?: PoolClient; b?: PoolClient; observer?: PoolClient } = {}
    let release: (() => void) | undefined
    let first: ReturnType<typeof trackPostgresCompetitor> | undefined
    let second: ReturnType<typeof trackPostgresCompetitor> | undefined
    let firstSettled: Promise<Settled> | undefined
    let secondSettled: Promise<Settled> | undefined
    let runA: Tracked | undefined
    let runB: Tracked | undefined
    try {
      const a = clients.a = await pool.connect()
      const b = clients.b = await pool.connect()
      const observer = clients.observer = await pool.connect()
      const pid = async (client: PoolClient) => (await client.query('select pg_backend_pid() as pid')).rows[0].pid as number
      const pidA = await pid(a)
      const pidB = await pid(b)
      // Each request is tracked, so a backend that is still running when the
      // suite gives up is cancelled instead of holding its locks for ever.
      first = trackPostgresCompetitor(observer, pidA)
      second = trackPostgresCompetitor(observer, pidB)

      let ready!: () => void
      const reached = new Promise<void>(resolve => { ready = resolve })
      const gate = new Promise<void>(resolve => { release = resolve })

      // A: cancels the first work order and holds the customer of its body (A).
      runA = cancelRoute(a, orderOne, customerA, async () => { ready(); await gate })
      const attemptA = first.track(runA.response)
      firstSettled = attemptA.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
      await within(Promise.race([
        reached,
        firstSettled.then(() => { throw new Error('The first cancellation finished before it locked a customer') }),
      ]), 'first cancellation up to its first customer lock')

      // The pause fell on the batch of the validator, and that ONE statement
      // locked BOTH customers: the one of the body and the one of the invoice.
      // On the old code the batch named the body customer only, and this
      // expectation fails before the cycle is even closed.
      expect(runA.pausedOn()).toMatch(CUSTOMER_ROW_LOCK)
      expect(runA.pausedOn()).not.toMatch(INVOICE_CUSTOMER_LOCK)
      expect(runA.pausedValues()).toEqual(expect.arrayContaining([customerA, customerB]))

      // B: cancels the second work order. Its own batch names the same two
      // customers, so it waits inside that batch for the row A holds; on the
      // old code it took its own body customer first and waited later, inside
      // the statement of prepareSaleVoid.
      runB = cancelRoute(b, orderTwo, customerB)
      const attemptB = second.track(runB.response)
      secondSettled = attemptB.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
      const waitingIn = await blocked(observer, pidA, pidB)
      expect(waitingIn).toMatch(CUSTOMER_ROW_LOCK)
      expect(waitingIn).not.toMatch(INVOICE_CUSTOMER_LOCK)

      // No cycle yet: the first cancellation waits for no lock while the second waits.
      expect(await waitingLocks(observer, pidA)).toBe(0)

      // A asks for the customer of its invoice (B), which B holds.
      release?.()
      const cancelOne = await within(firstSettled, 'the first cancellation')
      const cancelTwo = await within(secondSettled, 'the second cancellation')

      const states = [
        ...(cancelOne.ok ? [] : sqlStatesOf(cancelOne.error)),
        ...(cancelTwo.ok ? [] : sqlStatesOf(cancelTwo.error)),
        ...jest.mocked(logError).mock.calls.flatMap(call => sqlStatesOf(call[1])),
      ]
      expect(states).not.toContain('40P01')
      expect(states).not.toContain('55P03')
      expect(cancelOne.ok).toBe(true)
      expect(cancelTwo.ok).toBe(true)
      if (!cancelOne.ok || !cancelTwo.ok) throw new Error('Both cancellations are answered')

      expect(cancelOne.value.status).toBe(200)
      expect(cancelTwo.value.status).toBe(200)

      // No statement was ever sent to a connection that still had one in
      // flight, and the driver raised nothing on the connections themselves.
      expect(runA?.overlaps()).toBe(0)
      expect(runB?.overlaps()).toBe(0)
      expect(runA?.clientErrors()).toEqual([])
      expect(runB?.clientErrors()).toEqual([])

      const orders = await observer.query('select order_no, status from work_orders where tenant_id=$1 order by order_no', [tenantId])
      expect(orders.rows).toEqual([
        { order_no: 'WO-CANCEL-ONE', status: 'cancelled' },
        { order_no: 'WO-CANCEL-TWO', status: 'cancelled' },
      ])
      const invoices = await observer.query('select invoice_no, status from sales where tenant_id=$1 order by invoice_no', [tenantId])
      expect(invoices.rows).toEqual([
        { invoice_no: 'INV-CANCEL-ONE', status: 'void' },
        { invoice_no: 'INV-CANCEL-TWO', status: 'void' },
      ])
    } finally {
      await finish({
        release,
        trackers: [first, second],
        requests: [firstSettled, secondSettled],
        connections: [
          { client: clients.a, inFlight: () => runA?.inFlight() ?? 0, detach: () => runA?.detach() },
          { client: clients.b, inFlight: () => runB?.inFlight() ?? 0, detach: () => runB?.detach() },
        ],
        observer: clients.observer,
      })
    }
  }, 90000)

  it('a work-order cancel and the void of its invoice share one lock order (no 40P01)', async () => {
    const clients: { a?: PoolClient; b?: PoolClient; observer?: PoolClient } = {}
    let release: (() => void) | undefined
    let first: ReturnType<typeof trackPostgresCompetitor> | undefined
    let second: ReturnType<typeof trackPostgresCompetitor> | undefined
    let firstSettled: Promise<Settled> | undefined
    let secondSettled: Promise<Settled> | undefined
    let runA: Tracked | undefined
    let runB: Tracked | undefined
    try {
      const a = clients.a = await pool.connect()
      const b = clients.b = await pool.connect()
      const observer = clients.observer = await pool.connect()
      const pid = async (client: PoolClient) => (await client.query('select pg_backend_pid() as pid')).rows[0].pid as number
      const pidA = await pid(a)
      const pidB = await pid(b)
      first = trackPostgresCompetitor(observer, pidA)
      second = trackPostgresCompetitor(observer, pidB)

      let ready!: () => void
      const reached = new Promise<void>(resolve => { ready = resolve })
      const gate = new Promise<void>(resolve => { release = resolve })

      // A: the cancellation stops right after its FIRST lock on the invoice or
      // on a customer, which is the row of the invoice.
      runA = cancelRoute(a, orderOne, customerA, async () => { ready(); await gate }, FIRST_SALE_OR_CUSTOMER_LOCK)
      const attemptA = first.track(runA.response)
      firstSettled = attemptA.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
      await within(Promise.race([
        reached,
        firstSettled.then(() => { throw new Error('The cancellation finished before it locked the invoice') }),
      ]), 'cancellation up to its first lock on the invoice')
      // The pause is EXPLICIT: the statement the cancellation stopped on is
      // the lock of the row of the invoice, not a lock of a customer. On the
      // old order the first lock of the cancellation was the batch of the
      // customers, and this expectation fails before the cycle is even closed.
      expect(runA.pausedOn()).toMatch(/from "sales"/i)
      expect(runA.pausedOn()).not.toMatch(/from "customers"/i)

      // B: the void of the same invoice takes the row of the invoice first, so
      // it waits for the cancellation and holds no customer yet.
      runB = voidRoute(b, saleOne)
      const attemptB = second.track(runB.response)
      secondSettled = attemptB.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
      const waitingIn = await blocked(observer, pidA, pidB)
      // pg_stat_activity cuts query text at track_activity_query_size (1024 by
      // default), so the wide sales select loses its FROM; match its first column.
      expect(waitingIn).toMatch(/from "sales"|^select "restaurant_bill_part_id"/i)
      expect(await waitingLocks(observer, pidA)).toBe(0)

      release?.()
      const cancel = await within(firstSettled, 'the cancellation')
      const competitor = await within(secondSettled, 'the void of the invoice')

      const states = [
        ...(cancel.ok ? [] : sqlStatesOf(cancel.error)),
        ...(competitor.ok ? [] : sqlStatesOf(competitor.error)),
        ...jest.mocked(logError).mock.calls.flatMap(call => sqlStatesOf(call[1])),
      ]
      expect(states).not.toContain('40P01')
      expect(states).not.toContain('55P03')
      expect(cancel.ok).toBe(true)
      expect(competitor.ok).toBe(true)
      if (!cancel.ok || !competitor.ok) throw new Error('Both requests are answered')
      expect(cancel.value.status).toBe(200)
      // The cancellation held the row of the invoice and voided it, so the
      // void that waited for that row is refused as an already voided invoice.
      expect(competitor.value.status).toBe(400)

      expect(runA?.overlaps()).toBe(0)
      expect(runB?.overlaps()).toBe(0)
      expect(runA?.clientErrors()).toEqual([])
      expect(runB?.clientErrors()).toEqual([])

      const invoices = await observer.query('select invoice_no, status from sales where tenant_id=$1 order by invoice_no', [tenantId])
      expect(invoices.rows).toEqual([
        { invoice_no: 'INV-CANCEL-ONE', status: 'void' },
        { invoice_no: 'INV-CANCEL-TWO', status: 'completed' },
      ])
    } finally {
      await finish({
        release,
        trackers: [first, second],
        requests: [firstSettled, secondSettled],
        connections: [
          { client: clients.a, inFlight: () => runA?.inFlight() ?? 0, detach: () => runA?.detach() },
          { client: clients.b, inFlight: () => runB?.inFlight() ?? 0, detach: () => runB?.detach() },
        ],
        observer: clients.observer,
      })
    }
  }, 90000)
})
