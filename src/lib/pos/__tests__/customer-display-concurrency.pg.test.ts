/** @jest-environment node */

/**
 * Station 021 Slice 3 Batch 3F (034 T055 / 021 T056) — PostgreSQL 18 race suite.
 *
 * Execution modes:
 * - Supervised runtime (`hasSupervisedEnvMarkers(process.env)`, 034 T007):
 *   skips suite-local CREATE/DROP DATABASE hooks and connects through
 *   `createSupervisedPgPool` scoped to this suite.
 * - Throwaway local mode (`TEST_PG_URL` or `DATABASE_URL_TEST`): creates and
 *   drops a disposable `qa_cd_race_*` database on localhost.
 *
 * Barriers pause the first writer after its matching SQL row lock resolves and
 * start the second writer against the same database so the race genuinely
 * collides on PostgreSQL locks. The timing-overlap cases let a lock-free reader
 * or activation finish while the paused writer is still holding its row lock and
 * before it commits, then verify the post-commit 401 refusal. Every test checks
 * `pg_stat_database.deadlocks` before and after, and secrets are never passed to
 * Jest matchers.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes, randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type QueryConfig } from 'pg'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { localhostUrl } from '@/lib/db/test-support/offline-bootstrap'
import {
  createSupervisedPgPool,
  hasSupervisedEnvMarkers,
  runSuiteLocalAdminHook,
  type SupervisedPgPoolHandle,
} from '@/lib/db/test-support/restaurant-pg18-supervised-runtime'
import { computeCoverageDigest } from '@/lib/restaurant/customer-display/projection'
import { GET as getOrderRoute } from '@/app/api/restaurant-orders/[id]/route'
import { POST as recordPickupRoute } from '@/app/api/restaurant-orders/[id]/picked-up/route'
import { POST as addOrderItemRoute } from '@/app/api/restaurant-orders/[id]/items/route'
import { PUT as updateOrderItemRoute } from '@/app/api/restaurant-orders/[id]/items/[itemId]/route'
import { PUT as updateKitchenOrderRoute } from '@/app/api/kitchen-orders/[id]/route'
import { PUT as voidSaleRoute } from '@/app/api/sales/[id]/route'
import { PUT as putPolicyRoute } from '@/app/api/restaurant-customer-displays/policy/route'
import { POST as registerDisplayRoute } from '@/app/api/restaurant-customer-displays/route'
import { POST as reassignDisplayRoute } from '@/app/api/restaurant-customer-displays/[id]/reassign/route'
import { POST as activateDisplayRoute } from '@/app/api/customer-display/activate/route'
import { GET as snapshotRoute } from '@/app/api/customer-display/snapshot/route'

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
      query: async (query: string | QueryConfig, values?: unknown[]) => mockPool.query(query as never, values as never),
    }),
    closeSharedPool: jest.fn(),
  }
})

jest.mock('@/lib/auth', () => ({
  get resolveUserIdRequired() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserIdRequired },
  get resolveUserId() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserId },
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

const SUITE_PATH = 'src/lib/pos/__tests__/customer-display-concurrency.pg.test.ts'
const supervisedMode = hasSupervisedEnvMarkers(process.env)
const testPgUrl = supervisedMode ? undefined : (process.env.TEST_PG_URL || process.env.DATABASE_URL_TEST)
const describeIf = supervisedMode || testPgUrl ? describe : describe.skip

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

jest.setTimeout(180000)

const BILL_LOCK = /from "restaurant_orders"[\s\S]*for (?:no key )?update/i
const POLICY_LOCK = /from "restaurant_customer_display_policies"[\s\S]*for update/i
const DISPLAY_LOCK = /from "restaurant_customer_displays"[\s\S]*for update/i
const ACTIVATION_UPDATE = /update\s+restaurant_customer_displays\b/i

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
  body?: object,
  idempotencyKey: string = randomUUID(),
): NextRequest {
  const headers: Record<string, string> = { 'Idempotency-Key': idempotencyKey }
  if (body !== undefined) headers['content-type'] = 'application/json'
  return new NextRequest('http://localhost/api/' + routePath, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function parseDisplayCredential(response: Response): string | null {
  const cookies = response.headers.getSetCookie()
  if (cookies.length !== 1) return null
  const pair = (cookies[0] ?? '').split(';')[0] ?? ''
  const eq = pair.indexOf('=')
  if (eq <= 0) return null
  if (pair.slice(0, eq).trim() !== 'pospay_customer_display') return null
  const value = pair.slice(eq + 1).trim()
  return value.length > 0 ? value : null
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

describeIf('Customer display collection and administration races (PostgreSQL)', () => {
  let adminPool: Pool | undefined
  let supervisedPoolHandle: SupervisedPgPoolHandle | undefined
  let supervisedObserverHandle: SupervisedPgPoolHandle | undefined
  let observerPool: Pool
  let databaseName: string | undefined
  let f: Awaited<ReturnType<typeof seedRestaurantFixture>>
  let cashierOneId: string
  let cashierTwoId: string
  let managerId: string
  let chefId: string
  let cashierOneSession: RouteSession
  let cashierTwoSession: RouteSession
  let managerSession: RouteSession
  let chefSession: RouteSession
  let deadlocksBefore = 0
  let orderNumber = 810000
  let displayBranchSequence = 0
  let restaurantActivityId: string

  beforeAll(async () => {
    if (supervisedMode) {
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        throw new Error('Suite-local CREATE DATABASE must be skipped in supervised mode')
      })
      expect(createHook.skipped).toBe(true)
      supervisedPoolHandle = createSupervisedPgPool({
        env: process.env,
        expectedSuite: SUITE_PATH,
        max: 16,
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
      const name = 'qa_cd_race_' + randomUUID().replaceAll('-', '')
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        await adminPool!.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
      })
      expect(createHook.skipped).toBe(false)
      databaseName = name
      url.pathname = '/' + name
      mockPool = new Pool({
        connectionString: url.toString(),
        max: 16,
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
    process.env.CUSTOMER_DISPLAY_KEY = randomBytes(32).toString('base64')
    __resetAppRoleCheckForTests()

    await applyMigrations(mockPool)
    f = await seedRestaurantFixture(mockPool)

    const activity = await mockPool.query<{ id: string }>(
      `select id::text as id from activities
        where tenant_id = $1 and business_type = 'restaurant' and is_default = true limit 1`,
      [f.a.tenantId],
    )
    if (!activity.rows[0]) throw new Error('Missing restaurant activity')
    restaurantActivityId = activity.rows[0].id

    async function createActor(role: string, accessMode: 'company' | 'scoped', branchId?: string): Promise<string> {
      const id = randomUUID()
      const label = role + '-' + id.slice(0, 8)
      await mockPool.query(
        `insert into users (id, tenant_id, full_name, email, password_hash, role, access_mode, is_active)
         values ($1, $2, $3, $4, 'fixture', $5, $6, true)`,
        [id, f.a.tenantId, label, label + '@display-race.test', role, accessMode],
      )
      if (branchId) {
        await mockPool.query(
          'insert into user_scopes (tenant_id, user_id, branch_id) values ($1, $2, $3)',
          [f.a.tenantId, id, branchId],
        )
      }
      return id
    }

    cashierOneId = await createActor('cashier', 'scoped', f.a1.branchId)
    cashierTwoId = await createActor('cashier', 'scoped', f.a1.branchId)
    managerId = await createActor('manager', 'company')
    chefId = await createActor('chef', 'scoped', f.a1.branchId)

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
    cashierOneSession = session(cashierOneId, 'cashier')
    cashierTwoSession = session(cashierTwoId, 'cashier')
    managerSession = session(managerId, 'manager')
    chefSession = session(chefId, 'chef')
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
      await new Promise(resolve => setTimeout(resolve, 25))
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
        first.then(response => {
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

  // Timing-overlap helper: the first route pauses after resolving its matching
  // lock (before commit), while the second route runs to completion without
  // waiting on that lock. It never claims the second route waited on a lock.
  async function runWithOverlap(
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
      await bounded(Promise.race([
        locked.promise,
        first.then(response => {
          if (didLock) return locked.promise
          throw new Error(
            'The first route returned before locking ' + target + ': status=' + response.status,
          )
        }),
      ]))
      second = startSecond()
      await bounded(second)
    } finally {
      mockAfterLock = undefined
      mockLockTarget = undefined
      resume.resolve()
      await Promise.allSettled(second ? [first, second] : [first])
    }
    return [await first, await second!] as const
  }

  async function orderVersion(orderId: string): Promise<string> {
    const response = await runAs(managerSession, () => getOrderRoute(
      new NextRequest('http://localhost/api/restaurant-orders/' + orderId),
      { params: Promise.resolve({ id: orderId }) },
    ))
    if (response.status !== 200) throw new Error('Could not read order version: ' + response.status)
    const body = await response.json() as { updatedAt?: unknown }
    if (typeof body.updatedAt !== 'string') throw new Error('Missing order version')
    return body.updatedAt
  }

  function nextOrderNo(): string {
    orderNumber += 1
    return 'RO-' + String(orderNumber).padStart(6, '0')
  }

  async function seedReadyOrder(options: {
    branchId?: string
    tenantId?: string
    status?: 'open' | 'completed'
  } = {}) {
    const tenantId = options.tenantId ?? f.a.tenantId
    const branchId = options.branchId ?? f.a1.branchId
    const status = options.status ?? 'open'
    const orderId = randomUUID()
    const lineId = randomUUID()
    const batchId = randomUUID()
    const allocationId = randomUUID()
    const orderNo = nextOrderNo()
    await mockPool.query(
      `insert into restaurant_orders
         (id, tenant_id, branch_id, order_no, order_type, status, subtotal, total, created_by)
       values ($1, $2, $3, $4, 'takeaway', $5, '1.250', '1.250', $6)`,
      [orderId, tenantId, branchId, orderNo, status, f.cashier],
    )
    await mockPool.query(
      `insert into restaurant_order_items
         (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       values ($1, $2, $3, $4, 'Hummus', 1, '1.250')`,
      [lineId, tenantId, orderId, f.a1.line.itemId],
    )
    await mockPool.query(
      `insert into kitchen_orders (id, tenant_id, restaurant_order_id, batch_no, status)
       values ($1, $2, $3, 1, 'ready')`,
      [batchId, tenantId, orderId],
    )
    await mockPool.query(
      `insert into kitchen_order_items
         (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
       values ($1, $2, $3, $4, 1, 'ready')`,
      [allocationId, tenantId, batchId, lineId],
    )
    const digest = computeCoverageDigest('ready', [{
      kitchenOrderId: batchId,
      kitchenOrderItemId: allocationId,
      restaurantOrderItemId: lineId,
      coveredQuantity: 1,
    }], [])
    await mockPool.query(
      `insert into restaurant_customer_display_readiness
         (tenant_id, branch_id, order_id, preparation_revision, ready_cycle, ready_since, evaluated_at, coverage_digest)
       values ($1, $2, $3, 1, 1, statement_timestamp(), statement_timestamp(), $4)`,
      [tenantId, branchId, orderId, digest],
    )
    return {
      orderId,
      lineId,
      batchId,
      allocationId,
      orderNo,
      expectedUpdatedAt: await orderVersion(orderId),
      preparationRevision: '1',
    }
  }

  async function insertLiveInvoice(order: { orderId: string; orderNo: string }) {
    const saleId = randomUUID()
    await mockPool.query(
      `insert into sales
         (id, tenant_id, invoice_no, branch_id, restaurant_order_id, restaurant_order_no,
          restaurant_order_type, subtotal, discount_amount, tax_amount, total, paid_amount,
          status, is_return, payment_method, created_by)
       values ($1, $2, $3, $4, $5, $6, 'takeaway', '1.250', '0.000', '0.000', '1.250', '1.250',
               'completed', false, 'cash', $7)`,
      [saleId, f.a.tenantId, 'INV-' + saleId, f.a1.branchId, order.orderId, order.orderNo, managerId],
    )
    await mockPool.query('update restaurant_orders set sale_id = $2 where id = $1', [order.orderId, saleId])
    return saleId
  }

  async function collectionSummary(orderId: string) {
    const result = await mockPool.query<{ source: string; handed_by: string }>(
      `select source, handed_by from restaurant_customer_collections
        where tenant_id = $1 and order_id = $2 order by handed_at, id`,
      [f.a.tenantId, orderId],
    )
    return result.rows
  }

  async function collectionItemCount(orderId: string): Promise<number> {
    const result = await mockPool.query<{ count: number }>(
      `select count(*)::int as count from restaurant_customer_collection_items
        where tenant_id = $1 and order_id = $2`,
      [f.a.tenantId, orderId],
    )
    return Number(result.rows[0]?.count ?? 0)
  }

  function pickup(
    session: RouteSession,
    orderId: string,
    expectedPreparationRevision = '1',
    key: string = randomUUID(),
  ): Promise<Response> {
    return runAs(session, () => recordPickupRoute(
      request('restaurant-orders/' + orderId + '/picked-up', 'POST', {
        expectedPreparationRevision,
        paymentChecked: true,
      }, key),
      { params: Promise.resolve({ id: orderId }) },
    ))
  }

  function kitchenAction(session: RouteSession, batchId: string, action: 'mark_served' | 'all_ready'): Promise<Response> {
    return runAs(session, () => updateKitchenOrderRoute(
      request('kitchen-orders/' + batchId, 'PUT', { action }),
      { params: Promise.resolve({ id: batchId }) },
    ))
  }

  function addItem(
    session: RouteSession,
    orderId: string,
    expectedUpdatedAt: string,
  ): Promise<Response> {
    return runAs(session, () => addOrderItemRoute(
      request('restaurant-orders/' + orderId + '/items', 'POST', {
        itemId: f.a1.line.itemId,
        itemName: 'Hummus',
        quantity: 1,
        unitPrice: '1.250',
        expectedUpdatedAt,
      }),
      { params: Promise.resolve({ id: orderId }) },
    ))
  }

  function withdrawItem(
    session: RouteSession,
    orderId: string,
    itemId: string,
    expectedUpdatedAt: string,
  ): Promise<Response> {
    return runAs(session, () => updateOrderItemRoute(
      request('restaurant-orders/' + orderId + '/items/' + itemId, 'PUT', {
        expectedUpdatedAt,
        quantity: 0,
        cancellationReason: 'Wrong order',
      }),
      { params: Promise.resolve({ id: orderId, itemId }) },
    ))
  }

  function voidSale(session: RouteSession, saleId: string): Promise<Response> {
    return runAs(session, () => voidSaleRoute(
      request('sales/' + saleId, 'PUT', { voidReason: 'Race with pickup' }),
      { params: Promise.resolve({ id: saleId }) },
    ))
  }

  async function createDisplayBranch(label: string): Promise<string> {
    displayBranchSequence += 1
    const code = 'CDR' + String(displayBranchSequence).padStart(4, '0')
    const branchId = randomUUID()
    await mockPool.query(
      `insert into branches
         (id, tenant_id, activity_id, code, name, is_default, is_active, kitchen_output)
       values ($1, $2, $3, $4, $5, false, true, 'kds')`,
      [branchId, f.a.tenantId, restaurantActivityId, code, label],
    )
    return branchId
  }

  function putPolicy(
    session: RouteSession,
    body: { branchId: string; enabled: boolean; orderTypes: string[]; expectedRevision: number },
  ): Promise<Response> {
    return runAs(session, () => putPolicyRoute(
      request('restaurant-customer-displays/policy', 'PUT', body),
    ))
  }

  async function enablePolicy(branchId: string, orderTypes: readonly string[] = ['takeaway']) {
    const response = await putPolicy(managerSession, {
      branchId,
      enabled: true,
      orderTypes: [...orderTypes],
      expectedRevision: 0,
    })
    if (response.status !== 200) throw new Error('Policy setup failed: ' + response.status)
    return await response.json() as { revision: number }
  }

  async function issuePairing(branchId: string, label: string) {
    const response = await runAs(managerSession, () => registerDisplayRoute(
      request('restaurant-customer-displays', 'POST', {
        branchId,
        label,
        expectedPolicyRevision: 1,
      }),
    ))
    if (response.status !== 201) {
      throw new Error('Display registration failed: ' + response.status)
    }
    const body = await response.json() as { display?: { id?: unknown }; pairing?: unknown }
    const displayId = body.display?.id
    const pairing = body.pairing
    if (typeof displayId !== 'string' || typeof pairing !== 'string') {
      throw new Error('Display registration response is incomplete')
    }
    return { displayId, pairing }
  }

  function activate(pairing: string): Promise<Response> {
    return activateDisplayRoute(request('customer-display/activate', 'POST', { pairing }))
  }

  function snapshot(credential: string | null): Promise<Response> {
    const headers = new Headers()
    if (credential) headers.set('cookie', 'pospay_customer_display=' + credential)
    return snapshotRoute(new NextRequest('http://localhost/api/customer-display/snapshot', {
      method: 'GET',
      headers,
    }))
  }

  async function activateAndCredential(pairing: string): Promise<{ response: Response; credential: string | null }> {
    const response = await activate(pairing)
    return { response, credential: response.status === 204 ? parseDisplayCredential(response) : null }
  }

  async function currentDeviceRevision(displayId: string): Promise<number> {
    const result = await mockPool.query<{ revision: number }>(
      'select device_revision::int as revision from restaurant_customer_displays where id = $1',
      [displayId],
    )
    const revision = result.rows[0]?.revision
    if (typeof revision !== 'number') throw new Error('Missing display device revision')
    return revision
  }

  it('serializes two cashiers collecting the same Ready order and preserves the first handing actor', async () => {
    const order = await seedReadyOrder()

    const [first, second] = await runWithContendedLock(
      BILL_LOCK,
      () => pickup(cashierOneSession, order.orderId, '1', randomUUID()),
      () => pickup(cashierTwoSession, order.orderId, '1', randomUUID()),
    )

    expect(first.status).toBe(200)
    expect(second.status).toBe(409)
    const loser = await second.json() as { code?: unknown }
    expect(loser.code).toBe('CUSTOMER_DISPLAY_ALREADY_PICKED_UP')

    const rows = await collectionSummary(order.orderId)
    expect(rows.length).toBe(1)
    expect(rows[0]?.source).toBe('cashier')
    expect(rows[0]?.handed_by).toBe(cashierOneId)
    expect(await collectionItemCount(order.orderId)).toBe(1)
  })

  it.each(['cashier_first', 'kds_first'] as const)(
    'serializes cashier pickup against final KDS service (%s) with one effective collection',
    async (mode) => {
      const order = await seedReadyOrder()
      const startPickup = () => pickup(cashierOneSession, order.orderId)
      const startKds = () => kitchenAction(chefSession, order.batchId, 'mark_served')
      const [first, second] = await runWithContendedLock(
        BILL_LOCK,
        mode === 'cashier_first' ? startPickup : startKds,
        mode === 'cashier_first' ? startKds : startPickup,
      )

      if (mode === 'cashier_first') {
        expect(first.status).toBe(200)
        expect(second.status).toBe(200)
      } else {
        expect(first.status).toBe(200)
        expect(second.status).toBe(409)
        const loser = await second.json() as { code?: unknown }
        expect(loser.code).toBe('CUSTOMER_DISPLAY_ALREADY_PICKED_UP')
      }

      const rows = await collectionSummary(order.orderId)
      expect(rows.length).toBe(1)
      expect(rows[0]?.source).toBe(mode === 'cashier_first' ? 'cashier' : 'kds')
      expect(rows[0]?.handed_by).toBe(mode === 'cashier_first' ? cashierOneId : chefId)
      expect(await collectionItemCount(order.orderId)).toBe(1)
    },
  )

  it.each(['addition_first', 'cashier_first'] as const)(
    'serializes cashier pickup against a saved unsent addition (%s)',
    async (mode) => {
      const order = await seedReadyOrder()
      const expectedUpdatedAt = order.expectedUpdatedAt
      const startPickup = () => pickup(cashierOneSession, order.orderId)
      const startAdd = () => addItem(cashierTwoSession, order.orderId, expectedUpdatedAt)
      const [first, second] = await runWithContendedLock(
        BILL_LOCK,
        mode === 'addition_first' ? startAdd : startPickup,
        mode === 'addition_first' ? startPickup : startAdd,
      )

      if (mode === 'addition_first') {
        expect(first.status).toBe(200)
        expect(second.status).toBe(409)
        const loser = await second.json() as { code?: unknown }
        expect(loser.code).toBe('CUSTOMER_DISPLAY_PREPARATION_CHANGED')
        expect((await collectionSummary(order.orderId)).length).toBe(0)
      } else {
        expect(first.status).toBe(200)
        expect(second.status).toBe(200)
        expect((await collectionSummary(order.orderId)).length).toBe(1)
      }

      const lines = await mockPool.query<{ count: number }>(
        'select count(*)::int as count from restaurant_order_items where tenant_id = $1 and order_id = $2',
        [f.a.tenantId, order.orderId],
      )
      expect(lines.rows[0]?.count).toBe(2)
      const allocations = await mockPool.query<{ count: number }>(
        `select count(*)::int as count from kitchen_order_items
          where tenant_id = $1 and restaurant_order_item_id in (
            select id from restaurant_order_items where tenant_id = $1 and order_id = $2
          )`,
        [f.a.tenantId, order.orderId],
      )
      expect(allocations.rows[0]?.count).toBe(1)
    },
  )

  it.each(['withdrawal_first', 'cashier_first'] as const)(
    'serializes cashier pickup against withdrawal (%s)',
    async (mode) => {
      const order = await seedReadyOrder()
      const startPickup = () => pickup(cashierOneSession, order.orderId)
      const startWithdraw = () => withdrawItem(
        managerSession,
        order.orderId,
        order.lineId,
        order.expectedUpdatedAt,
      )
      const [first, second] = await runWithContendedLock(
        BILL_LOCK,
        mode === 'withdrawal_first' ? startWithdraw : startPickup,
        mode === 'withdrawal_first' ? startPickup : startWithdraw,
      )

      if (mode === 'withdrawal_first') {
        expect(first.status).toBe(200)
        expect(second.status).toBe(409)
        const loser = await second.json() as { code?: unknown }
        expect(loser.code).toBe('CUSTOMER_DISPLAY_PREPARATION_CHANGED')
        expect((await collectionSummary(order.orderId)).length).toBe(0)
      } else {
        expect(first.status).toBe(200)
        expect(second.status).toBe(200)
        expect((await collectionSummary(order.orderId)).length).toBe(1)
      }

      const orderState = await mockPool.query<{ status: string }>(
        'select status from restaurant_orders where tenant_id = $1 and id = $2',
        [f.a.tenantId, order.orderId],
      )
      expect(orderState.rows[0]?.status).toBe('cancelled')
      const lineState = await mockPool.query<{ quantity: number }>(
        'select quantity from restaurant_order_items where tenant_id = $1 and id = $2',
        [f.a.tenantId, order.lineId],
      )
      expect(Number(lineState.rows[0]?.quantity)).toBe(0)
    },
  )

  it.each(['cashier_first', 'void_first'] as const)(
    'serializes cashier pickup against invoice void (%s) without deadlock',
    async (mode) => {
      const order = await seedReadyOrder({ status: 'completed' })
      const saleId = await insertLiveInvoice(order)
      const startPickup = () => pickup(cashierOneSession, order.orderId)
      const startVoid = () => voidSale(managerSession, saleId)
      const [first, second] = await runWithContendedLock(
        BILL_LOCK,
        mode === 'cashier_first' ? startPickup : startVoid,
        mode === 'cashier_first' ? startVoid : startPickup,
      )

      if (mode === 'cashier_first') {
        expect(first.status).toBe(200)
        expect(second.status).toBe(200)
        const rows = await collectionSummary(order.orderId)
        expect(rows.length).toBe(1)
        expect(rows[0]?.source).toBe('cashier')
        expect(rows[0]?.handed_by).toBe(cashierOneId)
      } else {
        expect(first.status).toBe(200)
        expect(second.status).toBe(409)
        const loser = await second.json() as { code?: unknown }
        expect(loser.code).toBe('CUSTOMER_DISPLAY_PREPARATION_CHANGED')
        expect((await collectionSummary(order.orderId)).length).toBe(0)

        const readiness = await mockPool.query<{
          preparation_revision: string
          ready_since: Date | string | null
        }>(
          'select preparation_revision::text, ready_since from restaurant_customer_display_readiness where tenant_id = $1 and order_id = $2',
          [f.a.tenantId, order.orderId],
        )
        expect(readiness.rows[0]?.preparation_revision).toBe('2')
        expect(readiness.rows[0]?.ready_since).toBeNull()

        const refreshed = await pickup(cashierOneSession, order.orderId, '2')
        expect(refreshed.status).toBe(409)
        expect((await refreshed.json() as { code?: unknown }).code).toBe('CUSTOMER_DISPLAY_NOT_READY')
        expect((await collectionSummary(order.orderId)).length).toBe(0)
      }

      const saleState = await mockPool.query<{ status: string }>(
        'select status from sales where tenant_id = $1 and id = $2',
        [f.a.tenantId, saleId],
      )
      expect(saleState.rows[0]?.status).toBe('void')
      const orderState = await mockPool.query<{ status: string; sale_id: string | null }>(
        'select status, sale_id from restaurant_orders where tenant_id = $1 and id = $2',
        [f.a.tenantId, order.orderId],
      )
      expect(orderState.rows[0]?.status).toBe('closed')
      expect(orderState.rows[0]?.sale_id).toBeNull()
    },
  )

  it('serializes two simultaneous policy updates with the same expected revision', async () => {
    const branchId = await createDisplayBranch('Policy race')
    await enablePolicy(branchId)

    const [first, second] = await runWithContendedLock(
      POLICY_LOCK,
      () => putPolicy(managerSession, {
        branchId,
        enabled: true,
        orderTypes: ['takeaway', 'delivery'],
        expectedRevision: 1,
      }),
      () => putPolicy(managerSession, {
        branchId,
        enabled: true,
        orderTypes: ['takeaway', 'dine_in'],
        expectedRevision: 1,
      }),
    )

    expect(first.status).toBe(200)
    expect(second.status).toBe(409)
    const loser = await second.json() as { code?: unknown }
    expect(loser.code).toBe('CUSTOMER_DISPLAY_CONFIGURATION_CHANGED')

    const policy = await mockPool.query<{
      revision: number
      enabled: boolean
      order_types: string[]
      generation: number
    }>(
      `select revision::int as revision, enabled, order_types, authorization_generation::int as generation
         from restaurant_customer_display_policies where tenant_id = $1 and branch_id = $2`,
      [f.a.tenantId, branchId],
    )
    expect(policy.rows[0]?.revision).toBe(2)
    expect(policy.rows[0]?.enabled).toBe(true)
    expect(policy.rows[0]?.generation).toBe(1)
    expect(policy.rows[0]?.order_types).toEqual(['takeaway', 'delivery'])
  })

  it('timing-overlap reassignment keeps the pre-commit snapshot on the old branch, then refuses the old credential with 401 after commit', async () => {
    const branchOne = await createDisplayBranch('Reassign source')
    const branchTwo = await createDisplayBranch('Reassign target')
    await enablePolicy(branchOne)
    await enablePolicy(branchTwo)
    const orderOne = await seedReadyOrder({ branchId: branchOne })
    const orderTwo = await seedReadyOrder({ branchId: branchTwo })

    const issued = await issuePairing(branchOne, 'Reassign display')
    const activated = await activateAndCredential(issued.pairing)
    expect(activated.response.status).toBe(204)
    const oldCredential = activated.credential
    expect(typeof oldCredential === 'string' && oldCredential.length > 0).toBe(true)
    if (typeof oldCredential !== 'string' || oldCredential.length === 0) {
      throw new Error('Missing activated display credential')
    }
    const deviceRevision = await currentDeviceRevision(issued.displayId)

    // Timing overlap (lock-free snapshot): reassignment pauses after locking the
    // display row but before commit; the snapshot runs to completion against the
    // pre-commit branch state while the reassignment still holds its row lock.
    const [reassigned, during] = await runWithOverlap(
      DISPLAY_LOCK,
      () => runAs(managerSession, () => reassignDisplayRoute(
        request('restaurant-customer-displays/' + issued.displayId + '/reassign', 'POST', {
          branchId: branchOne,
          targetBranchId: branchTwo,
          expectedDeviceRevision: deviceRevision,
        }),
        { params: Promise.resolve({ id: issued.displayId }) },
      )),
      () => snapshot(oldCredential),
    )

    expect(reassigned.status).toBe(200)
    // Pre-commit snapshot: the old browser credential still reads the old branch.
    expect(during.status).toBe(200)
    const boardDuring = await during.json() as { ready?: unknown }
    const readyDuring = Array.isArray(boardDuring.ready)
      ? boardDuring.ready.filter((value): value is string => typeof value === 'string')
      : []
    expect(readyDuring.includes(orderOne.orderNo)).toBe(true)
    expect(readyDuring.includes(orderTwo.orderNo)).toBe(false)

    // Post-commit refusal: once reassignment commits, the old credential is refused.
    const staleResponse = await snapshot(oldCredential)
    expect(staleResponse.status).toBe(401)
    const staleBody = await staleResponse.json() as { code?: unknown }
    expect(staleBody.code).toBe('CUSTOMER_DISPLAY_UNAUTHORIZED')

    const reassignedBody = await reassigned.json() as { pairing?: unknown }
    const newPairing = typeof reassignedBody.pairing === 'string' ? reassignedBody.pairing : null
    if (!newPairing) throw new Error('Reassignment pairing missing')
    const nextActivated = await activateAndCredential(newPairing)
    expect(nextActivated.response.status).toBe(204)
    const nextCredential = nextActivated.credential
    expect(typeof nextCredential === 'string' && nextCredential.length > 0).toBe(true)
    const nextBoard = await snapshot(nextCredential)
    expect(nextBoard.status).toBe(200)
    const nextBody = await nextBoard.json() as { ready?: unknown }
    const readyNext = Array.isArray(nextBody.ready)
      ? nextBody.ready.filter((value): value is string => typeof value === 'string')
      : []
    expect(readyNext.includes(orderTwo.orderNo)).toBe(true)
    expect(readyNext.includes(orderOne.orderNo)).toBe(false)
  })

  it('lets exactly one of two simultaneous pairing redemptions bind a browser credential', async () => {
    const branchId = await createDisplayBranch('Pairing race')
    await enablePolicy(branchId)
    const issued = await issuePairing(branchId, 'Pairing display')

    const [first, second] = await runWithContendedLock(
      ACTIVATION_UPDATE,
      () => activate(issued.pairing),
      () => activate(issued.pairing),
    )

    expect(first.status).toBe(204)
    expect(second.status).toBe(401)
    expect(first.headers.getSetCookie().length).toBe(1)
    expect(second.headers.getSetCookie().length).toBe(0)
    const credential = parseDisplayCredential(first)
    expect(typeof credential === 'string' && credential.length > 0).toBe(true)
    const loser = await second.json() as { code?: unknown }
    expect(loser.code).toBe('CUSTOMER_DISPLAY_UNAUTHORIZED')

    const row = await mockPool.query<{
      device_revision: number
      has_credential: boolean
      has_pairing: boolean
    }>(
      `select device_revision::int as device_revision,
              (credential_digest is not null) as has_credential,
              (pairing_digest is not null) as has_pairing
         from restaurant_customer_displays where tenant_id = $1 and id = $2`,
      [f.a.tenantId, issued.displayId],
    )
    expect(row.rows[0]?.device_revision).toBe(2)
    expect(row.rows[0]?.has_credential).toBe(true)
    expect(row.rows[0]?.has_pairing).toBe(false)
  })

  it('timing-overlap policy disable binds a pre-commit activation, then refuses both old and new credentials with 401 after commit', async () => {
    const branchId = await createDisplayBranch('Disable race')
    await enablePolicy(branchId)
    const firstDisplay = await issuePairing(branchId, 'Existing display')
    const existing = await activateAndCredential(firstDisplay.pairing)
    expect(existing.response.status).toBe(204)
    const oldCredential = existing.credential
    expect(typeof oldCredential === 'string' && oldCredential.length > 0).toBe(true)
    if (typeof oldCredential !== 'string' || oldCredential.length === 0) {
      throw new Error('Missing activated display credential')
    }

    const secondDisplay = await issuePairing(branchId, 'Pending display')

    // Timing overlap (activation does not wait on the policy lock): disable pauses
    // after locking the policy row but before commit; activation completes before
    // that commit and binds its credential.
    const [disabled, activated] = await runWithOverlap(
      POLICY_LOCK,
      () => putPolicy(managerSession, {
        branchId,
        enabled: false,
        orderTypes: ['takeaway'],
        expectedRevision: 1,
      }),
      () => activate(secondDisplay.pairing),
    )

    expect(disabled.status).toBe(200)
    // Pre-commit activation succeeded while the disable transaction was paused.
    expect(activated.status).toBe(204)
    const newCredential = parseDisplayCredential(activated)
    expect(typeof newCredential === 'string' && newCredential.length > 0).toBe(true)

    const policy = await mockPool.query<{
      enabled: boolean
      revision: number
      generation: number
    }>(
      `select enabled, revision::int as revision, authorization_generation::int as generation
         from restaurant_customer_display_policies where tenant_id = $1 and branch_id = $2`,
      [f.a.tenantId, branchId],
    )
    expect(policy.rows[0]?.enabled).toBe(false)
    expect(policy.rows[0]?.revision).toBe(2)
    expect(policy.rows[0]?.generation).toBe(2)

    // Post-commit refusal: once disable commits, both the pre-existing credential
    // and the credential bound before the commit are refused with 401.
    const oldSnapshot = await snapshot(oldCredential)
    expect(oldSnapshot.status).toBe(401)
    const oldBody = await oldSnapshot.json() as { code?: unknown }
    expect(oldBody.code).toBe('CUSTOMER_DISPLAY_UNAUTHORIZED')

    const newSnapshot = await snapshot(newCredential)
    expect(newSnapshot.status).toBe(401)
    const newBody = await newSnapshot.json() as { code?: unknown }
    expect(newBody.code).toBe('CUSTOMER_DISPLAY_UNAUTHORIZED')
  })
})
