/** @jest-environment node */

/**
 * LOCK-STOCK-GL-ORDER: the cancellation of an invoiced work order and the void
 * of another invoice of the same company used to meet on the ledger accounts
 * and on the stock of one item in the opposite order.
 *
 *   WO cancel   PUT /api/work-orders/[id], status 'cancelled': it used to post
 *               the reversals of the ledger FIRST and to restore the stock
 *               AFTER them. It now restores the stock FIRST
 *               (src/app/api/work-orders/[id]/route.ts:1043, warehouse_stock
 *               FOR UPDATE) and posts the reversals of the ledger AFTER it
 *               (src/app/api/work-orders/[id]/route.ts:1117 planGLReversals,
 *               :1121 postVoidToGL).
 *
 *   Sale void   PUT /api/sales/[id]: it restores the stock FIRST
 *               (src/app/api/sales/[id]/route.ts:1022, warehouse_stock FOR
 *               UPDATE) and posts the reversals of the ledger AFTER it
 *               (src/app/api/sales/[id]/route.ts:1262 planGLReversals, :1277
 *               postVoidToGL).
 *
 * The accounts of the ledger are shared by every branch of the company and
 * both reversals name the same accounts, so the two requests ask for the same
 * rows. The lock of an account is a real row lock:
 * src/lib/accounting/gl.ts:438 and src/lib/accounting/gl.ts:610 take
 * `for no key update` on the rows of `chart_of_accounts`, and FOR NO KEY
 * UPDATE conflicts with FOR NO KEY UPDATE.
 *
 * The suite is a real race on PostgreSQL (constitution III, rule K2): PGlite
 * hands the same session to every checkout, so the two transactions could never
 * interleave there. It reuses the harness of
 * src/app/api/__tests__/wo-cancel-two-customers.pg.test.ts. Without
 * SERVICE_APPOINTMENTS_TEST_DATABASE_URL the suite is skipped.
 *
 * The interleave:
 *
 *   1. the cancellation runs on its own connection and is stopped by the pool
 *      hook right AFTER its first lock on a row of `warehouse_stock` or of
 *      `chart_of_accounts` returned, so it holds that row and has not asked
 *      for the other one yet;
 *   2. the void of the OTHER invoice runs on a second connection and is left
 *      to wait for the row the cancellation holds (pg_stat_activity proves the
 *      wait);
 *   3. the cancellation is released.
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

/** Any statement that locks a row of the stock or of the accounts of the ledger. */
const STOCK_OR_ACCOUNT_ROW_LOCK = /from "(?:warehouse_stock|chart_of_accounts)"[\s\S]*for (?:no key update|update|share)/i

/**
 * The statements the void may wait in, matched by the columns of the table they
 * lock: the lock of the stock reads every column of `warehouse_stock` and the
 * lock of the accounts reads seven columns of `chart_of_accounts` (the second
 * pass of `createGLEntries` reads the id alone). The void first takes its whole
 * set of rows (`lockVoidStockRows`), so it may wait in the two id-only locks of
 * that pass as well: `select "id" from "items" … for update` and
 * `select "id" from "warehouse_stock" … for update`. `pg_stat_activity` cuts
 * the query text at `track_activity_query_size` (1024 by default), so the FROM of
 * a wide select may be lost; a generic `select "id"` is never matched, because
 * every id-only lock of the application answers it — only the ones that name
 * their table are.
 */
const WAITING_ON_STOCK_OR_ACCOUNTS = /^select "id", "tenant_id", "warehouse_id", "item_id"|^select "id", "name", "is_active", "tenant_id"|^select "id" from "chart_of_accounts"|^select "id" from "items"|^select "id" from "warehouse_stock"/i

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

run('a work-order cancel and the void of another invoice share the ledger accounts (PostgreSQL)', () => {
  let pool: Pool
  let tenantId: string
  let actor: string
  let branchId: string
  let warehouseId: string
  let itemId: string
  let customerOne: string
  let customerTwo: string
  let orderOne: string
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
    warehouseId = randomUUID()
    itemId = randomUUID()
    customerOne = randomUUID()
    customerTwo = randomUUID()
    orderOne = randomUUID()
    saleOne = randomUUID()
    saleTwo = randomUUID()
    const activityId = randomUUID()
    const fiscalYearId = randomUUID()
    const receivableId = randomUUID()
    const incomeId = randomUUID()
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
      await admin.query("insert into customers (id, tenant_id, name, balance) values ($1,$2,'Customer A','0.000'),($3,$2,'Customer B','0.000')",
        [customerOne, tenantId, customerTwo])
      await admin.query("insert into warehouses (id, tenant_id, branch_id, name, code, is_default) values ($1,$2,$3,'Main','main',true)",
        [warehouseId, tenantId, branchId])
      await admin.query("insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock) values ($1,$2,'Bolt Pack','BOLT-1','10.000','5.000',true)",
        [itemId, tenantId])
      await admin.query("insert into warehouse_stock (tenant_id, warehouse_id, item_id, current_stock) values ($1,$2,$3,'10.000')",
        [tenantId, warehouseId, itemId])
      // The ledger: one open fiscal year and the two accounts every invoice of
      // this company posts to. Both invoices name the same two accounts.
      await admin.query("insert into fiscal_years (id, tenant_id, name, start_date, end_date, is_closed) values ($1,$2,'2026','2026-01-01','2026-12-31',false)",
        [fiscalYearId, tenantId])
      await admin.query(`insert into chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type, is_group, is_active)
        values ($1,$2,'Accounts Receivable','1100','asset','receivable',false,true),($3,$2,'Sales Revenue','4000','income','income_account',false,true)`,
      [receivableId, tenantId, incomeId])
      await admin.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids','*',true)", [tenantId])
      // Two different invoices of two different customers, one item, one
      // stock location: the first one belongs to the work order that is
      // cancelled, the second one is the invoice that is voided.
      await admin.query(`insert into work_orders (id, tenant_id, order_no, customer_id, branch_id, warehouse_id, status, created_by)
        values ($1,$2,'WO-GL-ORDER',$3,$4,$5,'invoiced',$6)`,
      [orderOne, tenantId, customerOne, branchId, warehouseId, actor])
      await admin.query(`insert into work_order_parts (tenant_id, work_order_id, item_id, quantity, unit_price, total)
        values ($1,$2,$3,'1.000','10.000','10.000')`,
      [tenantId, orderOne, itemId])
      await admin.query(`insert into sales (id, tenant_id, invoice_no, work_order_id, customer_id, branch_id, warehouse_id, status, is_return,
        subtotal, discount_amount, tax_amount, total, paid_amount, payment_method, created_by)
        values ($1,$2,'INV-GL-ONE',$3,$4,$5,$6,'completed',false,'10.000','0.000','0.000','10.000','10.000','cash',$7),
        ($8,$2,'INV-GL-TWO',null,$9,$5,$6,'completed',false,'10.000','0.000','0.000','10.000','10.000','cash',$7)`,
      [saleOne, tenantId, orderOne, customerOne, branchId, warehouseId, actor, saleTwo, customerTwo])
      await admin.query(`insert into sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, discount, tax_amount, tax_rate, total)
        values ($1,$2,$3,'Bolt Pack','1.000','10.000','0.000','0.000','0','10.000'),
        ($1,$4,$3,'Bolt Pack','1.000','10.000','0.000','0.000','0','10.000')`,
      [tenantId, saleOne, itemId, saleTwo])
      await admin.query('update work_orders set sale_id=$2 where id=$1', [orderOne, saleOne])
      // The voucher of every invoice: a balanced pair of entries on the two
      // shared accounts, so both reversals lock the same rows.
      await admin.query(`insert into gl_entries (tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id, voucher_number, remarks, fiscal_year_id)
        values ($1,'2026-06-01',$2,'10.000','0.000','sale',$3,'INV-GL-ONE','Invoice',$4),
        ($1,'2026-06-01',$5,'0.000','10.000','sale',$3,'INV-GL-ONE','Invoice',$4),
        ($1,'2026-06-01',$2,'10.000','0.000','sale',$6,'INV-GL-TWO','Invoice',$4),
        ($1,'2026-06-01',$5,'0.000','10.000','sale',$6,'INV-GL-TWO','Invoice',$4)`,
      [tenantId, receivableId, saleOne, fiscalYearId, incomeId, saleTwo])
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
        'gl_entries', 'chart_of_accounts', 'fiscal_years', 'stock_movements', 'work_order_parts', 'work_orders',
        'warehouse_stock', 'item_units', 'items', 'units_of_measure', 'warehouses', 'customers', 'users', 'branches', 'activities', 'document_counters']) {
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
    throw new Error('Expected the void to wait for a row lock of the cancellation')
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
  function trackedClient(client: PoolClient, hold?: () => Promise<void>, pattern: RegExp = STOCK_OR_ACCOUNT_ROW_LOCK) {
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
   * The cancellation of the first work order, on the connection of the client.
   * The hook stops the request right AFTER the first statement that locked a
   * row of `warehouse_stock` or of `chart_of_accounts`, so the transaction
   * holds that row and has not asked for the other one yet.
   */
  function cancelRoute(client: PoolClient, hold?: () => Promise<void>): Tracked {
    jest.mocked(authWithCompany).mockResolvedValue(owner() as unknown as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(actor)
    const tracked = trackedClient(client, hold, STOCK_OR_ACCOUNT_ROW_LOCK)
    const request = new NextRequest('https://example.test/api/work-orders/' + orderOne, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1' },
      body: JSON.stringify({ status: 'cancelled', cancellationReason: 'The customer left' }),
    })
    return {
      response: pinned.run(tracked.proxy, () => updateWorkOrder(request, { params: Promise.resolve({ id: orderOne }) })),
      pausedOn: tracked.pausedOn,
      pausedValues: tracked.pausedValues,
      inFlight: tracked.inFlight,
      overlaps: tracked.overlaps,
      clientErrors: tracked.clientErrors,
      detach: tracked.detach,
    }
  }

  /** The void of the SECOND invoice, on the connection of the client. */
  function voidRoute(client: PoolClient): Tracked {
    jest.mocked(authWithCompany).mockResolvedValue(owner() as unknown as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(actor)
    const tracked = trackedClient(client)
    const request = new NextRequest('https://example.test/api/sales/' + saleTwo, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1' },
      body: JSON.stringify({ voidReason: 'The invoice was issued by mistake' }),
    })
    return {
      response: pinned.run(tracked.proxy, () => voidSale(request, { params: Promise.resolve({ id: saleTwo }) })),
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

  it('a work-order cancel and the void of another invoice do not wait on each other (no 40P01)', async () => {
    const clients: { a?: PoolClient; b?: PoolClient; observer?: PoolClient } = {}
    let release: (() => void) | undefined
    let first: ReturnType<typeof trackPostgresCompetitor> | undefined
    let second: ReturnType<typeof trackPostgresCompetitor> | undefined
    let firstSettled: Promise<Settled> | undefined
    let secondSettled: Promise<Settled> | undefined
    let runCancel: Tracked | undefined
    let runVoid: Tracked | undefined
    try {
      const a = clients.a = await pool.connect()
      const b = clients.b = await pool.connect()
      const observer = clients.observer = await pool.connect()
      const pid = async (client: PoolClient) => (await client.query('select pg_backend_pid() as pid')).rows[0].pid as number
      const pidCancel = await pid(a)
      const pidVoid = await pid(b)
      first = trackPostgresCompetitor(observer, pidCancel)
      second = trackPostgresCompetitor(observer, pidVoid)

      let ready!: () => void
      const reached = new Promise<void>(resolve => { ready = resolve })
      const gate = new Promise<void>(resolve => { release = resolve })

      // The cancellation holds the first row it locked among the stock and the
      // accounts of the ledger, and has not asked for the other one yet.
      runCancel = cancelRoute(a, async () => { ready(); await gate })
      const attemptCancel = first.track(runCancel.response)
      firstSettled = attemptCancel.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
      await within(Promise.race([
        reached,
        firstSettled.then(() => { throw new Error('The cancellation finished before it locked the stock or an account') }),
      ]), 'the cancellation up to its first lock of the stock or of an account')

      expect(runCancel.pausedOn()).toMatch(STOCK_OR_ACCOUNT_ROW_LOCK)

      // The void of the other invoice asks for the row the cancellation holds
      // and waits inside the statement that locks it.
      runVoid = voidRoute(b)
      const attemptVoid = second.track(runVoid.response)
      secondSettled = attemptVoid.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
      const waitingIn = await blocked(observer, pidCancel, pidVoid)
      expect(waitingIn).toMatch(WAITING_ON_STOCK_OR_ACCOUNTS)
      expect(await waitingLocks(observer, pidCancel)).toBe(0)

      // The cancellation is released and finishes; the void then takes the row
      // it waited for. Neither of them asks for a row the other one holds.
      release?.()
      const cancelled = await within(firstSettled, 'the cancellation')
      const voided = await within(secondSettled, 'the void of the invoice')

      const states = [
        ...(cancelled.ok ? [] : sqlStatesOf(cancelled.error)),
        ...(voided.ok ? [] : sqlStatesOf(voided.error)),
        ...jest.mocked(logError).mock.calls.flatMap(call => sqlStatesOf(call[1])),
      ]
      expect(states).not.toContain('40P01')
      expect(states).not.toContain('55P03')
      expect(cancelled.ok).toBe(true)
      expect(voided.ok).toBe(true)
      if (!cancelled.ok || !voided.ok) throw new Error('Both requests are answered')

      expect(cancelled.value.status).toBe(200)
      expect(voided.value.status).toBe(200)

      expect(runCancel?.overlaps()).toBe(0)
      expect(runVoid?.overlaps()).toBe(0)
      expect(runCancel?.clientErrors()).toEqual([])
      expect(runVoid?.clientErrors()).toEqual([])

      const invoices = await observer.query('select invoice_no, status from sales where tenant_id=$1 order by invoice_no', [tenantId])
      expect(invoices.rows).toEqual([
        { invoice_no: 'INV-GL-ONE', status: 'void' },
        { invoice_no: 'INV-GL-TWO', status: 'void' },
      ])
    } finally {
      await finish({
        release,
        trackers: [first, second],
        requests: [firstSettled, secondSettled],
        connections: [
          { client: clients.a, inFlight: () => runCancel?.inFlight() ?? 0, detach: () => runCancel?.detach() },
          { client: clients.b, inFlight: () => runVoid?.inFlight() ?? 0, detach: () => runVoid?.detach() },
        ],
        observer: clients.observer,
      })
    }
  }, 90000)
})
