/** @jest-environment node */

/**
 * SALON-VOID-USAGE-COMMISSION-ORDER (018 Slice 2T, round 4): the void of a salon
 * invoice and the creation of another salon invoice of the same company meet on
 * the row of `tenant_usage` (slot 12 of docs/pospay/LOCK_ORDER.md, taken by
 * `lock_tenant_usage_for_gl` and by the storage and count triggers of every
 * tracked insert) and on the row of `salon_commission_periods` of the same
 * performer, month and currency.
 *
 *   POST /api/sales      inserts the invoice (the count trigger updates the row
 *                        of `tenant_usage`), posts the voucher of the ledger and
 *                        ONLY THEN posts the earnings (`postSalonCommission`:
 *                        the period row FOR NO KEY UPDATE). Its order is
 *                        tenant_usage -> salon_commission_periods.
 *
 *   PUT /api/sales/[id]  (void) used to post the reversals of the earnings
 *                        (`postSalonReversals`: the same period row FOR NO KEY
 *                        UPDATE) BEFORE the reversal of the ledger took
 *                        `lock_tenant_usage_for_gl`. Its order was
 *                        salon_commission_periods -> tenant_usage: the opposite
 *                        one, so the two requests could deadlock (40P01).
 *
 * The fix takes `lockTenantUsageForGL` BEFORE `postSalonReversals`, so both
 * requests take the two rows in ONE order. This suite is a real race on
 * PostgreSQL (constitution III, rule K2): PGlite hands the same session to every
 * checkout, so two transactions could never interleave there. It reuses the
 * harness of src/app/api/__tests__/lock-stock-gl-order.pg.test.ts. Without
 * SERVICE_APPOINTMENTS_TEST_DATABASE_URL the suite is skipped.
 *
 * Both races run on two backends with two sessions of their own (two
 * AsyncLocalStorage stores: the connection and the session), in two branches of
 * one salon company, with one shared stylist, one month and one currency. The
 * invoices are service only: no stock row, no customer (no store credit and no
 * loyalty).
 *
 *   Test 1  the create holds `tenant_usage` first (it is stopped right AFTER its
 *           INSERT INTO "sales"), the void of the OTHER invoice races in. The
 *           void must WAIT inside `lock_tenant_usage_for_gl` (the row the create
 *           holds) and must not hold the period row yet. Before the fix it
 *           already held the period row and waited for the usage row, and the
 *           create then asked for the period row: 40P01.
 *
 *   Test 2  the void is stopped right AFTER its first lock (the usage row after
 *           the fix, the period row before it), the create races in. The create
 *           must wait for the usage row the void holds. Before the fix the void
 *           stopped on the period row, the create took the usage row, waited for
 *           the period row, and the void then asked for the usage row: 40P01.
 *
 * No sleep is a synchronisation point: the pause gates and `pg_stat_activity`
 * with `pg_blocking_pids` decide every step. The polling pause is only the
 * interval between two observations.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient } from 'pg'
import type { CompanySession } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { POST as createSale } from '@/app/api/sales/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { __setOperationClockSourceForTests } from '@/lib/commissions/posting-rules'
import {
  connectionString,
  setupDatabase,
  trackPostgresCompetitor,
} from '@/lib/appointments/booking/test-support/postgres'

/** The connection and the session of the request that is running (one pair per request). */
const pinnedClient = new AsyncLocalStorage<PoolClient>()
const pinnedSession = new AsyncLocalStorage<CompanySession>()
let mockSharedPool: Pool | undefined

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => {
    const session = pinnedSession.getStore()
    if (session === undefined) throw new Error('The request of the case has no pinned session')
    return session
  }),
  resolveUserIdRequired: jest.fn(async (session: { user: { id: string } }) => session.user.id),
}))
jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => ({
    connect: async () => {
      const client = pinnedClient.getStore()
      if (client === undefined) throw new Error('The request of the case has no pinned connection')
      return client
    },
  }),
  getSharedPool: () => {
    if (!mockSharedPool) throw new Error('The shared pool of the suite is not ready')
    return mockSharedPool
  },
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  broadcastAccountChange: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn(), logInfo: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn(async () => undefined) }))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => undefined),
  invalidateStorageCache: jest.fn(),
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
  auditWorkOrderInvoiceIntegrity: jest.fn(),
  auditSaleIntegrity: jest.fn(),
}))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))

const run = connectionString === undefined ? describe.skip : describe

/** The year the suite runs in: the operation clock, the shifts and the fiscal year hang on it. */
const CURRENT_YEAR = new Date().getUTCFullYear()
/** The instant of every operation of the suite: one fixed day, so the month of the pool never moves. */
const OPERATION_INSTANT = CURRENT_YEAR + '-06-15T10:00:00.000Z'
/** The first day of the month of the pool calendar of that instant (Asia/Kuwait is UTC+3, the same day). */
const TIER_MONTH = CURRENT_YEAR + '-06-01'
/** The start of the year: the shifts are open and the commission is active since then. */
const YEAR_START = CURRENT_YEAR + '-01-01T00:00:00.000Z'

/** The insert of the invoice itself, never `sale_items`, `sales_orders` or another table that starts with sales. */
const INSERT_SALE = /^\s*insert\s+into\s+"?(?:public\.)?"?sales"?\s*\(/i
/** The lock of the row of the usage of the company. */
const LOCK_USAGE = /lock_tenant_usage_for_gl/i
/** The lock of the period row of the performer (the select of the reversals and of the earnings). */
const LOCK_PERIOD = /from\s+"?salon_commission_periods"?[\s\S]*for\s+no\s+key\s+update/i
/** The insert of a leg of the ledger (the ORM writes it quoted, the exact writer does not). */
const INSERT_LEDGER = /insert\s+into\s+"?(?:public\.)?"?gl_entries"?/i
/** The statements the void stops on in Test 2: the first of its two locks. */
const FIRST_VOID_LOCK = /lock_tenant_usage_for_gl|from\s+"?salon_commission_periods"?[\s\S]*for\s+no\s+key\s+update/i

/** The SQLSTATE codes that name a lock-order failure. */
const LOCK_FAILURES = ['40P01', '55P03', '57014']

/** The chart of the company: the accounts the sale and the void post to. */
const LEDGER = [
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
] as const
type LedgerKey = (typeof LEDGER)[number]['key']

/**
 * The tables the suite fills, children first. The tables of the company that are
 * not named here are found in the catalogue and erased after them; a table that
 * is refused by a foreign key is retried after the others.
 */
const ERASE_ORDER = [
  'activity_logs',
  'salon_commission_entries',
  'salon_commission_periods',
  'salon_commission_activations',
  'sale_item_performers',
  'payments',
  'sale_items',
  'sales',
  'idempotency_keys',
  'gl_entries',
  'accounting_settings',
  'modes_of_payment',
  'chart_of_accounts',
  'fiscal_years',
  'commission_plan_versions',
  'commission_plans',
  'pos_opening_balances',
  'pos_opening_entries',
  'pos_profile_users',
  'pos_profiles',
  'items',
  'warehouses',
  'users',
  'branches',
  'activities',
  'document_counters',
]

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

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** The money of the database as an integer count of thousandths. */
function minor(text: string): number {
  const negative = text.startsWith('-')
  const [whole, fraction = ''] = (negative ? text.slice(1) : text).split('.')
  const value = Number(whole) * 1000 + Number(fraction.padEnd(3, '0').slice(0, 3))
  return negative ? -value : value
}

/** One request of the race, and the way it ended. */
type Settled = { ok: true; value: Response } | { ok: false; error: unknown }

/** The response of a request that was started and settled, or the name of what went wrong. */
function mustRespond(settled: Settled | undefined, label: string): Response {
  if (settled === undefined) throw new Error('The ' + label + ' was never started')
  if (!settled.ok) throw new Error('The ' + label + ' threw: ' + String(settled.error))
  return settled.value
}

/** A promise that rejects when `settled` finishes, and never leaves an unhandled rejection behind. */
function earlyExit(settled: Promise<unknown>, message: string): Promise<never> {
  const exit = new Promise<never>((_, reject) => {
    void settled.then(() => reject(new Error(message)))
  })
  exit.catch(() => undefined)
  return exit
}

/** A pause gate: the stopped request signals `reached` and waits for `open`. */
function newGate() {
  let open!: () => void
  let reach!: () => void
  const opened = new Promise<void>(resolve => { open = resolve })
  const reached = new Promise<void>(resolve => { reach = resolve })
  return {
    reached,
    open: () => open(),
    hold: async () => {
      reach()
      await opened
    },
  }
}

/** A request that was started: how it settled and whether it already did. */
interface Flight {
  settled: Promise<Settled>
  done: () => boolean
}

type Competitor = ReturnType<typeof trackPostgresCompetitor>

function launch(competitor: Competitor, response: Promise<Response>): Flight {
  let finished = false
  const settled = competitor.track(response).then<Settled, Settled>(
    value => { finished = true; return { ok: true, value } },
    error => { finished = true; return { ok: false, error } },
  )
  return { settled, done: () => finished }
}

/** The connection a route runs on: the statements it issued, the pause hook and the in-flight guard. */
interface Tracked {
  proxy: PoolClient
  statements: () => readonly string[]
  pausedOn: () => string | undefined
  inFlight: () => number
  clientErrors: () => readonly unknown[]
  detach: () => void
}

/** The pause of a connection: after the first statement that matches `pattern`, wait for `hold`. */
interface Pause {
  pattern: RegExp
  hold: () => Promise<void>
}

/**
 * The connection the pool mock hands to `withTenant`: it records every statement,
 * counts the queries in flight and, when a pause is given, stops the request right
 * AFTER the first statement that matches, so the transaction holds what the
 * statement locked. `release` is a no-op: the suite alone gives the connection
 * back, and never while a query is still in flight.
 */
function trackedClient(client: PoolClient, pause?: Pause): Tracked {
  const proxy = Object.create(client) as PoolClient
  proxy.release = () => {}
  const statements: string[] = []
  let held = false
  let pausedOn: string | undefined
  let inFlight = 0
  const clientErrors: unknown[] = []
  const onError = (error: Error) => { clientErrors.push(error) }
  client.on('error', onError)
  proxy.query = ((...args: unknown[]) => {
    const first = args[0]
    const text = typeof first === 'string' ? first : (first as { text?: string } | undefined)?.text
    if (typeof text === 'string') statements.push(text)
    inFlight += 1
    const pending = (Reflect.apply(client.query, client, args) as Promise<unknown>)
      .finally(() => { inFlight -= 1 })
    if (pause && !held && typeof text === 'string' && pause.pattern.test(text)) {
      held = true
      pausedOn = text
      return pending.then(async (value: unknown) => {
        await pause.hold()
        return value
      })
    }
    return pending
  }) as PoolClient['query']
  return {
    proxy,
    statements: () => statements,
    pausedOn: () => pausedOn,
    inFlight: () => inFlight,
    clientErrors: () => clientErrors,
    detach: () => { client.off('error', onError) },
  }
}

/** The index of the first statement that matches, or -1. */
function firstIndex(statements: readonly string[], pattern: RegExp): number {
  return statements.findIndex(statement => pattern.test(statement))
}

/** One branch of the company: the person who sells or voids there, and the register and shift they work in. */
interface Side {
  actorId: string
  branchId: string
  warehouseId: string
  profileId: string
  shiftId: string
}

/** The company of one case. */
interface Fixture {
  tenantId: string
  stylistId: string
  itemId: string
  creating: Side
  voiding: Side
}

type CountedTable = 'stock_movements' | 'customer_credit_transactions' | 'loyalty_transactions'

type GlRow = { account_type: string; reversal: boolean; rows: number; debit: string; credit: string }
type CommissionRow = {
  seq: number
  kind: string
  source_sale_id: string
  event_sale_id: string
  commission_amount: string
  base_delta: string
  session_delta: number
  source_tier_month: string
}

run('a salon void and a salon create share the usage row and the commission period row (PostgreSQL)', () => {
  let pool: Pool
  let fx!: Fixture
  let saleToVoid = ''
  let previousAppRole: string | undefined

  beforeAll(async () => {
    previousAppRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    pool = new Pool({ connectionString, max: 10, statement_timeout: 15000, connectionTimeoutMillis: 5000 })
    mockSharedPool = pool
    const admin = await pool.connect()
    try { await setupDatabase(admin) } finally { admin.release() }
  }, 120000)

  beforeEach(async () => {
    jest.mocked(logError).mockClear()
    __setOperationClockSourceForTests(async () => OPERATION_INSTANT)
    const tenantId = randomUUID()
    const side = (): Side => ({
      actorId: randomUUID(),
      branchId: randomUUID(),
      warehouseId: randomUUID(),
      profileId: randomUUID(),
      shiftId: randomUUID(),
    })
    fx = {
      tenantId,
      stylistId: randomUUID(),
      itemId: randomUUID(),
      creating: side(),
      voiding: side(),
    }
    await seedCompany(fx)
    saleToVoid = await seedSaleToVoid()
  }, 90000)

  afterEach(async () => {
    __setOperationClockSourceForTests(null)
    if (fx === undefined) return
    const admin = await pool.connect()
    try { await eraseCompany(admin, fx.tenantId) } finally { admin.release() }
  }, 60000)

  afterAll(async () => {
    try { await pool?.end() }
    finally {
      mockSharedPool = undefined
      if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
      else process.env.DATABASE_APP_ROLE = previousAppRole
      __resetAppRoleCheckForTests()
    }
  }, 30000)

  // ---------------------------------------------------------------------------
  // Fixture
  // ---------------------------------------------------------------------------

  /** The company: one salon, two branches, one shared stylist with a 10% plan, an open ledger and one open shift per branch. */
  async function seedCompany(input: Fixture): Promise<void> {
    const { tenantId } = input
    const slug = 'salon-void-order-' + tenantId.slice(0, 8)
    const activityId = randomUUID()
    const planId = randomUUID()
    const versionId = randomUUID()
    const fiscalYearId = randomUUID()
    const planBody = JSON.stringify({
      base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
      tiers: { enabled: false },
      package_sale: { enabled: false },
      commissionableLines: 'services',
    })
    const accounts = {} as Record<LedgerKey, string>
    for (const definition of LEDGER) accounts[definition.key] = randomUUID()
    const admin = await pool.connect()
    try {
      await admin.query('BEGIN')
      await admin.query(
        `insert into tenants (id, name, slug, email, business_type, currency, tax_rate, tax_inclusive, timezone)
         values ($1, 'Salon void order', $2, $3, 'salon', 'KWD', '0', false, 'Asia/Kuwait')`,
        [tenantId, slug, 'owner@' + slug + '.test'],
      )
      await admin.query('insert into tenant_usage (tenant_id) values ($1) on conflict do nothing', [tenantId])
      await admin.query(
        `insert into activities (id, tenant_id, name, business_type, is_default, is_active)
         values ($1, $2, 'Salon', 'salon', true, true)`,
        [activityId, tenantId],
      )
      await admin.query(
        `insert into branches (id, tenant_id, activity_id, name, code, is_default, is_active, timezone)
         values ($1, $3, $4, 'Create branch', 'BR-C', true, true, 'Asia/Kuwait'),
                ($2, $3, $4, 'Void branch', 'BR-V', false, true, 'Asia/Kuwait')`,
        [input.creating.branchId, input.voiding.branchId, tenantId, activityId],
      )
      await admin.query(
        `insert into warehouses (id, tenant_id, branch_id, name, code, is_default, is_active)
         values ($1, $3, $4, 'Warehouse create', 'WH-C', true, true),
                ($2, $3, $5, 'Warehouse void', 'WH-V', false, true)`,
        [input.creating.warehouseId, input.voiding.warehouseId, tenantId, input.creating.branchId, input.voiding.branchId],
      )
      await admin.query(
        `insert into users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)
         values ($1, $4, $5, 'fixture', 'Create actor', 'owner', 'company', true),
                ($2, $4, $6, 'fixture', 'Void actor', 'owner', 'company', true),
                ($3, $4, $7, 'fixture', 'Stylist', 'cashier', 'company', true)`,
        [
          input.creating.actorId, input.voiding.actorId, input.stylistId, tenantId,
          'create-' + slug + '@example.test', 'void-' + slug + '@example.test', 'stylist-' + slug + '@example.test',
        ],
      )
      // The service: no stock row, no batch, no serial number. Every sale is a walk-in sale.
      await admin.query(
        `insert into items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,
                            track_stock, track_batches, track_serial_numbers)
         values ($1, $2, 'Blowout', '10.000', '0', 'service', 30, false, false, false)`,
        [input.itemId, tenantId],
      )
      await admin.query('insert into commission_plans (id, tenant_id, name, plan) values ($1, $2, $3, $4::jsonb)',
        [planId, tenantId, 'Salon plan', planBody])
      await admin.query(
        `insert into commission_plan_versions (id, tenant_id, plan_id, user_id, version, effective_from, plan)
         values ($1, $2, $3, $4, 1, '2020-01-01', $5::jsonb)`,
        [versionId, tenantId, planId, input.stylistId, planBody],
      )
      await admin.query(
        `insert into salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)
         values ($1, 1, $2::timestamptz, 'salon-4-5/1', 'Asia/Kuwait')`,
        [tenantId, YEAR_START],
      )
      // The ledger: one open fiscal year around the pinned day, the chart and the settings that post every sale.
      await admin.query(
        `insert into fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
         values ($1, $2, $3, $4::date, $5::date, false)`,
        [fiscalYearId, tenantId, (CURRENT_YEAR - 1) + '-' + (CURRENT_YEAR + 1), (CURRENT_YEAR - 1) + '-01-01', (CURRENT_YEAR + 1) + '-12-31'],
      )
      for (const definition of LEDGER) {
        await admin.query(
          `insert into chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type, currency)
           values ($1, $2, $3, $4, $5, $6, 'KWD')`,
          [accounts[definition.key], tenantId, definition.name, definition.number, definition.rootType, definition.accountType],
        )
      }
      await admin.query(
        `insert into accounting_settings (
           tenant_id, default_receivable_account_id, default_payable_account_id, default_income_account_id,
           default_expense_account_id, default_cash_account_id, default_bank_account_id, default_tax_account_id,
           default_cogs_account_id, default_stock_account_id, default_advance_received_account_id,
           current_fiscal_year_id, auto_post_sales
         ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true)`,
        [
          tenantId, accounts.receivable, accounts.payable, accounts.income, accounts.expense, accounts.cash,
          accounts.card, accounts.tax, accounts.cogs, accounts.stock, accounts.advance, fiscalYearId,
        ],
      )
      await admin.query(
        `insert into modes_of_payment (tenant_id, name, type, method_key, default_account_id, is_enabled, sort_order)
         values ($1, 'Cash', 'cash', 'cash', $2, true, 1), ($1, 'Card', 'bank', 'card', $3, true, 2)`,
        [tenantId, accounts.cash, accounts.card],
      )
      // One register, one assignment, one open shift and a cash drawer per branch.
      for (const [label, side] of [['C', input.creating], ['V', input.voiding]] as const) {
        await admin.query(
          `insert into pos_profiles (id, tenant_id, name, branch_id, warehouse_id, status,
                                     allow_rate_change, allow_discount_change, max_discount_percent)
           values ($1, $2, $3, $4, $5, 'active', true, true, '100')`,
          [side.profileId, tenantId, 'Register ' + label, side.branchId, side.warehouseId],
        )
        await admin.query(
          'insert into pos_profile_users (tenant_id, pos_profile_id, user_id, is_default) values ($1, $2, $3, true)',
          [tenantId, side.profileId, side.actorId],
        )
        await admin.query(
          `insert into pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id,
                                            branch_id, status, opening_time)
           values ($1, $2, $3, $4, $5, $6, $7, 'open', $8::timestamp)`,
          [side.shiftId, tenantId, 'OPEN-' + label + '-' + side.shiftId.slice(0, 8), side.profileId, side.actorId,
            side.warehouseId, side.branchId, YEAR_START],
        )
        await admin.query(
          `insert into pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount)
           values ($1, $2, 'cash', '100.000')`,
          [tenantId, side.shiftId],
        )
      }
      await admin.query('COMMIT')
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      admin.release()
    }
  }

  /**
   * Erases the company of the case. The named tables go first, in the order of
   * their foreign keys; every other table that carries the company is found in
   * the catalogue and erased after them. A table a foreign key still refuses is
   * retried after the rest, and nothing else is swallowed: a failed delete
   * aborts the transaction, so it is thrown and never hidden. The row of the
   * usage goes last, because every delete of a tracked table touches it.
   */
  async function eraseCompany(admin: PoolClient, tenantId: string): Promise<void> {
    await admin.query('BEGIN')
    try {
      await admin.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids','*',true)", [tenantId])
      const { rows } = await admin.query<{ table_name: string }>(
        `select c.table_name
           from information_schema.columns c
           join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
          where c.table_schema = 'public' and c.column_name = 'tenant_id' and t.table_type = 'BASE TABLE'
          order by c.table_name`,
      )
      const known = new Set(rows.map(row => row.table_name))
      const missing = ERASE_ORDER.filter(table => !known.has(table))
      if (missing.length > 0) throw new Error('The cleanup names tables that do not carry a company: ' + missing.join(', '))
      const rest = rows.map(row => row.table_name)
        .filter(table => table !== 'tenants' && table !== 'tenant_usage' && !ERASE_ORDER.includes(table))
      let pending = [...ERASE_ORDER, ...rest]
      for (let round = 0; pending.length > 0; round += 1) {
        const refused: string[] = []
        for (const table of pending) {
          await admin.query('SAVEPOINT erase_table')
          try {
            await admin.query('delete from "' + table + '" where tenant_id = $1', [tenantId])
            await admin.query('RELEASE SAVEPOINT erase_table')
          } catch (error) {
            if (!sqlStatesOf(error).includes('23503')) throw error
            await admin.query('ROLLBACK TO SAVEPOINT erase_table')
            refused.push(table)
          }
        }
        if (refused.length === pending.length || round > 8) {
          throw new Error('The company could not be erased, a foreign key still holds: ' + refused.join(', '))
        }
        pending = refused
      }
      await admin.query('delete from tenant_usage where tenant_id = $1', [tenantId])
      await admin.query('delete from tenants where id = $1', [tenantId])
      await admin.query('COMMIT')
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined)
      throw error
    }
  }

  // ---------------------------------------------------------------------------
  // Requests
  // ---------------------------------------------------------------------------

  /** The session of the person of a branch. */
  function sessionOf(side: Side): CompanySession {
    return {
      user: {
        id: side.actorId,
        accountId: null,
        email: side.actorId + '@example.test',
        name: 'Salon owner',
        role: 'owner',
        tenantId: fx.tenantId,
        tenantSlug: 'salon-void-order',
        tenantName: 'Salon void order',
        businessType: 'salon',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: true,
        mode: 'company',
      },
    }
  }

  /** POST /api/sales: one service line of 10.000 in cash, walk-in, the stylist on the whole line. */
  function postSale(side: Side, client: PoolClient): Promise<Response> {
    const request = new NextRequest('https://example.test/api/sales', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({
        warehouseId: side.warehouseId,
        cartItems: [{
          itemId: fx.itemId,
          name: 'Blowout',
          quantity: 1,
          unitPrice: 10,
          discount: 0,
          performers: [{ userId: fx.stylistId, shareBps: 10000 }],
        }],
        paymentMethod: 'cash',
        subtotal: 10,
        discount: 0,
        tax: 0,
        total: 10,
        amountPaid: 10,
      }),
    })
    return pinnedSession.run(sessionOf(side), () => pinnedClient.run(client, () => createSale(request)))
  }

  /** PUT /api/sales/[id]: the void of an invoice. */
  function putVoid(side: Side, saleId: string, client: PoolClient): Promise<Response> {
    const request = new NextRequest('https://example.test/api/sales/' + saleId, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1' },
      body: JSON.stringify({ voidReason: 'The invoice was issued by mistake' }),
    })
    return pinnedSession.run(sessionOf(side), () =>
      pinnedClient.run(client, () => voidSale(request, { params: Promise.resolve({ id: saleId }) })))
  }

  /** A connection of the pool for one request that is not part of a race, given back in the right state. */
  async function onFreshConnection<T>(work: (tracked: Tracked) => Promise<T>): Promise<T> {
    const client = await pool.connect()
    const tracked = trackedClient(client)
    try {
      return await work(tracked)
    } finally {
      tracked.detach()
      if (tracked.inFlight() > 0) {
        client.release(true)
      } else {
        await client.query('ROLLBACK').catch(() => undefined)
        client.release()
      }
    }
  }

  /** The id of the invoice a response carries. */
  async function saleIdOf(response: Response): Promise<string> {
    const body = await response.json() as { id?: unknown }
    if (typeof body.id !== 'string') throw new Error('The response of the sale carries no id')
    return body.id
  }

  // ---------------------------------------------------------------------------
  // Reads
  // ---------------------------------------------------------------------------

  async function count(table: CountedTable): Promise<number> {
    const { rows: [row] } = await pool.query<{ n: number }>(
      'select count(*)::int as n from ' + table + ' where tenant_id = $1', [fx.tenantId])
    return row.n
  }

  async function commissionEntries(): Promise<CommissionRow[]> {
    const { rows } = await pool.query<CommissionRow>(
      `select seq::int as seq, kind::text as kind, source_sale_id::text as source_sale_id,
              event_sale_id::text as event_sale_id, commission_amount::text as commission_amount,
              base_delta::text as base_delta, session_delta::int as session_delta,
              source_tier_month::text as source_tier_month
         from salon_commission_entries where tenant_id = $1 order by seq`,
      [fx.tenantId])
    return rows
  }

  async function commissionPeriods() {
    const { rows } = await pool.query<{
      user_id: string; tier_month: string; qualifying_amount: string; sessions: number; last_seq: number
    }>(
      `select user_id::text as user_id, tier_month::text as tier_month, qualifying_amount::text as qualifying_amount,
              sessions::int as sessions, last_seq::int as last_seq
         from salon_commission_periods where tenant_id = $1 order by tier_month`,
      [fx.tenantId])
    return rows
  }

  /** The legs of the ledger by type of account: of one invoice (and its payments), or of the whole company. */
  async function glSummary(saleId: string | null): Promise<GlRow[]> {
    const { rows } = await pool.query<GlRow>(
      `select c.account_type::text as account_type,
              coalesce(g.remarks like 'Reversal:%', false) as reversal,
              count(*)::int as rows,
              coalesce(sum(g.debit), 0)::text as debit,
              coalesce(sum(g.credit), 0)::text as credit
         from gl_entries g
         join chart_of_accounts c on c.id = g.account_id and c.tenant_id = g.tenant_id
        where g.tenant_id = $1
          and ($2::uuid is null
               or g.voucher_id = $2::uuid
               or g.voucher_id in (select p.id from payments p where p.tenant_id = $1 and p.sale_id = $2::uuid))
        group by 1, 2`,
      [fx.tenantId, saleId])
    return rows
  }

  /** Debits minus credits of one type of account, in thousandths. */
  function netOf(rows: readonly GlRow[], accountType: string): number {
    return rows.filter(row => row.account_type === accountType)
      .reduce((total, row) => total + minor(row.debit) - minor(row.credit), 0)
  }

  function legsOf(rows: readonly GlRow[], reversal: boolean): number {
    return rows.filter(row => row.reversal === reversal).reduce((total, row) => total + row.rows, 0)
  }

  /** Every voucher of the company debits exactly what it credits. */
  async function unbalancedVouchers(): Promise<string[]> {
    const { rows } = await pool.query<{ voucher: string }>(
      `select voucher_type::text || ':' || voucher_id::text as voucher
         from gl_entries where tenant_id = $1
        group by voucher_type, voucher_id
       having coalesce(sum(debit), 0) <> coalesce(sum(credit), 0)`,
      [fx.tenantId])
    return rows.map(row => row.voucher)
  }

  // ---------------------------------------------------------------------------
  // The invoice that the race voids
  // ---------------------------------------------------------------------------

  /** `saleToVoid`: a real POST in the voiding branch, committed before the race, with its commission and ledger. */
  async function seedSaleToVoid(): Promise<string> {
    const response = await onFreshConnection(tracked => postSale(fx.voiding, tracked.proxy))
    expect({ status: response.status, body: response.status === 200 ? 'ok' : await response.clone().text() })
      .toEqual({ status: 200, body: 'ok' })
    const saleId = await saleIdOf(response)

    // The ledger: every voucher balances, the cash and the revenue of one invoice, no reversal yet.
    expect(await unbalancedVouchers()).toEqual([])
    const ledger = await glSummary(null)
    expect(legsOf(ledger, false)).toBeGreaterThanOrEqual(2)
    expect(legsOf(ledger, true)).toBe(0)
    expect(netOf(ledger, 'cash')).toBe(10000)
    expect(netOf(ledger, 'income_account')).toBe(-10000)
    expect(netOf(ledger, 'receivable')).toBe(0)

    const entries = await commissionEntries()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      seq: 1, kind: 'earn', source_sale_id: saleId, event_sale_id: saleId,
      commission_amount: '1.000', base_delta: '10.000', session_delta: 1, source_tier_month: TIER_MONTH,
    })
    expect(await commissionPeriods()).toEqual([
      { user_id: fx.stylistId, tier_month: TIER_MONTH, qualifying_amount: '10.000', sessions: 1, last_seq: 1 },
    ])
    expect(await count('stock_movements')).toBe(0)
    expect(await count('customer_credit_transactions')).toBe(0)
    expect(await count('loyalty_transactions')).toBe(0)
    return saleId
  }

  // ---------------------------------------------------------------------------
  // The end state both races must reach
  // ---------------------------------------------------------------------------

  /**
   * The state after the create (`createdSale`) and the void (`saleToVoid`) both
   * committed. The ledger of the performer is ONE sequence, so the order in
   * which the two requests took the period row is the order of its entries:
   * after the fix the request that holds the usage row first also takes the
   * period row first.
   */
  async function expectCommittedState(order: 'create-first' | 'void-first', createdSale: string): Promise<void> {
    const { rows: invoices } = await pool.query<{ id: string; status: string }>(
      'select id::text as id, status::text as status from sales where tenant_id = $1', [fx.tenantId])
    expect(invoices).toHaveLength(2)
    expect(invoices.find(row => row.id === saleToVoid)?.status).toBe('void')
    expect(invoices.find(row => row.id === createdSale)?.status).toBe('completed')

    expect(await count('stock_movements')).toBe(0)
    expect(await count('customer_credit_transactions')).toBe(0)
    expect(await count('loyalty_transactions')).toBe(0)

    const sequence = order === 'create-first'
      ? [{ kind: 'earn', sale: saleToVoid }, { kind: 'earn', sale: createdSale }, { kind: 'void', sale: saleToVoid }]
      : [{ kind: 'earn', sale: saleToVoid }, { kind: 'void', sale: saleToVoid }, { kind: 'earn', sale: createdSale }]
    const entries = await commissionEntries()
    expect(entries.map(entry => ({
      seq: entry.seq, kind: entry.kind, source: entry.source_sale_id, event: entry.event_sale_id,
      commission: entry.commission_amount, tierMonth: entry.source_tier_month,
    }))).toEqual(sequence.map((step, index) => ({
      seq: index + 1,
      kind: step.kind,
      source: step.sale,
      event: step.sale,
      commission: step.kind === 'void' ? '-1.000' : '1.000',
      tierMonth: TIER_MONTH,
    })))
    expect(entries.filter(entry => entry.kind === 'earn' && entry.source_sale_id === saleToVoid)).toHaveLength(1)
    expect(entries.filter(entry => entry.kind === 'void' && entry.source_sale_id === saleToVoid)).toHaveLength(1)
    expect(entries.filter(entry => entry.kind === 'earn' && entry.source_sale_id === createdSale)).toHaveLength(1)

    expect(await commissionPeriods()).toEqual([
      { user_id: fx.stylistId, tier_month: TIER_MONTH, qualifying_amount: '10.000', sessions: 1, last_seq: 3 },
    ])

    // The ledger: every voucher balances, the voided invoice nets to zero by exactly one reversal, the
    // created invoice stands alone, and the company holds the cash and the revenue of one invoice.
    expect(await unbalancedVouchers()).toEqual([])
    const voided = await glSummary(saleToVoid)
    expect(legsOf(voided, false)).toBeGreaterThanOrEqual(2)
    expect(legsOf(voided, true)).toBe(legsOf(voided, false))
    for (const accountType of ['cash', 'income_account', 'receivable']) expect(netOf(voided, accountType)).toBe(0)
    const created = await glSummary(createdSale)
    expect(legsOf(created, true)).toBe(0)
    expect(netOf(created, 'cash')).toBe(10000)
    expect(netOf(created, 'income_account')).toBe(-10000)
    expect(netOf(created, 'receivable')).toBe(0)
    const company = await glSummary(null)
    expect(netOf(company, 'cash')).toBe(10000)
    expect(netOf(company, 'income_account')).toBe(-10000)
    expect(netOf(company, 'receivable')).toBe(0)
  }

  /** The SQLSTATE codes of the case: the requests, the log of errors and the connections. */
  function statesOf(settled: ReadonlyArray<Settled | undefined>, connections: ReadonlyArray<Tracked | undefined>): string[] {
    return [
      ...settled.flatMap(result => (result && !result.ok ? sqlStatesOf(result.error) : [])),
      ...jest.mocked(logError).mock.calls.flatMap(call => sqlStatesOf(call[1])),
      ...connections.flatMap(tracked => (tracked ? tracked.clientErrors().flatMap(error => sqlStatesOf(error)) : [])),
    ]
  }

  // ---------------------------------------------------------------------------
  // The race
  // ---------------------------------------------------------------------------

  /** The backend of `waiter` is blocked by `blocker` on a lock; the statement it waits in. */
  async function blockedBy(
    observer: PoolClient, blocker: number, waiter: number, finished: () => boolean, label: string,
  ): Promise<string> {
    const deadline = performance.now() + 15_000
    while (performance.now() < deadline) {
      const { rows: [waiting] } = await observer.query<{ query: string; wait_event_type: string | null }>(
        `select query, wait_event_type from pg_stat_activity
          where pid = $2 and pg_blocking_pids(pid) @> array[$1::int]`,
        [blocker, waiter])
      if (waiting?.wait_event_type === 'Lock') return waiting.query
      if (finished()) throw new Error('The ' + label + ' finished without waiting for a lock of the other request')
      await sleep(25)
    }
    throw new Error('Expected the ' + label + ' to wait for a lock of the other request')
  }

  async function backendPid(client: PoolClient): Promise<number> {
    const { rows: [row] } = await client.query<{ pid: number }>('select pg_backend_pid()::int as pid')
    return row.pid
  }

  /**
   * The end of a case, in ONE order: the gates are opened, every backend that
   * still runs a request is cancelled, every request is awaited, and only then is
   * a connection rolled back. A connection that still has a query in flight is
   * destroyed instead of being handed back to the pool.
   */
  async function finish(input: {
    gates: ReadonlyArray<{ open: () => void }>
    competitors: ReadonlyArray<Competitor | undefined>
    flights: ReadonlyArray<Flight | undefined>
    connections: ReadonlyArray<{ client: PoolClient | undefined; tracked: Tracked | undefined }>
    observer: PoolClient | undefined
  }): Promise<void> {
    for (const gate of input.gates) gate.open()
    for (const competitor of input.competitors) {
      if (!competitor) continue
      await within(competitor.cancelAndWait(), 'cancellation of a backend', 15_000).catch(() => undefined)
    }
    await within(Promise.allSettled(input.flights.map(flight => flight?.settled)), 'the requests of the case', 15_000)
      .catch(() => undefined)
    for (const { client, tracked } of input.connections) {
      if (!client) continue
      tracked?.detach()
      if ((tracked?.inFlight() ?? 0) > 0) {
        client.release(true)
        continue
      }
      await client.query('ROLLBACK').catch(() => undefined)
      client.release()
    }
    input.observer?.release()
  }

  it('the create holds the usage row first and the void of another invoice races in: no 40P01, one order of locks', async () => {
    const gate = newGate()
    let observer: PoolClient | undefined
    let createClient: PoolClient | undefined
    let voidClient: PoolClient | undefined
    let createTracked: Tracked | undefined
    let voidTracked: Tracked | undefined
    let createCompetitor: Competitor | undefined
    let voidCompetitor: Competitor | undefined
    let createFlight: Flight | undefined
    let voidFlight: Flight | undefined
    try {
      observer = await pool.connect()
      createClient = await pool.connect()
      voidClient = await pool.connect()
      const createPid = await backendPid(createClient)
      const voidPid = await backendPid(voidClient)
      createCompetitor = trackPostgresCompetitor(observer, createPid)
      voidCompetitor = trackPostgresCompetitor(observer, voidPid)
      createTracked = trackedClient(createClient, { pattern: INSERT_SALE, hold: gate.hold })
      voidTracked = trackedClient(voidClient)

      // 1. The create inserts its invoice (its row of the usage is updated by the trigger) and is stopped there:
      //    it has not posted its ledger and has not asked for the period row yet.
      createFlight = launch(createCompetitor, postSale(fx.creating, createTracked.proxy))
      await within(
        Promise.race([gate.reached, earlyExit(createFlight.settled, 'The create finished before it inserted its invoice')]),
        'the create up to the insert of its invoice',
      )
      expect(createTracked.pausedOn() ?? '').toMatch(INSERT_SALE)

      // 2. The void of the other invoice races in and must wait for the row the create holds.
      voidFlight = launch(voidCompetitor, putVoid(fx.voiding, saleToVoid, voidTracked.proxy))
      const waitingSql = await blockedBy(observer, createPid, voidPid, voidFlight.done, 'void')

      // 3. The create is released; both requests finish. Nothing is asserted before this point
      //    that could leave the create stopped.
      gate.open()
      const [created, voided] = await within(
        Promise.all([createFlight.settled, voidFlight.settled]), 'the create and the void', 30_000)

      const failures = statesOf([created, voided], [createTracked, voidTracked])
        .filter(code => LOCK_FAILURES.includes(code))
      expect(failures).toEqual([])
      const createResponse = mustRespond(created, 'create')
      const voidResponse = mustRespond(voided, 'void')
      expect({ create: createResponse.status, void: voidResponse.status }).toEqual({ create: 200, void: 200 })

      // The void waited in the lock of the usage row, BEFORE it took the period row.
      expect(waitingSql).toMatch(LOCK_USAGE)
      expect(waitingSql).not.toMatch(/salon_commission_periods/i)
      const statements = voidTracked.statements()
      const lockUsage = firstIndex(statements, LOCK_USAGE)
      const lockPeriod = firstIndex(statements, LOCK_PERIOD)
      const insertLedger = firstIndex(statements, INSERT_LEDGER)
      expect({ lockUsage: lockUsage >= 0, lockPeriod: lockPeriod >= 0, insertLedger: insertLedger >= 0 })
        .toEqual({ lockUsage: true, lockPeriod: true, insertLedger: true })
      expect(lockUsage).toBeLessThan(lockPeriod)
      expect(lockPeriod).toBeLessThan(insertLedger)

      await expectCommittedState('create-first', await saleIdOf(createResponse))
    } finally {
      await finish({
        gates: [gate],
        competitors: [createCompetitor, voidCompetitor],
        flights: [createFlight, voidFlight],
        connections: [
          { client: createClient, tracked: createTracked },
          { client: voidClient, tracked: voidTracked },
        ],
        observer,
      })
    }
  }, 90000)

  it('the void takes the usage row before the period row and the create of another invoice races in: no 40P01, one order of locks', async () => {
    const gate = newGate()
    let observer: PoolClient | undefined
    let createClient: PoolClient | undefined
    let voidClient: PoolClient | undefined
    let createTracked: Tracked | undefined
    let voidTracked: Tracked | undefined
    let createCompetitor: Competitor | undefined
    let voidCompetitor: Competitor | undefined
    let createFlight: Flight | undefined
    let voidFlight: Flight | undefined
    try {
      observer = await pool.connect()
      createClient = await pool.connect()
      voidClient = await pool.connect()
      const createPid = await backendPid(createClient)
      const voidPid = await backendPid(voidClient)
      createCompetitor = trackPostgresCompetitor(observer, createPid)
      voidCompetitor = trackPostgresCompetitor(observer, voidPid)
      createTracked = trackedClient(createClient)
      voidTracked = trackedClient(voidClient, { pattern: FIRST_VOID_LOCK, hold: gate.hold })

      // 1. The void is stopped right after the first of its two locks: the usage row after the fix,
      //    the period row before it.
      voidFlight = launch(voidCompetitor, putVoid(fx.voiding, saleToVoid, voidTracked.proxy))
      await within(
        Promise.race([gate.reached, earlyExit(voidFlight.settled, 'The void finished before it took its first lock')]),
        'the void up to its first lock',
      )

      // 2. The create of the other invoice races in and waits for the row the void holds.
      createFlight = launch(createCompetitor, postSale(fx.creating, createTracked.proxy))
      const waitingSql = await blockedBy(observer, voidPid, createPid, createFlight.done, 'create')

      // 3. The void is released (also when an observation above fails: the finally opens the gate).
      gate.open()
      const [created, voided] = await within(
        Promise.all([createFlight.settled, voidFlight.settled]), 'the create and the void', 30_000)

      const failures = statesOf([created, voided], [createTracked, voidTracked])
        .filter(code => LOCK_FAILURES.includes(code))
      expect(failures).toEqual([])
      const createResponse = mustRespond(created, 'create')
      const voidResponse = mustRespond(voided, 'void')
      expect({ create: createResponse.status, void: voidResponse.status }).toEqual({ create: 200, void: 200 })

      // The void stopped on the lock of the usage row: it held the usage row BEFORE the period row.
      expect(voidTracked.pausedOn() ?? '').toMatch(LOCK_USAGE)
      expect(waitingSql).not.toMatch(/salon_commission_periods/i)
      const statements = voidTracked.statements()
      const lockUsage = firstIndex(statements, LOCK_USAGE)
      const lockPeriod = firstIndex(statements, LOCK_PERIOD)
      const insertLedger = firstIndex(statements, INSERT_LEDGER)
      expect({ lockUsage: lockUsage >= 0, lockPeriod: lockPeriod >= 0, insertLedger: insertLedger >= 0 })
        .toEqual({ lockUsage: true, lockPeriod: true, insertLedger: true })
      expect(lockUsage).toBeLessThan(lockPeriod)
      expect(lockPeriod).toBeLessThan(insertLedger)

      await expectCommittedState('void-first', await saleIdOf(createResponse))
    } finally {
      await finish({
        gates: [gate],
        competitors: [createCompetitor, voidCompetitor],
        flights: [createFlight, voidFlight],
        connections: [
          { client: createClient, tracked: createTracked },
          { client: voidClient, tracked: voidTracked },
        ],
        observer,
      })
    }
  }, 90000)
})
