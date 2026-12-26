/** @jest-environment node */

/**
 * Station 5.5 (022-kitchen-stations) Slice 5A (US9 / T108) — PostgreSQL 18
 * (QA gate 18.7) station Original claim races on
 * `POST /api/kitchen-orders/[id]/print`.
 *
 * Execution modes:
 * - Throwaway local/QA mode (`TEST_PG_URL` or `DATABASE_URL_TEST`): creates and
 *   drops a disposable `qa_ks_print_race_*` database on localhost.
 *
 *       TEST_PG_URL="postgresql://<superuser>:<password>@localhost:5432/postgres" \
 *       npx jest --runInBand src/lib/pos/__tests__/kitchen-stations-print-concurrency.pg.test.ts
 *
 *   The URL must name a local server (`localhost`, `127.0.0.1` or `[::1]`), a
 *   maintenance database, and a login allowed to CREATE DATABASE and to SET ROLE
 *   `app_user`. Without the URL the suite is `describe.skip`.
 * - Supervised env markers (`hasSupervisedEnvMarkers(process.env)`): intentionally
 *   fails closed (`describe.skip`) unless `SUITE_PATH` is explicitly included in
 *   `ALLOWED_PG18_SUITES` (which stays frozen at the 10 canonical `034` suites).
 *
 * Lock-barrier strategy:
 * - An automatic claim (`automatic: true`) takes the parent `restaurant_orders`
 *   row `FOR SHARE`, then stamps the station portion with one conditional
 *   `UPDATE "kitchen_station_portions" SET "printed_at" = now()` (`printed_at IS
 *   NULL`, and the portion never handed or dispatched without delivery). A manual
 *   claim runs the same UPDATE without the parent lock.
 * - `PUT /api/kitchen-orders/[id]` takes the same parent row `FOR UPDATE` before
 *   it changes the preparation or the delivery evidence.
 * - `runRaced` holds the first request right after the statement matching
 *   `target` and starts the second one. `contended` waits until `pg_stat_activity`
 *   reports the second backend waiting for the first (`wait_event_type = 'Lock'`
 *   and `blockerPid = ANY(pg_blocking_pids(pid))`). `independent` is used where
 *   the two requests do not exclude each other (share versus share, or two
 *   station rows): the second must answer while the first is still held.
 * - Every test asserts `pg_stat_database.deadlocks` did not move, that no request
 *   failed with SQLSTATE `40P01` (deadlock) or `55P03` (lock not available), and
 *   that no backend of the suite database is left waiting on a lock.
 *
 * Note: `seedStationBranch` in `restaurant-fixture.ts` is typed for `PGlite`, so
 * this PostgreSQL suite uses a local SQL-equivalent `seedStationBranchOnPool`
 * helper without modifying `restaurant-fixture.ts`.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type QueryConfig } from 'pg'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { localhostUrl } from '@/lib/db/test-support/offline-bootstrap'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import {
  ALLOWED_PG18_SUITES,
  createSupervisedPgPool,
  hasSupervisedEnvMarkers,
  runSuiteLocalAdminHook,
  type SupervisedPgPoolHandle,
} from '@/lib/db/test-support/restaurant-pg18-supervised-runtime'
import { POST as createOrderRoute } from '@/app/api/restaurant-orders/route'
import { POST as sendOrderRoute } from '@/app/api/restaurant-orders/[id]/send/route'
import { GET as readStationTicketRoute, PUT as updateKitchenOrderRoute } from '@/app/api/kitchen-orders/[id]/route'
import { POST as printKitchenTicketRoute } from '@/app/api/kitchen-orders/[id]/print/route'
import { logError } from '@/lib/ai/error-logger'

type RouteSession = {
  user: {
    id: string
    tenantId: string
    tenantSlug: string
    role: string
    isOwner: boolean
    mode: string
    businessType: string
    accountId?: string | null
    sessionToken: string
    sessionVersion: number
  }
}

type Fixture = Awaited<ReturnType<typeof seedRestaurantFixture>>
type KitchenBranch = Awaited<ReturnType<Fixture['a']['branch']>>

type PrintLine = { itemId: string; itemName: string; unitPrice: string }

type PrintBranch = {
  branchId: string
  openingId: string
  stations: { general: string; grill: string; drinks: string; category: string }
  lines: readonly PrintLine[]
}

type SentBatch = { id: string; portions: Array<{ id: string; stationId: string }> }

type StationTicketView = {
  id: string
  active: boolean
  stationId: string
  stationPortionId: string
  printedAt: string | null
  printOrigin: string | null
  updatedAt: string
}

type PrintClaim = { copy: boolean; stationId: string; portionId: string }

type PortionRow = {
  id: string
  station_id: string
  left_screen_at: Date | null
  handoff_state: string | null
  dispatched_at: Date | null
  printed_at: Date | null
  printed_by: string | null
  print_origin: string | null
}

/** Either an automatic claim pinned to one baseline, or a manual copy request. */
type PrintBody = { branchId: string; screen: 'cashier' | 'kds'; stationId: string } & (
  | { automatic: true; expectedUpdatedAt: string }
  | { automatic?: undefined; expectedUpdatedAt?: undefined }
)

type KitchenMutation = { action: 'all_ready' | 'mark_served'; stationId: string }

type LockFailure = '40P01' | '55P03'

const ORIGIN = 'https://kitchen-a.test'
const HOST = 'kitchen-a.test'

let mockPool: Pool
let mockLockTarget: RegExp | undefined
let mockAfterLock: ((pid: number) => Promise<void>) | undefined
const mockSessionStore = new AsyncLocalStorage<RouteSession | null>()
const caughtSqlStates: string[] = []

jest.mock('server-only', () => ({}), { virtual: true })

jest.mock('@/lib/db/pool', () => {
  function wrapClient(client: {
    query: (queryTextOrConfig: string | QueryConfig, values?: unknown[]) => Promise<unknown>
    release: (err?: boolean | Error) => void
  }) {
    return {
      release: (err?: boolean | Error) => client.release(err),
      async query(query: string | QueryConfig, values?: unknown[]) {
        const result = await client.query(query, values)
        const text = typeof query === 'string' ? query : query.text
        if (mockLockTarget && mockAfterLock && mockLockTarget.test(text)) {
          const afterLock = mockAfterLock
          mockAfterLock = undefined
          const pidResult = (await client.query('SELECT pg_backend_pid() AS pid')) as {
            rows: Array<{ pid: number }>
          }
          await afterLock(pidResult.rows[0].pid)
        }
        return result
      },
    }
  }
  return {
    getSharedPool: () => mockPool,
    getTenantPool: () => ({
      async connect() {
        const client = await mockPool.connect()
        return wrapClient(client as unknown as Parameters<typeof wrapClient>[0])
      },
      query: async (query: string | QueryConfig, values?: unknown[]) =>
        mockPool.query(query as never, values as never),
    }),
    closeSharedPool: jest.fn(),
  }
})

jest.mock('@/lib/auth', () => ({
  get resolveUserIdRequired() {
    return jest.requireActual('@/lib/auth/resolve-user').resolveUserIdRequired
  },
  get resolveUserId() {
    return jest.requireActual('@/lib/auth/resolve-user').resolveUserId
  },
  authWithCompany: jest.fn(async () => mockSessionStore.getStore() ?? null),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
  auditWorkOrderInvoiceIntegrity: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))
jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => undefined),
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

const SUITE_PATH = 'src/lib/pos/__tests__/kitchen-stations-print-concurrency.pg.test.ts'
const supervisedMode = hasSupervisedEnvMarkers(process.env)
const supervisedAllowed = supervisedMode && ALLOWED_PG18_SUITES.includes(SUITE_PATH)
const testPgUrl = supervisedMode ? undefined : (process.env.TEST_PG_URL || process.env.DATABASE_URL_TEST)
const describeIf = supervisedAllowed || testPgUrl ? describe : describe.skip

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
}

jest.setTimeout(180_000)

/** The conditional stamp of the portion Original: `update "kitchen_station_portions" set "printed_at" = ...`. */
const PORTION_STAMP = /update "kitchen_station_portions" set "printed_at"/i
/** The parent lock of an automatic claim (`for share of "restaurant_orders"`). */
const PARENT_SHARE_LOCK = /from "restaurant_orders"[\s\S]*for share of (?:"public"\.)?"restaurant_orders"/i
/** The parent lock of every preparation or delivery write of the ticket (`for update of "restaurant_orders"`). */
const PARENT_UPDATE_LOCK = /from "restaurant_orders"[\s\S]*for update of (?:"public"\.)?"restaurant_orders"/i
const LOCK_FAILURES = new Set<string>(['40P01', '55P03'])

async function applyMigrations(pool: Pool) {
  const migrations = readMigrationFiles({ migrationsFolder: path.join(process.cwd(), 'drizzle') })
  for (const migration of migrations) {
    for (const statement of migration.sql) {
      if (!statement.trim()) continue
      try {
        await pool.query<Record<string, unknown>>(statement)
      } catch (error) {
        throw new Error('Migration replay failed at ' + migration.folderMillis + ': ' + String(error), {
          cause: error,
        })
      }
    }
  }
}

function runAs<T>(session: RouteSession | null, work: () => Promise<T>): Promise<T> {
  return mockSessionStore.run(session, work)
}

function request(
  routePath: string,
  method: string,
  body: object,
  idempotencyKey: string = randomUUID(),
): NextRequest {
  return new NextRequest(ORIGIN + '/api/' + routePath, {
    method,
    headers: {
      host: HOST,
      origin: ORIGIN,
      'content-type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
  })
}

async function bounded<T>(promise: Promise<T>, ms = 10_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('race participant did not finish within the bound')), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function sqlCodeOf(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const directCode = (error as { code?: unknown }).code
  if (typeof directCode === 'string') return directCode
  const causeCode = (error as { cause?: { code?: unknown } }).cause?.code
  return typeof causeCode === 'string' ? causeCode : undefined
}

/** Remembers the SQLSTATE of a request that failed, so a lock failure can never hide behind an assertion. */
function tracked(promise: Promise<Response>): Promise<Response> {
  return promise.catch(error => {
    const code = sqlCodeOf(error)
    if (code) caughtSqlStates.push(code)
    throw error
  })
}

async function answered<T>(response: Response, label: string): Promise<T> {
  const text = await response.text()
  if (response.status !== 200) throw new Error(label + ' answered ' + response.status + ': ' + text)
  return JSON.parse(text) as T
}

function lockFailures(): LockFailure[] {
  const logged: unknown[] = (logError as jest.Mock).mock.calls.map((call: unknown[]) => call[1])
  return [...caughtSqlStates.map(code => ({ code })), ...logged]
    .map(sqlCodeOf)
    .filter((code): code is LockFailure => code !== undefined && LOCK_FAILURES.has(code))
}

async function seedStationBranchOnPool(pool: Pool, branch: KitchenBranch) {
  const { tenantId, branchId } = branch.order
  const generalId = randomUUID()
  const grillId = randomUUID()
  const drinksId = randomUUID()
  const categoryId = randomUUID()
  await pool.query<Record<string, unknown>>(
    `insert into kitchen_stations (id, tenant_id, branch_id, name, name_ar, is_general, is_active)
     values ($1, $4, $5, 'General', 'عام', true, true),
            ($2, $4, $5, 'Grill', 'مشويات', false, true),
            ($3, $4, $5, 'Drinks', 'مشروبات', false, true)`,
    [generalId, grillId, drinksId, tenantId, branchId],
  )
  await pool.query<Record<string, unknown>>(
    `insert into categories (id, tenant_id, name, is_active)
     values ($1, $2, $3, true)`,
    [categoryId, tenantId, 'Drinks ' + branchId],
  )
  await pool.query<Record<string, unknown>>(
    `insert into kitchen_station_assignments (tenant_id, branch_id, station_id, item_id, category_id)
     values ($1, $2, $3, $5, null),
            ($1, $2, $4, null, $6)`,
    [tenantId, branchId, grillId, drinksId, branch.line.itemId, categoryId],
  )
  await pool.query<Record<string, unknown>>(
    `update branches set kitchen_stations_enabled = true, kitchen_station_revision = 1
      where tenant_id = $1 and id = $2`,
    [tenantId, branchId],
  )
  return { general: generalId, grill: grillId, drinks: drinksId, category: categoryId }
}

describeIf('Kitchen station Original claim races (PostgreSQL 18)', () => {
  let adminPool: Pool | undefined
  let observerPool: Pool
  let supervisedPoolHandle: SupervisedPgPoolHandle | undefined
  let supervisedObserverHandle: SupervisedPgPoolHandle | undefined
  let databaseName: string | undefined
  let f: Fixture
  let cashierId: string
  let firstManagerId: string
  let secondManagerId: string
  let cashierSession: RouteSession
  let firstManagerSession: RouteSession
  let secondManagerSession: RouteSession
  let deadlocksBefore = 0
  let branchSequence = 0

  beforeAll(async () => {
    if (supervisedAllowed) {
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        throw new Error('Suite-local CREATE DATABASE must be skipped in supervised mode')
      })
      expect(createHook.skipped).toBe(true)
      supervisedPoolHandle = createSupervisedPgPool({
        env: process.env,
        expectedSuite: SUITE_PATH,
        max: 4,
        statementTimeoutMs: 20_000,
      })
      supervisedObserverHandle = createSupervisedPgPool({
        env: process.env,
        expectedSuite: SUITE_PATH,
        max: 1,
        statementTimeoutMs: 20_000,
      })
      databaseName = supervisedPoolHandle.databaseName
      mockPool = supervisedPoolHandle.pool as unknown as Pool
      observerPool = supervisedObserverHandle.pool as unknown as Pool
    } else {
      const url = localhostUrl(testPgUrl!)
      adminPool = new Pool({ connectionString: url.toString(), max: 1, connectionTimeoutMillis: 5_000 })
      const name = 'qa_ks_print_race_' + randomUUID().replaceAll('-', '')
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        await adminPool!.query<Record<string, unknown>>('CREATE DATABASE "' + name + '" TEMPLATE template0')
      })
      expect(createHook.skipped).toBe(false)
      databaseName = name
      url.pathname = '/' + name
      mockPool = new Pool({
        connectionString: url.toString(),
        max: 4,
        statement_timeout: 20_000,
        connectionTimeoutMillis: 5_000,
      })
      observerPool = new Pool({
        connectionString: url.toString(),
        max: 1,
        statement_timeout: 20_000,
        connectionTimeoutMillis: 5_000,
      })
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await applyMigrations(mockPool)
    f = await seedRestaurantFixture(mockPool)

    async function createActor(role: string): Promise<string> {
      const id = randomUUID()
      const label = role + '-' + id.slice(0, 8)
      await mockPool.query<Record<string, unknown>>(
        `insert into users (id, tenant_id, full_name, email, password_hash, role, access_mode, is_active)
         values ($1, $2, $3, $4, 'fixture', $5, 'company', true)`,
        [id, f.a.tenantId, label, label + '@kitchen-print-race.test', role],
      )
      return id
    }

    cashierId = await createActor('cashier')
    // Two kitchen managers at two station screens: both may claim on the `kds` screen.
    firstManagerId = await createActor('manager')
    secondManagerId = await createActor('manager')

    const makeSession = (id: string, role: string): RouteSession => ({
      user: {
        id,
        tenantId: f.a.tenantId,
        tenantSlug: 'kitchen-a',
        role,
        isOwner: false,
        mode: 'company',
        businessType: 'restaurant',
        accountId: null,
        sessionToken: 'test-session-' + id,
        sessionVersion: 0,
      },
    })
    cashierSession = makeSession(cashierId, 'cashier')
    firstManagerSession = makeSession(firstManagerId, 'manager')
    secondManagerSession = makeSession(secondManagerId, 'manager')
  }, 180_000)

  afterAll(async () => {
    try {
      try {
        if (supervisedPoolHandle || supervisedObserverHandle) {
          const ended = await Promise.allSettled([
            supervisedPoolHandle?.end(),
            supervisedObserverHandle?.end(),
          ])
          const firstRejection = ended.find(
            (result): result is PromiseRejectedResult => result.status === 'rejected',
          )
          if (firstRejection) throw firstRejection.reason
        } else {
          if (mockPool) await mockPool.end().catch(() => undefined)
          if (observerPool) await observerPool.end().catch(() => undefined)
        }
        await runSuiteLocalAdminHook(process.env, 'drop_database', async () => {
          if (databaseName && adminPool) {
            await adminPool.query<Record<string, unknown>>('DROP DATABASE IF EXISTS "' + databaseName + '" WITH (FORCE)')
          }
        })
      } finally {
        if (adminPool) await adminPool.end().catch(() => undefined)
      }
    } finally {
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      __resetAppRoleCheckForTests()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockLockTarget = undefined
    mockAfterLock = undefined
    caughtSqlStates.length = 0
    deadlocksBefore = await deadlockCount()
  })

  afterEach(async () => {
    mockLockTarget = undefined
    mockAfterLock = undefined
    expect(await deadlockCount()).toBe(deadlocksBefore)
    expect(lockFailures()).toEqual([])
    expect(await lockWaiters()).toBe(0)
  })

  async function deadlockCount(): Promise<number> {
    const { rows } = await observerPool.query<{ deadlocks: string }>(
      'select deadlocks::text as deadlocks from pg_stat_database where datname = current_database()',
    )
    const row = rows[0]
    if (!row) throw new Error('Missing pg_stat_database row for current database')
    return Number(row.deadlocks)
  }

  /** Backends of the suite database still waiting on a lock once the test answered. */
  async function lockWaiters(): Promise<number> {
    const { rows } = await observerPool.query<{ waiting: string }>(
      `select count(*)::text as waiting from pg_stat_activity
        where datname = $1 and wait_event_type = 'Lock' and pid <> pg_backend_pid()`,
      [databaseName],
    )
    return Number(rows[0]?.waiting ?? '0')
  }

  async function waitForLockWait(blockerPid: number): Promise<void> {
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      const { rows } = await observerPool.query<{ waiting: boolean }>(
        `select exists(
           select 1 from pg_stat_activity
            where datname = $1 and wait_event_type = 'Lock'
              and $2 = any(pg_blocking_pids(pid))
         ) as waiting`,
        [databaseName, blockerPid],
      )
      if (rows[0]?.waiting) return
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    throw new Error('The second participant never waited for the lock of the first transaction')
  }

  /**
   * Holds the first request right after the statement `target` matched and
   * starts the second one while the first still holds what it locked.
   * `contended`: the second must wait for the backend of the first.
   * `independent`: the requests do not exclude each other, so the second must
   * answer completely while the first is still held.
   */
  async function runRaced(
    target: RegExp,
    startFirst: () => Promise<Response>,
    startSecond: () => Promise<Response>,
    mode: 'contended' | 'independent',
  ) {
    mockLockTarget = target
    const locked = Promise.withResolvers<number>()
    const resume = Promise.withResolvers<void>()
    let didLock = false
    mockAfterLock = async pid => {
      didLock = true
      locked.resolve(pid)
      await resume.promise
    }
    const first = startFirst()
    let second: Promise<Response> | undefined
    try {
      const blocker = await bounded(
        Promise.race([
          locked.promise,
          first.then(response => {
            if (didLock) return locked.promise
            throw new Error(
              'The first route returned before locking ' + target + ': status=' + response.status,
            )
          }),
        ]),
      )
      second = startSecond()
      if (mode === 'contended') await bounded(waitForLockWait(blocker))
      else await bounded(second)
    } finally {
      mockAfterLock = undefined
      mockLockTarget = undefined
      resume.resolve()
      await Promise.allSettled(second ? [first, second] : [first])
    }
    return [await first, await second!] as const
  }

  async function createPrintBranch(kitchenOutput: 'kitchen_pc' | 'cashier'): Promise<PrintBranch> {
    branchSequence += 1
    const code = 'PR' + String(branchSequence).padStart(4, '0')
    const branch = await f.a.branch(code, false)
    // The output mode of the branch decides which screen may print its tickets.
    await mockPool.query<Record<string, unknown>>(
      'update branches set kitchen_output = $3, is_active = true where tenant_id = $1 and id = $2',
      [f.a.tenantId, branch.branchId, kitchenOutput],
    )
    await mockPool.query<Record<string, unknown>>(
      'update items set track_stock = false, selling_price = 3.500 where tenant_id = $1 and id = $2',
      [f.a.tenantId, branch.line.itemId],
    )
    const stations = await seedStationBranchOnPool(mockPool, branch)
    const drinks = await mockPool.query<{ id: string }>(
      `insert into items (tenant_id, name, sku, category_id, selling_price, cost_price, track_stock, is_active)
       values ($1, 'Mint Tea', $2, $3, 1.750, 0.300, false, true)
       returning id`,
      [f.a.tenantId, code + '-TEA', stations.category],
    )
    const general = await mockPool.query<{ id: string }>(
      `insert into items (tenant_id, name, sku, category_id, selling_price, cost_price, track_stock, is_active)
       values ($1, 'Bottled Water', $2, null, 1.000, 0.100, false, true)
       returning id`,
      [f.a.tenantId, code + '-WTR'],
    )
    const shift = await branch.open(cashierId, code + '-SHIFT')

    return {
      branchId: branch.branchId,
      openingId: shift.id,
      stations,
      lines: [
        { itemId: branch.line.itemId, itemName: 'Hummus', unitPrice: '3.500' },
        { itemId: drinks.rows[0].id, itemName: 'Mint Tea', unitPrice: '1.750' },
        { itemId: general.rows[0].id, itemName: 'Bottled Water', unitPrice: '1.000' },
      ],
    }
  }

  /** Takes the order and sends it through the real routes: one mixed batch on three stations. */
  async function createRoutedOrder(branch: PrintBranch): Promise<SentBatch> {
    const created = await runAs(cashierSession, () => createOrderRoute(request('restaurant-orders', 'POST', {
      orderType: 'takeaway',
      posOpeningEntryId: branch.openingId,
      items: branch.lines.map(line => ({ itemId: line.itemId, itemName: line.itemName, quantity: 1, unitPrice: line.unitPrice })),
    })))
    const order = await answered<{ id: string; updatedAt: string }>(created, 'POST /api/restaurant-orders')
    const sent = await runAs(cashierSession, () => sendOrderRoute(
      request('restaurant-orders/' + order.id + '/send', 'POST', { expectedUpdatedAt: order.updatedAt }),
      { params: Promise.resolve({ id: order.id }) },
    ))
    const { batch } = await answered<{ batch: SentBatch }>(sent, 'POST /api/restaurant-orders/[id]/send')
    // The item goes to Grill, the category to Drinks and the rest to General.
    expect(batch.portions.map(portion => portion.stationId).sort()).toEqual(
      [branch.stations.drinks, branch.stations.general, branch.stations.grill].sort(),
    )
    return batch
  }

  /** `GET /api/kitchen-orders/[id]?branchId=…&stationId=…`: the fresh baseline of one station. */
  async function readStationTicket(
    session: RouteSession,
    branch: PrintBranch,
    batchId: string,
    stationId: string,
  ): Promise<StationTicketView> {
    const res = await runAs(session, () => readStationTicketRoute(
      new NextRequest(
        ORIGIN + '/api/kitchen-orders/' + batchId + '?branchId=' + branch.branchId + '&stationId=' + stationId,
        { headers: { host: HOST } },
      ),
      { params: Promise.resolve({ id: batchId }) },
    ))
    return answered<StationTicketView>(res, 'GET /api/kitchen-orders/[id]')
  }

  function printClaim(session: RouteSession, batchId: string, body: PrintBody): Promise<Response> {
    return runAs(session, () => printKitchenTicketRoute(
      request('kitchen-orders/' + batchId + '/print', 'POST', body),
      { params: Promise.resolve({ id: batchId }) },
    ))
  }

  function putKitchen(session: RouteSession, batchId: string, body: KitchenMutation): Promise<Response> {
    return runAs(session, () => updateKitchenOrderRoute(
      request('kitchen-orders/' + batchId, 'PUT', body),
      { params: Promise.resolve({ id: batchId }) },
    ))
  }

  async function loadPortions(batchId: string) {
    return (
      await mockPool.query<PortionRow>(
        `select id, station_id, left_screen_at, handoff_state, dispatched_at,
                printed_at, printed_by, print_origin
           from kitchen_station_portions
          where tenant_id = $1 and kitchen_order_id = $2
          order by station_id asc`,
        [f.a.tenantId, batchId],
      )
    ).rows
  }

  function requirePortion(portions: PortionRow[], stationId: string): PortionRow {
    const found = portions.find(portion => portion.station_id === stationId)
    if (!found) throw new Error('Expected station portion for ' + stationId)
    return found
  }

  async function readClaims(responses: readonly Response[]): Promise<PrintClaim[]> {
    const claims: PrintClaim[] = []
    for (const response of responses) {
      claims.push(await answered<PrintClaim>(response, 'POST /api/kitchen-orders/[id]/print'))
    }
    return claims
  }

  it.each([
    { barrier: 'portion stamp', target: PORTION_STAMP, mode: 'contended' },
    { barrier: 'parent share lock', target: PARENT_SHARE_LOCK, mode: 'independent' },
  ] as const)(
    'issues exactly one Grill Original when two station screens claim it automatically on one baseline (AC-094), barrier on the $barrier',
    async ({ target, mode }) => {
      const branch = await createPrintBranch('kitchen_pc')
      const batch = await createRoutedOrder(branch)
      const stationId = branch.stations.grill
      const grill = await readStationTicket(firstManagerSession, branch, batch.id, stationId)
      expect(grill).toMatchObject({ active: true, printedAt: null, printOrigin: null })

      const claim = (session: RouteSession) => tracked(printClaim(session, batch.id, {
        branchId: branch.branchId, screen: 'kds', stationId, automatic: true, expectedUpdatedAt: grill.updatedAt,
      }))
      const [first, second] = await runRaced(
        target,
        () => claim(firstManagerSession),
        () => claim(secondManagerSession),
        mode,
      )

      // Both screens believe they hold a fresh baseline; exactly one stamps the Original.
      const claims = await readClaims([first, second])
      expect(claims.map(entry => entry.copy).sort()).toEqual([false, true])
      for (const entry of claims) {
        expect(entry).toMatchObject({ stationId, portionId: grill.stationPortionId })
      }

      const portions = await loadPortions(batch.id)
      const grillRow = requirePortion(portions, stationId)
      expect(grillRow).toMatchObject({
        print_origin: 'online',
        printed_by: claims[0].copy === false ? firstManagerId : secondManagerId,
      })
      expect(grillRow.printed_at).not.toBeNull()
      // The Grill race leaves every sibling station unprinted.
      for (const otherId of [branch.stations.drinks, branch.stations.general]) {
        expect(requirePortion(portions, otherId)).toMatchObject({ printed_at: null, printed_by: null, print_origin: null })
      }
    },
  )

  it('issues exactly one Grill Original when two authorized operators print it manually at the same moment on the cashier screen (AC-095)', async () => {
    const branch = await createPrintBranch('cashier')
    const batch = await createRoutedOrder(branch)
    const stationId = branch.stations.grill
    const grill = await readStationTicket(cashierSession, branch, batch.id, stationId)
    expect(grill).toMatchObject({ active: true, printedAt: null, printOrigin: null })

    const claim = (session: RouteSession) => tracked(printClaim(session, batch.id, {
      branchId: branch.branchId, screen: 'cashier', stationId,
    }))
    const [first, second] = await runRaced(PORTION_STAMP, () => claim(cashierSession), () => claim(firstManagerSession), 'contended')

    const claims = await readClaims([first, second])
    expect(claims.map(entry => entry.copy).sort()).toEqual([false, true])
    for (const entry of claims) {
      expect(entry).toMatchObject({ stationId, portionId: grill.stationPortionId })
    }
    const grillRow = requirePortion(await loadPortions(batch.id), stationId)
    expect(grillRow).toMatchObject({
      print_origin: 'online',
      printed_by: claims[0].copy === false ? cashierId : firstManagerId,
    })
    expect(grillRow.printed_at).not.toBeNull()
  })

  it('issues the Grill and the Drinks Original independently when both stations are claimed at the same moment (AC-094, AC-095)', async () => {
    const branch = await createPrintBranch('kitchen_pc')
    const batch = await createRoutedOrder(branch)
    const grill = await readStationTicket(firstManagerSession, branch, batch.id, branch.stations.grill)
    const drinks = await readStationTicket(secondManagerSession, branch, batch.id, branch.stations.drinks)

    // Grill is held uncommitted on its stamp while Drinks answers: no cross-station wait.
    const [grillResponse, drinksResponse] = await runRaced(
      PORTION_STAMP,
      () => tracked(printClaim(firstManagerSession, batch.id, {
        branchId: branch.branchId, screen: 'kds', stationId: branch.stations.grill, automatic: true, expectedUpdatedAt: grill.updatedAt,
      })),
      () => tracked(printClaim(secondManagerSession, batch.id, {
        branchId: branch.branchId, screen: 'kds', stationId: branch.stations.drinks, automatic: true, expectedUpdatedAt: drinks.updatedAt,
      })),
      'independent',
    )
    expect(await readClaims([grillResponse, drinksResponse])).toEqual([
      { copy: false, stationId: branch.stations.grill, portionId: grill.stationPortionId },
      { copy: false, stationId: branch.stations.drinks, portionId: drinks.stationPortionId },
    ])

    const portions = await loadPortions(batch.id)
    const grillRow = requirePortion(portions, branch.stations.grill)
    const drinksRow = requirePortion(portions, branch.stations.drinks)
    expect(grillRow).toMatchObject({ print_origin: 'online', printed_by: firstManagerId })
    expect(drinksRow).toMatchObject({ print_origin: 'online', printed_by: secondManagerId })
    expect(grillRow.printed_at).not.toBeNull()
    expect(drinksRow.printed_at).not.toBeNull()
    // Each row carries the stamp of its own transaction; Drinks started after Grill was already held.
    expect(drinksRow.printed_at!.getTime()).toBeGreaterThanOrEqual(grillRow.printed_at!.getTime())
    expect(requirePortion(portions, branch.stations.general)).toMatchObject({ printed_at: null, printed_by: null, print_origin: null })
  })

  it.each([
    { action: 'all_ready', first: 'print' },
    { action: 'all_ready', first: 'mutation' },
    { action: 'mark_served', first: 'print' },
    { action: 'mark_served', first: 'mutation' },
  ] as const)(
    'serializes an automatic Grill claim against a concurrent Grill $action with the $first request first (AC-094, AC-095)',
    async ({ action, first }) => {
      const branch = await createPrintBranch('kitchen_pc')
      const batch = await createRoutedOrder(branch)
      const stationId = branch.stations.grill

      if (action === 'mark_served') {
        // mark_served only moves a ready portion: Grill is made ready before the race.
        const ready = await putKitchen(firstManagerSession, batch.id, { action: 'all_ready', stationId })
        await answered<{ outcome: string }>(ready, 'PUT /api/kitchen-orders/[id] all_ready')
      }
      const grill = await readStationTicket(secondManagerSession, branch, batch.id, stationId)
      expect(grill).toMatchObject({ active: true, printedAt: null, printOrigin: null })

      const startPrint = () => tracked(printClaim(secondManagerSession, batch.id, {
        branchId: branch.branchId, screen: 'kds', stationId, automatic: true, expectedUpdatedAt: grill.updatedAt,
      }))
      const startMutation = () => tracked(putKitchen(firstManagerSession, batch.id, { action, stationId }))

      // The parent row serializes both writers: share against update, whichever arrives second waits.
      const responses = first === 'print'
        ? await runRaced(PARENT_SHARE_LOCK, startPrint, startMutation, 'contended')
        : await runRaced(PARENT_UPDATE_LOCK, startMutation, startPrint, 'contended')
      const printResponse = first === 'print' ? responses[0] : responses[1]
      const mutationResponse = first === 'print' ? responses[1] : responses[0]

      expect(await answered<{ id: string; outcome: string }>(mutationResponse, 'PUT /api/kitchen-orders/[id] ' + action))
        .toMatchObject({ id: batch.id, outcome: 'complete' })
      if (first === 'print') {
        // The claim held the parent first: it owns the Original and the write lands behind it.
        expect(await readClaims([printResponse])).toEqual([
          { copy: false, stationId, portionId: grill.stationPortionId },
        ])
      } else {
        // The write moved the baseline first: the automatic claim fails closed and stamps nothing.
        expect([printResponse.status, await printResponse.json()]).toEqual([409, { error: 'Ticket changed' }])
      }

      const grillRow = requirePortion(await loadPortions(batch.id), stationId)
      expect(grillRow.left_screen_at === null).toBe(action === 'all_ready')
      if (first === 'print') {
        expect(grillRow).toMatchObject({ print_origin: 'online', printed_by: secondManagerId })
        expect(grillRow.printed_at).not.toBeNull()
      } else {
        expect(grillRow).toMatchObject({ print_origin: null, printed_by: null, printed_at: null })
        const fresh = await readStationTicket(secondManagerSession, branch, batch.id, stationId)
        const again = await printClaim(secondManagerSession, batch.id, {
          branchId: branch.branchId, screen: 'kds', stationId, automatic: true, expectedUpdatedAt: fresh.updatedAt,
        })
        if (action === 'all_ready') {
          // Still eligible and never printed: the fresh baseline claims the waiting Original.
          expect(await readClaims([again])).toEqual([{ copy: false, stationId, portionId: grill.stationPortionId }])
        } else {
          // Served work has left the screen: no automatic Original, not even on a fresh baseline.
          expect([again.status, await again.json()]).toEqual([409, { error: 'Ticket changed' }])
        }
      }

      // Drinks keeps its own eligibility whatever happened to Grill.
      const drinks = await readStationTicket(firstManagerSession, branch, batch.id, branch.stations.drinks)
      expect(drinks).toMatchObject({ active: true, printedAt: null, printOrigin: null })
      expect(await readClaims([await printClaim(firstManagerSession, batch.id, {
        branchId: branch.branchId, screen: 'kds', stationId: branch.stations.drinks, automatic: true, expectedUpdatedAt: drinks.updatedAt,
      })])).toEqual([{ copy: false, stationId: branch.stations.drinks, portionId: drinks.stationPortionId }])
    },
  )

  it('keeps the committed Grill Original when its response is lost and the retry overlaps the Drinks Original (AC-116)', async () => {
    const branch = await createPrintBranch('kitchen_pc')
    const batch = await createRoutedOrder(branch)
    const grill = await readStationTicket(firstManagerSession, branch, batch.id, branch.stations.grill)
    const drinks = await readStationTicket(secondManagerSession, branch, batch.id, branch.stations.drinks)
    const grillBody: PrintBody = {
      branchId: branch.branchId, screen: 'kds', stationId: branch.stations.grill, automatic: true, expectedUpdatedAt: grill.updatedAt,
    }

    // The first claim commits; its response never reaches the screen.
    expect(await readClaims([await printClaim(firstManagerSession, batch.id, grillBody)])).toEqual([
      { copy: false, stationId: branch.stations.grill, portionId: grill.stationPortionId },
    ])
    const committed = requirePortion(await loadPortions(batch.id), branch.stations.grill)
    expect(committed).toMatchObject({ print_origin: 'online', printed_by: firstManagerId })
    expect(committed.printed_at).not.toBeNull()

    // The same request is retried while Drinks claims its own Original.
    const [retry, drinksClaim] = await runRaced(
      PORTION_STAMP,
      () => tracked(printClaim(secondManagerSession, batch.id, grillBody)),
      () => tracked(printClaim(secondManagerSession, batch.id, {
        branchId: branch.branchId, screen: 'kds', stationId: branch.stations.drinks, automatic: true, expectedUpdatedAt: drinks.updatedAt,
      })),
      'independent',
    )
    expect(await readClaims([retry, drinksClaim])).toEqual([
      { copy: true, stationId: branch.stations.grill, portionId: grill.stationPortionId },
      { copy: false, stationId: branch.stations.drinks, portionId: drinks.stationPortionId },
    ])

    // The explicit repeat the operator asks for is a copy too, and the committed evidence is immutable.
    const explicit = await printClaim(firstManagerSession, batch.id, {
      branchId: branch.branchId, screen: 'kds', stationId: branch.stations.grill,
    })
    expect(await readClaims([explicit])).toEqual([
      { copy: true, stationId: branch.stations.grill, portionId: grill.stationPortionId },
    ])

    // Same stamp, same printer, same origin.
    const after = await loadPortions(batch.id)
    expect(requirePortion(after, branch.stations.grill)).toEqual(committed)
    expect(requirePortion(after, branch.stations.drinks)).toMatchObject({ print_origin: 'online', printed_by: secondManagerId })
  })
})
