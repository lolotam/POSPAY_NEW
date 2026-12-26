/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
import { Client, Pool } from 'pg'
import type { PoolClient } from 'pg'
import type { TenantDb } from '@/lib/db/tenant-context'

type WriterPoolFacade = { connect: () => Promise<PoolClient> }
let borrowVerifiedWriter: (() => Promise<PoolClient>) | undefined

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/db/pool', () => ({
  getTenantPool: (): WriterPoolFacade => {
    if (!borrowVerifiedWriter) {
      throw new Error('Verified writer borrower is not initialized')
    }
    return {
      connect: async (): Promise<PoolClient> => {
        if (!borrowVerifiedWriter) {
          throw new Error('Verified writer borrower is not initialized')
        }
        return borrowVerifiedWriter()
      },
    }
  },
}))
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async (session: { user: { id: string } }) => session.user.id),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { __setOperationClockSourceForTests } from '@/lib/commissions/posting-rules'
import * as periodProtection from '@/lib/attendance/period-protection'
import { POST as managerCorrectionRoute } from '@/app/api/attendance/manager-correction/route'
import * as recovery from '@/lib/payroll/recovery'
import * as salonPayrollAccounting from '@/lib/accounting/salon-payroll'
import {
  cancelSalonPayrollRun,
  processSalonPayrollRun,
} from '@/lib/payroll/process'
import { POST as createSlipRoute } from '@/app/api/salary-slips/route'
import { POST as cancelAdvanceRoute } from '@/app/api/employee-advances/[id]/cancel/route'
import { POST as reviewRoute } from '@/app/api/payroll-runs/[id]/review/route'
import { POST as submitSlipRoute } from '@/app/api/salary-slips/[id]/submit/route'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { paySalonStatement } from '@/lib/commissions/statements/pay'
import * as activityLog from '@/lib/utils/activity-log'

const HOST = '127.0.0.1'
const APP_ROLE = 'app_user'
const TENANT_ROLE = 'pospay_tenant'
const TIMEOUT_MS = 30000
const CONN_TIMEOUT_MS = 5000
const QUERY_TIMEOUT_MS = 15000
const OBSERVER_DEADLINE_MS = 5000
const PG_OPTIONS = '-c lock_timeout=10000 -c statement_timeout=15000'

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

type ProcessFixture = {
  tenantId: string
  actorId: string
  userId: string
  profileId: string
  activityId: string
  branchId: string
  fiscalYearId: string
  payoutId: string
  advanceId: string
  runId: string
  slipId: string
}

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
    writerAppName: `payroll_process_writer_${tag}`,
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
  const client = new Client(clientOpts(cfg, cfg.adminUser, cfg.adminPassword, `payroll_process_${suffix}_${cfg.tag}`))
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

async function assertAppUserTenant(tx: TenantDb, tenantId: string): Promise<void> {
  const ctx = await tx.execute<{ usr: string; tid: string | null }>(
    sql`SELECT current_user AS usr, current_setting('app.tenant_id', true) AS tid`,
  )
  const row = ctx.rows[0] as { usr?: string; tid?: string | null } | undefined
  expect(row?.usr).toBe(APP_ROLE)
  expect(row?.tid).toBe(tenantId)
}

async function awaitWaiterPid(
  pidPromise: Promise<number>,
  waiterPromise: Promise<unknown>,
  label: string,
): Promise<number> {
  const outcome = await Promise.race([
    pidPromise.then((pid) => ({ kind: 'pid' as const, pid })),
    waiterPromise.then(
      (value) => ({ kind: 'done' as const, value, rejected: false as const }),
      (error: unknown) => ({ kind: 'done' as const, error, rejected: true as const }),
    ),
  ])
  if (outcome.kind === 'pid') return outcome.pid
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
  throw new Error(`Waiter completed before acquiring a database connection (${label})`)
}

function makePostReq(url: string, body: unknown, key?: string): NextRequest {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (key !== undefined) headers.set('Idempotency-Key', key)
  return new NextRequest(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

function ownerSessionOf(fix: ProcessFixture) {
  return {
    user: {
      id: fix.actorId,
      tenantId: fix.tenantId,
      role: 'owner',
      businessType: 'salon' as const,
      isOwner: true,
    },
  }
}

async function seedProcessFixture(
  admin: Client,
  period?: { payrollYear: number; payrollMonth: number },
): Promise<ProcessFixture> {
  const payrollYear = period?.payrollYear ?? 2026
  const payrollMonth = period?.payrollMonth ?? 10
  const monthText = String(payrollMonth).padStart(2, '0')
  const lastDay = new Date(Date.UTC(payrollYear, payrollMonth, 0)).getUTCDate()
  const startDate = `${payrollYear}-${monthText}-01`
  const endDate = `${payrollYear}-${monthText}-${String(lastDay).padStart(2, '0')}`
  const tenantId = randomUUID()
  const actorId = randomUUID()
  const userId = randomUUID()
  const profileId = randomUUID()
  const activityId = randomUUID()
  const branchId = randomUUID()
  const fiscalYearId = randomUUID()
  const salaryExpenseId = randomUUID()
  const salaryPayableId = randomUUID()
  const employerContributionExpenseId = randomUUID()
  const statutoryPayableId = randomUUID()
  const employeeAdvanceId = randomUUID()
  const payoutId = randomUUID()
  const advanceId = randomUUID()

  await admin.query('BEGIN ISOLATION LEVEL READ COMMITTED')
  try {
    await admin.query(
      `INSERT INTO tenants (id, name, slug, email, business_type, currency, tax_rate, tax_inclusive, timezone, status)
       VALUES ($1, 'Process Salon', $2, $3, 'salon', 'KWD', '0', false, 'Asia/Kuwait', 'active')`,
      [tenantId, `proc-${tenantId}`, `proc-${tenantId}@example.test`],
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
      `INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
       VALUES ($1, $2, 'FY-OPEN', '2020-01-01'::date, '2035-12-31'::date, false)`,
      [fiscalYearId, tenantId],
    )
    await admin.query(
      `INSERT INTO chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type, is_group, currency, is_active)
       VALUES
         ($1, $6, 'Salary Expense', 'EXP-1', 'expense', 'expense_account', false, 'KWD', true),
         ($2, $6, 'Salary Payable', 'LIA-1', 'liability', 'current_liability', false, 'KWD', true),
         ($3, $6, 'Employer Contrib Expense', 'EXP-2', 'expense', 'expense_account', false, 'KWD', true),
         ($4, $6, 'Statutory Payable', 'LIA-2', 'liability', 'current_liability', false, 'KWD', true),
         ($5, $6, 'Employee Advance', 'AST-1', 'asset', 'current_asset', false, 'KWD', true)`,
      [
        salaryExpenseId,
        salaryPayableId,
        employerContributionExpenseId,
        statutoryPayableId,
        employeeAdvanceId,
        tenantId,
      ],
    )
    await admin.query(
      `INSERT INTO accounting_settings (
         id, tenant_id, auto_post_sales, auto_post_purchases,
         current_fiscal_year_id,
         default_salary_expense_account_id,
         default_salary_payable_account_id,
         default_employer_contribution_account_id,
         default_statutory_payable_account_id,
         default_employee_advance_account_id
       ) VALUES ($1, $2, true, false, $3, $4, $5, $6, $7, $8)`,
      [
        randomUUID(),
        tenantId,
        fiscalYearId,
        salaryExpenseId,
        salaryPayableId,
        employerContributionExpenseId,
        statutoryPayableId,
        employeeAdvanceId,
      ],
    )
    await admin.query(
      `INSERT INTO commission_payouts (
         id, tenant_id, payout_no, user_id, period_start, period_end,
         total_amount, commissions_count, status, origin, employee_name,
         currency, edition, created_by, created_at
       ) VALUES (
         $1, $2, $3, $4, $6::date, $7::date,
         '20.000'::numeric(14,3), 1, 'draft', 'salon', 'Fixture Stylist',
         'KWD', 1, $5, CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
       )`,
      [payoutId, tenantId, `PAY-${payoutId.slice(0, 8)}`, userId, actorId, startDate, endDate],
    )
    await admin.query(
      `UPDATE commission_payouts
          SET status = 'approved',
              approved_by = $3,
              approved_at = CURRENT_TIMESTAMP AT TIME ZONE 'UTC',
              disposition = 'payable'
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, payoutId, actorId],
    )
    await admin.query(
      `INSERT INTO employee_advances (
         id, tenant_id, advance_no, employee_profile_id, user_id, employee_name,
         requested_amount, approved_amount, disbursed_amount, recovered_amount, balance_amount,
         recovery_method, recovery_amount_per_installment, status
       ) VALUES (
         $1, $2, $3, $4, $5, 'Fixture Stylist',
         '40.000', '40.000', '40.000', '0.000', '40.000',
         'salary_deduction', '15.000', 'disbursed'
       )`,
      [advanceId, tenantId, `ADV-${advanceId.slice(0, 8)}`, profileId, userId],
    )
    await admin.query('COMMIT')
  } catch (err) {
    await admin.query('ROLLBACK')
    throw err
  }

  const partialFix: ProcessFixture = {
    tenantId,
    actorId,
    userId,
    profileId,
    activityId,
    branchId,
    fiscalYearId,
    payoutId,
    advanceId,
    runId: '',
    slipId: '',
  }
  const session = ownerSessionOf(partialFix) as Awaited<ReturnType<typeof authWithCompany>>
  jest.mocked(authWithCompany).mockResolvedValue(session)
  jest.mocked(resolveUserIdRequired).mockResolvedValue(actorId)

  const createRes = await createSlipRoute(
    makePostReq(
      'https://example.test/api/salary-slips',
      { employeeProfileId: profileId, payrollYear, payrollMonth },
      randomUUID(),
    ),
  )
  if (createRes.status !== 201) {
    throw new Error(`Expected 201 from createSlipRoute, got ${createRes.status}: ${await createRes.text()}`)
  }
  const created = (await createRes.json()) as { id: string; payrollRunId: string }
  return { ...partialFix, runId: created.payrollRunId, slipId: created.id }
}

const describePg = process.env.PAYROLL_LOCKS_RUN === '1' ? describe : describe.skip

describePg('slice 4A salon payroll process concurrency (032 T025 / 033 T055)', () => {
  let cfg: LockConfig
  let admin: Client | undefined
  let writerPool: Pool | undefined
  let writerPoolError: unknown
  let connectListeners: Array<(pid: number) => void> = []

  const ready = (): { cfg: LockConfig; admin: Client; pool: Pool } => {
    if (!admin || !writerPool) throw new Error('Suite not initialized')
    return { cfg, admin, pool: writerPool }
  }

  const nextConnectedPid = (): Promise<number> =>
    new Promise<number>((resolve) => {
      connectListeners.push(resolve)
    })

  beforeAll(async () => {
    cfg = loadConfig()
    admin = await openAdmin(cfg, 'preflight')
    const pool = new Pool({
      ...clientOpts(cfg, cfg.writerUser, cfg.writerPassword, cfg.writerAppName),
      max: 6,
      idleTimeoutMillis: 0,
    })
    pool.on('error', (err: Error) => {
      if (writerPoolError === undefined) writerPoolError = err
    })
    writerPool = pool
    borrowVerifiedWriter = async (): Promise<PoolClient> => {
      const client = await pool.connect()
      const listener = connectListeners.shift()
      if (listener) {
        try {
          const pid = await getPid(client)
          listener(pid)
        } catch (err) {
          client.release()
          throw err
        }
      }
      return client
    }
  }, TIMEOUT_MS)

  afterAll(async () => {
    __setOperationClockSourceForTests(null)
    borrowVerifiedWriter = undefined
    connectListeners = []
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

  afterEach(() => {
    __setOperationClockSourceForTests(null)
    connectListeners = []
  })

  it('serializes competing process calls so winner completes and loser gets 409 PAYROLL_RUN_NOT_DRAFT with zero duplicates', async () => {
    const r = ready()
    const fix = await seedProcessFixture(r.admin)
    const session = ownerSessionOf(fix)
    const origLockPayrollPeriods = periodProtection.lockPayrollPeriods
    const lockSpy = jest
      .spyOn(periodProtection, 'lockPayrollPeriods')
      .mockImplementation(async (tx, tenantId) => {
        await assertAppUserTenant(tx, fix.tenantId)
        return origLockPayrollPeriods(tx, tenantId)
      })

    const holderAtGate = deferred()
    const releaseHolder = deferred()
    let gatedOnce = false
    __setOperationClockSourceForTests(async (tx) => {
      await assertAppUserTenant(tx, fix.tenantId)
      if (!gatedOnce) {
        gatedOnce = true
        holderAtGate.resolve()
        await releaseHolder.promise
      }
      const res = await tx.execute<{ instant: string }>(sql`SELECT clock_timestamp()::text AS instant`)
      return (res.rows[0] as { instant: string }).instant
    })

    const holderPidPromise = nextConnectedPid()
    const holderPromise = track(
      processSalonPayrollRun(
        session,
        makePostReq(`https://example.test/api/payroll-runs/${fix.runId}/process`, { reviewVersion: 1 }, randomUUID()),
        fix.runId,
        { reviewVersion: 1 },
      ),
    )

    let waiterPromise: Promise<Settled<Awaited<ReturnType<typeof processSalonPayrollRun>>>> | undefined
    try {
      await awaitLockOrHolderExit(holderAtGate.promise, holderPromise, 'first process holding locks')
      const holderPid = await awaitWaiterPid(holderPidPromise, holderPromise, 'first process pid')

      const waiterPidPromise = nextConnectedPid()
      waiterPromise = track(
        processSalonPayrollRun(
          session,
          makePostReq(`https://example.test/api/payroll-runs/${fix.runId}/process`, { reviewVersion: 1 }, randomUUID()),
          fix.runId,
          { reviewVersion: 1 },
        ),
      )
      const waiterPid = await awaitWaiterPid(waiterPidPromise, waiterPromise, 'second process pid')

      await withAdmin(r.cfg, 'observer', async (observer) => {
        await waitBlockedBy(observer, waiterPid, holderPid, 'second process blocked by first process')
      })

      releaseHolder.resolve()
      const holderResult = await holderPromise
      const waiterResult = await waiterPromise

      if (!holderResult.ok) throw holderResult.error
      expect(holderResult.value.response.status).toBe(200)
      if (!waiterResult.ok) throw waiterResult.error
      expect(waiterResult.value.response.status).toBe(409)
      const waiterBody = (await waiterResult.value.response.json()) as { code?: unknown }
      expect(waiterBody.code).toBe('PAYROLL_RUN_NOT_DRAFT')
      expect(lockSpy).toHaveBeenCalledTimes(2)
    } finally {
      releaseHolder.resolve()
      await holderPromise
      if (waiterPromise) await waiterPromise
      lockSpy.mockRestore()
    }

    const allocs = await r.admin.query<{ cnt: number }>(
      'SELECT COUNT(*)::int AS cnt FROM salon_payroll_allocations WHERE tenant_id = $1 AND slip_id = $2',
      [fix.tenantId, fix.slipId],
    )
    const recs = await r.admin.query<{ cnt: number }>(
      'SELECT COUNT(*)::int AS cnt FROM advance_recovery_records WHERE tenant_id = $1 AND advance_id = $2',
      [fix.tenantId, fix.advanceId],
    )
    const gl = await r.admin.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM gl_entries WHERE tenant_id = $1 AND voucher_type = 'payroll_run' AND voucher_id = $2`,
      [fix.tenantId, fix.runId],
    )
    expect(allocs.rows[0]?.cnt).toBe(1)
    expect(recs.rows[0]?.cnt).toBe(1)
    expect(gl.rows[0]?.cnt).toBe(3)
  }, TIMEOUT_MS)

  it('serializes process-first vs cancel-waiter so cancel acts against the completed run and reverses GL/allocations/recoveries', async () => {
    const r = ready()
    const fix = await seedProcessFixture(r.admin)
    const session = ownerSessionOf(fix)
    const origLockPayrollPeriods = periodProtection.lockPayrollPeriods
    const lockSpy = jest
      .spyOn(periodProtection, 'lockPayrollPeriods')
      .mockImplementation(async (tx, tenantId) => {
        await assertAppUserTenant(tx, fix.tenantId)
        return origLockPayrollPeriods(tx, tenantId)
      })

    const holderAtGate = deferred()
    const releaseHolder = deferred()
    let gatedOnce = false
    __setOperationClockSourceForTests(async (tx) => {
      await assertAppUserTenant(tx, fix.tenantId)
      if (!gatedOnce) {
        gatedOnce = true
        holderAtGate.resolve()
        await releaseHolder.promise
      }
      const res = await tx.execute<{ instant: string }>(sql`SELECT clock_timestamp()::text AS instant`)
      return (res.rows[0] as { instant: string }).instant
    })

    const holderPidPromise = nextConnectedPid()
    const holderPromise = track(
      processSalonPayrollRun(
        session,
        makePostReq(`https://example.test/api/payroll-runs/${fix.runId}/process`, { reviewVersion: 1 }, randomUUID()),
        fix.runId,
        { reviewVersion: 1 },
      ),
    )

    let waiterPromise: Promise<Settled<Awaited<ReturnType<typeof cancelSalonPayrollRun>>>> | undefined
    try {
      await awaitLockOrHolderExit(holderAtGate.promise, holderPromise, 'process holding locks before cancel')
      const holderPid = await awaitWaiterPid(holderPidPromise, holderPromise, 'process holder pid')

      const waiterPidPromise = nextConnectedPid()
      waiterPromise = track(
        cancelSalonPayrollRun(
          session,
          makePostReq(
            `https://example.test/api/payroll-runs/${fix.runId}/cancel`,
            { reviewVersion: 1, cancellationReason: 'cancel after process' },
            randomUUID(),
          ),
          fix.runId,
          { reviewVersion: 1, cancellationReason: 'cancel after process' },
        ),
      )
      const waiterPid = await awaitWaiterPid(waiterPidPromise, waiterPromise, 'cancel waiter pid')

      await withAdmin(r.cfg, 'observer', async (observer) => {
        await waitBlockedBy(observer, waiterPid, holderPid, 'cancel blocked by process')
      })

      releaseHolder.resolve()
      const holderResult = await holderPromise
      const waiterResult = await waiterPromise

      if (!holderResult.ok) throw holderResult.error
      expect(holderResult.value.response.status).toBe(200)
      if (!waiterResult.ok) throw waiterResult.error
      expect(waiterResult.value.response.status).toBe(200)
      expect(lockSpy).toHaveBeenCalledTimes(2)
    } finally {
      releaseHolder.resolve()
      await holderPromise
      if (waiterPromise) await waiterPromise
      lockSpy.mockRestore()
    }

    const gl = await r.admin.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM gl_entries WHERE tenant_id = $1 AND voucher_type = 'payroll_run' AND voucher_id = $2`,
      [fix.tenantId, fix.runId],
    )
    const adv = await r.admin.query<{ status: string; balance_amount: string }>(
      'SELECT status::text, balance_amount::text FROM employee_advances WHERE tenant_id = $1 AND id = $2',
      [fix.tenantId, fix.advanceId],
    )
    const alloc = await r.admin.query<{ released_at: string | null }>(
      'SELECT released_at::text FROM salon_payroll_allocations WHERE tenant_id = $1 AND slip_id = $2',
      [fix.tenantId, fix.slipId],
    )
    expect(gl.rows[0]?.cnt).toBe(6)
    expect(adv.rows[0]).toEqual({ status: 'disbursed', balance_amount: '40.000' })
    expect(alloc.rows[0]?.released_at).not.toBeNull()
  }, TIMEOUT_MS)

  it('serializes cancel-first vs process-waiter so process rejects 409 PAYROLL_RUN_NOT_DRAFT with zero effects', async () => {
    const r = ready()
    const fix = await seedProcessFixture(r.admin)
    const session = ownerSessionOf(fix)
    const origLockPayrollPeriods = periodProtection.lockPayrollPeriods
    const lockSpy = jest
      .spyOn(periodProtection, 'lockPayrollPeriods')
      .mockImplementation(async (tx, tenantId) => {
        await assertAppUserTenant(tx, fix.tenantId)
        return origLockPayrollPeriods(tx, tenantId)
      })

    const holderAtGate = deferred()
    const releaseHolder = deferred()
    let gatedOnce = false
    __setOperationClockSourceForTests(async (tx) => {
      await assertAppUserTenant(tx, fix.tenantId)
      if (!gatedOnce) {
        gatedOnce = true
        holderAtGate.resolve()
        await releaseHolder.promise
      }
      const res = await tx.execute<{ instant: string }>(sql`SELECT clock_timestamp()::text AS instant`)
      return (res.rows[0] as { instant: string }).instant
    })

    const holderPidPromise = nextConnectedPid()
    const holderPromise = track(
      cancelSalonPayrollRun(
        session,
        makePostReq(
          `https://example.test/api/payroll-runs/${fix.runId}/cancel`,
          { reviewVersion: 1, cancellationReason: 'cancel first' },
          randomUUID(),
        ),
        fix.runId,
        { reviewVersion: 1, cancellationReason: 'cancel first' },
      ),
    )

    let waiterPromise: Promise<Settled<Awaited<ReturnType<typeof processSalonPayrollRun>>>> | undefined
    try {
      await awaitLockOrHolderExit(holderAtGate.promise, holderPromise, 'cancel holding locks before process')
      const holderPid = await awaitWaiterPid(holderPidPromise, holderPromise, 'cancel holder pid')

      const waiterPidPromise = nextConnectedPid()
      waiterPromise = track(
        processSalonPayrollRun(
          session,
          makePostReq(`https://example.test/api/payroll-runs/${fix.runId}/process`, { reviewVersion: 1 }, randomUUID()),
          fix.runId,
          { reviewVersion: 1 },
        ),
      )
      const waiterPid = await awaitWaiterPid(waiterPidPromise, waiterPromise, 'process waiter pid')

      await withAdmin(r.cfg, 'observer', async (observer) => {
        await waitBlockedBy(observer, waiterPid, holderPid, 'process blocked by cancel')
      })

      releaseHolder.resolve()
      const holderResult = await holderPromise
      const waiterResult = await waiterPromise

      if (!holderResult.ok) throw holderResult.error
      expect(holderResult.value.response.status).toBe(200)
      if (!waiterResult.ok) throw waiterResult.error
      expect(waiterResult.value.response.status).toBe(409)
      const waiterBody = (await waiterResult.value.response.json()) as { code?: unknown }
      expect(waiterBody.code).toBe('PAYROLL_RUN_NOT_DRAFT')
      expect(lockSpy).toHaveBeenCalledTimes(2)
    } finally {
      releaseHolder.resolve()
      await holderPromise
      if (waiterPromise) await waiterPromise
      lockSpy.mockRestore()
    }

    const allocs = await r.admin.query<{ cnt: number }>(
      'SELECT COUNT(*)::int AS cnt FROM salon_payroll_allocations WHERE tenant_id = $1 AND slip_id = $2',
      [fix.tenantId, fix.slipId],
    )
    const recs = await r.admin.query<{ cnt: number }>(
      'SELECT COUNT(*)::int AS cnt FROM advance_recovery_records WHERE tenant_id = $1 AND advance_id = $2',
      [fix.tenantId, fix.advanceId],
    )
    const gl = await r.admin.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM gl_entries WHERE tenant_id = $1 AND voucher_type = 'payroll_run' AND voucher_id = $2`,
      [fix.tenantId, fix.runId],
    )
    expect(allocs.rows[0]?.cnt).toBe(0)
    expect(recs.rows[0]?.cnt).toBe(0)
    expect(gl.rows[0]?.cnt).toBe(0)
  }, TIMEOUT_MS)

  it('serializes process vs advance cancellation in both orders on employee_advances FOR UPDATE', async () => {
    const r = ready()

    // Order A: real processSalonPayrollRun holds employee_advances FOR UPDATE -> real cancelAdvanceRoute blocks -> 409 ADVANCE_HAS_LIVE_RECOVERIES
    {
      const fix = await seedProcessFixture(r.admin)
      const session = ownerSessionOf(fix)
      jest.mocked(authWithCompany).mockResolvedValue(session as Awaited<ReturnType<typeof authWithCompany>>)
      jest.mocked(resolveUserIdRequired).mockResolvedValue(fix.actorId)

      const origPostSalonPayrollRun = salonPayrollAccounting.postSalonPayrollRun
      const origHasLiveAdvanceRecoveries = recovery.hasLiveAdvanceRecoveries
      const procLocked = deferred()
      const releaseProc = deferred()

      const postSpy = jest
        .spyOn(salonPayrollAccounting, 'postSalonPayrollRun')
        .mockImplementation(async (tx, input, deps) => {
          await assertAppUserTenant(tx, fix.tenantId)
          procLocked.resolve()
          await releaseProc.promise
          return origPostSalonPayrollRun(tx, input, deps)
        })
      const liveSpy = jest
        .spyOn(recovery, 'hasLiveAdvanceRecoveries')
        .mockImplementation(async (tx, tenantId, advanceId) => {
          await assertAppUserTenant(tx, fix.tenantId)
          return origHasLiveAdvanceRecoveries(tx, tenantId, advanceId)
        })

      const procPidPromise = nextConnectedPid()
      const procPromise = track(
        processSalonPayrollRun(
          session,
          makePostReq(`https://example.test/api/payroll-runs/${fix.runId}/process`, { reviewVersion: 1 }, randomUUID()),
          fix.runId,
          { reviewVersion: 1 },
        ),
      )

      let advCancelPromise: Promise<Settled<Response>> | undefined
      try {
        await awaitLockOrHolderExit(procLocked.promise, procPromise, 'real process holding employee_advances FOR UPDATE')
        const procPid = await awaitWaiterPid(procPidPromise, procPromise, 'process holder pid')

        const advPidPromise = nextConnectedPid()
        advCancelPromise = track(
          cancelAdvanceRoute(
            makePostReq(`https://example.test/api/employee-advances/${fix.advanceId}/cancel`, {
              cancellationReason: 'race cancel',
            }),
            { params: Promise.resolve({ id: fix.advanceId }) },
          ),
        )
        const advPid = await awaitWaiterPid(advPidPromise, advCancelPromise, 'advance cancel waiter pid')

        await withAdmin(r.cfg, 'observer', async (observer) => {
          await waitBlockedBy(observer, advPid, procPid, 'advance cancel blocked by process')
        })

        releaseProc.resolve()
        const procResult = await procPromise
        const advResult = await advCancelPromise
        if (!procResult.ok) throw procResult.error
        expect(procResult.value.response.status).toBe(200)
        if (!advResult.ok) throw advResult.error
        expect(advResult.value.status).toBe(409)
        const advBody = (await advResult.value.json()) as { code?: unknown }
        expect(advBody.code).toBe('ADVANCE_HAS_LIVE_RECOVERIES')
        expect(postSpy).toHaveBeenCalledTimes(1)
        expect(liveSpy).toHaveBeenCalledTimes(1)
      } finally {
        releaseProc.resolve()
        await procPromise
        if (advCancelPromise) await advCancelPromise
        postSpy.mockRestore()
        liveSpy.mockRestore()
      }

      const adv = await r.admin.query<{ status: string; balance_amount: string }>(
        'SELECT status::text, balance_amount::text FROM employee_advances WHERE tenant_id = $1 AND id = $2',
        [fix.tenantId, fix.advanceId],
      )
      expect(adv.rows[0]).toEqual({ status: 'partially_recovered', balance_amount: '25.000' })
    }

    // Order B: real cancelAdvanceRoute holds employee_advances FOR UPDATE -> real processSalonPayrollRun blocks -> 409 PAYROLL_REVIEW_CHANGED
    {
      const fix = await seedProcessFixture(r.admin)
      const session = ownerSessionOf(fix)
      jest.mocked(authWithCompany).mockResolvedValue(session as Awaited<ReturnType<typeof authWithCompany>>)
      jest.mocked(resolveUserIdRequired).mockResolvedValue(fix.actorId)

      const origHasLiveAdvanceRecoveries = recovery.hasLiveAdvanceRecoveries
      const origLockPayrollPeriods = periodProtection.lockPayrollPeriods
      const advLocked = deferred()
      const releaseAdv = deferred()

      const liveSpy = jest
        .spyOn(recovery, 'hasLiveAdvanceRecoveries')
        .mockImplementation(async (tx, tenantId, advanceId) => {
          await assertAppUserTenant(tx, fix.tenantId)
          advLocked.resolve()
          await releaseAdv.promise
          return origHasLiveAdvanceRecoveries(tx, tenantId, advanceId)
        })
      const lockSpy = jest
        .spyOn(periodProtection, 'lockPayrollPeriods')
        .mockImplementation(async (tx, tenantId) => {
          await assertAppUserTenant(tx, fix.tenantId)
          return origLockPayrollPeriods(tx, tenantId)
        })

      const advPidPromise = nextConnectedPid()
      const advCancelPromise = track(
        cancelAdvanceRoute(
          makePostReq(`https://example.test/api/employee-advances/${fix.advanceId}/cancel`, {
            cancellationReason: 'race cancel',
          }),
          { params: Promise.resolve({ id: fix.advanceId }) },
        ),
      )

      let procPromise: Promise<Settled<Awaited<ReturnType<typeof processSalonPayrollRun>>>> | undefined
      try {
        await awaitLockOrHolderExit(advLocked.promise, advCancelPromise, 'real advance cancel holding employee_advances FOR UPDATE')
        const advPid = await awaitWaiterPid(advPidPromise, advCancelPromise, 'advance cancel holder pid')

        const procPidPromise = nextConnectedPid()
        procPromise = track(
          processSalonPayrollRun(
            session,
            makePostReq(`https://example.test/api/payroll-runs/${fix.runId}/process`, { reviewVersion: 1 }, randomUUID()),
            fix.runId,
            { reviewVersion: 1 },
          ),
        )
        const procPid = await awaitWaiterPid(procPidPromise, procPromise, 'process waiter pid')

        await withAdmin(r.cfg, 'observer', async (observer) => {
          await waitBlockedBy(observer, procPid, advPid, 'process blocked by advance cancel')
        })

        releaseAdv.resolve()
        const advResult = await advCancelPromise
        const procResult = await procPromise
        if (!advResult.ok) throw advResult.error
        expect(advResult.value.status).toBe(200)
        if (!procResult.ok) throw procResult.error
        expect(procResult.value.response.status).toBe(409)
        const procBody = (await procResult.value.response.json()) as { code?: unknown }
        expect(procBody.code).toBe('PAYROLL_REVIEW_CHANGED')
        expect(liveSpy).toHaveBeenCalledTimes(1)
        expect(lockSpy).toHaveBeenCalledTimes(1)
      } finally {
        releaseAdv.resolve()
        await advCancelPromise
        if (procPromise) await procPromise
        liveSpy.mockRestore()
        lockSpy.mockRestore()
      }

      const recs = await r.admin.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM advance_recovery_records WHERE tenant_id = $1 AND advance_id = $2',
        [fix.tenantId, fix.advanceId],
      )
      const allocs = await r.admin.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM salon_payroll_allocations WHERE tenant_id = $1 AND slip_id = $2',
        [fix.tenantId, fix.slipId],
      )
      const gl = await r.admin.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM gl_entries WHERE tenant_id = $1 AND voucher_type = 'payroll_run' AND voucher_id = $2`,
        [fix.tenantId, fix.runId],
      )
      expect(recs.rows[0]?.cnt).toBe(0)
      expect(allocs.rows[0]?.cnt).toBe(0)
      expect(gl.rows[0]?.cnt).toBe(0)
    }
  }, TIMEOUT_MS)

  it('blocks attendance correction behind payroll period barrier and reports PERIOD_PROTECTED after slip submission', async () => {
    const r = ready()
    const nowKuwait = await r.admin.query<{ y: number; m: number }>(
      "SELECT EXTRACT(YEAR FROM (clock_timestamp() AT TIME ZONE 'Asia/Kuwait'))::int AS y, EXTRACT(MONTH FROM (clock_timestamp() AT TIME ZONE 'Asia/Kuwait'))::int AS m",
    )
    const kuwaitRow = nowKuwait.rows[0]
    if (!kuwaitRow) throw new Error('Failed to read Kuwait date')

    const fix = await seedProcessFixture(r.admin, { payrollYear: kuwaitRow.y, payrollMonth: kuwaitRow.m })
    const session = ownerSessionOf(fix)
    jest.mocked(authWithCompany).mockResolvedValue(session as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(fix.actorId)

    const origLockPayrollPeriods = periodProtection.lockPayrollPeriods
    const origLockAttendancePeriods = periodProtection.lockAttendancePeriods
    const origPostSalonPayrollRun = salonPayrollAccounting.postSalonPayrollRun

    const barrierHeld = deferred()
    const releaseBarrier = deferred()
    const attAtLock = deferred()
    const attPidHolder: { pid: number } = { pid: 0 }

    const lockSpy = jest
      .spyOn(periodProtection, 'lockPayrollPeriods')
      .mockImplementation(async (tx, tenantId) => {
        await assertAppUserTenant(tx, fix.tenantId)
        return origLockPayrollPeriods(tx, tenantId)
      })
    const attLockSpy = jest
      .spyOn(periodProtection, 'lockAttendancePeriods')
      .mockImplementation(async (tx, tenantId) => {
        await assertAppUserTenant(tx, fix.tenantId)
        const pidRes = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)
        attPidHolder.pid = Number(pidRes.rows[0]?.pid ?? 0)
        attAtLock.resolve()
        return origLockAttendancePeriods(tx, tenantId)
      })
    const postSpy = jest
      .spyOn(salonPayrollAccounting, 'postSalonPayrollRun')
      .mockImplementation(async (tx, input, deps) => {
        await assertAppUserTenant(tx, fix.tenantId)
        barrierHeld.resolve()
        await releaseBarrier.promise
        return origPostSalonPayrollRun(tx, input, deps)
      })

    const procPidPromise = nextConnectedPid()
    const procPromise = track(
      processSalonPayrollRun(
        session,
        makePostReq(`https://example.test/api/payroll-runs/${fix.runId}/process`, { reviewVersion: 1 }, randomUUID()),
        fix.runId,
        { reviewVersion: 1 },
      ),
    )

    let attPromise: Promise<Settled<Response>> | undefined
    try {
      await awaitLockOrHolderExit(barrierHeld.promise, procPromise, 'real process holding payroll period barrier')
      const procPid = await awaitWaiterPid(procPidPromise, procPromise, 'process holder pid')

      attPromise = track(
        managerCorrectionRoute(
          makePostReq(
            'https://example.test/api/attendance/manager-correction',
            {
              employeeUserId: fix.userId,
              branchId: fix.branchId,
              action: 'clock_in',
              reason: 'race manual correction',
            },
            randomUUID(),
          ),
        ),
      )
      await awaitLockOrHolderExit(attAtLock.promise, attPromise, 'attendance waiter reached barrier lock')
      expect(attPidHolder.pid).toBeGreaterThan(0)
      await withAdmin(r.cfg, 'observer', async (observer) => {
        await waitBlockedBy(observer, attPidHolder.pid, procPid, 'attendance blocked on payroll period barrier')
      })

      releaseBarrier.resolve()
      const procResult = await procPromise
      const attResult = await attPromise
      if (!procResult.ok) throw procResult.error
      expect(procResult.value.response.status).toBe(200)
      if (!attResult.ok) throw attResult.error
      expect(attResult.value.status).toBe(409)
      const attBody = (await attResult.value.json()) as { code?: unknown }
      expect(attBody.code).toBe('PERIOD_PROTECTED')
      expect(lockSpy).toHaveBeenCalledTimes(1)
      expect(attLockSpy).toHaveBeenCalledTimes(1)
      expect(postSpy).toHaveBeenCalledTimes(1)
    } finally {
      releaseBarrier.resolve()
      await procPromise
      if (attPromise) await attPromise
      lockSpy.mockRestore()
      attLockSpy.mockRestore()
      postSpy.mockRestore()
    }

    const attRows = await r.admin.query<{ cnt: number }>(
      'SELECT COUNT(*)::int AS cnt FROM attendance_records WHERE tenant_id = $1 AND user_id = $2',
      [fix.tenantId, fix.userId],
    )
    expect(attRows.rows[0]?.cnt).toBe(0)
  }, TIMEOUT_MS)

  type Gate = (tx: TenantDb) => Promise<void>
  type WaiterPidSource = (capture: Gate) => () => void

  function unwrap<T>(result: Settled<T>): T {
    if (!result.ok) throw result.error
    return result.value
  }

  async function backendPid(tx: TenantDb) {
    const { rows: [row] } = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)
    if (!row || row.pid <= 0) throw new Error('Expected a transaction backend PID')
    return row.pid
  }

  async function raceProcess<H, W>(
    fix: ProcessFixture,
    label: string,
    holderOp: (pause: Gate) => Promise<H>,
    waiterOp: () => Promise<W>,
    findWaiterPid?: WaiterPidSource,
  ) {
    const { admin: db } = ready()
    const held = deferred()
    const release = deferred()
    let holderPid = 0
    const holder = track(holderOp(async (tx) => {
      await assertAppUserTenant(tx, fix.tenantId)
      holderPid = await backendPid(tx)
      held.resolve()
      await release.promise
    }))
    let waiter: Promise<Settled<W>> | undefined
    let restoreWaiter: (() => void) | undefined
    try {
      await awaitLockOrHolderExit(held.promise, holder, label)
      const waiterPidPromise = findWaiterPid
        ? new Promise<number>((resolve) => {
          restoreWaiter = findWaiterPid(async (tx) => resolve(await backendPid(tx)))
        })
        : nextConnectedPid()
      waiter = track(waiterOp())
      const waiterPid = await awaitWaiterPid(waiterPidPromise, waiter, label)
      await waitBlockedBy(db, waiterPid, holderPid, label)
      release.resolve()
      return [unwrap(await holder), unwrap(await waiter)] as const
    } finally {
      release.resolve()
      await Promise.all([holder, waiter])
      restoreWaiter?.()
    }
  }

  function processRun(fix: ProcessFixture, key = randomUUID()) {
    const body = { reviewVersion: 1 }
    return processSalonPayrollRun(ownerSessionOf(fix), makePostReq(
      `https://example.test/api/payroll-runs/${fix.runId}/process`, body, key,
    ), fix.runId, body).then((result) => result.response)
  }

  function cancelRun(fix: ProcessFixture, key = randomUUID()) {
    const body = { reviewVersion: 1, cancellationReason: 'Fixture payroll cancellation' }
    return cancelSalonPayrollRun(ownerSessionOf(fix), makePostReq(
      `https://example.test/api/payroll-runs/${fix.runId}/cancel`, body, key,
    ), fix.runId, body).then((result) => result.response)
  }

  function reviewRun(fix: ProcessFixture) {
    return reviewRoute(makePostReq(`https://example.test/api/payroll-runs/${fix.runId}/review`, {
      reviewVersion: 1, confirmations: [],
    }, randomUUID()), { params: Promise.resolve({ id: fix.runId }) })
  }

  function cancelAdvance(fix: ProcessFixture) {
    return cancelAdvanceRoute(makePostReq(`https://example.test/api/employee-advances/${fix.advanceId}/cancel`, {
      cancellationReason: 'Fixture advance cancellation',
    }), { params: Promise.resolve({ id: fix.advanceId }) })
  }

  async function pauseAtClock<T>(pause: Gate, action: () => Promise<T>) {
    let firstSample = true
    __setOperationClockSourceForTests(async (tx) => {
      if (firstSample) {
        firstSample = false
        await pause(tx)
      }
      const { rows: [row] } = await tx.execute<{ instant: string }>(sql`SELECT clock_timestamp()::text AS instant`)
      if (!row) throw new Error('Missing database clock sample')
      return row.instant
    })
    try { return await action() } finally { __setOperationClockSourceForTests(null) }
  }

  const expectConflict = async (response: Response, code: string) => {
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code })
  }

  async function readEffects(fix: ProcessFixture) {
    const result = await ready().admin.query(`SELECT r.status::text AS run_status, r.review_version,
      s.status::text AS slip_status, a.balance_amount::text AS balance, a.status::text AS advance_status,
      (SELECT count(*)::int FROM salon_payroll_allocations WHERE tenant_id = $1 AND slip_id = s.id) AS allocations,
      (SELECT count(*)::int FROM salon_payroll_allocations WHERE tenant_id = $1 AND slip_id = s.id AND released_at IS NULL) AS live_allocations,
      (SELECT count(*)::int FROM advance_recovery_records WHERE tenant_id = $1 AND advance_id = a.id) AS recoveries,
      (SELECT count(*)::int FROM advance_recovery_records WHERE tenant_id = $1 AND advance_id = a.id AND reversed_at IS NULL) AS live_recoveries,
      (SELECT count(*)::int FROM gl_entries WHERE tenant_id = $1 AND voucher_type = 'payroll_run' AND voucher_id = r.id) AS gl,
      (SELECT count(*)::int FROM gl_entries WHERE tenant_id = $1 AND voucher_id = $5) AS bank_gl
      FROM payroll_runs r JOIN salary_slips s ON s.tenant_id = r.tenant_id AND s.payroll_run_id = r.id
      JOIN employee_advances a ON a.id = $4 AND a.tenant_id = r.tenant_id
      WHERE r.tenant_id = $1 AND r.id = $2 AND s.id = $3`, [fix.tenantId, fix.runId, fix.slipId, fix.advanceId, fix.payoutId])
    expect(result.rows).toHaveLength(1)
    return result.rows[0]
  }

  const noEffects = { allocations: 0, live_allocations: 0, recoveries: 0, live_recoveries: 0, gl: 0, balance: '40.000' }
  const processed = { run_status: 'completed', slip_status: 'submitted', allocations: 1, live_allocations: 1,
    recoveries: 1, live_recoveries: 1, gl: 3, balance: '25.000' }
  const reversed = { run_status: 'cancelled', slip_status: 'cancelled', allocations: 1, live_allocations: 0,
    recoveries: 1, live_recoveries: 0, gl: 6, balance: '40.000' }

  async function currentKuwaitFixture() {
    const { admin: db } = ready()
    const { rows: [period] } = await db.query<{ payrollYear: number; payrollMonth: number }>(`
      SELECT EXTRACT(YEAR FROM clock_timestamp() AT TIME ZONE 'Asia/Kuwait')::int AS "payrollYear",
             EXTRACT(MONTH FROM clock_timestamp() AT TIME ZONE 'Asia/Kuwait')::int AS "payrollMonth"`)
    if (!period) throw new Error('Missing current Kuwait payroll period')
    return seedProcessFixture(db, period)
  }

  async function raceAttendanceCorrection(fix: ProcessFixture, rollback: boolean) {
    const originalLock = periodProtection.lockAttendancePeriods
    const originalAudit = activityLog.logActivityTx
    return raceProcess(fix, 'payroll waits on manager correction period barrier', async (pause) => {
      const lockSpy = jest.spyOn(periodProtection, 'lockAttendancePeriods').mockImplementation(async (tx, tenantId) => {
        await originalLock(tx, tenantId)
        await pause(tx)
      })
      const auditSpy = rollback ? jest.spyOn(activityLog, 'logActivityTx').mockImplementationOnce(async (tx, input) => {
        await originalAudit(tx, input)
        throw new Error('Fixture rollback after recording correction')
      }) : undefined
      try {
        const response = await managerCorrectionRoute(makePostReq('https://example.test/api/attendance/manager-correction', {
          employeeUserId: fix.userId, branchId: fix.branchId, action: 'clock_in', reason: 'Fixture correction',
        }, randomUUID()))
        if (auditSpy) expect(auditSpy).toHaveBeenCalledTimes(1)
        return response
      } finally {
        lockSpy.mockRestore()
        auditSpy?.mockRestore()
      }
    }, () => processRun(fix))
  }

  async function attendanceRows(fix: ProcessFixture) {
    return (await ready().admin.query('SELECT user_id FROM attendance_records WHERE tenant_id = $1', [fix.tenantId])).rows
  }

  it('rejects processing after a manager clock-in commits ahead of the payroll period lock', async () => {
    const fix = await currentKuwaitFixture()
    const [correction, process] = await raceAttendanceCorrection(fix, false)
    expect(correction.status).toBe(200)
    expect(await correction.json()).toMatchObject({ status: 'clocked_in' })
    await expectConflict(process, 'PAYROLL_REVIEW_CHANGED')
    expect(await attendanceRows(fix)).toEqual([{ user_id: fix.userId }])
    expect(await readEffects(fix)).toMatchObject({ ...noEffects, run_status: 'draft', slip_status: 'draft' })
  }, TIMEOUT_MS)

  it('processes the reviewed run after a competing manager correction rolls back', async () => {
    const fix = await currentKuwaitFixture()
    const [correction, process] = await raceAttendanceCorrection(fix, true)
    expect(correction.status).toBe(503)
    expect(await correction.json()).toMatchObject({ code: 'SERVICE_UNAVAILABLE' })
    expect(process.status).toBe(200)
    expect(await attendanceRows(fix)).toEqual([])
    expect(await readEffects(fix)).toMatchObject(processed)
  }, TIMEOUT_MS)

  it('cancels a draft once when a second cancellation waits on the first', async () => {
    const fix = await seedProcessFixture(ready().admin)
    const [first, second] = await raceProcess(fix, 'draft cancellation waits',
      (pause) => pauseAtClock(pause, () => cancelRun(fix)), () => cancelRun(fix))
    expect(first.status).toBe(200)
    await expectConflict(second, 'PAYROLL_RUN_ALREADY_CANCELLED')
    expect(await readEffects(fix)).toMatchObject({ ...noEffects, run_status: 'cancelled', slip_status: 'cancelled' })
  }, TIMEOUT_MS)

  it('reverses a completed run only once when two cancellations contend', async () => {
    const fix = await seedProcessFixture(ready().admin)
    expect((await processRun(fix)).status).toBe(200)
    const [first, second] = await raceProcess(fix, 'completed cancellation waits',
      (pause) => pauseAtClock(pause, () => cancelRun(fix)), () => cancelRun(fix))
    expect(first.status).toBe(200)
    await expectConflict(second, 'PAYROLL_RUN_ALREADY_CANCELLED')
    expect(await readEffects(fix)).toMatchObject(reversed)
  }, TIMEOUT_MS)

  async function expectReplay(first: Response, replay: Response) {
    expect(first.status).toBe(200)
    expect(first.headers.get('Idempotent-Replay')).toBeNull()
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replay.json()).toEqual(await first.json())
  }

  it('replays a concurrent process submission with the same idempotency key', async () => {
    const fix = await seedProcessFixture(ready().admin)
    const key = randomUUID()
    const [first, second] = await raceProcess(fix, 'process replay waits',
      (pause) => pauseAtClock(pause, () => processRun(fix, key)), () => processRun(fix, key))
    await expectReplay(first, second)
    expect(await readEffects(fix)).toMatchObject(processed)
  }, TIMEOUT_MS)

  it('replays a concurrent completed-run cancellation without duplicating the reversal', async () => {
    const fix = await seedProcessFixture(ready().admin)
    expect((await processRun(fix)).status).toBe(200)
    const key = randomUUID()
    const [first, second] = await raceProcess(fix, 'cancel replay waits',
      (pause) => pauseAtClock(pause, () => cancelRun(fix, key)), () => cancelRun(fix, key))
    await expectReplay(first, second)
    expect(await readEffects(fix)).toMatchObject(reversed)
  }, TIMEOUT_MS)

  it('cancels a newly processed auto-post-off run without any GL effects', async () => {
    const { admin: db } = ready()
    const fix = await seedProcessFixture(db)
    await db.query('UPDATE accounting_settings SET auto_post_sales = false WHERE tenant_id = $1', [fix.tenantId])
    const [process, cancel] = await raceProcess(fix, 'cancel waits for skipped posting',
      (pause) => pauseAtClock(pause, () => processRun(fix)), () => cancelRun(fix))
    expect(process.status).toBe(200)
    expect(await process.json()).toMatchObject({ posting: { outcome: 'skipped_auto_post_off',
      reason: 'posting skipped: auto-post off', voucher: null, entryIds: [] } })
    expect(cancel.status).toBe(200)
    expect(await cancel.json()).toMatchObject({ posting: { outcome: 'skipped_auto_post_off', reversal: null } })
    expect(await readEffects(fix)).toMatchObject({ ...reversed, gl: 0 })
  }, TIMEOUT_MS)

  async function pauseBeforePosting<T>(pause: Gate, action: () => Promise<T>) {
    const original = salonPayrollAccounting.postSalonPayrollRun
    const spy = jest.spyOn(salonPayrollAccounting, 'postSalonPayrollRun').mockImplementationOnce(async (tx, input, deps) => {
      await pause(tx)
      return original(tx, input, deps)
    })
    try { return await action() } finally { spy.mockRestore() }
  }

  it('lets both competing processes fail atomically when the fiscal year is closed', async () => {
    const { admin: db } = ready()
    const fix = await seedProcessFixture(db)
    await db.query('UPDATE fiscal_years SET is_closed = true WHERE tenant_id = $1 AND id = $2', [fix.tenantId, fix.fiscalYearId])
    const [first, second] = await raceProcess(fix, 'second process waits for failed posting rollback',
      (pause) => pauseBeforePosting(pause, () => processRun(fix)), () => processRun(fix))
    await expectConflict(first, 'ACCOUNTING_PERIOD_CLOSED')
    await expectConflict(second, 'ACCOUNTING_PERIOD_CLOSED')
    expect(await readEffects(fix)).toMatchObject({ ...noEffects, run_status: 'draft', slip_status: 'draft' })
  }, TIMEOUT_MS)

  function discoverReviewWaiter(capture: Gate) {
    const original = periodProtection.lockPayrollPeriods
    const spy = jest.spyOn(periodProtection, 'lockPayrollPeriods').mockImplementationOnce(async (tx, tenantId) => {
      await capture(tx)
      await original(tx, tenantId)
    })
    return () => spy.mockRestore()
  }

  it('refuses review after the previously draft run finishes processing', async () => {
    const fix = await seedProcessFixture(ready().admin)
    const [process, review] = await raceProcess(fix, 'review waits for process',
      (pause) => pauseAtClock(pause, () => processRun(fix)), () => reviewRun(fix), discoverReviewWaiter)
    expect(process.status).toBe(200)
    await expectConflict(review, 'PAYROLL_RUN_NOT_DRAFT')
    expect(await readEffects(fix)).toMatchObject({ ...processed, review_version: 1 })
  }, TIMEOUT_MS)

  it('rejects processing with stale version 1 after a competing review commits version 2', async () => {
    const fix = await seedProcessFixture(ready().admin)
    const [review, process] = await raceProcess(fix, 'process waits while the review refreshes', async (pause) => {
      const original = periodProtection.lockPayrollPeriods
      const spy = jest.spyOn(periodProtection, 'lockPayrollPeriods').mockImplementationOnce(async (tx, tenantId) => {
        await original(tx, tenantId)
        await pause(tx)
      })
      try { return await reviewRun(fix) } finally { spy.mockRestore() }
    }, () => processRun(fix))
    expect(review.status).toBe(200)
    expect(await review.json()).toMatchObject({ id: fix.runId, reviewVersion: 2, slipChanges: [{ slipId: fix.slipId, changed: expect.any(Boolean) }] })
    await expectConflict(process, 'PAYROLL_REVIEW_VERSION_MISMATCH')
    expect(await readEffects(fix)).toMatchObject({ ...noEffects, run_status: 'draft', slip_status: 'draft', review_version: 2 })
  }, TIMEOUT_MS)

  function payStatement(fix: ProcessFixture, beforePay?: Gate) {
    return withTenantTransaction(ownerSessionOf(fix), async (tx) => {
      if (beforePay) {
        const locked = await tx.execute<{ id: string }>(sql`SELECT id FROM commission_payouts
          WHERE tenant_id = ${fix.tenantId} AND id = ${fix.payoutId} FOR UPDATE`)
        expect(locked.rows).toEqual([{ id: fix.payoutId }])
        await beforePay(tx)
      }
      return paySalonStatement(tx, {
        tenantId: fix.tenantId, actorId: fix.actorId, statementId: fix.payoutId, paymentReference: 'FIXTURE BANK',
      })
    })
  }

  it('rejects payroll processing when bank settles its reviewed commission during the payout row wait', async () => {
    const { admin: db } = ready()
    const fix = await seedProcessFixture(db)
    await db.query('UPDATE accounting_settings SET auto_post_sales = false WHERE tenant_id = $1', [fix.tenantId])
    const [bank, process] = await raceProcess(fix, 'process waits on bank payout row',
      (pause) => payStatement(fix, pause), () => processRun(fix))
    expect(bank).toMatchObject({ kind: 'paid', body: { autoPosted: false } })
    await expectConflict(process, 'PAYROLL_REVIEW_CHANGED')
    expect(await readEffects(fix)).toMatchObject({ ...noEffects, run_status: 'draft', slip_status: 'draft', bank_gl: 0 })
  }, TIMEOUT_MS)

  it('refuses bank settlement after the blocked payout row is allocated by payroll processing', async () => {
    const fix = await seedProcessFixture(ready().admin)
    const [process, bank] = await raceProcess(fix, 'bank waits on process payout row',
      (pause) => pauseBeforePosting(pause, () => processRun(fix)), () => payStatement(fix))
    expect(process.status).toBe(200)
    expect(bank.kind).toBe('allocated_to_payroll')
    expect(await readEffects(fix)).toMatchObject({ ...processed, bank_gl: 0 })
  }, TIMEOUT_MS)

  it('allows advance cancellation to proceed after payroll cancellation reverses the live recovery', async () => {
    const fix = await seedProcessFixture(ready().admin)
    expect((await processRun(fix)).status).toBe(200)
    const [run, advance] = await raceProcess(fix, 'advance cancel waits for run reversal', async (pause) => {
      const original = salonPayrollAccounting.reverseSalonPayrollRunPosting
      const spy = jest.spyOn(salonPayrollAccounting, 'reverseSalonPayrollRunPosting').mockImplementationOnce(async (tx, input) => {
        await pause(tx)
        return original(tx, input)
      })
      try { return await cancelRun(fix) } finally { spy.mockRestore() }
    }, () => cancelAdvance(fix))
    expect(run.status).toBe(200)
    expect(advance.status).toBe(200)
    expect(await readEffects(fix)).toMatchObject({ ...reversed, advance_status: 'cancelled' })
  }, TIMEOUT_MS)

  it('refuses advance cancellation with a live recovery before the waiting run cancellation reverses it', async () => {
    const fix = await seedProcessFixture(ready().admin)
    expect((await processRun(fix)).status).toBe(200)
    const [advance, run] = await raceProcess(fix, 'run cancel waits on advance row', async (pause) => {
      const original = recovery.hasLiveAdvanceRecoveries
      const spy = jest.spyOn(recovery, 'hasLiveAdvanceRecoveries').mockImplementationOnce(async (tx, tenantId, advanceId) => {
        await pause(tx)
        return original(tx, tenantId, advanceId)
      })
      try { return await cancelAdvance(fix) } finally { spy.mockRestore() }
    }, () => cancelRun(fix))
    await expectConflict(advance, 'ADVANCE_HAS_LIVE_RECOVERIES')
    expect(run.status).toBe(200)
    expect(await readEffects(fix)).toMatchObject({ ...reversed, advance_status: 'disbursed' })
  }, TIMEOUT_MS)

  it('submits a single-member slip once when the run process competes with its submit route', async () => {
    const fix = await seedProcessFixture(ready().admin)
    const [submission, process] = await raceProcess(fix, 'run process waits on single-slip submit', (pause) =>
      pauseAtClock(pause, () => submitSlipRoute(makePostReq(`https://example.test/api/salary-slips/${fix.slipId}/submit`, {
        reviewVersion: 1,
      }, randomUUID()), { params: Promise.resolve({ id: fix.slipId }) })), () => processRun(fix))
    expect(submission.status).toBe(200)
    expect(await submission.json()).toMatchObject({ id: fix.runId, submittedSlips: 1, slipIds: [fix.slipId] })
    await expectConflict(process, 'PAYROLL_RUN_NOT_DRAFT')
    expect(await readEffects(fix)).toMatchObject(processed)
  }, TIMEOUT_MS)
})
