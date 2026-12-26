/** @jest-environment node */

/**
 * Station 5.5 (022-kitchen-stations) Slice 4B (US8 / T091) — PostgreSQL 18
 * offline station replay, delivery resolution and settlement-vs-config
 * concurrency race suite.
 *
 * Execution modes:
 * - Throwaway local/QA mode (`TEST_PG_URL` or `DATABASE_URL_TEST`): creates and
 *   drops a disposable `qa_ks_offline_race_*` database on localhost.
 * - Supervised env markers (`hasSupervisedEnvMarkers(process.env)`): intentionally
 *   fails closed (`describe.skip`) unless `SUITE_PATH` is explicitly included in
 *   `ALLOWED_PG18_SUITES` (which stays frozen at the 10 canonical `034` suites).
 *
 * Note: `seedStationBranch` in `restaurant-fixture.ts` is typed for `PGlite`,
 * so this PostgreSQL suite uses a local SQL-equivalent
 * `seedStationBranchOnPool` helper without modifying `restaurant-fixture.ts`.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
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
import {
  canonical,
  disposition,
  freezeBatch,
  submitPortions,
  type Command,
  type LocalBatch,
  type LocalBill,
} from '@/lib/pos/offline/queue'
import { direct } from '@/lib/pos/offline/replay'
import { signed } from '@/lib/pos/offline/signing'
import {
  parseOfflineKitchenRouting,
  type OfflineKitchenRoutingSnapshot,
} from '@/lib/pos/offline/station-receipts'
import { PUT as putKitchenStationsRoute } from '@/app/api/branches/[id]/kitchen-stations/route'
import { PUT as updateKitchenOrderRoute } from '@/app/api/kitchen-orders/[id]/route'
import { POST as challengeRoute } from '@/app/api/pos/offline/challenges/route'
import { POST as registerDeviceRoute } from '@/app/api/pos/offline/devices/route'
import { POST as snapshotRoute } from '@/app/api/pos/offline/snapshot/route'
import { POST as postSaleRoute } from '@/app/api/sales/route'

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
type KeyPair = {
  privateKey: ReturnType<typeof generateKeyPairSync>['privateKey']
  jwk: { kty?: string; crv?: string; x?: string; y?: string }
  keyThumbprint: string
}

type OrderResponse = {
  id: string
  updatedAt: string
  clientOrderId: string
  orderType: 'takeaway'
  items: Array<{
    id: string
    itemId: string
    itemName: string
    quantity: number
    unitPrice: string
    notes?: string | null
    modifiers?: Array<{ id: string; name?: string }>
  }>
}

const ORIGIN = 'https://kitchen-a.test'
const HOST = 'kitchen-a.test'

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

const SUITE_PATH = 'src/lib/pos/__tests__/kitchen-stations-offline-concurrency.pg.test.ts'
const supervisedMode = hasSupervisedEnvMarkers(process.env)
const supervisedAllowed = supervisedMode && ALLOWED_PG18_SUITES.includes(SUITE_PATH)
const testPgUrl = supervisedMode ? undefined : (process.env.TEST_PG_URL || process.env.DATABASE_URL_TEST)
const describeIf = supervisedAllowed || testPgUrl ? describe : describe.skip

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  NEXT_PUBLIC_BASE_DOMAIN: process.env.NEXT_PUBLIC_BASE_DOMAIN,
  POS_OFFLINE_SIGNING_ID: process.env.POS_OFFLINE_SIGNING_ID,
  POS_OFFLINE_SIGNING_KEY: process.env.POS_OFFLINE_SIGNING_KEY,
  POS_OFFLINE_PUBLIC_KEYS: process.env.POS_OFFLINE_PUBLIC_KEYS,
  POS_OFFLINE_RECOVERY_ID: process.env.POS_OFFLINE_RECOVERY_ID,
  POS_OFFLINE_RECOVERY_PUBLIC: process.env.POS_OFFLINE_RECOVERY_PUBLIC,
  POS_OFFLINE_RECOVERY_KEY: process.env.POS_OFFLINE_RECOVERY_KEY,
}

jest.setTimeout(180_000)

const OFFLINE_CASH_LOCK = /select\s+pg_advisory_xact_lock\(hashtextextended\(\$1,\s*0\)\)/i
const ROUTING_EXCLUSIVE_LOCK = /select\s+pg_advisory_xact_lock\(hashtextextended\('kitchen-routing:/i
const ROUTING_SHARED_LOCK = /select\s+pg_advisory_xact_lock_shared\(hashtextextended\('kitchen-routing:/i
const ORDER_UPDATE_LOCK = /from "restaurant_orders"[\s\S]*for update/i

function generateEcPair(): KeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const exported = publicKey.export({ format: 'jwk' })
  const jwk = { kty: exported.kty, crv: exported.crv, x: exported.x, y: exported.y }
  const keyThumbprint = createHash('sha256')
    .update(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }))
    .digest('hex')
  return { privateKey, jwk, keyThumbprint }
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function signIeee(key: KeyPair, value: string): string {
  return sign('sha256', Buffer.from(value), {
    key: key.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url')
}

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

async function seedLedgerOnPool(pool: Pool, tenantId: string, currency = 'KWD') {
  const fiscalYearId = randomUUID()
  const settingsId = randomUUID()
  const stock = randomUUID()
  const cogs = randomUUID()
  const receivable = randomUUID()
  const payable = randomUUID()
  const advance = randomUUID()
  const giftCard = randomUUID()
  const income = randomUUID()
  const cash = randomUUID()
  const cashOverShort = randomUUID()

  await pool.query(
    `insert into fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     values ($1, $2, '2020-2035', '2020-01-01', '2035-12-31', false)`,
    [fiscalYearId, tenantId],
  )
  await pool.query(
    `insert into chart_of_accounts (id, tenant_id, currency, name, account_number, root_type, account_type)
     values
       ($1, $10, $11, 'Inventory', '1400', 'asset', 'stock'),
       ($2, $10, $11, 'COGS', '5100', 'expense', 'cost_of_goods_sold'),
       ($3, $10, $11, 'Accounts Receivable', '1100', 'asset', 'receivable'),
       ($4, $10, $11, 'Sales Revenue', '4100', 'income', 'income_account'),
       ($5, $10, $11, 'Cash', '1200', 'asset', 'cash'),
       ($6, $10, $11, 'Accounts Payable', '2100', 'liability', 'payable'),
       ($7, $10, $11, 'Customer Advances', '2300', 'liability', 'current_liability'),
       ($8, $10, $11, 'Gift Card Liability', '2400', 'liability', 'current_liability'),
       ($9, $10, $11, 'Cash Over/Short', '5200', 'expense', 'expense_account')`,
    [stock, cogs, receivable, income, cash, payable, advance, giftCard, cashOverShort, tenantId, currency],
  )
  await pool.query(
    `insert into accounting_settings
       (id, tenant_id, default_receivable_account_id, default_stock_account_id, default_cogs_account_id,
        default_income_account_id, default_cash_account_id, default_payable_account_id,
        default_advance_received_account_id, default_gift_card_liability_account_id,
        default_cash_over_short_account_id, current_fiscal_year_id, auto_post_sales)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true)`,
    [settingsId, tenantId, receivable, stock, cogs, income, cash, payable, advance, giftCard, cashOverShort, fiscalYearId],
  )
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

describeIf('Kitchen station offline concurrency races (PostgreSQL 18)', () => {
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
  let serverKey: KeyPair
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
      const name = 'qa_ks_offline_race_' + randomUUID().replaceAll('-', '')
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        await adminPool!.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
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

    serverKey = generateEcPair()
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
    process.env.DATABASE_APP_ROLE = 'app_user'
    process.env.NEXT_PUBLIC_BASE_DOMAIN = 'test'
    process.env.POS_OFFLINE_SIGNING_ID = 'current'
    process.env.POS_OFFLINE_SIGNING_KEY = serverKey.privateKey
      .export({ format: 'pem', type: 'pkcs8' })
      .toString()
    process.env.POS_OFFLINE_PUBLIC_KEYS = JSON.stringify({ current: serverKey.jwk })
    process.env.POS_OFFLINE_RECOVERY_ID = 'archive'
    process.env.POS_OFFLINE_RECOVERY_PUBLIC = rsa.publicKey
      .export({ format: 'pem', type: 'spki' })
      .toString()
    process.env.POS_OFFLINE_RECOVERY_KEY = rsa.privateKey
      .export({ format: 'pem', type: 'pkcs8' })
      .toString()
    __resetAppRoleCheckForTests()

    await applyMigrations(mockPool)
    f = await seedRestaurantFixture(mockPool)
    await seedLedgerOnPool(mockPool, f.a.tenantId, 'KWD')

    async function createActor(role: string): Promise<string> {
      const id = randomUUID()
      const label = role + '-' + id.slice(0, 8)
      await mockPool.query(
        `insert into users (id, tenant_id, full_name, email, password_hash, role, access_mode, is_active)
         values ($1, $2, $3, $4, 'fixture', $5, 'company', true)`,
        [id, f.a.tenantId, label, label + '@kitchen-offline-race.test', role],
      )
      return id
    }

    managerId = await createActor('manager')
    cashierId = await createActor('cashier')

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
    managerSession = makeSession(managerId, 'manager')
    cashierSession = makeSession(cashierId, 'cashier')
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
      await bounded(waitForLockWait(blocker))
    } finally {
      mockAfterLock = undefined
      mockLockTarget = undefined
      resume.resolve()
      await Promise.allSettled(second ? [first, second] : [first])
    }
    return [await first, await second!] as const
  }

  async function prove(
    session: RouteSession,
    deviceKey: KeyPair,
    body: Record<string, string>,
  ) {
    const res = await runAs(session, () =>
      challengeRoute(request('pos/offline/challenges', 'POST', body)),
    )
    const data = (await res.json()) as { challenge: string; challengeId: string }
    if (!res.ok) throw new Error('Challenge failed: ' + JSON.stringify(data))
    return {
      challenge: data.challenge,
      challengeId: data.challengeId,
      deviceProof: signIeee(deviceKey, data.challenge),
    }
  }

  async function createOfflineRoutedBranch() {
    branchSequence += 1
    const code = 'OF' + String(branchSequence).padStart(4, '0')
    const branch = await f.a.branch(code, false)
    const tenantId = f.a.tenantId

    await mockPool.query(
      `update branches set kitchen_output = 'kds', is_active = true
        where tenant_id = $1 and id = $2`,
      [tenantId, branch.branchId],
    )
    const stations = await seedStationBranchOnPool(mockPool, branch)

    await mockPool.query(
      'update items set track_stock = false, selling_price = 3.500 where tenant_id = $1 and id = $2',
      [tenantId, branch.line.itemId],
    )
    const drinksRes = await mockPool.query<{ id: string }>(
      `insert into items (tenant_id, name, sku, category_id, selling_price, cost_price, track_stock, is_active)
       values ($1, 'Mint Tea', $2, $3, 1.750, 0.300, false, true)
       returning id`,
      [tenantId, code + '-TEA', stations.category],
    )
    const generalRes = await mockPool.query<{ id: string }>(
      `insert into items (tenant_id, name, sku, category_id, selling_price, cost_price, track_stock, is_active)
       values ($1, 'Bottled Water', $2, null, 1.000, 0.100, false, true)
       returning id`,
      [tenantId, code + '-WTR'],
    )
    const shift = await branch.open(cashierId, code + '-SHIFT')

    const deviceKey = generateEcPair()
    const enrollProof = await prove(managerSession, deviceKey, {
      purpose: 'enroll',
      branchId: branch.branchId,
      posProfileId: shift.posProfileId,
      keyThumbprint: deviceKey.keyThumbprint,
    })
    const enrollRes = await runAs(managerSession, () =>
      registerDeviceRoute(
        request('pos/offline/devices', 'POST', {
          branchId: branch.branchId,
          posProfileId: shift.posProfileId,
          label: 'Counter ' + code,
          publicKey: deviceKey.jwk,
          ...enrollProof,
        }),
      ),
    )
    expect(enrollRes.status).toBe(201)
    const device = (await enrollRes.json()) as {
      deviceId: string
      installationId: string
      receiptPrefix: string
    }

    const activityRes = await mockPool.query<{ activity_id: string }>(
      'select activity_id from branches where tenant_id = $1 and id = $2',
      [tenantId, branch.branchId],
    )
    const scope = {
      tenantId,
      branchId: branch.branchId,
      deviceId: device.deviceId,
      posProfileId: shift.posProfileId,
      openingId: shift.id,
      userId: cashierId,
      membershipId: null,
      warehouseId: branch.warehouseId,
      activityId: activityRes.rows[0].activity_id,
    }
    const actions = [
      'order.create',
      'order.update',
      'line.add',
      'line.update',
      'line.remove',
      'kitchen.send',
      'kitchen.handoff',
      'sale.create',
      'order.complete',
      'payment.verify',
      'service.remove',
    ]
    const grantId = randomUUID()
    const nowSec = Math.floor(Date.now() / 1000)
    const token = signed(ORIGIN, 'offline-pos', {
      ...scope,
      jti: grantId,
      deviceId: device.deviceId,
      installationId: device.installationId,
      grantVersion: 1,
      deviceKeyThumbprint: deviceKey.keyThumbprint,
      iat: nowSec,
      exp: nowSec + 86_400,
      allowedActions: actions,
    }).token

    await mockPool.query(
      `with c as (
         insert into pos_offline_credentials
           (tenant_id, branch_id, device_id, user_id, credential_id, public_key, algorithm, user_handle, rp_id, origin)
         select tenant_id, branch_id, id, $4, id::text, 'x', -7, 'h', $5, $1
           from pos_offline_devices
          where tenant_id = $2 and id = $3
         returning *
       )
       insert into pos_offline_grants
         (id, tenant_id, branch_id, device_id, user_id, credential_id, credential_version,
          grant_version, signing_key_id, grant_digest, permissions, idle_minutes, expires_at)
       select $6, tenant_id, branch_id, device_id, $4, id, 1, 1, 'current', $7, $8, 5, now() + interval '24 hours'
         from c`,
      [
        ORIGIN,
        tenantId,
        device.deviceId,
        cashierId,
        HOST,
        grantId,
        sha256Hex(token),
        JSON.stringify(actions),
      ],
    )

    const prepProof = await prove(cashierSession, deviceKey, {
      deviceId: device.deviceId,
      purpose: 'prepare',
    })
    const snapRes = await runAs(cashierSession, () =>
      snapshotRoute(
        request('pos/offline/snapshot', 'POST', {
          deviceId: device.deviceId,
          grantId,
          grant: token,
          openingId: shift.id,
          ...prepProof,
        }),
      ),
    )
    expect(snapRes.status).toBe(200)
    const snap = (await snapRes.json()) as {
      snapshotId: string
      manifest: string
      content: { prices: string; kitchenRouting: unknown }
    }
    const routing = parseOfflineKitchenRouting(snap.content.kitchenRouting)
    if (!routing || !routing.enabled) {
      throw new Error('Expected enabled offline kitchen routing snapshot')
    }

    const signingKey = await crypto.subtle.importKey(
      'jwk',
      deviceKey.privateKey.export({ format: 'jwk' }),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign'],
    )

    const make = (sequence: number, overrides: Partial<Command> = {}): Command => {
      const draft = {
        formatVersion: 1,
        actionId: randomUUID(),
        idempotencyKey: randomUUID(),
        deviceSequence: String(sequence),
        origin: 'offline',
        scope,
        deviceId: device.deviceId,
        installationId: device.installationId,
        grantId,
        snapshotId: snap.snapshotId,
        clientOrderId: randomUUID(),
        operation: 'order.create',
        capturedAt: new Date().toISOString(),
        dependsOn: [],
        body: {},
        evidence: { prices: snap.content.prices, manifest: snap.manifest },
        ...overrides,
      }
      const commandDigest = sha256Hex(canonical(draft))
      return { ...draft, commandDigest, deviceProof: signIeee(deviceKey, commandDigest) }
    }

    const submitDirect = (cmd: Command): Promise<Response> =>
      runAs(cashierSession, () =>
        direct(
          request('pos/offline/direct', 'POST', { prepared: cmd }, cmd.idempotencyKey),
          cmd.operation,
        ),
      )

    const postPreparedSale = (cmd: Command): Promise<Response> =>
      runAs(cashierSession, () =>
        postSaleRoute(request('sales', 'POST', { prepared: cmd }, cmd.idempotencyKey)),
      )

    const items = {
      grill: { itemId: branch.line.itemId, name: 'Hummus', unitPrice: '3.500' },
      drinks: { itemId: drinksRes.rows[0].id, name: 'Mint Tea', unitPrice: '1.750' },
      general: { itemId: generalRes.rows[0].id, name: 'Bottled Water', unitPrice: '1.000' },
    }

    const createOrder = async () => {
      const parent = make(1, {
        operation: 'order.create',
        body: {
          orderType: 'takeaway',
          items: [
            { id: randomUUID(), itemId: items.grill.itemId, quantity: 1, unitPrice: items.grill.unitPrice, modifiers: [] },
            { id: randomUUID(), itemId: items.drinks.itemId, quantity: 1, unitPrice: items.drinks.unitPrice, modifiers: [] },
            { id: randomUUID(), itemId: items.general.itemId, quantity: 1, unitPrice: items.general.unitPrice, modifiers: [] },
          ],
        },
      })
      const res = await submitDirect(parent)
      expect(res.status).toBe(200)
      const order = (await res.json()) as OrderResponse
      return { parent, order }
    }

    const buildBatch = (order: OrderResponse, clientOrderId: string): LocalBatch => {
      const bill: LocalBill = {
        clientOrderId,
        localRevision: 0,
        orderType: 'takeaway',
        items: order.items.map(line => ({
          id: line.id,
          itemId: line.itemId,
          itemName: line.itemName,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          notes: line.notes ?? null,
          modifiers: line.modifiers ?? [],
        })),
      }
      return submitPortions(bill, routing).batch
    }

    const buildSaleRequest = (order: OrderResponse) => {
      const byId = new Map([
        [items.grill.itemId, items.grill],
        [items.drinks.itemId, items.drinks],
        [items.general.itemId, items.general],
      ])
      return {
        restaurantOrderId: order.id,
        expectedUpdatedAt: order.updatedAt,
        orderType: 'takeaway' as const,
        warehouseId: branch.warehouseId,
        posOpeningEntryId: shift.id,
        cartItems: order.items.map(line => {
          const meta = byId.get(line.itemId)!
          return {
            restaurantOrderItemId: line.id,
            itemId: line.itemId,
            name: meta.name,
            quantity: line.quantity,
            unitPrice: meta.unitPrice,
            total: meta.unitPrice,
            modifiers: [],
            discount: '0.000',
            taxAmount: '0.000',
          }
        }),
        subtotal: '6.250',
        discount: '0.000',
        tax: '0.000',
        tipAmount: '0.000',
        total: '6.250',
        payments: [{ method: 'cash', amount: '6.250' }],
      }
    }

    return {
      branch,
      stations,
      routing,
      shift,
      device,
      signingKey,
      items,
      make,
      submitDirect,
      postPreparedSale,
      createOrder,
      buildBatch,
      buildSaleRequest,
    }
  }

  function resolveDelivery(
    batchId: string,
    stationId: string,
    revision: number,
    outcome: 'received' | 'not_received',
    reason: string,
  ): Promise<Response> {
    return runAs(managerSession, () =>
      updateKitchenOrderRoute(
        request(
          'kitchen-orders/' + batchId,
          'PUT',
          { action: 'resolve_delivery', stationId, revision, outcome, reason },
          randomUUID(),
        ),
        { params: Promise.resolve({ id: batchId }) },
      ),
    )
  }

  it('deduplicates simultaneous duplicate offline kitchen.send replay with only Drinks dispatched once', async () => {
    const ctx = await createOfflineRoutedBranch()
    const tenantId = f.a.tenantId
    const { parent, order } = await ctx.createOrder()
    const base = ctx.buildBatch(order, parent.clientOrderId)
    // Mixed 3-station batch: Grill handed, Drinks not_handed, General unspecified.
    const mixed = disposition(
      disposition(base, 'handed', ctx.stations.grill),
      'not_handed',
      ctx.stations.drinks,
    )
    const cmd: Command = {
      ...ctx.make(2, {
        operation: 'kitchen.send',
        clientOrderId: parent.clientOrderId,
        restaurantOrderId: order.id,
        baseVersion: order.updatedAt,
        dependsOn: [parent.actionId],
        body: base,
      }),
      frozen: await freezeBatch(mixed, ctx.signingKey),
    }

    const [first, second] = await runWithContendedLock(
      OFFLINE_CASH_LOCK,
      () => ctx.submitDirect(cmd),
      () => ctx.submitDirect(cmd),
    )

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)

    const batchesRes = await mockPool.query<{
      id: string
      routing_version: number
      offline_delivery_required: boolean
    }>(
      `select id, routing_version::int as routing_version, offline_delivery_required
         from kitchen_orders
        where tenant_id = $1 and restaurant_order_id = $2`,
      [tenantId, order.id],
    )
    expect(batchesRes.rows).toEqual([
      { id: base.batchId, routing_version: 1, offline_delivery_required: true },
    ])

    const portionsRes = await mockPool.query<{
      station_id: string
      handoff_state: string
      dispatched_at: Date | null
      dispatch_source: string | null
      delivery_required: boolean
    }>(
      `select station_id, handoff_state, dispatched_at, dispatch_source, delivery_required
         from kitchen_station_portions
        where tenant_id = $1 and kitchen_order_id = $2`,
      [tenantId, base.batchId],
    )
    expect(portionsRes.rows).toHaveLength(3)
    const byStation = new Map(portionsRes.rows.map(row => [row.station_id, row]))
    expect(byStation.get(ctx.stations.grill)).toMatchObject({
      handoff_state: 'handed',
      dispatched_at: null,
      delivery_required: false,
    })
    expect(byStation.get(ctx.stations.drinks)).toMatchObject({
      handoff_state: 'not_handed',
      dispatch_source: 'recovery',
      delivery_required: false,
    })
    expect(byStation.get(ctx.stations.drinks)?.dispatched_at).not.toBeNull()
    expect(byStation.get(ctx.stations.general)).toMatchObject({
      handoff_state: 'unspecified',
      dispatched_at: null,
      delivery_required: true,
    })
    expect(portionsRes.rows.filter(row => row.dispatched_at !== null)).toHaveLength(1)
  })

  it('allows exactly one winner on simultaneous resolve_delivery for the same uncertain station and revision', async () => {
    const ctx = await createOfflineRoutedBranch()
    const tenantId = f.a.tenantId
    const { parent, order } = await ctx.createOrder()
    const base = ctx.buildBatch(order, parent.clientOrderId)
    const mixed = disposition(
      disposition(
        disposition(base, 'uncertain', ctx.stations.grill),
        'handed',
        ctx.stations.drinks,
      ),
      'uncertain',
      ctx.stations.general,
    )
    const sendCmd: Command = {
      ...ctx.make(2, {
        operation: 'kitchen.send',
        clientOrderId: parent.clientOrderId,
        restaurantOrderId: order.id,
        baseVersion: order.updatedAt,
        dependsOn: [parent.actionId],
        body: base,
      }),
      frozen: await freezeBatch(mixed, ctx.signingKey),
    }
    expect((await ctx.submitDirect(sendCmd)).status).toBe(200)

    const [first, second] = await runWithContendedLock(
      ORDER_UPDATE_LOCK,
      () => resolveDelivery(base.batchId, ctx.stations.grill, 2, 'not_received', 'Grill ticket missing'),
      () => resolveDelivery(base.batchId, ctx.stations.grill, 2, 'not_received', 'Duplicate resolve'),
    )

    const statuses = [first.status, second.status].sort((a, b) => a - b)
    expect(statuses).toEqual([200, 409])
    const loser = first.status === 409 ? first : second
    expect(await loser.json()).toMatchObject({ error: 'Delivery changed' })

    const grillRes = await mockPool.query<{
      handoff_state: string
      handoff_revision: number
      delivery_required: boolean
      dispatched_at: Date | null
      dispatch_source: string | null
      resolution_outcome: string | null
    }>(
      `select handoff_state, handoff_revision::int as handoff_revision, delivery_required,
              dispatched_at, dispatch_source, resolution_outcome
         from kitchen_station_portions
        where tenant_id = $1 and kitchen_order_id = $2 and station_id = $3`,
      [tenantId, base.batchId, ctx.stations.grill],
    )
    expect(grillRes.rows).toHaveLength(1)
    expect(grillRes.rows[0]).toMatchObject({
      handoff_state: 'resolved',
      handoff_revision: 3,
      delivery_required: false,
      dispatch_source: 'recovery',
      resolution_outcome: 'not_received',
    })
    expect(grillRes.rows[0].dispatched_at).not.toBeNull()

    const itemsRes = await mockPool.query<{ status: string }>(
      `select status from kitchen_order_items
        where tenant_id = $1 and kitchen_order_id = $2`,
      [tenantId, base.batchId],
    )
    expect(itemsRes.rows).toHaveLength(3)
    expect(itemsRes.rows.every(row => row.status === 'pending')).toBe(true)
  })

  it('commits simultaneous resolve_delivery on different uncertain stations of the same batch cleanly', async () => {
    const ctx = await createOfflineRoutedBranch()
    const tenantId = f.a.tenantId
    const { parent, order } = await ctx.createOrder()
    const base = ctx.buildBatch(order, parent.clientOrderId)
    const mixed = disposition(
      disposition(
        disposition(base, 'uncertain', ctx.stations.grill),
        'handed',
        ctx.stations.drinks,
      ),
      'uncertain',
      ctx.stations.general,
    )
    const sendCmd: Command = {
      ...ctx.make(2, {
        operation: 'kitchen.send',
        clientOrderId: parent.clientOrderId,
        restaurantOrderId: order.id,
        baseVersion: order.updatedAt,
        dependsOn: [parent.actionId],
        body: base,
      }),
      frozen: await freezeBatch(mixed, ctx.signingKey),
    }
    expect((await ctx.submitDirect(sendCmd)).status).toBe(200)

    const [first, second] = await runWithContendedLock(
      ORDER_UPDATE_LOCK,
      () => resolveDelivery(base.batchId, ctx.stations.grill, 2, 'received', 'Confirmed at Grill'),
      () => resolveDelivery(base.batchId, ctx.stations.general, 2, 'not_received', 'Dispatch General'),
    )

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)

    const portionsRes = await mockPool.query<{
      station_id: string
      handoff_state: string
      handoff_revision: number
      delivery_required: boolean
      dispatched_at: Date | null
      resolution_outcome: string | null
    }>(
      `select station_id, handoff_state, handoff_revision::int as handoff_revision,
              delivery_required, dispatched_at, resolution_outcome
         from kitchen_station_portions
        where tenant_id = $1 and kitchen_order_id = $2`,
      [tenantId, base.batchId],
    )
    const byStation = new Map(portionsRes.rows.map(row => [row.station_id, row]))
    expect(byStation.get(ctx.stations.grill)).toMatchObject({
      handoff_state: 'resolved',
      handoff_revision: 3,
      delivery_required: false,
      dispatched_at: null,
      resolution_outcome: 'received',
    })
    expect(byStation.get(ctx.stations.general)).toMatchObject({
      handoff_state: 'resolved',
      handoff_revision: 3,
      delivery_required: false,
      resolution_outcome: 'not_received',
    })
    expect(byStation.get(ctx.stations.general)?.dispatched_at).not.toBeNull()

    const batchRes = await mockPool.query<{ offline_delivery_required: boolean }>(
      `select offline_delivery_required from kitchen_orders
        where tenant_id = $1 and id = $2`,
      [tenantId, base.batchId],
    )
    expect(batchRes.rows).toEqual([{ offline_delivery_required: false }])
  })

  it.each(['config_first', 'settle_first'] as const)(
    'serializes offline routed sale.create vs kitchen-stations config update across slot 3a (%s) without deadlocks or torn metadata',
    async orderMode => {
      const ctx = await createOfflineRoutedBranch()
      const tenantId = f.a.tenantId
      const { parent, order } = await ctx.createOrder()
      const base = ctx.buildBatch(order, parent.clientOrderId)
      const mixed = disposition(
        disposition(
          disposition(base, 'handed', ctx.stations.grill),
          'not_handed',
          ctx.stations.drinks,
        ),
        'uncertain',
        ctx.stations.general,
      )
      const saleCmd: Command = {
        ...ctx.make(2, {
          operation: 'sale.create',
          clientOrderId: parent.clientOrderId,
          restaurantOrderId: order.id,
          baseVersion: order.updatedAt,
          dependsOn: [parent.actionId],
          body: {
            request: ctx.buildSaleRequest(order),
            automatic: base,
            currency: 'KWD',
            amount: '6.250',
            cashRetained: '6.250',
            cashTendered: '6.250',
            change: '0.000',
            status: 'received',
            offlineReceiptNo: 'OFF-' + ctx.device.receiptPrefix + '-00000001',
            checkoutId: randomUUID(),
            startedAt: Date.now(),
            method: 'POST',
            endpoint: '/api/sales',
          },
        }),
        frozen: await freezeBatch(mixed, ctx.signingKey),
      }

      const startConfig = () =>
        runAs(managerSession, () =>
          putKitchenStationsRoute(
            request('branches/' + ctx.branch.branchId + '/kitchen-stations', 'PUT', {
              expectedRevision: 1,
              assignments: [
                {
                  op: 'set',
                  kind: 'item',
                  id: ctx.items.grill.itemId.toLowerCase(),
                  stationId: ctx.stations.drinks.toLowerCase(),
                },
              ],
            }),
            { params: Promise.resolve({ id: ctx.branch.branchId }) },
          ),
        )
      const startSettle = () => ctx.postPreparedSale(saleCmd)

      const caughtSqlStates: string[] = []
      const guardSqlState = (promise: Promise<Response>) =>
        promise.catch(error => {
          const code = sqlCodeOf(error)
          if (code) caughtSqlStates.push(code)
          throw error
        })

      const [first, second] =
        orderMode === 'config_first'
          ? await runWithContendedLock(
              ROUTING_EXCLUSIVE_LOCK,
              () => guardSqlState(startConfig()),
              () => guardSqlState(startSettle()),
            )
          : await runWithContendedLock(
              ROUTING_SHARED_LOCK,
              () => guardSqlState(startSettle()),
              () => guardSqlState(startConfig()),
            )

      expect(caughtSqlStates.filter(code => code === '40P01' || code === '55P03')).toEqual([])
      expect(first.status).toBe(200)
      expect(second.status).toBe(200)

      const branchRes = await mockPool.query<{ kitchen_station_revision: number }>(
        `select kitchen_station_revision::int as kitchen_station_revision
           from branches where tenant_id = $1 and id = $2`,
        [tenantId, ctx.branch.branchId],
      )
      expect(branchRes.rows).toEqual([{ kitchen_station_revision: 2 }])

      const batchRes = await mockPool.query<{
        routing_version: number
        offline_delivery_required: boolean
      }>(
        `select routing_version::int as routing_version, offline_delivery_required
           from kitchen_orders
          where tenant_id = $1 and id = $2`,
        [tenantId, base.batchId],
      )
      expect(batchRes.rows).toEqual([
        { routing_version: 1, offline_delivery_required: true },
      ])

      const portionsRes = await mockPool.query<{
        station_id: string
        routing_revision: number
        handoff_state: string
        dispatched_at: Date | null
        delivery_required: boolean
      }>(
        `select station_id, routing_revision::int as routing_revision,
                handoff_state, dispatched_at, delivery_required
           from kitchen_station_portions
          where tenant_id = $1 and kitchen_order_id = $2`,
        [tenantId, base.batchId],
      )
      expect(portionsRes.rows).toHaveLength(3)
      // Regardless of lock order, historical signed rev-1 routing is preserved without torn metadata.
      expect(portionsRes.rows.every(row => row.routing_revision === 1)).toBe(true)
      const byStation = new Map(portionsRes.rows.map(row => [row.station_id, row]))
      expect(byStation.get(ctx.stations.grill)?.handoff_state).toBe('handed')
      expect(byStation.get(ctx.stations.drinks)?.dispatched_at).not.toBeNull()
      expect(byStation.get(ctx.stations.general)?.delivery_required).toBe(true)
    },
  )
})
