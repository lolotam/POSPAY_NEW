/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Client, Pool } from 'pg'
import type { PoolClient } from 'pg'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency/server'

jest.mock('server-only', () => ({}), { virtual: true })

import { allocateSalonCommissionStatements } from '@/lib/payroll/statements'
import { paySalonStatement } from '@/lib/commissions/statements/pay'
import { approveSalonStatement } from '@/lib/commissions/statements/approve'
import { listPayableSalonStatements } from '@/lib/commissions/statements/read'
import { salonStatementReviewDigest } from '@/lib/commissions/statements/review'
import { statementTotalsOf } from '@/lib/commissions/statements/money'
import { postSalonCommission } from '@/lib/commissions/posting'

const HOST = '127.0.0.1'
const APP_ROLE = 'app_user'
const TENANT_ROLE = 'pospay_tenant'
const TIMEOUT_MS = 30000
const CONN_TIMEOUT_MS = 5000
const QUERY_TIMEOUT_MS = 15000
const OBSERVER_DEADLINE_MS = 5000
const PG_OPTIONS = '-c lock_timeout=10000 -c statement_timeout=15000'
const PAYOUT_LOCK_SQL = 'SELECT id FROM commission_payouts WHERE tenant_id = $1 AND id = $2 FOR UPDATE'

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown }
type LockConfig = {
  tag: string
  port: number
  sysid: string
  dataDir: string
  database: string
  adminUser: string
  writerUser: string
  adminPassword: string
  writerPassword: string
  writerAppName: string
}

type Deferred = {
  promise: Promise<void>
  resolve: () => void
}

type BaseFixture = {
  tenantId: string
  actorId: string
  userId: string
  profileId: string
  activityId: string
  branchId: string
  warehouseId: string
  customerId: string
  itemId: string
  planId: string
  slipId: string
  secondSlipId: string
}

const PLAN_BODY = JSON.stringify({
  base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
  tiers: { enabled: false },
  package_sale: { enabled: false },
  commissionableLines: 'services',
})

function deferred(): Deferred {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((res) => {
    resolve = () => res()
  })
  return { promise, resolve }
}

function track<T>(p: Promise<T>): Promise<Settled<T>> {
  return p.then(
    (value): Settled<T> => ({ ok: true, value }),
    (error: unknown): Settled<T> => ({ ok: false, error }),
  )
}

function requireEnv(name: string): string {
  const v = process.env[name]
  if (typeof v !== 'string' || v.length === 0) {
    throw new Error(`Missing required environment variable: ${name}`)
  }
  return v
}

function normalizeWinPath(input: string): string {
  return input
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .replace(/^([a-z]):\//, (_, d: string) => `${d.toUpperCase()}:/`)
}

function loadConfig(): LockConfig {
  const tag = requireEnv('PAYROLL_LOCKS_TAG')
  if (!/^[0-9a-f]{24}$/.test(tag)) {
    throw new Error('PAYROLL_LOCKS_TAG must be 24 lowercase hex chars')
  }
  const portRaw = requireEnv('PAYROLL_LOCKS_PORT')
  const port = Number(portRaw)
  if (!/^[0-9]{5}$/.test(portRaw) || !Number.isInteger(port) || port < 49152 || port > 65535) {
    throw new Error('PAYROLL_LOCKS_PORT must be a decimal port in 49152..65535')
  }
  const sysid = requireEnv('PAYROLL_LOCKS_SYSID')
  if (!/^[0-9]+$/.test(sysid)) {
    throw new Error('PAYROLL_LOCKS_SYSID must contain digits only')
  }
  const devRoot = existsSync('F:/Dev/Projects') ? 'F:/Dev' : 'E:/Dev'
  const expectedDataDir = normalizeWinPath(`${devRoot}/Temp/payroll-${tag}/data`)
  const dataDir = normalizeWinPath(requireEnv('PAYROLL_LOCKS_DIR'))
  if (dataDir !== expectedDataDir) {
    throw new Error(`PAYROLL_LOCKS_DIR must be ${devRoot}/Temp/payroll-<tag>/data`)
  }
  const adminPassword = requireEnv('PAYROLL_LOCKS_ADMIN_PASSWORD')
  const writerPassword = requireEnv('PAYROLL_LOCKS_WRITER_PASSWORD')
  if (requireEnv('DATABASE_APP_ROLE') !== APP_ROLE) {
    throw new Error(`DATABASE_APP_ROLE must equal ${APP_ROLE}`)
  }
  return {
    tag,
    port,
    sysid,
    dataDir,
    database: `payroll_${tag}`,
    adminUser: `admin_${tag}`,
    writerUser: `writer_${tag}`,
    adminPassword,
    writerPassword,
    writerAppName: `payroll_settlement_writer_${tag}`,
  }
}

const clientOpts = (cfg: LockConfig, user: string, password: string, application_name: string) => ({
  host: HOST,
  port: cfg.port,
  database: cfg.database,
  user,
  password,
  ssl: false as const,
  connectionTimeoutMillis: CONN_TIMEOUT_MS,
  query_timeout: QUERY_TIMEOUT_MS,
  application_name,
  options: PG_OPTIONS,
})

async function verifyCluster(client: Client, cfg: LockConfig): Promise<void> {
  const info = await client.query<{
    db: string
    usr: string
    addr: string
    port: number
    data_dir: string
    listen_addrs: string
    sysid: string
    ver_num: number
    iso: string
  }>(`SELECT current_database() AS db, current_user AS usr, host(inet_server_addr()) AS addr,
    inet_server_port() AS port, current_setting('data_directory') AS data_dir,
    current_setting('listen_addresses') AS listen_addrs, (pg_control_system()).system_identifier::text AS sysid,
    current_setting('server_version_num')::int AS ver_num, current_setting('default_transaction_isolation') AS iso`)
  const row = info.rows[0]
  if (
    !row ||
    row.db !== cfg.database ||
    row.usr !== cfg.adminUser ||
    row.addr !== HOST ||
    row.port !== cfg.port ||
    normalizeWinPath(row.data_dir) !== cfg.dataDir ||
    row.listen_addrs !== HOST ||
    row.sysid !== cfg.sysid ||
    row.ver_num < 180000 ||
    row.ver_num >= 190000 ||
    row.iso !== 'read committed'
  ) {
    throw new Error('Cluster preflight identity mismatch')
  }
  const roles = await client.query<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>(
    'SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = ANY($1::text[])',
    [[APP_ROLE, cfg.writerUser]],
  )
  if (roles.rows.length !== 2 || roles.rows.some((r) => r.rolsuper || r.rolbypassrls)) {
    throw new Error('Expected non-superuser, non-bypassrls app_user and writer roles')
  }
  const membership = await client.query<{ app_member: boolean; app_set: boolean; tenant_member: boolean }>(
    `SELECT pg_has_role($1::name, $2::name, 'MEMBER'::text) AS app_member,
      pg_has_role($1::name, $2::name, 'SET'::text) AS app_set,
      pg_has_role($1::name, $3::name, 'MEMBER'::text) AS tenant_member`,
    [cfg.writerUser, APP_ROLE, TENANT_ROLE],
  )
  const m = membership.rows[0]
  if (!m || m.app_member !== true || m.app_set !== true || m.tenant_member !== true) {
    throw new Error('Expected writer role to have MEMBER+SET on app_user and membership in pospay_tenant')
  }
}

async function openAdmin(cfg: LockConfig, suffix: string): Promise<Client> {
  const client = new Client(clientOpts(cfg, cfg.adminUser, cfg.adminPassword, `payroll_settlement_${suffix}_${cfg.tag}`))
  await client.connect()
  try {
    await verifyCluster(client, cfg)
    return client
  } catch (err) {
    await client.end()
    throw err
  }
}

async function withAdmin<R>(cfg: LockConfig, suffix: string, fn: (c: Client) => Promise<R>): Promise<R> {
  const client = await openAdmin(cfg, suffix)
  let ok = false
  try {
    const out = await fn(client)
    ok = true
    return out
  } finally {
    const res = await track(client.end())
    if (ok && !res.ok) throw res.error
  }
}

async function getPid(client: Client | PoolClient): Promise<number> {
  const pid = (await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) {
    throw new Error('Invalid backend PID')
  }
  return pid
}

async function waitBlockedBy(obs: Client, blockedPid: number, blockerPid: number, label: string): Promise<void> {
  const deadline = Date.now() + OBSERVER_DEADLINE_MS
  while (Date.now() < deadline) {
    const res = await obs.query<{ pids: number[] }>('SELECT pg_blocking_pids($1) AS pids', [blockedPid])
    if (res.rows[0]?.pids.includes(blockerPid)) return
  }
  throw new Error(`Timed out waiting for PID ${blockedPid} blocked by PID ${blockerPid} (${label})`)
}

async function awaitLockOrHolderExit(
  lockPromise: Promise<void>,
  holderPromise: Promise<unknown>,
  label: string,
): Promise<void> {
  const outcome = await Promise.race([
    lockPromise.then(() => ({ kind: 'locked' as const })),
    holderPromise.then(
      (value) => ({ kind: 'exited' as const, value, rejected: false as const }),
      (error: unknown) => ({ kind: 'exited' as const, error, rejected: true as const }),
    ),
  ])
  if (outcome.kind === 'locked') return
  if (outcome.rejected) throw outcome.error
  const maybeSettled = outcome.value
  if (
    typeof maybeSettled === 'object' &&
    maybeSettled !== null &&
    'ok' in maybeSettled &&
    (maybeSettled as { ok?: unknown }).ok === false &&
    'error' in maybeSettled
  ) {
    throw (maybeSettled as { error: unknown }).error
  }
  throw new Error(`Holder exited before reaching gate (${label})`)
}

async function withAppRoleTx<R>(
  pool: Pool,
  tenantId: string,
  fn: (tx: TenantDb, client: PoolClient, pid: number) => Promise<R>,
): Promise<R> {
  const client = await pool.connect()
  let open = false
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    open = true
    await client.query("SET LOCAL TIME ZONE 'UTC'")
    await client.query('SET LOCAL ROLE app_user')
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
    await client.query("SELECT set_config('app.branch_ids', '*', true)")
    const ctx = await client.query<{ usr: string; tid: string | null }>(
      "SELECT current_user AS usr, current_setting('app.tenant_id', true) AS tid",
    )
    const ctxRow = ctx.rows[0]
    expect(ctxRow?.usr).toBe(APP_ROLE)
    expect(ctxRow?.tid).toBe(tenantId)
    const pid = await getPid(client)
    const tx = drizzle(client, { schema }) as unknown as TenantDb
    const result = await fn(tx, client, pid)
    await client.query('COMMIT')
    open = false
    return result
  } catch (err) {
    if (open) {
      await track(client.query('ROLLBACK'))
      open = false
    }
    throw err
  } finally {
    client.release()
  }
}

async function expectAbort409(settled: Settled<unknown>, expectedCode: string): Promise<void> {
  if (settled.ok) {
    throw new Error(`Expected AbortWrite 409 ${expectedCode}, but call succeeded`)
  }
  expect(settled.error).toBeInstanceOf(AbortWrite)
  const abort = settled.error as AbortWrite
  expect(abort.response.status).toBe(409)
  const body = (await abort.response.json()) as { code?: unknown }
  expect(body.code).toBe(expectedCode)
}

async function seedBaseFixture(admin: Client): Promise<BaseFixture> {
  const tenantId = randomUUID()
  const actorId = randomUUID()
  const userId = randomUUID()
  const profileId = randomUUID()
  const activityId = randomUUID()
  const branchId = randomUUID()
  const warehouseId = randomUUID()
  const customerId = randomUUID()
  const itemId = randomUUID()
  const planId = randomUUID()
  const runId = randomUUID()
  const secondRunId = randomUUID()
  const slipId = randomUUID()
  const secondSlipId = randomUUID()

  await admin.query('BEGIN ISOLATION LEVEL READ COMMITTED')
  try {
    await admin.query(
      `INSERT INTO tenants (id, name, slug, email, business_type, currency, tax_rate, tax_inclusive, timezone, status)
       VALUES ($1, 'Settlement Salon', $2, $3, 'salon', 'KWD', '0', false, 'Asia/Kuwait', 'active')`,
      [tenantId, `settle-${tenantId}`, `settle-${tenantId}@example.test`],
    )
    await admin.query(
      `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, $2, 'Salon', 'salon', true, true)`,
      [activityId, tenantId],
    )
    await admin.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active, timezone)
       VALUES ($1, $2, $3, 'Main', 'MN', true, true, 'Asia/Kuwait')`,
      [branchId, tenantId, activityId],
    )
    await admin.query(
      `INSERT INTO warehouses (id, tenant_id, branch_id, name, code, is_default, is_active)
       VALUES ($1, $2, $3, 'Main WH', 'WH-MN', true, true)`,
      [warehouseId, tenantId, branchId],
    )
    await admin.query(
      `INSERT INTO customers (id, tenant_id, name) VALUES ($1, $2, 'Walk-In')`,
      [customerId, tenantId],
    )
    await admin.query(
      `INSERT INTO items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes, track_stock, track_batches, track_serial_numbers)
       VALUES ($1, $2, 'Haircut', '100.000', '0', 'service', 30, false, false, false)`,
      [itemId, tenantId],
    )
    await admin.query(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ($1, $3, $4, $5, 'Fixture Owner', 'owner', 'company', true),
              ($2, $3, $6, $5, 'Fixture Stylist', 'cashier', 'company', true)`,
      [actorId, userId, tenantId, `owner-${actorId}@example.test`, randomUUID(), `stylist-${userId}@example.test`],
    )
    await admin.query(
      `INSERT INTO employee_profiles (id, tenant_id, user_id, base_salary, salary_frequency, employment_status)
       VALUES ($1, $2, $3, '300.000', 'monthly', 'active')`,
      [profileId, tenantId, userId],
    )
    await admin.query(
      `INSERT INTO salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)
       VALUES ($1, 1, '2026-01-01T00:00:00.000Z', 'salon-4-5/1', 'Asia/Kuwait')`,
      [tenantId],
    )
    await admin.query(
      `INSERT INTO commission_plans (id, tenant_id, name, plan) VALUES ($1, $2, 'Salon Plan', $3)`,
      [planId, tenantId, PLAN_BODY],
    )
    await admin.query(
      `INSERT INTO commission_plan_versions (id, tenant_id, plan_id, user_id, version, effective_from, plan)
       VALUES ($1, $2, $3, $4, 1, '2020-01-01', $5)`,
      [randomUUID(), tenantId, planId, userId, PLAN_BODY],
    )
    await admin.query(
      `INSERT INTO accounting_settings (id, tenant_id, auto_post_sales, auto_post_purchases)
       VALUES ($1, $2, false, false)`,
      [randomUUID(), tenantId],
    )
    await admin.query(
      `INSERT INTO payroll_runs (id, tenant_id, run_no, payroll_year, payroll_month, status, review_version, created_by)
       VALUES ($1, $3, $4, 2026, 10, 'draft', 1, $6),
              ($2, $3, $5, 2026, 11, 'draft', 1, $6)`,
      [runId, secondRunId, tenantId, `PR-${runId.slice(0, 8)}`, `PR-${secondRunId.slice(0, 8)}`, actorId],
    )
    await admin.query(
      `INSERT INTO salary_slips (
         id, tenant_id, slip_no, employee_profile_id, user_id, employee_name,
         payroll_year, payroll_month, start_date, end_date, base_salary,
         status, payroll_run_id, created_by
       ) VALUES
         ($1, $3, $4, $6, $7, 'Fixture Stylist', 2026, 10, '2026-10-01', '2026-10-31', '300.000', 'draft', $8, $10),
         ($2, $3, $5, $6, $7, 'Fixture Stylist', 2026, 11, '2026-11-01', '2026-11-30', '300.000', 'draft', $9, $10)`,
      [
        slipId,
        secondSlipId,
        tenantId,
        `SAL-${slipId.slice(0, 8)}`,
        `SAL-${secondSlipId.slice(0, 8)}`,
        profileId,
        userId,
        runId,
        secondRunId,
        actorId,
      ],
    )
    await admin.query('COMMIT')
  } catch (err) {
    await admin.query('ROLLBACK')
    throw err
  }

  return {
    tenantId,
    actorId,
    userId,
    profileId,
    activityId,
    branchId,
    warehouseId,
    customerId,
    itemId,
    planId,
    slipId,
    secondSlipId,
  }
}

async function seedSalonStatement(
  admin: Client,
  fix: BaseFixture,
  edition: number,
  totalAmount: string,
  status: 'draft' | 'approved',
  window = ['2026-10-01', '2026-10-31'],
): Promise<{ id: string; payoutNo: string }> {
  const id = randomUUID()
  const payoutNo = `PAY-${id.slice(0, 8)}`
  await admin.query('BEGIN ISOLATION LEVEL READ COMMITTED')
  try {
    await admin.query(
      `INSERT INTO commission_payouts (
         id, tenant_id, payout_no, user_id, period_start, period_end,
         total_amount, commissions_count, status, origin, employee_name,
         currency, edition, created_by, created_at
       ) VALUES (
         $1, $2, $3, $4, $8::date, $9::date,
         $5::numeric(14,3), 1, 'draft', 'salon', 'Fixture Stylist',
         'KWD', $6, $7, CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
       )`,
      [id, fix.tenantId, payoutNo, fix.userId, totalAmount, edition, fix.actorId, ...window],
    )
    if (status === 'approved') {
      await admin.query(
        `UPDATE commission_payouts
            SET status = 'approved',
                approved_by = $3,
                approved_at = '2026-11-05T07:00:00.000Z'::timestamp,
                disposition = 'payable'
          WHERE tenant_id = $1 AND id = $2`,
        [fix.tenantId, id, fix.actorId],
      )
    }
    await admin.query('COMMIT')
  } catch (err) {
    await admin.query('ROLLBACK')
    throw err
  }
  return { id, payoutNo }
}

const describePg = process.env.PAYROLL_LOCKS_RUN === '1' ? describe : describe.skip

describePg('slice 3 payroll settlement concurrency (032 T018 / 033 T051)', () => {
  let cfg: LockConfig
  let admin: Client | undefined
  let writerPool: Pool | undefined
  let writerPoolError: unknown

  const ready = (): { cfg: LockConfig; admin: Client; pool: Pool } => {
    if (!admin || !writerPool) throw new Error('Suite not initialized')
    return { cfg, admin, pool: writerPool }
  }

  beforeAll(async () => {
    cfg = loadConfig()
    admin = await openAdmin(cfg, 'preflight')
    const pool = new Pool({
      ...clientOpts(cfg, cfg.writerUser, cfg.writerPassword, cfg.writerAppName),
      max: 4,
      idleTimeoutMillis: 0,
    })
    pool.on('error', (err: Error) => {
      if (writerPoolError === undefined) writerPoolError = err
    })
    writerPool = pool
  }, TIMEOUT_MS)

  afterAll(async () => {
    const p = writerPool
    writerPool = undefined
    const poolEnd = p ? await track(p.end()) : undefined
    const c = admin
    admin = undefined
    const adminEnd = c ? await track(c.end()) : undefined
    if (poolEnd && !poolEnd.ok) throw poolEnd.error
    if (adminEnd && !adminEnd.ok) throw adminEnd.error
    if (writerPoolError !== undefined) throw writerPoolError
  }, TIMEOUT_MS)

  it('blocks allocateSalonCommissionStatements behind bank FOR UPDATE and rejects 409 PAYROLL_REVIEW_CHANGED after bank commits', async () => {
    const r = ready()
    const fix = await seedBaseFixture(r.admin)
    const stmt = await seedSalonStatement(r.admin, fix, 1, '20.000', 'approved')

    const bankLocked = deferred()
    const releaseBank = deferred()
    const bankPidHolder: { pid: number } = { pid: 0 }
    const allocPidHolder: { pid: number } = { pid: 0 }
    const allocConnected = deferred()

    const bankPromise = track(
      withAppRoleTx(r.pool, fix.tenantId, async (tx, client, pid) => {
        bankPidHolder.pid = pid
        await client.query(PAYOUT_LOCK_SQL, [fix.tenantId, stmt.id])
        bankLocked.resolve()
        await releaseBank.promise
        return paySalonStatement(tx, {
          tenantId: fix.tenantId,
          actorId: fix.actorId,
          statementId: stmt.id,
          paymentReference: 'BANK-FIRST-PG',
        })
      }),
    )

    let allocPromise: Promise<Settled<unknown>> | undefined
    try {
      await awaitLockOrHolderExit(bankLocked.promise, bankPromise, 'bank FOR UPDATE')
      allocPromise = track(
        withAppRoleTx(r.pool, fix.tenantId, async (tx, _client, pid) => {
          allocPidHolder.pid = pid
          allocConnected.resolve()
          return allocateSalonCommissionStatements(tx, {
            tenantId: fix.tenantId,
            actorId: fix.actorId,
            currency: 'KWD',
            slips: [
              {
                slipId: fix.slipId,
                userId: fix.userId,
                startDate: '2026-10-01',
                endDate: '2026-10-31',
                expectedEditions: [
                  {
                    payoutId: stmt.id,
                    approvedDue: '20.000',
                    payableDb: '20.000',
                    difference: '0.000',
                  },
                ],
              },
            ],
          })
        }),
      )

      const activeAllocPromise = allocPromise
      await withAdmin(r.cfg, 'observer', async (observer) => {
        await awaitLockOrHolderExit(allocConnected.promise, activeAllocPromise, 'allocate blocked on bank FOR UPDATE: waiter checkout')
        await waitBlockedBy(observer, allocPidHolder.pid, bankPidHolder.pid, 'allocate blocked on bank FOR UPDATE')
      })

      releaseBank.resolve()
      const bankResult = await bankPromise
      const allocResult = await allocPromise

      if (!bankResult.ok) throw bankResult.error
      expect(bankResult.value.kind).toBe('paid')
      await expectAbort409(allocResult, 'PAYROLL_REVIEW_CHANGED')
    } finally {
      releaseBank.resolve()
      await bankPromise
      if (allocPromise) await allocPromise
    }

    const allocCount = await r.admin.query<{ cnt: number }>(
      'SELECT COUNT(*)::int AS cnt FROM salon_payroll_allocations WHERE tenant_id = $1 AND payout_id = $2',
      [fix.tenantId, stmt.id],
    )
    expect(allocCount.rows[0]?.cnt).toBe(0)
  }, TIMEOUT_MS)

  it('blocks paySalonStatement behind payroll FOR UPDATE and returns allocated_to_payroll after payroll commits', async () => {
    const r = ready()
    const fix = await seedBaseFixture(r.admin)
    const stmt = await seedSalonStatement(r.admin, fix, 1, '20.000', 'approved')

    const allocLocked = deferred()
    const releaseAlloc = deferred()
    const allocPidHolder: { pid: number } = { pid: 0 }
    const bankPidHolder: { pid: number } = { pid: 0 }
    const bankConnected = deferred()

    const allocPromise = track(
      withAppRoleTx(r.pool, fix.tenantId, async (tx, _client, pid) => {
        allocPidHolder.pid = pid
        const result = await allocateSalonCommissionStatements(tx, {
          tenantId: fix.tenantId,
          actorId: fix.actorId,
          currency: 'KWD',
          slips: [
            {
              slipId: fix.slipId,
              userId: fix.userId,
              startDate: '2026-10-01',
              endDate: '2026-10-31',
              expectedEditions: [
                {
                  payoutId: stmt.id,
                  approvedDue: '20.000',
                  payableDb: '20.000',
                  difference: '0.000',
                },
              ],
            },
          ],
        })
        allocLocked.resolve()
        await releaseAlloc.promise
        return result
      }),
    )

    let bankPromise: Promise<Settled<Awaited<ReturnType<typeof paySalonStatement>>>> | undefined
    try {
      await awaitLockOrHolderExit(allocLocked.promise, allocPromise, 'payroll FOR UPDATE')
      bankPromise = track(
        withAppRoleTx(r.pool, fix.tenantId, async (tx, _client, pid) => {
          bankPidHolder.pid = pid
          bankConnected.resolve()
          return paySalonStatement(tx, {
            tenantId: fix.tenantId,
            actorId: fix.actorId,
            statementId: stmt.id,
            paymentReference: 'BANK-LATE-PG',
          })
        }),
      )

      const activeBankPromise = bankPromise
      await withAdmin(r.cfg, 'observer', async (observer) => {
        await awaitLockOrHolderExit(bankConnected.promise, activeBankPromise, 'bank blocked on payroll FOR UPDATE: waiter checkout')
        await waitBlockedBy(observer, bankPidHolder.pid, allocPidHolder.pid, 'bank blocked on payroll FOR UPDATE')
      })

      releaseAlloc.resolve()
      const allocResult = await allocPromise
      const bankResult = await bankPromise

      if (!allocResult.ok) throw allocResult.error
      expect(allocResult.value.allocatedCount).toBe(1)
      if (!bankResult.ok) throw bankResult.error
      expect(bankResult.value.kind).toBe('allocated_to_payroll')
    } finally {
      releaseAlloc.resolve()
      await allocPromise
      if (bankPromise) await bankPromise
    }

    const header = await r.admin.query<{ status: string; paid_at: string | null }>(
      'SELECT status::text AS status, paid_at FROM commission_payouts WHERE tenant_id = $1 AND id = $2',
      [fix.tenantId, stmt.id],
    )
    expect(header.rows[0]).toEqual({ status: 'approved', paid_at: null })

    const glCount = await r.admin.query<{ cnt: number }>(
      'SELECT COUNT(*)::int AS cnt FROM gl_entries WHERE tenant_id = $1 AND voucher_id = $2',
      [fix.tenantId, stmt.id],
    )
    expect(glCount.rows[0]?.cnt).toBe(0)
  }, TIMEOUT_MS)

  it('serializes competing payroll allocations across two slips so exactly one wins and the loser rejects 409 PAYROLL_REVIEW_CHANGED', async () => {
    const r = ready()
    const fix = await seedBaseFixture(r.admin)
    const stmt = await seedSalonStatement(r.admin, fix, 1, '20.000', 'approved')

    const firstLocked = deferred()
    const releaseFirst = deferred()
    const firstPidHolder: { pid: number } = { pid: 0 }
    const secondPidHolder: { pid: number } = { pid: 0 }
    const secondConnected = deferred()

    const expected = [
      {
        payoutId: stmt.id,
        approvedDue: '20.000',
        payableDb: '20.000',
        difference: '0.000',
      },
    ]

    const firstPromise = track(
      withAppRoleTx(r.pool, fix.tenantId, async (tx, _client, pid) => {
        firstPidHolder.pid = pid
        const result = await allocateSalonCommissionStatements(tx, {
          tenantId: fix.tenantId,
          actorId: fix.actorId,
          currency: 'KWD',
          slips: [
            {
              slipId: fix.slipId,
              userId: fix.userId,
              startDate: '2026-10-01',
              endDate: '2026-10-31',
              expectedEditions: expected,
            },
          ],
        })
        firstLocked.resolve()
        await releaseFirst.promise
        return result
      }),
    )

    let secondPromise: Promise<Settled<unknown>> | undefined
    try {
      await awaitLockOrHolderExit(firstLocked.promise, firstPromise, 'first allocate FOR UPDATE')
      secondPromise = track(
        withAppRoleTx(r.pool, fix.tenantId, async (tx, _client, pid) => {
          secondPidHolder.pid = pid
          secondConnected.resolve()
          return allocateSalonCommissionStatements(tx, {
            tenantId: fix.tenantId,
            actorId: fix.actorId,
            currency: 'KWD',
            slips: [
              {
                slipId: fix.secondSlipId,
                userId: fix.userId,
                startDate: '2026-10-01',
                endDate: '2026-10-31',
                expectedEditions: expected,
              },
            ],
          })
        }),
      )

      const activeSecondPromise = secondPromise
      await withAdmin(r.cfg, 'observer', async (observer) => {
        await awaitLockOrHolderExit(secondConnected.promise, activeSecondPromise, 'second allocate blocked on stream/payout lock: waiter checkout')
        await waitBlockedBy(observer, secondPidHolder.pid, firstPidHolder.pid, 'second allocate blocked on stream/payout lock')
      })

      releaseFirst.resolve()
      const firstResult = await firstPromise
      const secondResult = await secondPromise

      if (!firstResult.ok) throw firstResult.error
      expect(firstResult.value.allocatedCount).toBe(1)
      await expectAbort409(secondResult, 'PAYROLL_REVIEW_CHANGED')
    } finally {
      releaseFirst.resolve()
      await firstPromise
      if (secondPromise) await secondPromise
    }

    const liveRows = await r.admin.query<{ slip_id: string }>(
      `SELECT slip_id FROM salon_payroll_allocations
        WHERE tenant_id = $1 AND payout_id = $2 AND released_at IS NULL`,
      [fix.tenantId, stmt.id],
    )
    expect(liveRows.rows).toEqual([{ slip_id: fix.slipId }])
  }, TIMEOUT_MS)

  it('serializes approveSalonStatement (Edition 2) against allocateSalonCommissionStatements (Edition 1) on the stream lock without deadlock', async () => {
    const r = ready()
    const fix = await seedBaseFixture(r.admin)
    const ed1 = await seedSalonStatement(r.admin, fix, 1, '20.000', 'approved')

    // Post a real salon earn event in 2026-10 and create draft Edition 2 referencing it.
    const saleId = randomUUID()
    const lineId = randomUUID()
    const earnInstant = '2026-10-15T09:00:00.000Z'

    await withAppRoleTx(r.pool, fix.tenantId, async (tx, client) => {
      await client.query(
        `INSERT INTO sales (
           id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,
           tax_amount, total, paid_amount, status, is_return,
           salon_posting_epoch, salon_posting_writer, salon_commission_owner
         ) VALUES (
           $1, $2, $3, $4, '100.000', '0.000',
           '0.000', '100.000', '100.000', 'completed', false,
           1, 'pos', 'salon_v1'
         )`,
        [saleId, fix.tenantId, `INV-${saleId.slice(0, 8)}`, fix.branchId],
      )
      await client.query(
        `INSERT INTO sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)
         VALUES ($1, $2, $3, $4, 'Haircut', '1.000', '100.000', '100.000')`,
        [lineId, fix.tenantId, saleId, fix.itemId],
      )
      await client.query(
        `INSERT INTO sale_item_performers (tenant_id, sale_item_id, user_id, share_bps)
         VALUES ($1, $2, $3, 10000)`,
        [fix.tenantId, lineId, fix.userId],
      )
      await postSalonCommission(tx, {
        tenantId: fix.tenantId,
        saleId,
        currency: 'KWD',
        invoiceDiscount: '0.000',
        loyaltyRedeemed: '0.000',
        operationInstant: earnInstant,
        lines: [
          {
            lineId,
            ordinal: 0,
            gross: '100.000',
            quantity: '1.000',
            taxFacts: { kind: 'none' },
            clientTax: null,
          },
        ],
      })
      await client.query(
        `UPDATE sale_items
            SET salon_commission_expected_count = 1,
                salon_commission_expected_staff = $1::jsonb
          WHERE tenant_id = $2 AND id = $3`,
        [JSON.stringify([{ userId: fix.userId, shareBps: 10000 }]), fix.tenantId, lineId],
      )
    })

    const entryRes = await r.admin.query<{ id: string; amount: string; posting_zone: string }>(
      `SELECT id, commission_amount::text AS amount, posting_zone
         FROM salon_commission_entries
        WHERE tenant_id = $1 AND user_id = $2`,
      [fix.tenantId, fix.userId],
    )
    const entry = entryRes.rows[0]
    if (!entry) throw new Error('Expected posted salon_commission_entries row')

    const ed2 = await seedSalonStatement(r.admin, fix, 2, entry.amount, 'draft')
    await r.admin.query(
      `INSERT INTO salon_statement_lines (tenant_id, payout_id, event_id, carry_from_id, claimed)
       VALUES ($1, $2, $3, NULL, false)`,
      [fix.tenantId, ed2.id, entry.id],
    )

    const totals = statementTotalsOf([{ kind: 'earn', amount: entry.amount }], [])
    const digest = salonStatementReviewDigest({
      tenantId: fix.tenantId,
      statementId: ed2.id,
      employeeId: fix.userId,
      employeeName: 'Fixture Stylist',
      currency: 'KWD',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      edition: 2,
      events: [{ id: entry.id, amount: entry.amount, postingZone: entry.posting_zone }],
      carrySources: [],
      totals,
    })

    const allocHolding = deferred()
    const releaseAlloc = deferred()
    const allocPidHolder: { pid: number } = { pid: 0 }
    const approvePidHolder: { pid: number } = { pid: 0 }
    const approveConnected = deferred()

    const allocPromise = track(
      withAppRoleTx(r.pool, fix.tenantId, async (tx, _client, pid) => {
        allocPidHolder.pid = pid
        const result = await allocateSalonCommissionStatements(tx, {
          tenantId: fix.tenantId,
          actorId: fix.actorId,
          currency: 'KWD',
          slips: [
            {
              slipId: fix.slipId,
              userId: fix.userId,
              startDate: '2026-10-01',
              endDate: '2026-10-31',
              expectedEditions: [
                {
                  payoutId: ed1.id,
                  approvedDue: '20.000',
                  payableDb: '20.000',
                  difference: '0.000',
                },
              ],
            },
          ],
        })
        allocHolding.resolve()
        await releaseAlloc.promise
        return result
      }),
    )

    let approvePromise: Promise<Settled<Awaited<ReturnType<typeof approveSalonStatement>>>> | undefined
    try {
      await awaitLockOrHolderExit(allocHolding.promise, allocPromise, 'allocate stream advisory lock')
      approvePromise = track(
        withAppRoleTx(r.pool, fix.tenantId, async (tx, _client, pid) => {
          approvePidHolder.pid = pid
          approveConnected.resolve()
          return approveSalonStatement(tx, {
            tenantId: fix.tenantId,
            actorId: fix.actorId,
            statementId: ed2.id,
            reviewDigest: digest,
          })
        }),
      )

      const activeApprovePromise = approvePromise
      await withAdmin(r.cfg, 'observer', async (observer) => {
        await awaitLockOrHolderExit(approveConnected.promise, activeApprovePromise, 'approve blocked on stream advisory lock: waiter checkout')
        await waitBlockedBy(observer, approvePidHolder.pid, allocPidHolder.pid, 'approve blocked on stream advisory lock')
      })

      releaseAlloc.resolve()
      const allocResult = await allocPromise
      const approveResult = await approvePromise

      if (!allocResult.ok) throw allocResult.error
      expect(allocResult.value.allocatedCount).toBe(1)
      if (!approveResult.ok) throw approveResult.error
      expect(approveResult.value.kind).toBe('approved')
      if (approveResult.value.kind === 'approved') {
        expect(approveResult.value.body.disposition).toBe('payable')
      }
    } finally {
      releaseAlloc.resolve()
      await allocPromise
      if (approvePromise) await approvePromise
    }

    const queue = await withAppRoleTx(r.pool, fix.tenantId, (tx) =>
      listPayableSalonStatements(tx, fix.tenantId, {
        page: 1,
        pageSize: 100,
        month: '2026-10',
      }),
    )
    expect(queue.items.map((item) => item.id)).toEqual([ed2.id])
  }, TIMEOUT_MS)

  type Operation<T> = (tx: TenantDb, client: PoolClient) => Promise<T>

  function unwrap<T>(result: Settled<T>): T {
    if (!result.ok) throw result.error
    return result.value
  }

  async function raceSettlement<H, W>(
    holderTenant: string,
    holderOp: Operation<H>,
    waiterTenant: string,
    waiterOp: Operation<W>,
    label: string,
    options: { rollback?: boolean; independent?: boolean } = {},
  ) {
    const r = ready()
    const held = deferred()
    const release = deferred()
    const rolledBack = new Error('Fixture rollback after locks acquired')
    let holderPid = 0
    let waiterPid = 0
    let holderValue: H | undefined
    const holder = track(withAppRoleTx(r.pool, holderTenant, async (tx, client, pid) => {
      holderPid = pid
      const value = await holderOp(tx, client)
      holderValue = value
      held.resolve()
      await release.promise
      if (options.rollback) throw rolledBack
      return value
    }))
    let waiter: Promise<Settled<W>> | undefined
    try {
      await awaitLockOrHolderExit(held.promise, holder, label)
      const connected = deferred()
      waiter = track(withAppRoleTx(r.pool, waiterTenant, (tx, client, pid) => {
        waiterPid = pid
        connected.resolve()
        return waiterOp(tx, client)
      }))
      await awaitLockOrHolderExit(connected.promise, waiter, `${label}: waiter checkout`)
      if (options.independent) {
        // The waiter must finish before the holder gate opens, not just show an idle PID.
        unwrap(await waiter)
        const result = await r.admin.query<{ pids: number[] }>('SELECT pg_blocking_pids($1) AS pids', [waiterPid])
        expect(result.rows).toEqual([{ pids: [] }])
      } else {
        await waitBlockedBy(r.admin, waiterPid, holderPid, label)
      }
      release.resolve()
      const outcome = await holder
      if (options.rollback) expect(outcome).toEqual({ ok: false, error: rolledBack })
      else unwrap(outcome)
      return { holder: holderValue, waiter: await waiter }
    } finally {
      release.resolve()
      await Promise.all([holder, waiter])
    }
  }

  function allocate(fix: BaseFixture, payoutIds: string[], slipId = fix.slipId, window = ['2026-10-01', '2026-10-31']) {
    return (tx: TenantDb) => allocateSalonCommissionStatements(tx, {
      tenantId: fix.tenantId, actorId: fix.actorId, currency: 'KWD',
      slips: [{ slipId, userId: fix.userId, startDate: window[0], endDate: window[1],
        expectedEditions: payoutIds.map((payoutId) => ({ payoutId, approvedDue: '20.000', payableDb: '20.000', difference: '0.000' })),
      }],
    })
  }

  function pay(fix: BaseFixture, statementId: string, paymentReference = 'BANK-PG') {
    return (tx: TenantDb) => paySalonStatement(tx, { tenantId: fix.tenantId, actorId: fix.actorId, statementId, paymentReference })
  }

  async function allocations(fix: BaseFixture) {
    return (await ready().admin.query(`SELECT payout_id, slip_id, released_at IS NOT NULL AS released
      FROM salon_payroll_allocations WHERE tenant_id = $1 ORDER BY released, payout_id`, [fix.tenantId])).rows
  }

  async function assertBankVouchers(fix: BaseFixture, payoutId: string, rows: number) {
    const result = await ready().admin.query(`SELECT count(*)::int AS legs, count(DISTINCT voucher_id)::int AS vouchers
      FROM gl_entries WHERE tenant_id = $1 AND voucher_id = $2`, [fix.tenantId, payoutId])
    expect(result.rows).toEqual([{ legs: rows, vouchers: rows === 0 ? 0 : 1 }])
  }

  async function seedDraftEditionTwo(fix: BaseFixture) {
    const r = ready()
    const saleId = randomUUID()
    const lineId = randomUUID()
    await withAppRoleTx(r.pool, fix.tenantId, async (tx, client) => {
      await client.query(`INSERT INTO sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,
        tax_amount, total, paid_amount, status, is_return, salon_posting_epoch, salon_posting_writer, salon_commission_owner)
        VALUES ($1, $2, $3, $4, '100.000', '0.000', '0.000', '100.000', '100.000', 'completed', false, 1, 'pos', 'salon_v1')`,
      [saleId, fix.tenantId, `INV-${saleId.slice(0, 8)}`, fix.branchId])
      await client.query(`INSERT INTO sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)
        VALUES ($1, $2, $3, $4, 'Haircut', '1.000', '100.000', '100.000')`, [lineId, fix.tenantId, saleId, fix.itemId])
      await client.query(`INSERT INTO sale_item_performers (tenant_id, sale_item_id, user_id, share_bps)
        VALUES ($1, $2, $3, 10000)`, [fix.tenantId, lineId, fix.userId])
      await postSalonCommission(tx, {
        tenantId: fix.tenantId, saleId, currency: 'KWD', invoiceDiscount: '0.000', loyaltyRedeemed: '0.000',
        operationInstant: '2026-10-15T09:00:00.000Z',
        lines: [{ lineId, ordinal: 0, gross: '100.000', quantity: '1.000', taxFacts: { kind: 'none' }, clientTax: null }],
      })
      await client.query(`UPDATE sale_items SET salon_commission_expected_count = 1, salon_commission_expected_staff = $1::jsonb
        WHERE tenant_id = $2 AND id = $3`, [JSON.stringify([{ userId: fix.userId, shareBps: 10000 }]), fix.tenantId, lineId])
    })
    const { rows: [event] } = await r.admin.query<{ id: string; amount: string; posting_zone: string }>(
      'SELECT id, commission_amount::text AS amount, posting_zone FROM salon_commission_entries WHERE tenant_id = $1 AND user_id = $2',
      [fix.tenantId, fix.userId],
    )
    if (!event) throw new Error('Expected a commission earn event')
    const ed2 = await seedSalonStatement(r.admin, fix, 2, event.amount, 'draft')
    await r.admin.query(`INSERT INTO salon_statement_lines (tenant_id, payout_id, event_id, carry_from_id, claimed)
      VALUES ($1, $2, $3, NULL, false)`, [fix.tenantId, ed2.id, event.id])
    const reviewDigest = salonStatementReviewDigest({
      tenantId: fix.tenantId, statementId: ed2.id, employeeId: fix.userId, employeeName: 'Fixture Stylist',
      currency: 'KWD', periodStart: '2026-10-01', periodEnd: '2026-10-31', edition: 2,
      events: [{ id: event.id, amount: event.amount, postingZone: event.posting_zone }], carrySources: [],
      totals: statementTotalsOf([{ kind: 'earn', amount: event.amount }], []),
    })
    return {
      id: ed2.id, eventId: event.id,
      approve: (tx: TenantDb, actorId = fix.actorId) => approveSalonStatement(tx, { tenantId: fix.tenantId, actorId, statementId: ed2.id, reviewDigest }),
    }
  }

  async function enableBankPosting(fix: BaseFixture) {
    const { admin: db } = ready()
    const cost = randomUUID(), bank = randomUUID(), year = randomUUID()
    await db.query(`INSERT INTO chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type,
      is_group, currency, balance, is_active) VALUES
      ($1, $3, 'Commission cost', '5101', 'expense', 'expense_account', false, 'KWD', '0.000', true),
      ($2, $3, 'Bank', '1102', 'asset', 'bank', false, 'KWD', '0.000', true)`, [cost, bank, fix.tenantId])
    await db.query(`INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
      VALUES ($1, $2, 'Fixture year', '2020-01-01', '2035-12-31', false)`, [year, fix.tenantId])
    await db.query(`UPDATE accounting_settings SET auto_post_sales = true, current_fiscal_year_id = $2,
      default_cogs_account_id = $3, default_bank_account_id = $4 WHERE tenant_id = $1`, [fix.tenantId, year, cost, bank])
    await db.query(`INSERT INTO modes_of_payment (id, tenant_id, name, type, method_key, default_account_id, is_enabled)
      VALUES ($1, $2, 'Bank transfer', 'bank', 'bank_transfer', $3, true)`, [randomUUID(), fix.tenantId, bank])
  }

  it('allocates Ed1 after Ed2 approval releases the shared stream across payroll windows', async () => {
    const r = ready()
    const fix = await seedBaseFixture(r.admin)
    // The stream spans months; sharing a payout window would correctly make an Ed1-only review stale.
    const window = ['2026-11-01', '2026-11-30']
    const ed1 = await seedSalonStatement(r.admin, fix, 1, '20.000', 'approved', window)
    const ed2 = await seedDraftEditionTwo(fix)
    const result = await raceSettlement(fix.tenantId, (tx) => ed2.approve(tx), fix.tenantId,
      allocate(fix, [ed1.id], fix.secondSlipId, window), 'allocation waits on approval stream')
    expect(result.holder).toMatchObject({ kind: 'approved', body: { disposition: 'payable' } })
    expect(unwrap(result.waiter).allocatedCount).toBe(1)
    expect(await allocations(fix)).toEqual([{ payout_id: ed1.id, slip_id: fix.secondSlipId, released: false }])
    const queue = await withAppRoleTx(r.pool, fix.tenantId, (tx) =>
      listPayableSalonStatements(tx, fix.tenantId, { page: 1, pageSize: 100 }))
    expect(queue.items.map((item) => item.id)).toEqual([ed2.id])
  }, TIMEOUT_MS)

  it('allocates after an uncommitted bank payment rolls back', async () => {
    const fix = await seedBaseFixture(ready().admin)
    const stmt = await seedSalonStatement(ready().admin, fix, 1, '20.000', 'approved')
    const result = await raceSettlement(fix.tenantId, pay(fix, stmt.id), fix.tenantId,
      allocate(fix, [stmt.id]), 'allocation waits for bank rollback', { rollback: true })
    expect(result.holder?.kind).toBe('paid')
    expect(unwrap(result.waiter).allocatedCount).toBe(1)
    expect(await allocations(fix)).toEqual([{ payout_id: stmt.id, slip_id: fix.slipId, released: false }])
  }, TIMEOUT_MS)

  it('pays through bank after a competing payroll allocation rolls back', async () => {
    const fix = await seedBaseFixture(ready().admin)
    const stmt = await seedSalonStatement(ready().admin, fix, 1, '20.000', 'approved')
    const result = await raceSettlement(fix.tenantId, allocate(fix, [stmt.id]), fix.tenantId,
      pay(fix, stmt.id), 'bank waits for payroll rollback', { rollback: true })
    expect(result.holder?.allocatedCount).toBe(1)
    expect(unwrap(result.waiter).kind).toBe('paid')
    expect(await allocations(fix)).toEqual([])
  }, TIMEOUT_MS)

  it('rejects the entire two-edition allocation after bank settles Ed2', async () => {
    const { admin: db } = ready()
    const fix = await seedBaseFixture(db)
    const ed1 = await seedSalonStatement(db, fix, 1, '20.000', 'approved')
    const ed2 = await seedSalonStatement(db, fix, 2, '20.000', 'approved')
    const result = await raceSettlement(fix.tenantId, pay(fix, ed2.id), fix.tenantId,
      allocate(fix, [ed1.id, ed2.id]), 'two-edition allocation waits on Ed2')
    expect(result.holder?.kind).toBe('paid')
    await expectAbort409(result.waiter, 'PAYROLL_REVIEW_CHANGED')
    expect(await allocations(fix)).toEqual([])
    expect((await db.query('SELECT status FROM commission_payouts WHERE tenant_id = $1 ORDER BY edition', [fix.tenantId])).rows)
      .toEqual([{ status: 'approved' }, { status: 'paid' }])
  }, TIMEOUT_MS)

  it('denies bank payment of Ed2 after payroll allocates both editions', async () => {
    const { admin: db } = ready()
    const fix = await seedBaseFixture(db)
    const ed1 = await seedSalonStatement(db, fix, 1, '20.000', 'approved')
    const ed2 = await seedSalonStatement(db, fix, 2, '20.000', 'approved')
    await enableBankPosting(fix)
    const result = await raceSettlement(fix.tenantId, allocate(fix, [ed1.id, ed2.id]), fix.tenantId,
      pay(fix, ed2.id), 'bank waits on allocated Ed2')
    expect(result.holder?.allocatedCount).toBe(2)
    expect(unwrap(result.waiter).kind).toBe('allocated_to_payroll')
    expect(await allocations(fix)).toEqual([ed1.id, ed2.id].sort().map((payout_id) => ({ payout_id, slip_id: fix.slipId, released: false })))
    await assertBankVouchers(fix, ed2.id, 0)
  }, TIMEOUT_MS)

  it('posts one bank voucher when two payments contend on the same statement', async () => {
    const fix = await seedBaseFixture(ready().admin)
    const stmt = await seedSalonStatement(ready().admin, fix, 1, '20.000', 'approved')
    await enableBankPosting(fix)
    const result = await raceSettlement(fix.tenantId, pay(fix, stmt.id, 'FIRST'), fix.tenantId,
      pay(fix, stmt.id, 'SECOND'), 'second bank payment waits on statement')
    expect(result.holder).toMatchObject({ kind: 'paid', body: { autoPosted: true } })
    expect(unwrap(result.waiter)).toEqual({ kind: 'invalid_transition' })
    await assertBankVouchers(fix, stmt.id, 2)
  }, TIMEOUT_MS)

  it('claims the Ed2 earn event only once when two approvers compete', async () => {
    const { admin: db } = ready()
    const fix = await seedBaseFixture(db)
    await seedSalonStatement(db, fix, 1, '20.000', 'approved')
    const ed2 = await seedDraftEditionTwo(fix)
    const otherActor = randomUUID()
    await db.query(`INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)
      VALUES ($1, $2, $3, $4, 'Second Approver', 'owner', 'company', true)`, [otherActor, fix.tenantId, `${otherActor}@example.test`, randomUUID()])
    const result = await raceSettlement(fix.tenantId, (tx) => ed2.approve(tx), fix.tenantId, (tx) => {
      // Actor is not part of the review digest; reuse the reviewed evidence for both approvers.
      return ed2.approve(tx, otherActor)
    }, 'second approver waits on Ed2 stream')
    expect(result.holder?.kind).toBe('approved')
    expect(unwrap(result.waiter)).toEqual({ kind: 'invalid_transition' })
    expect((await db.query('SELECT payout_id, claimed FROM salon_statement_lines WHERE tenant_id = $1 AND event_id = $2', [fix.tenantId, ed2.eventId])).rows)
      .toEqual([{ payout_id: ed2.id, claimed: true }])
  }, TIMEOUT_MS)

  it('preserves the second slip as the only allocation when its transaction wins first', async () => {
    const fix = await seedBaseFixture(ready().admin)
    const stmt = await seedSalonStatement(ready().admin, fix, 1, '20.000', 'approved')
    const result = await raceSettlement(fix.tenantId, allocate(fix, [stmt.id], fix.secondSlipId), fix.tenantId,
      allocate(fix, [stmt.id]), 'first slip waits on second slip allocation')
    expect(result.holder?.allocatedCount).toBe(1)
    await expectAbort409(result.waiter, 'PAYROLL_REVIEW_CHANGED')
    expect(await allocations(fix)).toEqual([{ payout_id: stmt.id, slip_id: fix.secondSlipId, released: false }])
  }, TIMEOUT_MS)

  it('commits tenant A allocation independently while tenant B holds its payout row', async () => {
    const { admin: db } = ready()
    const a = await seedBaseFixture(db)
    const b = await seedBaseFixture(db)
    const edA = await seedSalonStatement(db, a, 1, '20.000', 'approved')
    const edB = await seedSalonStatement(db, b, 1, '20.000', 'approved')
    const visibleIds = async (client: PoolClient) => (await client.query('SELECT id FROM commission_payouts')).rows
    const result = await raceSettlement(b.tenantId, async (tx, client) => {
      expect(await visibleIds(client)).toEqual([{ id: edB.id }])
      return pay(b, edB.id)(tx)
    }, a.tenantId, async (tx, client) => {
      expect(await visibleIds(client)).toEqual([{ id: edA.id }])
      return allocate(a, [edA.id])(tx)
    }, 'independent tenant allocation', { independent: true })
    expect(result.holder?.kind).toBe('paid')
    expect(unwrap(result.waiter).allocatedCount).toBe(1)
    expect(await allocations(a)).toEqual([{ payout_id: edA.id, slip_id: a.slipId, released: false }])
    expect(await allocations(b)).toEqual([])
  }, TIMEOUT_MS)

  it('retains released history and blocks bank settlement on the new allocation', async () => {
    const { admin: db, pool } = ready()
    const fix = await seedBaseFixture(db)
    const stmt = await seedSalonStatement(db, fix, 1, '20.000', 'approved')
    await enableBankPosting(fix)
    await withAppRoleTx(pool, fix.tenantId, allocate(fix, [stmt.id]))
    await db.query(`UPDATE salon_payroll_allocations SET released_at = now(), released_by = $3
      WHERE tenant_id = $1 AND payout_id = $2`, [fix.tenantId, stmt.id, fix.actorId])
    const result = await raceSettlement(fix.tenantId, allocate(fix, [stmt.id], fix.secondSlipId), fix.tenantId,
      pay(fix, stmt.id), 'bank waits on re-allocation')
    expect(result.holder?.allocatedCount).toBe(1)
    expect(unwrap(result.waiter).kind).toBe('allocated_to_payroll')
    expect(await allocations(fix)).toEqual([
      { payout_id: stmt.id, slip_id: fix.secondSlipId, released: false },
      { payout_id: stmt.id, slip_id: fix.slipId, released: true },
    ])
    await assertBankVouchers(fix, stmt.id, 0)
  }, TIMEOUT_MS)
})
