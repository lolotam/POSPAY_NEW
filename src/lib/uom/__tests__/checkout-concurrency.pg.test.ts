/** @jest-environment node */

/**
 * 018 Wave-2 Slice 2S (T082): the checkout against the other writers of the
 * stock, on a real PostgreSQL (plan section 9.5, docs/pospay/LOCK_ORDER.md).
 *
 * Every race puts TWO real route handlers against each other and keeps the
 * serial order of the two deterministic:
 *
 *   1. the leader runs with `pauseOnLock`: it is held right after its first
 *      lock of the inventory (the rows of the items), so it owns the items and
 *      nothing of the stock yet;
 *   2. the follower starts then, and the suite waits (pg_stat_activity and
 *      pg_blocking_pids, through a pool of its own) until PostgreSQL reports
 *      it waiting behind the leader;
 *   3. the leader resumes, takes the stock rows, writes and commits; the
 *      follower continues on what the leader left.
 *
 * A race therefore proves, on the wire and in the database, that the follower
 * owns no lock of the inventory when it starts waiting, that both requests
 * take the rows of the items before the rows of the stock whatever the order
 * of the request body, and that the leader finishes first. No race may end in
 * a deadlock (SQLSTATE 40P01) or a cancelled statement (57014), the counter
 * of deadlocks of the database may not move, and no request may answer 500.
 *
 * PostgreSQL also says WHAT the follower waits for, and every race names it.
 * Two checkouts meet on the advisory lock of the invoice counter
 * (docs/pospay/LOCK_ORDER.md step 7, which a checkout takes before the items
 * of step 11): their wait is `advisory`. A checkout and a writer of the stock
 * meet on the rows of the items themselves, because the writers of the stock
 * this suite races against take no advisory lock: their wait is a lock of a
 * row, never `advisory`.
 *
 * Five races: the final carton; two checkouts in opposite input orders; a
 * checkout against the shipment of a stock transfer; a checkout against a
 * bulk stock adjustment; a checkout against the completion of a stock take.
 * The last three run in both serial orders.
 *
 * TEST_PG_URL or DATABASE_URL_TEST must point at a migrated disposable local
 * database; without it the suite is skipped. Every test seeds a company of
 * its own.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient, type QueryConfig } from 'pg'
import type { PGlite } from '@electric-sql/pglite'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import {
  createUomTenant,
  seedReferenceFixture,
  setStock,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'

interface SessionContext {
  session: CompanySession | null
  /** Hold the request right after its first lock of the inventory, until the follower waits behind it. */
  pauseOnLock?: boolean
  /** The locks of the inventory the request took, labelled, in order. */
  lockTrace?: string[]
  /** The SQLSTATE of every statement the database refused to the request. */
  sqlstates?: string[]
}

const sessionStore = new AsyncLocalStorage<SessionContext>()

/** The whole race has this long; nothing is ever left waiting for a paused request. */
const RACE_DEADLINE_MS = 60_000
/** How long PostgreSQL may take to report the follower waiting behind the leader. */
const LOCK_WAIT_DEADLINE_MS = 10_000

const API = 'http://localhost/api'

let mockPool: Pool | null = null
let mockAfterLock: ((pid: number) => Promise<void>) | undefined
/** The items of the race on stage: a lock statement is labelled with the ids it names among them. */
let tracedItemIds: ReadonlySet<string> = new Set()
let session: CompanySession | null = null

interface RawPgClient {
  query: (queryTextOrConfig: string | QueryConfig, values?: unknown[]) => Promise<unknown>
  release: (err?: boolean | Error) => void
}

/**
 * Every statement that locks the rows of the items or the rows of the stock
 * before a write. The stock location, the shift, the transfer, the stock take
 * and the settings of the ledger are locked FOR SHARE or on a row of their
 * own, and none of them is an inventory lock.
 */
const INVENTORY_LOCK = /^\s*select\b[\s\S]*?\bfrom\s+"?(?:items|warehouse_stock)\b"?[\s\S]*?\bfor\s+update\b/i

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sortedLabels(labels: readonly string[]): string[] {
  return [...labels].sort(compareText)
}

/**
 * The label of one lock statement: the table it locks and the items of the
 * race it names. A statement of drizzle names one parameter per id and the
 * prelock of a sale names one array, and the two put their parameters in a
 * different order, so the ids are read by their value and never by their
 * position.
 */
function lockLabel(text: string, params: readonly unknown[]): string {
  const table = (/\bfrom\s+"?(items|warehouse_stock)"?/i.exec(text)?.[1] ?? 'inventory').toLowerCase()
  const ids = params
    .flatMap((value) => (Array.isArray(value) ? value : [value]) as unknown[])
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.toLowerCase())
    .filter((value) => tracedItemIds.has(value))
    .sort(compareText)
  // The rows of the stock sit in `warehouse_stock`; a label names them `stock`, the way the suite does.
  return (table === 'warehouse_stock' ? 'stock' : table) + ':' + ids.join(',')
}

function wrapClient(client: RawPgClient): RawPgClient {
  return {
    release: (err?: boolean | Error) => client.release(err),
    async query(query: string | QueryConfig, values?: unknown[]) {
      const text = typeof query === 'string' ? query : query.text
      const params: readonly unknown[] = values ?? (typeof query === 'string' ? [] : query.values ?? [])
      const ctx = sessionStore.getStore()
      let result: unknown
      try {
        result = await client.query(query, values)
      } catch (error) {
        const code = pgErrorCode(error)
        if (code) ctx?.sqlstates?.push(code)
        throw error
      }
      if (ctx && INVENTORY_LOCK.test(text)) {
        ctx.lockTrace?.push(lockLabel(text, params))
        if (ctx.pauseOnLock && mockAfterLock) {
          const afterLock = mockAfterLock
          mockAfterLock = undefined
          const pid = (await client.query('SELECT pg_backend_pid() AS pid')) as { rows: Array<{ pid: number }> }
          await afterLock(pid.rows[0]?.pid ?? 0)
        }
      }
      return result
    },
  }
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => ({
    async connect() {
      if (!mockPool) throw new Error('Test pool not initialized')
      const client = await mockPool.connect()
      return wrapClient(client as unknown as RawPgClient)
    },
    query: async (query: string | QueryConfig, values?: unknown[]) => {
      if (!mockPool) throw new Error('Test pool not initialized')
      return typeof query === 'string'
        ? mockPool.query(query, values)
        : mockPool.query({ ...query, values: values ?? query.values })
    },
  }),
  closeSharedPool: async () => {},
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => sessionStore.getStore()?.session ?? null),
  resolveUserIdRequired: jest.fn(async (given?: CompanySession) => {
    const id = given?.user?.id ?? sessionStore.getStore()?.session?.user?.id
    if (!id) throw new Error('USER_NOT_FOUND')
    return id
  }),
}))

jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

import { POST as createSale } from '@/app/api/sales/route'
import { POST as createTransfer } from '@/app/api/stock-transfers/route'
import { PUT as changeTransfer } from '@/app/api/stock-transfers/[id]/route'
import { POST as applyBulkAdjustment } from '@/app/api/stock-adjustments/bulk/route'
import { POST as createStockTake } from '@/app/api/stock-takes/route'
import { PUT as changeStockTake } from '@/app/api/stock-takes/[id]/route'
import { PUT as countStockTakeItems } from '@/app/api/stock-takes/[id]/items/route'
import { POST as completeStockTake } from '@/app/api/stock-takes/[id]/complete/route'

function makeSession(tenant: UomTenantFixture): CompanySession {
  return {
    user: {
      id: tenant.userId,
      accountId: null,
      email: tenant.slug + '-owner@example.test',
      name: 'Owner',
      role: 'owner',
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.slug,
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company',
    },
  }
}

function jsonRequest(url: string, method: 'POST' | 'PUT', body: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** The second argument of a route of one document. */
function contextOf(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) }
}

function pgShimOf(client: PoolClient): PGlite {
  return {
    query: client.query.bind(client),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      await client.query('BEGIN')
      try {
        const value = await fn(client)
        await client.query('COMMIT')
        return value
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    },
  } as unknown as PGlite
}

function pgErrorCode(error: unknown): string | null {
  let current: unknown = error
  const seen = new Set<unknown>()
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    const code = (current as { code?: unknown }).code
    if (typeof code === 'string') return code
    current = (current as { cause?: unknown }).cause
  }
  return null
}

/** The work, or a refusal when it runs past its deadline: a paused request can never hang a race. */
function withDeadline<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out: ' + label)), ms)
  })
  return Promise.race([work, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

/** A money amount in thousandths of the dinar, as an integer. */
function toMinor(text: string): number {
  const negative = text.startsWith('-')
  const [whole, fraction = ''] = (negative ? text.slice(1) : text).split('.')
  const minor = Number(whole) * 1000 + Number(fraction.padEnd(3, '0').slice(0, 3))
  return negative ? -minor : minor
}

type LedgerAccount =
  | 'receivable' | 'income' | 'cash' | 'card' | 'stock' | 'cogs' | 'tax' | 'payable' | 'advance' | 'expense'
  | 'adjustment'

const LEDGER_DEFINITIONS: ReadonlyArray<{
  readonly key: LedgerAccount
  readonly name: string
  readonly number: string
  readonly rootType: string
  readonly accountType: string
}> = [
  { key: 'receivable', name: 'Accounts Receivable', number: '1100', rootType: 'asset', accountType: 'receivable' },
  { key: 'income', name: 'Sales Revenue', number: '4100', rootType: 'income', accountType: 'income_account' },
  { key: 'cash', name: 'Cash', number: '1200', rootType: 'asset', accountType: 'cash' },
  { key: 'card', name: 'Card Bank', number: '1210', rootType: 'asset', accountType: 'bank' },
  { key: 'stock', name: 'Stock', number: '1400', rootType: 'asset', accountType: 'stock' },
  { key: 'cogs', name: 'Cost of Goods Sold', number: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
  { key: 'tax', name: 'Sales Tax Payable', number: '2110', rootType: 'liability', accountType: 'tax' },
  { key: 'payable', name: 'Accounts Payable', number: '2100', rootType: 'liability', accountType: 'payable' },
  { key: 'advance', name: 'Customer Advances', number: '2300', rootType: 'liability', accountType: 'current_liability' },
  { key: 'expense', name: 'General Expenses', number: '5200', rootType: 'expense', accountType: 'expense_account' },
  // The stock adjustment and the stock take post their variance on it.
  { key: 'adjustment', name: 'Stock Adjustment', number: '5500', rootType: 'expense', accountType: 'expense_account' },
]

interface RaceFixture {
  readonly tenant: UomTenantFixture
  readonly w: ReferenceFixture
  readonly w12: ReferenceFixture
  /** A second stock location of the company, on the same branch (race 3). */
  readonly secondWarehouseId: string
  readonly shiftId: string
  readonly setupClient: PoolClient
}

type InputOrder = 'cartonFirst' | 'cartonLast'

interface SaleBody {
  id: string
  invoiceNo: string
  total: string
  code?: string
  error?: string
}

interface TransferBody {
  id: string
  status: string
}

interface StockTakeBody {
  id: string
  status: string
}

interface BulkAdjustmentBody {
  adjusted: number
  total: number
  errors: string[]
}

interface CompleteBody {
  success: boolean
  adjustmentCount: number
  skippedServices: number
}

interface StockRow {
  item_id: string
  warehouse_id: string
  current_stock: string
  reserved_stock: string
}

interface MovementRow {
  type: string
  quantity: string
  reference_type: string | null
  reference_id: string | null
  item_id: string
  warehouse_id: string | null
  sale_item_id: string | null
  /** The line the movement names does not exist: impossible while its foreign key stands. */
  line_without_parent: boolean | null
  /** The line the movement names belongs to another sale, or to another item. */
  line_of_another_document: boolean | null
}

interface LineRow {
  item_id: string
  base_quantity: string
  line_cogs: string
  total: string
}

interface MoneyRow {
  revenue: string
  cogs: string
}

interface VoucherRow {
  voucher_type: string
  debit: string
  credit: string
}

interface UsageRow {
  sales_count: number
  sale_items_count: number
  stock_transfers_count: number
  sales: number
  lines: number
  transfers: number
}

interface LockWait {
  readonly waitEvent: string | null
  readonly query: string | null
}

/**
 * The lock the follower of a race waits for behind the leader.
 *
 * `advisory`: the advisory lock of the invoice counter, where two checkouts
 * meet (docs/pospay/LOCK_ORDER.md step 7, before the items of step 11).
 * `row`: a lock of a row, the rows of the items, where a checkout and a writer
 * of the stock meet.
 */
type WaitKind = 'advisory' | 'row'

interface RaceResult<Leader, Follower> {
  readonly leader: Leader
  readonly follower: Follower
  readonly finishOrder: readonly string[]
  readonly leaderTrace: readonly string[]
  readonly followerTrace: readonly string[]
  /** The inventory locks the follower owned when PostgreSQL reported it waiting behind the leader. */
  readonly followerTraceAtWait: readonly string[]
  readonly sqlstates: readonly string[]
  readonly lockWait: LockWait
}

function cartonMappingOf(fixture: ReferenceFixture): string {
  if (!fixture.cartonMappingId) throw new Error('The fixture has no carton mapping')
  return fixture.cartonMappingId
}

/**
 * The cart of a checkout: one carton of W (24 pieces for 8.400) and one carton
 * of W12 (12 pieces for 4.200), 12.600 together, in the order the test asks
 * for. The contract of the units is the one of the checkout (version 1).
 */
function checkoutBody(f: RaceFixture, order: InputOrder, onlyCarton = false): Record<string, unknown> {
  const carton = {
    itemId: f.w.itemId, name: 'Fixture W', itemUnitId: cartonMappingOf(f.w), unitVersion: 1,
    quantity: '1', unitPrice: '8.400', total: '8.400',
  }
  const dozen = {
    itemId: f.w12.itemId, name: 'Fixture W12', itemUnitId: cartonMappingOf(f.w12), unitVersion: 1,
    quantity: '1', unitPrice: '4.200', total: '4.200',
  }
  const lines = onlyCarton ? [carton] : order === 'cartonFirst' ? [carton, dozen] : [dozen, carton]
  const total = onlyCarton ? '8.400' : '12.600'
  return {
    uomContractVersion: 1,
    warehouseId: f.tenant.warehouseId,
    posOpeningEntryId: f.shiftId,
    cartItems: lines,
    subtotal: total,
    discount: '0',
    tax: '0',
    total,
    payments: [{ method: 'cash', amount: total }],
  }
}

// TEST_PG_URL or DATABASE_URL_TEST must point at a migrated disposable local PostgreSQL database.
const url = process.env.TEST_PG_URL ?? process.env.DATABASE_URL_TEST
const describePg = url ? describe : describe.skip

describePg('structured checkout PostgreSQL concurrency suite (018 T082, plan section 9.5)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  /** Who is held after its first lock of the inventory: the checkout or the request it races against. */
  const LEADERS = ['checkout', 'rival'] as const
  let pool: Pool
  let observerPool: Pool
  let databaseName = ''
  let deadlocksBefore = 0

  beforeAll(async () => {
    if (!url) throw new Error('Missing TEST_PG_URL or DATABASE_URL_TEST')
    const target = new URL(url)
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error(`Refusing non-local PostgreSQL host: ${target.hostname}`)
    }
    if (!/test|disposable/i.test(target.pathname)) {
      throw new Error(`Refusing PostgreSQL database not matching /test|disposable/i: ${target.pathname}`)
    }
    databaseName = decodeURIComponent(target.pathname.replace(/^\//, ''))
    pool = new Pool({ connectionString: url, max: 10 })
    // An idle client the database drops must not crash the run: the race of the test reports it.
    pool.on('error', () => undefined)
    observerPool = new Pool({ connectionString: url, max: 2 })
    mockPool = pool
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
  })

  afterAll(async () => {
    mockPool = null
    if (observerPool) await observerPool.end()
    if (pool) await pool.end()
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    // The role the suite set is forgotten with it, the way `beforeAll` forgot the one before.
    __resetAppRoleCheckForTests()
  })

  async function deadlockCount(): Promise<number> {
    const { rows } = await observerPool.query<{ deadlocks: string }>(
      'SELECT deadlocks::text AS deadlocks FROM pg_stat_database WHERE datname = current_database()',
    )
    const row = rows[0]
    if (!row) throw new Error('Missing pg_stat_database row for current database')
    return Number(row.deadlocks)
  }

  /**
   * Waits until a session of this database waits for a lock of the kind the
   * race expects behind the leader, and returns what PostgreSQL says about
   * that wait. The leader itself is left out: a backend can name itself among
   * the pids that block it.
   *
   * A wait of the other kind is never taken for the one the race is about: the
   * wait then runs into its deadline, and the race fails instead of passing on
   * a lock nobody meant to prove.
   */
  async function waitForLockWait(leaderPid: number, expectedWaitKind: WaitKind): Promise<LockWait> {
    const deadline = Date.now() + LOCK_WAIT_DEADLINE_MS
    while (Date.now() < deadline) {
      const { rows } = await observerPool.query<{ waitEvent: string | null; query: string | null }>(
        `SELECT a.wait_event AS "waitEvent", left(a.query, 80) AS query
         FROM pg_stat_activity a
         WHERE a.datname = $1
           AND a.pid <> $2
           AND a.wait_event_type = 'Lock'
           AND $2 = ANY(pg_blocking_pids(a.pid))
           AND a.wait_event ${expectedWaitKind === 'advisory' ? '=' : '<>'} 'advisory'
         LIMIT 1`,
        [databaseName, leaderPid],
      )
      const wait = rows[0]
      if (wait) return wait
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error(`Timed out waiting for PostgreSQL lock wait behind pid ${leaderPid}`)
  }

  /**
   * Runs two requests against each other in a deterministic serial order: the
   * leader is held after its first lock of the inventory until the follower
   * waits behind it for a lock of `expectedWaitKind`, then it resumes and
   * finishes first.
   */
  async function runRace<Leader, Follower>(
    leaderWork: () => Promise<Leader>,
    startFollower: () => Promise<Follower>,
    label: string,
    expectedWaitKind: WaitKind,
  ): Promise<RaceResult<Leader, Follower>> {
    const finishOrder: string[] = []
    const leaderTrace: string[] = []
    const followerTrace: string[] = []
    const sqlstates: string[] = []
    const evidence: {
      follower: Promise<Follower> | null
      traceAtWait: string[]
      lockWait: LockWait
    } = { follower: null, traceAtWait: [], lockWait: { waitEvent: null, query: null } }

    mockAfterLock = async (leaderPid: number) => {
      const leaderStore = sessionStore.getStore()
      const follower = sessionStore.run(
        { session: leaderStore?.session ?? null, lockTrace: followerTrace, sqlstates },
        startFollower,
      ).then(
        (value) => {
          finishOrder.push('follower')
          return value
        },
        (error: unknown) => {
          finishOrder.push('follower')
          throw error
        },
      )
      // The follower may be refused while the leader is still held: its answer is read further below.
      follower.catch(() => undefined)
      evidence.follower = follower
      evidence.lockWait = await waitForLockWait(leaderPid, expectedWaitKind)
      evidence.traceAtWait = [...followerTrace]
    }

    try {
      const leader = await withDeadline(
        sessionStore.run({ session, pauseOnLock: true, lockTrace: leaderTrace, sqlstates }, async () => {
          const value = await leaderWork()
          finishOrder.push('leader')
          return value
        }),
        RACE_DEADLINE_MS,
        label,
      )
      if (!evidence.follower) throw new Error('The follower never started: ' + label)
      const follower = await withDeadline(evidence.follower, RACE_DEADLINE_MS, label + ' (the follower)')
      return {
        leader,
        follower,
        finishOrder,
        leaderTrace,
        followerTrace,
        followerTraceAtWait: evidence.traceAtWait,
        sqlstates,
        lockWait: evidence.lockWait,
      }
    } finally {
      mockAfterLock = undefined
      // A follower the race no longer waits for is still joined, but never for
      // longer than this: a request left waiting must not hold the suite, and
      // the timer of the bound is cleared so it holds no handle either.
      if (evidence.follower) {
        let timer: ReturnType<typeof setTimeout> | undefined
        const timeout = new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 5_000)
        })
        try {
          await Promise.race([Promise.allSettled([evidence.follower]), timeout])
        } finally {
          if (timer) clearTimeout(timer)
        }
      }
    }
  }

  /**
   * What every legal race of the suite proves on the locks, whatever it then
   * checks on the stock.
   *
   * `advisory`: the follower waited on the advisory lock of the invoice
   * counter, where two checkouts meet (docs/pospay/LOCK_ORDER.md step 7, taken
   * before the items of step 11).
   * `row`: the follower waited on a lock of a row, the rows of the items,
   * where a checkout and a writer of the stock meet, and never on an advisory
   * lock.
   */
  function expectLegalRace(
    race: RaceResult<Response, Response>,
    leaderTrace: readonly string[],
    followerTrace: readonly string[],
    expectedWaitKind: WaitKind,
  ): void {
    // PostgreSQL reported the follower waiting for a lock of the leader.
    expect(typeof race.lockWait.waitEvent).toBe('string')
    // It is the lock the race is about, and no other.
    if (expectedWaitKind === 'advisory') {
      expect(race.lockWait.waitEvent).toBe('advisory')
    } else {
      expect(race.lockWait.waitEvent).not.toBe('advisory')
    }
    // It owned no lock of the inventory at that moment: it waited BEFORE its first one.
    expect(race.followerTraceAtWait).toEqual([])
    // The items come before the stock rows in both requests, in ascending order of the item, whatever the body says.
    expect(race.leaderTrace).toEqual(leaderTrace)
    expect(race.followerTrace).toEqual(followerTrace)
    // The leader wrote first; the follower read what it left.
    expect(race.finishOrder).toEqual(['leader', 'follower'])
    // No deadlock (40P01) and no cancelled statement (57014).
    expect(race.sqlstates.filter((code) => code === '40P01' || code === '57014')).toEqual([])
    // No request answered a server fault.
    expect([race.leader.status, race.follower.status]).not.toContain(500)
  }

  beforeEach(async () => {
    mockAfterLock = undefined
    deadlocksBefore = await deadlockCount()
  })

  afterEach(async () => {
    mockAfterLock = undefined
    expect(await deadlockCount()).toBe(deadlocksBefore)
  })

  /** A ledger that posts the sales, the stock transfers and the stock adjustments of the company. */
  async function seedLedger(pg: PGlite, tenantId: string): Promise<void> {
    const fiscalYearId = randomUUID()
    // The year covers today: every voucher of the race is posted inside it.
    await pg.query(
      `INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
       VALUES ($1, $2, '2020-2035', '2020-01-01', '2035-12-31', false)`,
      [fiscalYearId, tenantId],
    )
    const accounts = {} as Record<LedgerAccount, string>
    for (const definition of LEDGER_DEFINITIONS) {
      const accountId = randomUUID()
      await pg.query(
        `INSERT INTO chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type, currency)
         VALUES ($1, $2, $3, $4, $5, $6, 'KWD')`,
        [accountId, tenantId, definition.name, definition.number, definition.rootType, definition.accountType],
      )
      accounts[definition.key] = accountId
    }
    await pg.query(
      `INSERT INTO accounting_settings (
         tenant_id, default_receivable_account_id, default_payable_account_id, default_income_account_id,
         default_expense_account_id, default_cash_account_id, default_bank_account_id, default_tax_account_id,
         default_cogs_account_id, default_stock_account_id, default_advance_received_account_id,
         default_stock_adjustment_account_id, current_fiscal_year_id, auto_post_sales
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, true)`,
      [
        tenantId, accounts.receivable, accounts.payable, accounts.income, accounts.expense,
        accounts.cash, accounts.card, accounts.tax, accounts.cogs, accounts.stock, accounts.advance,
        accounts.adjustment, fiscalYearId,
      ],
    )
    await pg.query(
      `INSERT INTO modes_of_payment (tenant_id, name, type, method_key, default_account_id, is_enabled, sort_order)
       VALUES ($1, 'Cash', 'cash', 'cash', $2, true, 1), ($1, 'Card', 'bank', 'card', $3, true, 2)`,
      [tenantId, accounts.cash, accounts.card],
    )
  }

  /** A register that allows the price and the discount to change, and an open shift of the owner on it. */
  async function seedOpenShift(pg: PGlite, tenant: UomTenantFixture, entryNumber: string): Promise<string> {
    const profileId = randomUUID()
    const openingEntryId = randomUUID()
    await pg.query(
      `INSERT INTO pos_profiles (id, tenant_id, name, branch_id, warehouse_id, status,
         allow_rate_change, allow_discount_change, max_discount_percent)
       VALUES ($1, $2, 'Register', $3, $4, 'active', true, true, '100')`,
      [profileId, tenant.tenantId, tenant.branchId, tenant.warehouseId],
    )
    await pg.query(
      'INSERT INTO pos_profile_users (tenant_id, pos_profile_id, user_id, is_default) VALUES ($1, $2, $3, true)',
      [tenant.tenantId, profileId, tenant.userId],
    )
    await pg.query(
      `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'open')`,
      [openingEntryId, tenant.tenantId, entryNumber, profileId, tenant.userId, tenant.warehouseId, tenant.branchId],
    )
    await pg.query(
      `INSERT INTO pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount)
       VALUES ($1, $2, 'cash', '100.000')`,
      [tenant.tenantId, openingEntryId],
    )
    return openingEntryId
  }

  /**
   * A fresh retail company with the W fixture (48 pieces) and the W12 fixture
   * (24 pieces) in its first stock location, a ledger that posts, an open
   * shift and a second stock location on the same branch.
   */
  async function seedRaceFixture(): Promise<RaceFixture> {
    const setupClient = await pool.connect()
    const pg = pgShimOf(setupClient)
    const slug = 'checkout-pg-' + randomUUID()
    const tenant = await createUomTenant(pg, slug)
    const w = await seedReferenceFixture(pg, tenant, 'W')
    const w12 = await seedReferenceFixture(pg, tenant, 'W12')
    const second = await pg.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default)
       VALUES ($1, $2, 'W2', 'Warehouse 2', false) RETURNING id`,
      [tenant.tenantId, tenant.branchId],
    )
    const secondWarehouseId = second.rows[0]?.id
    if (!secondWarehouseId) throw new Error('The second stock location was not written')
    await seedLedger(pg, tenant.tenantId)
    const shiftId = await seedOpenShift(pg, tenant, 'OPEN-' + slug.slice(-12))
    await setStock(pg, tenant.tenantId, tenant.warehouseId, w.itemId, '48.000', '0.000')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, w12.itemId, '24.000', '0.000')
    tracedItemIds = new Set([w.itemId.toLowerCase(), w12.itemId.toLowerCase()])
    session = makeSession(tenant)
    return { tenant, w, w12, secondWarehouseId, shiftId, setupClient }
  }

  /**
   * Runs a route as the owner of the company on stage. A request of a race
   * already runs under the context of its own side (the trace of its locks,
   * and the hold of the leader): it keeps that context.
   */
  function asActor<T>(work: () => Promise<T>): Promise<T> {
    if (sessionStore.getStore()) return work()
    return sessionStore.run({ session }, work)
  }

  function mustRespond(response: Response | undefined, label: string): Response {
    if (!response) throw new Error('The route returned no response: ' + label)
    return response
  }

  function postCheckout(body: Record<string, unknown>): Promise<Response> {
    return createSale(jsonRequest(API + '/sales', 'POST', body))
  }

  function itemName(f: RaceFixture, itemId: string): string {
    if (itemId === f.w.itemId) return 'W'
    if (itemId === f.w12.itemId) return 'W12'
    return itemId
  }

  function placeName(f: RaceFixture, warehouseId: string | null): string {
    if (warehouseId === f.tenant.warehouseId) return 'WH1'
    if (warehouseId === f.secondWarehouseId) return 'WH2'
    return warehouseId ?? 'none'
  }

  /** The locks a checkout takes on the inventory: its items in one statement, then the stock row of each item. */
  function checkoutTrace(f: RaceFixture): string[] {
    const [low, high] = [f.w.itemId.toLowerCase(), f.w12.itemId.toLowerCase()].sort(compareText)
    return ['items:' + low + ',' + high, 'stock:' + low, 'stock:' + high]
  }

  /** The locks a stock transfer, a bulk adjustment or a stock take takes: its items in one statement, then the stock rows in one statement. */
  function stockWriterTrace(f: RaceFixture): string[] {
    const [low, high] = [f.w.itemId.toLowerCase(), f.w12.itemId.toLowerCase()].sort(compareText)
    const ids = low + ',' + high
    return ['items:' + ids, 'stock:' + ids]
  }

  /** The stock and its reservations of the company, one line per stock row. */
  async function stockPosition(f: RaceFixture): Promise<string[]> {
    const { rows } = await f.setupClient.query<StockRow>(
      `SELECT item_id, warehouse_id, current_stock::text AS current_stock, reserved_stock::text AS reserved_stock
       FROM warehouse_stock WHERE tenant_id = $1`,
      [f.tenant.tenantId],
    )
    return sortedLabels(rows.map((row) =>
      `${itemName(f, row.item_id)}@${placeName(f, row.warehouse_id)}=${row.current_stock}/${row.reserved_stock}`))
  }

  /**
   * Every movement of the company as a label. A movement of a sale names the
   * line it explains: the line of the sale in its reference, on the same item.
   */
  async function readMovements(f: RaceFixture): Promise<string[]> {
    const { rows } = await f.setupClient.query<MovementRow>(
      `SELECT m.type::text AS type, m.quantity::text AS quantity, m.reference_type, m.reference_id,
              m.item_id, m.warehouse_id, m.sale_item_id,
              (m.sale_item_id IS NOT NULL AND si.id IS NULL) AS line_without_parent,
              (si.id IS NOT NULL
               AND (si.sale_id IS DISTINCT FROM m.reference_id OR si.item_id IS DISTINCT FROM m.item_id)) AS line_of_another_document
       FROM stock_movements m
       LEFT JOIN sale_items si ON si.tenant_id = m.tenant_id AND si.id = m.sale_item_id
       WHERE m.tenant_id = $1`,
      [f.tenant.tenantId],
    )
    expect(rows.filter((row) => row.line_without_parent || row.line_of_another_document)).toEqual([])
    return sortedLabels(rows.map((row) =>
      `${row.reference_type ?? 'none'} ${row.type} ${itemName(f, row.item_id)}@${placeName(f, row.warehouse_id)} ${row.quantity}`))
  }

  /** The documents the movements of one kind name: the sale names itself in its own movement, so it is left out here. */
  async function readReferences(f: RaceFixture, referenceType: string): Promise<Array<string | null>> {
    const { rows } = await f.setupClient.query<{ reference_id: string | null }>(
      'SELECT DISTINCT reference_id FROM stock_movements WHERE tenant_id = $1 AND reference_type = $2',
      [f.tenant.tenantId, referenceType],
    )
    return rows.map((row) => row.reference_id)
  }

  /** The lines the sales left: the item, its base quantity, its frozen cost and the total of its sale. */
  async function readLines(f: RaceFixture): Promise<string[]> {
    const { rows } = await f.setupClient.query<LineRow>(
      `SELECT si.item_id, si.base_quantity::text AS base_quantity, si.line_cogs::text AS line_cogs, s.total::text AS total
       FROM sale_items si JOIN sales s ON s.tenant_id = si.tenant_id AND s.id = si.sale_id
       WHERE si.tenant_id = $1`,
      [f.tenant.tenantId],
    )
    return sortedLabels(rows.map((row) =>
      `${itemName(f, row.item_id)} ${row.base_quantity} ${row.line_cogs} @ ${row.total}`))
  }

  /** The revenue of the sales and the cost of the goods they sold, in thousandths. */
  async function readMoney(f: RaceFixture): Promise<{ revenue: number; cogs: number }> {
    const { rows } = await f.setupClient.query<MoneyRow>(
      `SELECT COALESCE(sum(s.total), 0)::text AS revenue,
              COALESCE((SELECT sum(si.line_cogs) FROM sale_items si
                        WHERE si.tenant_id = $1 AND si.line_cogs IS NOT NULL), 0)::text AS cogs
       FROM sales s WHERE s.tenant_id = $1 AND NOT s.is_return`,
      [f.tenant.tenantId],
    )
    const row = rows[0]
    if (!row) throw new Error('The sales of the company could not be summed')
    return { revenue: toMinor(row.revenue), cogs: toMinor(row.cogs) }
  }

  async function readVouchers(f: RaceFixture): Promise<VoucherRow[]> {
    const { rows } = await f.setupClient.query<VoucherRow>(
      `SELECT voucher_type, sum(debit)::text AS debit, sum(credit)::text AS credit
       FROM gl_entries WHERE tenant_id = $1 GROUP BY voucher_type, voucher_id`,
      [f.tenant.tenantId],
    )
    return rows
  }

  /** The balance of an account of the chart, debits less credits, in thousandths. */
  async function netOfAccount(f: RaceFixture, accountNumber: string): Promise<number> {
    const { rows } = await f.setupClient.query<{ net: string }>(
      `SELECT COALESCE(sum(e.debit) - sum(e.credit), 0)::text AS net
       FROM gl_entries e JOIN chart_of_accounts a ON a.id = e.account_id
       WHERE e.tenant_id = $1 AND a.account_number = $2`,
      [f.tenant.tenantId, accountNumber],
    )
    return toMinor(rows[0]?.net ?? '0')
  }

  /** The counts the tenant_usage row carries must be the counts the tables hold. */
  async function readUsage(f: RaceFixture): Promise<UsageRow> {
    const { rows } = await f.setupClient.query<UsageRow>(
      `SELECT u.sales_count, u.sale_items_count, u.stock_transfers_count,
              (SELECT count(*)::int4 FROM sales s WHERE s.tenant_id = u.tenant_id) AS sales,
              (SELECT count(*)::int4 FROM sale_items si WHERE si.tenant_id = u.tenant_id) AS lines,
              (SELECT count(*)::int4 FROM stock_transfers st WHERE st.tenant_id = u.tenant_id) AS transfers
       FROM tenant_usage u WHERE u.tenant_id = $1`,
      [f.tenant.tenantId],
    )
    const row = rows[0]
    if (!row) throw new Error('The company has no row of usage')
    return row
  }

  /** The last invoice number the company took, whether or not the sale that took it committed. */
  async function readInvoiceCounter(f: RaceFixture): Promise<string> {
    const { rows } = await f.setupClient.query<{ last_value: string }>(
      "SELECT last_value::text AS last_value FROM document_counters WHERE tenant_id = $1 AND series = 'INV'",
      [f.tenant.tenantId],
    )
    return rows[0]?.last_value ?? '0'
  }

  /**
   * Every voucher of the company balances on its own, the cost of the goods
   * sold and the balance of the stock account are exact, and the vouchers are
   * the expected ones.
   *
   * @param expectedCogs The balance of 5100, debits less credits, in thousandths
   * @param voucherTypes One entry per voucher of the company
   * @param expectedInventoryDelta The balance of 1400, debits less credits, in thousandths: a sale
   *   credits it for its cost, a shortage of a count or an adjustment credits it for the value of
   *   what was lost, a surplus debits it for the value of what was found, and a transfer between
   *   two stock locations debits and credits it by the same value
   * @param adjustmentValues The debit of every `stock_adjustment` voucher, in thousandths
   */
  async function expectBalancedLedger(
    f: RaceFixture,
    expectedCogs: number,
    voucherTypes: readonly string[],
    expectedInventoryDelta: number,
    adjustmentValues?: readonly number[],
  ): Promise<void> {
    const vouchers = await readVouchers(f)
    expect(sortedLabels(vouchers.map((voucher) => voucher.voucher_type))).toEqual(sortedLabels(voucherTypes))
    expect(vouchers.filter((voucher) => toMinor(voucher.debit) !== toMinor(voucher.credit))).toEqual([])
    if (adjustmentValues) {
      const bySize = (left: number, right: number) => left - right
      expect(
        vouchers
          .filter((voucher) => voucher.voucher_type === 'stock_adjustment')
          .map((voucher) => toMinor(voucher.debit))
          .sort(bySize),
      ).toEqual([...adjustmentValues].sort(bySize))
    }
    expect(await netOfAccount(f, '5100')).toBe(expectedCogs)
    expect(await netOfAccount(f, '1400')).toBe(expectedInventoryDelta)
  }

  const ONE_CHECKOUT_LINES = ['W 24.000 6.000 @ 12.600', 'W12 12.000 3.000 @ 12.600']
  const ONE_CHECKOUT_MOVEMENTS = ['sale out W@WH1 24.000', 'sale out W12@WH1 12.000']

  test('race 1: two checkouts for the final carton answer [200, 400 INSUFFICIENT_STOCK], close the stock at 0.000 and burn no invoice number', async () => {
    const f = await seedRaceFixture()
    try {
      // One carton of 24 pieces is all the company has.
      await setStock(pgShimOf(f.setupClient), f.tenant.tenantId, f.tenant.warehouseId, f.w.itemId, '24.000', '0.000')

      const race = await runRace(
        () => asActor(() => postCheckout(checkoutBody(f, 'cartonFirst', true))),
        () => asActor(() => postCheckout(checkoutBody(f, 'cartonFirst', true))),
        'race 1',
        // Two checkouts: the follower waits for the advisory lock of the invoice counter.
        'advisory',
      )

      const only = f.w.itemId.toLowerCase()
      expectLegalRace(race, ['items:' + only, 'stock:' + only], ['items:' + only, 'stock:' + only], 'advisory')
      expect([race.leader.status, race.follower.status]).toEqual([200, 400])
      expect(await race.follower.json()).toMatchObject({ code: 'INSUFFICIENT_STOCK' })

      // One sale, one line, one movement, and nothing left of the carton. W12 was never in the cart.
      expect(await readLines(f)).toEqual(['W 24.000 6.000 @ 8.400'])
      expect(await readMoney(f)).toEqual({ revenue: 8400, cogs: 6000 })
      expect(await readMovements(f)).toEqual(['sale out W@WH1 24.000'])
      expect(await stockPosition(f)).toEqual(sortedLabels(['W@WH1=0.000/0.000', 'W12@WH1=24.000/0.000']))

      // The refused checkout rolled back with the number it had taken, and with its sale and its line.
      expect(await readInvoiceCounter(f)).toBe('1')
      expect(await readUsage(f)).toEqual({ sales_count: 1, sale_items_count: 1, stock_transfers_count: 0, sales: 1, lines: 1, transfers: 0 })
      // One carton of 24 pieces at 0.250 leaves the stock account at -6.000.
      await expectBalancedLedger(f, 6000, ['sale'], -6000)
    } finally {
      f.setupClient.release()
    }
  }, 120_000)

  test('race 2: two checkouts in opposite input orders ([W, W12] and [W12, W]) both answer 200 and take 25.200 of revenue for 18.000 of cost', async () => {
    const f = await seedRaceFixture()
    try {
      const race = await runRace(
        () => asActor(() => postCheckout(checkoutBody(f, 'cartonFirst'))),
        () => asActor(() => postCheckout(checkoutBody(f, 'cartonLast'))),
        'race 2',
        // Two checkouts, whatever the order of their bodies: the invoice counter again.
        'advisory',
      )

      // The order of the body changes nothing: both lock the same items first, then the same stock rows.
      expectLegalRace(race, checkoutTrace(f), checkoutTrace(f), 'advisory')
      expect([race.leader.status, race.follower.status]).toEqual([200, 200])
      const first = (await race.leader.json()) as SaleBody
      const second = (await race.follower.json()) as SaleBody
      expect([first.total, second.total]).toEqual(['12.600', '12.600'])
      expect(new Set([first.id, second.id]).size).toBe(2)
      expect(new Set([first.invoiceNo, second.invoiceNo]).size).toBe(2)

      expect(await readLines(f)).toEqual(sortedLabels([...ONE_CHECKOUT_LINES, ...ONE_CHECKOUT_LINES]))
      expect(await readMoney(f)).toEqual({ revenue: 25200, cogs: 18000 })
      expect(await readMovements(f)).toEqual(sortedLabels([...ONE_CHECKOUT_MOVEMENTS, ...ONE_CHECKOUT_MOVEMENTS]))
      expect(await stockPosition(f)).toEqual(sortedLabels(['W@WH1=0.000/0.000', 'W12@WH1=0.000/0.000']))

      expect(await readInvoiceCounter(f)).toBe('2')
      expect(await readUsage(f)).toEqual({ sales_count: 2, sale_items_count: 4, stock_transfers_count: 0, sales: 2, lines: 4, transfers: 0 })
      // Two checkouts of 36 pieces at 0.250 leave the stock account at -18.000.
      await expectBalancedLedger(f, 18000, ['sale', 'sale'], -18000)
    } finally {
      f.setupClient.release()
    }
  }, 120_000)

  for (const leader of LEADERS) {
    test(`race 3 (${leader} first): a checkout of [W, W12] against the shipment of a transfer of [W12, W] leaves both stock locations exact`, async () => {
      const f = await seedRaceFixture()
      try {
        // The lines of the transfer come in the order opposite to the cart of the leader checkout.
        const created = await asActor(() => createTransfer(jsonRequest(API + '/stock-transfers', 'POST', {
          fromWarehouseId: f.tenant.warehouseId,
          toWarehouseId: f.secondWarehouseId,
          items: [{ itemId: f.w12.itemId, quantity: 12 }, { itemId: f.w.itemId, quantity: 24 }],
        })))
        expect(created.status).toBe(200)
        const transfer = (await created.json()) as TransferBody
        const context = contextOf(transfer.id)
        const resource = API + '/stock-transfers/' + transfer.id

        const submitted = await asActor(() =>
          changeTransfer(jsonRequest(resource, 'PUT', { action: 'submit_for_approval' }), context))
        const approved = await asActor(() =>
          changeTransfer(jsonRequest(resource, 'PUT', { action: 'approve' }), context))
        expect([submitted.status, approved.status]).toEqual([200, 200])
        // The approval reserves the goods at the source: the 48 pieces hold 24 reserved, the 24 hold 12.
        expect(await stockPosition(f)).toEqual(sortedLabels(['W@WH1=48.000/24.000', 'W12@WH1=24.000/12.000']))

        const checkout = () =>
          asActor(() => postCheckout(checkoutBody(f, leader === 'checkout' ? 'cartonFirst' : 'cartonLast')))
        const ship = () => asActor(() =>
          changeTransfer(jsonRequest(resource, 'PUT', { action: 'ship' }), context))
        // The shipment takes no advisory lock: whichever comes first, the other waits for the rows of the items.
        const race = leader === 'checkout'
          ? await runRace(checkout, ship, 'race 3', 'row')
          : await runRace(ship, checkout, 'race 3', 'row')

        expectLegalRace(
          race,
          leader === 'checkout' ? checkoutTrace(f) : stockWriterTrace(f),
          leader === 'checkout' ? stockWriterTrace(f) : checkoutTrace(f),
          'row',
        )
        expect([race.leader.status, race.follower.status]).toEqual([200, 200])

        const received = await asActor(() =>
          changeTransfer(jsonRequest(resource, 'PUT', { action: 'receive' }), context))
        expect(received.status).toBe(200)
        const stored = await f.setupClient.query<{ status: string }>(
          'SELECT status::text AS status FROM stock_transfers WHERE tenant_id = $1 AND id = $2',
          [f.tenant.tenantId, transfer.id],
        )
        expect(stored.rows).toEqual([{ status: 'completed' }])

        // The source is empty and free of its reservations; the destination holds exactly what was transferred.
        expect(await stockPosition(f)).toEqual(sortedLabels([
          'W@WH1=0.000/0.000', 'W12@WH1=0.000/0.000', 'W@WH2=24.000/0.000', 'W12@WH2=12.000/0.000',
        ]))
        expect(await readMovements(f)).toEqual(sortedLabels([
          ...ONE_CHECKOUT_MOVEMENTS,
          'stock_transfer out W@WH1 24.000', 'stock_transfer out W12@WH1 12.000',
          'stock_transfer in W@WH2 24.000', 'stock_transfer in W12@WH2 12.000',
        ]))
        expect(await readReferences(f, 'stock_transfer')).toEqual([transfer.id])

        expect(await readLines(f)).toEqual(sortedLabels(ONE_CHECKOUT_LINES))
        expect(await readMoney(f)).toEqual({ revenue: 12600, cogs: 9000 })
        expect(await readInvoiceCounter(f)).toBe('1')
        expect(await readUsage(f)).toEqual({ sales_count: 1, sale_items_count: 2, stock_transfers_count: 1, sales: 1, lines: 2, transfers: 1 })
        // The sale credits the stock account with its cost of 9.000; the transfer debits and credits it by the same value.
        await expectBalancedLedger(f, 9000, ['sale', 'stock_transfer'], -9000)
        // The transfer posts its value once, 36 pieces at 0.250, from the stock account to itself.
        const transferVoucher = (await readVouchers(f)).find((voucher) => voucher.voucher_type === 'stock_transfer')
        expect(transferVoucher).toMatchObject({ debit: '9.000', credit: '9.000' })
      } finally {
        f.setupClient.release()
      }
    }, 120_000)

    test(`race 4 (${leader} first): a checkout of [W, W12] against a bulk stock adjustment of [W12, W] applies the sale and the variance once each`, async () => {
      const f = await seedRaceFixture()
      try {
        const checkout = () =>
          asActor(() => postCheckout(checkoutBody(f, leader === 'checkout' ? 'cartonFirst' : 'cartonLast')))
        // The adjustment names its items in the order opposite to the cart of the leader checkout.
        const adjust = () => asActor(() => applyBulkAdjustment(jsonRequest(API + '/stock-adjustments/bulk', 'POST', {
          warehouseId: f.tenant.warehouseId,
          adjustments: [{ itemId: f.w12.itemId, newQuantity: 30 }, { itemId: f.w.itemId, newQuantity: 54 }],
        })))
        // The bulk adjustment takes no advisory lock: whichever comes first, the other waits for the rows of the items.
        const race = leader === 'checkout'
          ? await runRace(checkout, adjust, 'race 4', 'row')
          : await runRace(adjust, checkout, 'race 4', 'row')

        expectLegalRace(
          race,
          leader === 'checkout' ? checkoutTrace(f) : stockWriterTrace(f),
          leader === 'checkout' ? stockWriterTrace(f) : checkoutTrace(f),
          'row',
        )
        expect([race.leader.status, race.follower.status]).toEqual([200, 200])
        const answer = (await (leader === 'checkout' ? race.follower : race.leader).json()) as BulkAdjustmentBody
        expect(answer).toEqual({ adjusted: 2, total: 2, errors: [] })

        // The variance is counted from the stock the sale left, or from the stock before the sale.
        const afterTheSale = leader === 'checkout'
        expect(await stockPosition(f)).toEqual(sortedLabels(afterTheSale
          ? ['W@WH1=54.000/0.000', 'W12@WH1=30.000/0.000']
          : ['W@WH1=30.000/0.000', 'W12@WH1=18.000/0.000']))
        expect(await readMovements(f)).toEqual(sortedLabels([
          ...ONE_CHECKOUT_MOVEMENTS,
          'bulk_adjustment adjustment W@WH1 ' + (afterTheSale ? '30.000' : '6.000'),
          'bulk_adjustment adjustment W12@WH1 ' + (afterTheSale ? '18.000' : '6.000'),
        ]))
        // A bulk adjustment explains itself: its movement names no document.
        expect(await readReferences(f, 'bulk_adjustment')).toEqual([null])

        expect(await readLines(f)).toEqual(sortedLabels(ONE_CHECKOUT_LINES))
        expect(await readMoney(f)).toEqual({ revenue: 12600, cogs: 9000 })
        expect(await readInvoiceCounter(f)).toBe('1')
        expect(await readUsage(f)).toEqual({ sales_count: 1, sale_items_count: 2, stock_transfers_count: 0, sales: 1, lines: 2, transfers: 0 })
        // Every variance posts once: 30 and 18 pieces at 0.250, or 6 and 6. Both are surpluses, so the
        // stock account is debited: -9.000 of the sale and +12.000 after it, or +3.000 and then -9.000.
        await expectBalancedLedger(
          f, 9000, ['sale', 'stock_adjustment', 'stock_adjustment'], afterTheSale ? 3000 : -6000,
          afterTheSale ? [4500, 7500] : [1500, 1500],
        )
      } finally {
        f.setupClient.release()
      }
    }, 120_000)

    test(`race 5 (${leader} first): a checkout of [W, W12] against the completion of a stock take counted in [W12, W] applies the count and the sale once each`, async () => {
      const f = await seedRaceFixture()
      try {
        const created = mustRespond(await asActor(() => createStockTake(
          jsonRequest(API + '/stock-takes', 'POST', { warehouseId: f.tenant.warehouseId }))), 'create stock take')
        expect(created.status).toBe(201)
        const take = (await created.json()) as StockTakeBody
        const context = contextOf(take.id)
        const resource = API + '/stock-takes/' + take.id

        const lines = await f.setupClient.query<{ id: string; item_id: string }>(
          'SELECT id, item_id FROM stock_take_items WHERE tenant_id = $1 AND stock_take_id = $2',
          [f.tenant.tenantId, take.id],
        )
        const lineOf = (itemId: string): string => {
          const line = lines.rows.find((row) => row.item_id === itemId)
          if (!line) throw new Error('The stock take has no line for the item ' + itemId)
          return line.id
        }
        // 30 of the 48 pieces of W and 18 of the 24 pieces of W12 are counted, in the order opposite to the cart.
        // The count records a shortage of 18 and 6 pieces against the stock of that moment; the completion
        // reads its variance again on the stock it locks, whatever a sale did to the stock meanwhile.
        const counted = mustRespond(await asActor(() => countStockTakeItems(jsonRequest(resource + '/items', 'PUT', {
          items: [
            { itemId: lineOf(f.w12.itemId), countedQuantity: 18 },
            { itemId: lineOf(f.w.itemId), countedQuantity: 30 },
          ],
        }), context)), 'count stock take')
        const started = mustRespond(await asActor(() =>
          changeStockTake(jsonRequest(resource, 'PUT', { status: 'in_progress' }), context)), 'start stock take')
        expect([counted.status, started.status]).toEqual([200, 200])

        const checkout = () =>
          asActor(() => postCheckout(checkoutBody(f, leader === 'checkout' ? 'cartonFirst' : 'cartonLast')))
        const complete = () =>
          asActor(() => completeStockTake(new NextRequest(resource + '/complete', { method: 'POST' }), context))
        // The completion takes no advisory lock: whichever comes first, the other waits for the rows of the items.
        const race = leader === 'checkout'
          ? await runRace(checkout, complete, 'race 5', 'row')
          : await runRace(complete, checkout, 'race 5', 'row')

        expectLegalRace(
          race,
          leader === 'checkout' ? checkoutTrace(f) : stockWriterTrace(f),
          leader === 'checkout' ? stockWriterTrace(f) : checkoutTrace(f),
          'row',
        )
        expect([race.leader.status, race.follower.status]).toEqual([200, 200])
        const answer = (await (leader === 'checkout' ? race.follower : race.leader).json()) as CompleteBody
        // Both orders adjust two lines: a surplus counts exactly as much as a shortage.
        expect(answer).toMatchObject({ success: true, adjustmentCount: 2, skippedServices: 0 })
        const stored = await f.setupClient.query<{ status: string }>(
          'SELECT status::text AS status FROM stock_takes WHERE tenant_id = $1 AND id = $2',
          [f.tenant.tenantId, take.id],
        )
        expect(stored.rows).toEqual([{ status: 'completed' }])

        // The count sets the stock to what was counted, and its variance is what the stock it locked held:
        //   after the sale, 24 and 12 pieces are left against the 30 and 18 counted: a surplus of 6 and 6;
        //   before it, the 48 and 24 are counted down to 30 and 18: a shortage of 18 and 6, and the sale
        //   then takes what it needs from what was counted.
        const afterTheSale = leader === 'checkout'
        expect(await stockPosition(f)).toEqual(sortedLabels(afterTheSale
          ? ['W@WH1=30.000/0.000', 'W12@WH1=18.000/0.000']
          : ['W@WH1=6.000/0.000', 'W12@WH1=6.000/0.000']))
        expect(await readMovements(f)).toEqual(sortedLabels([
          ...ONE_CHECKOUT_MOVEMENTS,
          'stock_take adjustment W@WH1 ' + (afterTheSale ? '6.000' : '18.000'),
          'stock_take adjustment W12@WH1 6.000',
        ]))
        expect(await readReferences(f, 'stock_take')).toEqual([take.id])

        expect(await readLines(f)).toEqual(sortedLabels(ONE_CHECKOUT_LINES))
        expect(await readMoney(f)).toEqual({ revenue: 12600, cogs: 9000 })
        expect(await readInvoiceCounter(f)).toBe('1')
        expect(await readUsage(f)).toEqual({ sales_count: 1, sale_items_count: 2, stock_transfers_count: 0, sales: 1, lines: 2, transfers: 0 })
        // Every variance posts once at 0.250 a piece, and each of the two orders meets one sign of it: a
        // surplus of 6 and 6 debits the stock account (+3.000) after the sale, a shortage of 18 and 6 credits
        // it (-6.000) before the sale. The sale always credits it with its cost of 9.000.
        await expectBalancedLedger(
          f, 9000, ['sale', 'stock_adjustment', 'stock_adjustment'], afterTheSale ? -6000 : -15000,
          afterTheSale ? [1500, 1500] : [1500, 4500],
        )
      } finally {
        f.setupClient.release()
      }
    }, 120_000)
  }
})
