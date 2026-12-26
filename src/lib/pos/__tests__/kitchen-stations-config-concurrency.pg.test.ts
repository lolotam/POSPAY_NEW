/** @jest-environment node */

/**
 * Station 5.5 (022-kitchen-stations) Slice 3A (US6 / T070) — PostgreSQL 18
 * configuration continuity concurrency race suite.
 *
 * Execution modes:
 * - Throwaway local/QA mode (`TEST_PG_URL` or `DATABASE_URL_TEST`): creates and
 *   drops a disposable `qa_ks_cfg_race_*` database on localhost.
 * - Supervised env markers (`hasSupervisedEnvMarkers(process.env)`): intentionally
 *   fails closed (`describe.skip`) unless `SUITE_PATH` is explicitly included in
 *   `ALLOWED_PG18_SUITES` (which stays frozen at the 10 canonical `034` suites).
 *
 * Lock-barrier strategy:
 * - `PUT /api/branches/[id]/kitchen-stations` acquires `FOR NO KEY UPDATE` on
 *   `branches` in sorted UUID order, then `pg_advisory_xact_lock(...)` for
 *   `kitchen-routing:<tenantId>:<branchId>`.
 * - `POST /api/restaurant-orders/[id]/send` and
 *   `PUT /api/restaurant-orders/[id]/items/[itemId]` acquire
 *   `pg_advisory_xact_lock_shared(...)` for the same routing key.
 * - Barriers hold the first writer right after it acquires the relevant lock
 *   and wait until `pg_stat_activity` reports the second writer blocked on
 *   that exact backend PID (`wait_event_type = 'Lock'` and
 *   `blockerPid = ANY(pg_blocking_pids(pid))`).
 * - Every test checks `pg_stat_database.deadlocks` before and after and
 *   asserts the delta is `0`.
 *
 * Note: `seedStationBranch` in `restaurant-fixture.ts` is typed for `PGlite`
 * and calls `drizzle-orm/pglite`, so this PostgreSQL suite uses a local
 * SQL-equivalent `seedStationBranchOnPool` helper without touching
 * `restaurant-fixture.ts` and while keeping `GUARD_034` intact.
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
import { PUT as putKitchenStationsRoute } from '@/app/api/branches/[id]/kitchen-stations/route'
import { PUT as updateKitchenOrderRoute } from '@/app/api/kitchen-orders/[id]/route'
import { PUT as updateOrderItemRoute } from '@/app/api/restaurant-orders/[id]/items/[itemId]/route'
import { POST as sendOrderRoute } from '@/app/api/restaurant-orders/[id]/send/route'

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
  }
}

type Fixture = Awaited<ReturnType<typeof seedRestaurantFixture>>
type KitchenBranch = Fixture['a1']

let mockPool: Pool
let mockLockTarget: RegExp | undefined
let mockAfterLock: ((pid: number) => Promise<void>) | undefined
const mockSessionStore = new AsyncLocalStorage<RouteSession | null>()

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
          const pidResult = await client.query('SELECT pg_backend_pid() AS pid') as {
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

const SUITE_PATH = 'src/lib/pos/__tests__/kitchen-stations-config-concurrency.pg.test.ts'
const supervisedMode = hasSupervisedEnvMarkers(process.env)
const supervisedAllowed = supervisedMode && ALLOWED_PG18_SUITES.includes(SUITE_PATH)
const testPgUrl = supervisedMode ? undefined : (process.env.TEST_PG_URL || process.env.DATABASE_URL_TEST)
const describeIf = supervisedAllowed || testPgUrl ? describe : describe.skip

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
}

jest.setTimeout(180_000)

const BRANCH_NO_KEY_UPDATE_LOCK = /from "branches"[\s\S]*for no key update/i
const ROUTING_EXCLUSIVE_LOCK = /select\s+pg_advisory_xact_lock\(/i
const ROUTING_SHARED_LOCK = /select\s+pg_advisory_xact_lock_shared\(/i

async function applyMigrations(pool: Pool) {
  const migrations = readMigrationFiles({ migrationsFolder: path.join(process.cwd(), 'drizzle') })
  for (const migration of migrations) {
    for (const statement of migration.sql) {
      if (!statement.trim()) continue
      try {
        await pool.query(statement)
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
  return new NextRequest('http://localhost/api/' + routePath, {
    method,
    headers: {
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

async function seedStationBranchOnPool(pool: Pool, branch: KitchenBranch) {
  const { tenantId, branchId } = branch.order
  const generalId = randomUUID()
  const grillId = randomUUID()
  const drinksId = randomUUID()
  const categoryId = randomUUID()
  await pool.query(
    `insert into kitchen_stations (id, tenant_id, branch_id, name, name_ar, is_general, is_active)
     values ($1, $4, $5, 'General', 'عام', true, true),
            ($2, $4, $5, 'Grill', 'مشويات', false, true),
            ($3, $4, $5, 'Drinks', 'مشروبات', false, true)`,
    [generalId, grillId, drinksId, tenantId, branchId],
  )
  await pool.query(
    `insert into categories (id, tenant_id, name, is_active)
     values ($1, $2, $3, true)`,
    [categoryId, tenantId, 'Drinks ' + branchId],
  )
  await pool.query(
    `insert into kitchen_station_assignments (tenant_id, branch_id, station_id, item_id, category_id)
     values ($1, $2, $3, $5, null),
            ($1, $2, $4, null, $6)`,
    [tenantId, branchId, grillId, drinksId, branch.line.itemId, categoryId],
  )
  await pool.query(
    `update branches set kitchen_stations_enabled = true, kitchen_station_revision = 1
      where tenant_id = $1 and id = $2`,
    [tenantId, branchId],
  )
  return { general: generalId, grill: grillId, drinks: drinksId, category: categoryId }
}

describeIf('Kitchen station configuration continuity races (PostgreSQL)', () => {
  let adminPool: Pool | undefined
  let observerPool: Pool
  let supervisedPoolHandle: SupervisedPgPoolHandle | undefined
  let supervisedObserverHandle: SupervisedPgPoolHandle | undefined
  let databaseName: string | undefined
  let f: Fixture
  let managerId: string
  let cashierId: string
  let managerSession: RouteSession
  let cashierSession: RouteSession
  let deadlocksBefore = 0
  let branchSequence = 0
  let orderSequence = 920000

  beforeAll(async () => {
    if (supervisedAllowed) {
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        throw new Error('Suite-local CREATE DATABASE must be skipped in supervised mode')
      })
      expect(createHook.skipped).toBe(true)
      supervisedPoolHandle = createSupervisedPgPool({
        env: process.env,
        expectedSuite: SUITE_PATH,
        max: 3,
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
      const name = 'qa_ks_cfg_race_' + randomUUID().replaceAll('-', '')
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        await adminPool!.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
      })
      expect(createHook.skipped).toBe(false)
      databaseName = name
      url.pathname = '/' + name
      mockPool = new Pool({
        connectionString: url.toString(),
        max: 3,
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
      await mockPool.query(
        `insert into users (id, tenant_id, full_name, email, password_hash, role, access_mode, is_active)
         values ($1, $2, $3, $4, 'fixture', $5, 'company', true)`,
        [id, f.a.tenantId, label, label + '@kitchen-config-race.test', role],
      )
      return id
    }

    managerId = await createActor('manager')
    cashierId = await createActor('cashier')

    const session = (id: string, role: string): RouteSession => ({
      user: {
        id,
        tenantId: f.a.tenantId,
        tenantSlug: 'kitchen-a',
        role,
        isOwner: false,
        mode: 'company',
        businessType: 'restaurant',
        accountId: null,
      },
    })
    managerSession = session(managerId, 'manager')
    cashierSession = session(cashierId, 'cashier')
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
            await adminPool.query('DROP DATABASE IF EXISTS "' + databaseName + '" WITH (FORCE)')
          }
        })
      } finally {
        if (adminPool) await adminPool.end().catch(() => undefined)
      }
    } finally {
      if (previousEnv.DATABASE_APP_ROLE === undefined) delete process.env.DATABASE_APP_ROLE
      else process.env.DATABASE_APP_ROLE = previousEnv.DATABASE_APP_ROLE
      __resetAppRoleCheckForTests()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockLockTarget = undefined
    mockAfterLock = undefined
    deadlocksBefore = await deadlockCount()
  })

  afterEach(async () => {
    mockLockTarget = undefined
    mockAfterLock = undefined
    expect(await deadlockCount()).toBe(deadlocksBefore)
  })

  async function deadlockCount(): Promise<number> {
    const { rows } = await observerPool.query<{ deadlocks: string }>(
      'select deadlocks::text as deadlocks from pg_stat_database where datname = current_database()',
    )
    const row = rows[0]
    if (!row) throw new Error('Missing pg_stat_database row for current database')
    return Number(row.deadlocks)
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
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error('The second participant never waited for the lock of the first transaction')
  }

  async function runWithContendedLock(
    target: RegExp,
    startFirst: () => Promise<Response>,
    startSecond: () => Promise<Response>,
  ) {
    mockLockTarget = target
    const locked = Promise.withResolvers<number>()
    const resume = Promise.withResolvers<void>()
    let didLock = false
    mockAfterLock = async (pid) => {
      didLock = true
      locked.resolve(pid)
      await resume.promise
    }
    const first = startFirst()
    let second: Promise<Response> | undefined
    try {
      const blocker = await bounded(Promise.race([
        locked.promise,
        first.then((response) => {
          if (didLock) return locked.promise
          throw new Error(
            'The first route returned before locking ' + target + ': status=' + response.status,
          )
        }),
      ]))
      second = startSecond()
      await bounded(waitForLockWait(blocker))
    } finally {
      mockAfterLock = undefined
      mockLockTarget = undefined
      resume.resolve()
      await Promise.allSettled(second ? [first, second] : [first])
    }
    return [await first, await second!] as const
  }

  async function createRoutedBranch(options: { withShift?: boolean; attachDrinksCategory?: boolean } = {}) {
    branchSequence += 1
    const code = 'KS' + String(branchSequence).padStart(4, '0')
    const branch = await f.a.branch(code, false)
    await mockPool.query(
      `update branches set kitchen_output = 'kds', is_active = true
        where tenant_id = $1 and id = $2`,
      [f.a.tenantId, branch.branchId],
    )
    await mockPool.query(
      'update items set track_stock = false where tenant_id = $1 and id = $2',
      [f.a.tenantId, branch.line.itemId],
    )
    const stations = await seedStationBranchOnPool(mockPool, branch)
    if (options.attachDrinksCategory) {
      await mockPool.query(
        'update items set category_id = $3 where tenant_id = $1 and id = $2',
        [f.a.tenantId, branch.line.itemId, stations.category],
      )
    }
    if (options.withShift) {
      await branch.open(cashierId, code + '-SHIFT')
    }
    return { branch, stations }
  }

  async function insertOrder(
    branch: KitchenBranch,
    options: { orderType?: 'takeaway' | 'dine_in'; quantity?: number } = {},
  ) {
    orderSequence += 1
    const orderType = options.orderType ?? 'takeaway'
    const quantity = options.quantity ?? 1
    const orderId = randomUUID()
    const lineId = randomUUID()
    const tableId = orderType === 'dine_in' ? randomUUID() : null
    const subtotal = (1.25 * quantity).toFixed(3)
    if (tableId) {
      await mockPool.query(
        `insert into restaurant_tables (id, tenant_id, name, status)
         values ($1, $2, $3, 'occupied')`,
        [tableId, f.a.tenantId, 'T-' + String(orderSequence)],
      )
    }
    const inserted = await mockPool.query<{ updated_at: string }>(
      `insert into restaurant_orders
         (id, tenant_id, branch_id, order_no, order_type, table_id, status, subtotal, total, created_by)
       values ($1, $2, $3, $4, $5, $6, 'open', $7, $7, $8)
       returning to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as updated_at`,
      [orderId, f.a.tenantId, branch.branchId, 'RO-' + String(orderSequence), orderType, tableId, subtotal, cashierId],
    )
    await mockPool.query(
      `insert into restaurant_order_items
         (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       values ($1, $2, $3, $4, 'Hummus', $5, '1.250')`,
      [lineId, f.a.tenantId, orderId, branch.line.itemId, quantity],
    )
    return {
      orderId,
      lineId,
      tableId,
      expectedUpdatedAt: inserted.rows[0].updated_at,
    }
  }

  function putStations(
    branchId: string,
    body: object,
    idempotencyKey: string = randomUUID(),
  ): Promise<Response> {
    return runAs(managerSession, () => putKitchenStationsRoute(
      request('branches/' + branchId + '/kitchen-stations', 'PUT', body, idempotencyKey),
      { params: Promise.resolve({ id: branchId }) },
    ))
  }

  function sendOrder(
    orderId: string,
    expectedUpdatedAt: string,
    idempotencyKey: string = randomUUID(),
  ): Promise<Response> {
    return runAs(cashierSession, () => sendOrderRoute(
      request('restaurant-orders/' + orderId + '/send', 'POST', { expectedUpdatedAt }, idempotencyKey),
      { params: Promise.resolve({ id: orderId }) },
    ))
  }

  function withdrawLine(
    orderId: string,
    itemId: string,
    expectedUpdatedAt: string,
    quantity: number,
    idempotencyKey: string = randomUUID(),
  ): Promise<Response> {
    return runAs(cashierSession, () => updateOrderItemRoute(
      request('restaurant-orders/' + orderId + '/items/' + itemId, 'PUT', {
        expectedUpdatedAt,
        quantity,
        cancellationReason: 'Wrong order',
      }, idempotencyKey),
      { params: Promise.resolve({ id: orderId, itemId }) },
    ))
  }

  function actOnKitchenBatch(
    batchId: string,
    action: 'all_ready' | 'mark_served',
    stationId: string,
  ): Promise<Response> {
    return runAs(managerSession, () => updateKitchenOrderRoute(
      request('kitchen-orders/' + batchId, 'PUT', { action, stationId }),
      { params: Promise.resolve({ id: batchId }) },
    ))
  }

  it.each(['config_first', 'send_first'] as const)(
    'serializes reassignment (Grill -> Drinks, rev 1 -> 2) with concurrent POST /send (%s) without torn routing metadata',
    async (order) => {
      const { branch, stations } = await createRoutedBranch()
      const ticket = await insertOrder(branch)

      const startConfig = () => putStations(branch.branchId, {
        expectedRevision: 1,
        assignments: [{
          op: 'set',
          kind: 'item',
          id: branch.line.itemId.toLowerCase(),
          stationId: stations.drinks.toLowerCase(),
        }],
      })
      const startSend = () => sendOrder(ticket.orderId, ticket.expectedUpdatedAt)

      const [first, second] = order === 'config_first'
        ? await runWithContendedLock(ROUTING_EXCLUSIVE_LOCK, startConfig, startSend)
        : await runWithContendedLock(ROUTING_SHARED_LOCK, startSend, startConfig)

      expect(first.status).toBe(200)
      expect(second.status).toBe(200)

      const configRes = order === 'config_first' ? first : second
      const configBody = await configRes.json() as { revision: number }
      expect(configBody.revision).toBe(2)

      const portions = await mockPool.query<{ station_id: string; routing_revision: number }>(
        `select station_id, routing_revision::int as routing_revision
           from kitchen_station_portions
          where tenant_id = $1 and restaurant_order_id = $2`,
        [f.a.tenantId, ticket.orderId],
      )
      expect(portions.rows).toHaveLength(1)
      if (order === 'config_first') {
        expect(portions.rows[0]).toEqual({
          station_id: stations.drinks,
          routing_revision: 2,
        })
      } else {
        expect(portions.rows[0]).toEqual({
          station_id: stations.grill,
          routing_revision: 1,
        })
      }
    },
  )

  it.each(['config_first', 'send_first'] as const)(
    'enforces mutual exclusion between deactivating idle Grill and concurrent POST /send (%s)',
    async (order) => {
      const { branch, stations } = await createRoutedBranch({ attachDrinksCategory: true })
      const ticket = await insertOrder(branch)

      const startDeactivate = () => putStations(branch.branchId, {
        expectedRevision: 1,
        stations: [{ op: 'deactivate', id: stations.grill.toLowerCase() }],
      })
      const startSend = () => sendOrder(ticket.orderId, ticket.expectedUpdatedAt)

      const [first, second] = order === 'config_first'
        ? await runWithContendedLock(ROUTING_EXCLUSIVE_LOCK, startDeactivate, startSend)
        : await runWithContendedLock(ROUTING_SHARED_LOCK, startSend, startDeactivate)

      const portions = await mockPool.query<{
        station_id: string
        routing_revision: number
        left_screen_at: string | null
      }>(
        `select station_id, routing_revision::int as routing_revision, left_screen_at::text as left_screen_at
           from kitchen_station_portions
          where tenant_id = $1 and restaurant_order_id = $2`,
        [f.a.tenantId, ticket.orderId],
      )
      expect(portions.rows).toHaveLength(1)

      const grillRow = await mockPool.query<{ is_active: boolean }>(
        'select is_active from kitchen_stations where tenant_id = $1 and id = $2',
        [f.a.tenantId, stations.grill],
      )

      if (order === 'send_first') {
        expect(first.status).toBe(200)
        expect(second.status).toBe(409)
        const refusal = await second.json() as {
          code: string
          blocking: Array<{ stationId: string; active: number; notices: number; deliveries: number }>
        }
        expect(refusal.code).toBe('KITCHEN_STATION_BUSY')
        expect(refusal.blocking).toEqual(expect.arrayContaining([
          expect.objectContaining({ stationId: stations.grill, active: 1 }),
        ]))
        expect(portions.rows[0]).toEqual({
          station_id: stations.grill,
          routing_revision: 1,
          left_screen_at: null,
        })
        expect(grillRow.rows[0]?.is_active).toBe(true)
      } else {
        expect(first.status).toBe(200)
        expect(second.status).toBe(200)
        expect(portions.rows[0]?.station_id).toBe(stations.drinks)
        expect(portions.rows[0]?.station_id).not.toBe(stations.grill)
        expect(portions.rows[0]?.routing_revision).toBe(2)
        expect(grillRow.rows[0]?.is_active).toBe(false)

        const liveOnGrill = await mockPool.query<{ count: number }>(
          `select count(*)::int as count
             from kitchen_station_portions
            where tenant_id = $1 and branch_id = $2 and station_id = $3 and left_screen_at is null`,
          [f.a.tenantId, branch.branchId, stations.grill],
        )
        expect(liveOnGrill.rows[0]?.count).toBe(0)
      }
    },
  )

  it.each(['config_first', 'withdraw_first'] as const)(
    'serializes deactivating served/departed Grill with concurrent withdrawal creating a notice (%s)',
    async (order) => {
      const { branch, stations } = await createRoutedBranch({ withShift: true })
      const ticket = await insertOrder(branch, { orderType: 'dine_in', quantity: 2 })

      const sendRes = await sendOrder(ticket.orderId, ticket.expectedUpdatedAt)
      expect(sendRes.status).toBe(200)
      const sentBody = await sendRes.json() as {
        order: { updatedAt: string }
        batch: { id: string }
      }

      const readyRes = await actOnKitchenBatch(sentBody.batch.id, 'all_ready', stations.grill)
      expect(readyRes.status).toBe(200)
      const servedRes = await actOnKitchenBatch(sentBody.batch.id, 'mark_served', stations.grill)
      expect(servedRes.status).toBe(200)

      const departedCheck = await mockPool.query<{ left_screen_at: string | null; departure_reason: string | null }>(
        `select left_screen_at::text as left_screen_at, departure_reason
           from kitchen_station_portions
          where tenant_id = $1 and kitchen_order_id = $2 and station_id = $3`,
        [f.a.tenantId, sentBody.batch.id, stations.grill],
      )
      expect(departedCheck.rows).toHaveLength(1)
      expect(departedCheck.rows[0]?.left_screen_at).not.toBeNull()
      expect(departedCheck.rows[0]?.departure_reason).toBe('served')

      const startDeactivate = () => putStations(branch.branchId, {
        expectedRevision: 1,
        stations: [{ op: 'deactivate', id: stations.grill.toLowerCase() }],
      })
      const startWithdraw = () => withdrawLine(ticket.orderId, ticket.lineId, sentBody.order.updatedAt, 1)

      const [first, second] = order === 'config_first'
        ? await runWithContendedLock(ROUTING_EXCLUSIVE_LOCK, startDeactivate, startWithdraw)
        : await runWithContendedLock(ROUTING_SHARED_LOCK, startWithdraw, startDeactivate)

      const notices = await mockPool.query<{
        quantity: number
        acknowledged_at: string | null
        station_id: string
        station_name: string
      }>(
        `select v.quantity::int as quantity,
                v.acknowledged_at::text as acknowledged_at,
                p.station_id,
                p.station_name
           from restaurant_order_item_voids v
           join kitchen_order_items a on a.tenant_id = v.tenant_id and a.id = v.kitchen_order_item_id
           join kitchen_station_portions p on p.tenant_id = v.tenant_id and p.id = a.station_portion_id
          where v.tenant_id = $1 and v.restaurant_order_id = $2`,
        [f.a.tenantId, ticket.orderId],
      )
      expect(notices.rows).toEqual([{
        quantity: 1,
        acknowledged_at: null,
        station_id: stations.grill,
        station_name: 'Grill',
      }])

      const grillRow = await mockPool.query<{ is_active: boolean }>(
        'select is_active from kitchen_stations where tenant_id = $1 and id = $2',
        [f.a.tenantId, stations.grill],
      )

      if (order === 'withdraw_first') {
        expect(first.status).toBe(200)
        expect(second.status).toBe(409)
        const refusal = await second.json() as {
          code: string
          blocking: Array<{ stationId: string; notices: number }>
        }
        expect(refusal.code).toBe('KITCHEN_STATION_BUSY')
        expect(refusal.blocking).toEqual(expect.arrayContaining([
          expect.objectContaining({ stationId: stations.grill, notices: 1 }),
        ]))
        expect(grillRow.rows[0]?.is_active).toBe(true)
      } else {
        expect(first.status).toBe(200)
        expect(second.status).toBe(200)
        expect(grillRow.rows[0]?.is_active).toBe(false)
      }
    },
  )

  it.each(['config_first', 'send_first'] as const)(
    'enforces mutual exclusion between disabling routing (enabled: false) and concurrent POST /send (%s)',
    async (order) => {
      const { branch, stations } = await createRoutedBranch()
      const ticket = await insertOrder(branch)

      const startDisable = () => putStations(branch.branchId, {
        expectedRevision: 1,
        enabled: false,
      })
      const startSend = () => sendOrder(ticket.orderId, ticket.expectedUpdatedAt)

      const [first, second] = order === 'config_first'
        ? await runWithContendedLock(ROUTING_EXCLUSIVE_LOCK, startDisable, startSend)
        : await runWithContendedLock(ROUTING_SHARED_LOCK, startSend, startDisable)

      const branchRow = await mockPool.query<{ kitchen_stations_enabled: boolean; kitchen_station_revision: number }>(
        `select kitchen_stations_enabled, kitchen_station_revision::int as kitchen_station_revision
           from branches where tenant_id = $1 and id = $2`,
        [f.a.tenantId, branch.branchId],
      )
      const batchRow = await mockPool.query<{ routing_version: number }>(
        `select routing_version::int as routing_version
           from kitchen_orders
          where tenant_id = $1 and restaurant_order_id = $2`,
        [f.a.tenantId, ticket.orderId],
      )
      const portionCount = await mockPool.query<{ count: number }>(
        `select count(*)::int as count
           from kitchen_station_portions
          where tenant_id = $1 and restaurant_order_id = $2`,
        [f.a.tenantId, ticket.orderId],
      )

      if (order === 'send_first') {
        expect(first.status).toBe(200)
        expect(second.status).toBe(409)
        const refusal = await second.json() as {
          code: string
          blocking: Array<{ stationId: string; active: number }>
        }
        expect(refusal.code).toBe('KITCHEN_STATION_BUSY')
        expect(refusal.blocking).toEqual(expect.arrayContaining([
          expect.objectContaining({ stationId: stations.grill, active: 1 }),
        ]))
        expect(batchRow.rows).toEqual([{ routing_version: 1 }])
        expect(portionCount.rows[0]?.count).toBe(1)
        expect(branchRow.rows[0]).toEqual({
          kitchen_stations_enabled: true,
          kitchen_station_revision: 1,
        })
      } else {
        expect(first.status).toBe(200)
        expect(second.status).toBe(200)
        expect(branchRow.rows[0]).toEqual({
          kitchen_stations_enabled: false,
          kitchen_station_revision: 2,
        })
        expect(batchRow.rows).toEqual([{ routing_version: 0 }])
        expect(portionCount.rows[0]?.count).toBe(0)
      }
    },
  )

  it('serializes two concurrent config writes at identical expectedRevision with one 200 and one 409 KITCHEN_STATION_CHANGED', async () => {
    const { branch, stations } = await createRoutedBranch()

    const startReassign = () => putStations(
      branch.branchId,
      {
        expectedRevision: 1,
        assignments: [{
          op: 'set',
          kind: 'item',
          id: branch.line.itemId.toLowerCase(),
          stationId: stations.drinks.toLowerCase(),
        }],
      },
      randomUUID(),
    )
    const startRename = () => putStations(
      branch.branchId,
      {
        expectedRevision: 1,
        stations: [{
          op: 'rename',
          id: stations.grill.toLowerCase(),
          name: 'Charcoal',
          nameAr: 'فحم',
        }],
      },
      randomUUID(),
    )

    const [first, second] = await runWithContendedLock(BRANCH_NO_KEY_UPDATE_LOCK, startReassign, startRename)

    expect(first.status).toBe(200)
    expect(first.headers.get('X-Kitchen-Station-Revision')).toBe('2')
    const winner = await first.json() as { revision: number }
    expect(winner.revision).toBe(2)

    expect(second.status).toBe(409)
    const loser = await second.json() as { code: string; revision: number }
    expect(loser.code).toBe('KITCHEN_STATION_CHANGED')
    expect(loser.revision).toBe(2)

    const branchRow = await mockPool.query<{ kitchen_station_revision: number }>(
      'select kitchen_station_revision::int as kitchen_station_revision from branches where tenant_id = $1 and id = $2',
      [f.a.tenantId, branch.branchId],
    )
    expect(branchRow.rows[0]?.kitchen_station_revision).toBe(2)

    const assignment = await mockPool.query<{ station_id: string }>(
      `select station_id from kitchen_station_assignments
        where tenant_id = $1 and branch_id = $2 and item_id = $3`,
      [f.a.tenantId, branch.branchId, branch.line.itemId],
    )
    expect(assignment.rows).toEqual([{ station_id: stations.drinks }])

    const grillRow = await mockPool.query<{ name: string; name_ar: string }>(
      'select name, name_ar from kitchen_stations where tenant_id = $1 and id = $2',
      [f.a.tenantId, stations.grill],
    )
    expect(grillRow.rows[0]).toEqual({ name: 'Grill', name_ar: 'مشويات' })
  })
})
