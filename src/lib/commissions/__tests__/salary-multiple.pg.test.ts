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
import { withTenant } from '@/lib/db'
import type { CommissionPlanWire } from '@/lib/commissions/engine/plan-wire'
import { __setOperationClockSourceForTests } from '@/lib/commissions/posting-rules'
import { postSalonCommission, SalonPostingError } from '@/lib/commissions/posting'
import type { SalonPostedEntry, SalonPostingResult } from '@/lib/commissions/posting'
import { PUT as updateEmployeeProfileRoute } from '@/app/api/employee-profiles/[id]/route'

const HOST = '127.0.0.1'
const APP_ROLE = 'app_user'
const TENANT_ROLE = 'pospay_tenant'
const TIMEOUT_MS = 30000
const CONN_TIMEOUT_MS = 5000
const QUERY_TIMEOUT_MS = 15000
const OBSERVER_DEADLINE_MS = 5000
const PG_OPTIONS = '-c lock_timeout=10000 -c statement_timeout=15000'
const FIXED_INSTANT = '2026-10-15T10:00:00.000Z'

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

type SalaryFixture = {
  tenantId: string
  actorId: string
  userId: string
  profileId: string
  activityId: string
  branchId: string
  serviceId: string
  planId: string
  versionId: string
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
    writerAppName: `salary_multiple_writer_${tag}`,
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
  const client = new Client(clientOpts(cfg, cfg.adminUser, cfg.adminPassword, `salary_multiple_${suffix}_${cfg.tag}`))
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

async function assertAppUserTenant(tx: TenantDb, tenantId: string): Promise<void> {
  const ctx = await tx.execute<{ usr: string; tid: string | null }>(
    sql`SELECT current_user AS usr, current_setting('app.tenant_id', true) AS tid`,
  )
  const row = ctx.rows[0] as { usr?: string; tid?: string | null } | undefined
  expect(row?.usr).toBe(APP_ROLE)
  expect(row?.tid).toBe(tenantId)
}

function ownerSessionOf(fix: SalaryFixture) {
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

function makePutReq(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function salaryMultiplePlanBody(multiple: string, bps: number): CommissionPlanWire {
  return {
    base: { enabled: false },
    tiers: {
      enabled: true,
      mode: 'MARGINAL',
      accumulator: 'AMOUNT',
      steps: [{ from: { kind: 'SALARY_MULTIPLE', value: multiple }, calc: { kind: 'PCT', bps } }],
    },
    package_sale: { enabled: false },
    commissionableLines: 'services',
  }
}

async function seedSalaryFixture(admin: Client): Promise<SalaryFixture> {
  const tenantId = randomUUID()
  const actorId = randomUUID()
  const userId = randomUUID()
  const profileId = randomUUID()
  const activityId = randomUUID()
  const branchId = randomUUID()
  const serviceId = randomUUID()
  const planId = randomUUID()
  const versionId = randomUUID()
  const plan = salaryMultiplePlanBody('2.00', 1000)

  await admin.query('BEGIN ISOLATION LEVEL READ COMMITTED')
  try {
    await admin.query(
      `INSERT INTO tenants (id, name, slug, email, business_type, currency, tax_rate, tax_inclusive, timezone, status)
       VALUES ($1, 'Salary Race Salon', $2, $3, 'salon', 'KWD', '0', false, 'Asia/Kuwait', 'active')`,
      [tenantId, `sm-${tenantId}`, `sm-${tenantId}@example.test`],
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
      `INSERT INTO items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,
         track_stock, track_batches, track_serial_numbers, is_gift_card)
       VALUES ($1, $2, 'Hair Cut', '10.000', '0', 'service', 30, false, false, false, false)`,
      [serviceId, tenantId],
    )
    await admin.query(
      `INSERT INTO salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)
       VALUES ($1, 1, '2026-01-01T00:00:00Z', 'salon_v1', 'Asia/Kuwait')`,
      [tenantId],
    )
    await admin.query(
      `INSERT INTO commission_plans (id, tenant_id, name, plan)
       VALUES ($1, $2, 'Salary Multiple Plan', $3::jsonb)`,
      [planId, tenantId, JSON.stringify(plan)],
    )
    await admin.query(
      `INSERT INTO commission_plan_versions (id, tenant_id, plan_id, user_id, version, effective_from, whole_period, plan, created_at)
       VALUES ($1, $2, $3, $4, 1, '2026-10-01'::date, false, $5::jsonb, '2026-10-01T00:00:00Z')`,
      [versionId, tenantId, planId, userId, JSON.stringify(plan)],
    )
    await admin.query('COMMIT')
  } catch (err) {
    await admin.query('ROLLBACK')
    throw err
  }

  return { tenantId, actorId, userId, profileId, activityId, branchId, serviceId, planId, versionId }
}

async function postSalonSale(
  fix: SalaryFixture,
  total: string,
  operationInstant?: string,
): Promise<SalonPostingResult> {
  const session = ownerSessionOf(fix)
  const saleId = randomUUID()
  const lineId = randomUUID()
  const invoiceNo = `INV-${saleId.slice(0, 8)}`

  return withTenant(session, async (tx) => {
    await assertAppUserTenant(tx, fix.tenantId)
    await tx.execute(
      sql`INSERT INTO public.sales (
            id, tenant_id, invoice_no, branch_id, subtotal, discount_amount, tax_amount,
            total, paid_amount, status, is_return, salon_posting_epoch, salon_posting_writer,
            salon_commission_owner
          ) VALUES (
            ${saleId}, ${fix.tenantId}, ${invoiceNo}, ${fix.branchId}, '0.000', '0.000', '0.000',
            '0.000', '0.000', 'completed', false, 1, 'pos', 'salon_v1'
          )`,
    )
    await tx.execute(
      sql`INSERT INTO public.sale_items (
            id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total
          ) VALUES (
            ${lineId}, ${fix.tenantId}, ${saleId}, ${fix.serviceId}, 'Hair Cut', '1.000', ${total}, ${total}
          )`,
    )
    await tx.execute(
      sql`INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps)
          VALUES (${fix.tenantId}, ${lineId}, ${fix.userId}, 10000)`,
    )

    const result = await postSalonCommission(tx, {
      tenantId: fix.tenantId,
      saleId,
      currency: 'KWD',
      invoiceDiscount: '0.000',
      loyaltyRedeemed: '0.000',
      ...(operationInstant !== undefined ? { operationInstant } : {}),
      lines: [
        {
          lineId,
          ordinal: 0,
          gross: total,
          quantity: '1.000',
          taxFacts: { kind: 'none' as const },
          clientTax: null,
        },
      ],
    })

    const expected: SalonPostedEntry[] = result.entries.filter((entry) => entry.lineId === lineId)
    const staff = expected.map((entry) => ({ userId: entry.userId, shareBps: 10000 }))
    await tx.execute(
      sql`UPDATE public.sale_items
             SET salon_commission_expected_count = ${staff.length},
                 salon_commission_expected_staff = ${JSON.stringify(staff)}::jsonb
           WHERE id = ${lineId} AND tenant_id = ${fix.tenantId}`,
    )

    return result
  })
}

const describePg = process.env.PAYROLL_LOCKS_RUN === '1' ? describe : describe.skip

describePg('slice 4B salary-multiple concurrency (032 T032 / 033 T061)', () => {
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

  it('blocks first sale on employee_profiles FOR SHARE while PUT holds FOR UPDATE and freezes the committed salary', async () => {
    const r = ready()
    const fix = await seedSalaryFixture(r.admin)
    const session = ownerSessionOf(fix)
    jest.mocked(authWithCompany).mockResolvedValue(session as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(fix.actorId)

    const suffix = fix.profileId.replace(/-/g, '').slice(0, 12)
    const fnName = `test_pause_profile_upd_${suffix}`
    const trgName = `test_pause_profile_upd_trg_${suffix}`
    const lockKey1 = 42032
    const lockKey2 = Number.parseInt(suffix.slice(0, 7), 16) % 2_000_000_000

    let fnCreated = false
    let trgCreated = false
    let locker: Client | undefined
    let putPromise: Promise<Settled<Response>> | undefined
    let salePromise: Promise<Settled<SalonPostingResult>> | undefined
    let testPassed = false
    try {
      await r.admin.query(
        `CREATE FUNCTION public.${fnName}()
         RETURNS trigger
         LANGUAGE plpgsql
         VOLATILE
         SECURITY INVOKER
         SET search_path = pg_catalog, public
         AS $$
         BEGIN
           IF NEW.id = '${fix.profileId}'::uuid THEN
             PERFORM pg_advisory_xact_lock(${lockKey1}, ${lockKey2});
           END IF;
           RETURN NEW;
         END;
         $$`,
      )
      fnCreated = true
      await r.admin.query(
        `CREATE TRIGGER ${trgName}
         BEFORE UPDATE ON public.employee_profiles
         FOR EACH ROW
         EXECUTE FUNCTION public.${fnName}()`,
      )
      trgCreated = true

      locker = await openAdmin(r.cfg, 'profile_lock_holder')
      const lockerPid = await getPid(locker)
      await locker.query('BEGIN ISOLATION LEVEL READ COMMITTED')
      await locker.query('SELECT pg_advisory_xact_lock($1::int, $2::int)', [lockKey1, lockKey2])

      const putPidPromise = nextConnectedPid()
      putPromise = track(
        updateEmployeeProfileRoute(
          makePutReq(`https://example.test/api/employee-profiles/${fix.profileId}`, {
            baseSalary: '305.000',
          }),
          { params: Promise.resolve({ id: fix.profileId }) },
        ),
      )
      const putPid = await awaitWaiterPid(putPidPromise, putPromise, 'PUT employee profile pid')

      // PUT has passed SELECT ... FOR UPDATE and is now paused inside the BEFORE UPDATE trigger.
      await withAdmin(r.cfg, 'observer_put', async (observer) => {
        await waitBlockedBy(observer, putPid, lockerPid, 'PUT paused on test advisory lock after FOR UPDATE')
      })

      const salePidPromise = nextConnectedPid()
      salePromise = track(postSalonSale(fix, '590.000', FIXED_INSTANT))
      const salePid = await awaitWaiterPid(salePidPromise, salePromise, 'first sale pid')

      await withAdmin(r.cfg, 'observer_sale', async (observer) => {
        await waitBlockedBy(observer, salePid, putPid, 'sale FOR SHARE blocked by PUT FOR UPDATE')
      })

      await locker.query('ROLLBACK')
      const putResult = await putPromise
      const saleResult = await salePromise
      if (!putResult.ok) throw putResult.error
      expect(putResult.value.status).toBe(200)
      if (!saleResult.ok) throw saleResult.error
      expect(saleResult.value.kind).toBe('posted')
      expect(saleResult.value.entries[0]?.commissionMinor).toBe(BigInt(0))

      const period = await r.admin.query<{ salary_basis: string | null; salary_profile_id: string | null; salary_sampled_at: string | null }>(
        `SELECT salary_basis::text, salary_profile_id, salary_sampled_at::text
           FROM public.salon_commission_periods
          WHERE tenant_id = $1 AND user_id = $2 AND tier_month = '2026-10-01'::date`,
        [fix.tenantId, fix.userId],
      )
      expect(period.rows[0]?.salary_basis).toBe('305.000')
      expect(period.rows[0]?.salary_profile_id).toBe(fix.profileId)
      expect(period.rows[0]?.salary_sampled_at).not.toBeNull()
      testPassed = true
    } finally {
      const cleanupErrors: unknown[] = []
      if (locker) {
        const rollbackRes = await track(locker.query('ROLLBACK'))
        if (!rollbackRes.ok) cleanupErrors.push(rollbackRes.error)
        const endRes = await track(locker.end())
        if (!endRes.ok) cleanupErrors.push(endRes.error)
      }
      if (putPromise) await putPromise
      if (salePromise) await salePromise
      if (trgCreated) {
        const dropTrg = await track(r.admin.query(`DROP TRIGGER IF EXISTS ${trgName} ON public.employee_profiles`))
        if (!dropTrg.ok) cleanupErrors.push(dropTrg.error)
      }
      if (fnCreated) {
        const dropFn = await track(r.admin.query(`DROP FUNCTION IF EXISTS public.${fnName}()`))
        if (!dropFn.ok) cleanupErrors.push(dropFn.error)
      }
      if (testPassed && cleanupErrors.length > 0) {
        throw cleanupErrors[0]
      }
    }
  }, TIMEOUT_MS)

  it('blocks PUT employee profile on FOR UPDATE while first sale holds FOR SHARE and keeps frozen salary for follow-up sale', async () => {
    const r = ready()
    const fix = await seedSalaryFixture(r.admin)
    const session = ownerSessionOf(fix)
    jest.mocked(authWithCompany).mockResolvedValue(session as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(fix.actorId)

    const saleAtGate = deferred()
    const releaseSale = deferred()
    let gatedOnce = false
    __setOperationClockSourceForTests(async (tx) => {
      await assertAppUserTenant(tx, fix.tenantId)
      if (!gatedOnce) {
        gatedOnce = true
        saleAtGate.resolve()
        await releaseSale.promise
      }
      return FIXED_INSTANT
    })

    // Passing operationInstant explicitly ensures the ONLY sampleOperationClock call
    // inside postSalonCommission happens right after employee_profiles FOR SHARE.
    const salePidPromise = nextConnectedPid()
    const salePromise = track(postSalonSale(fix, '590.000', FIXED_INSTANT))

    let putPromise: Promise<Settled<Response>> | undefined
    try {
      await awaitLockOrHolderExit(saleAtGate.promise, salePromise, 'first sale holding employee_profiles FOR SHARE')
      const salePid = await awaitWaiterPid(salePidPromise, salePromise, 'first sale holder pid')

      const putPidPromise = nextConnectedPid()
      putPromise = track(
        updateEmployeeProfileRoute(
          makePutReq(`https://example.test/api/employee-profiles/${fix.profileId}`, {
            baseSalary: '305.000',
          }),
          { params: Promise.resolve({ id: fix.profileId }) },
        ),
      )
      const putPid = await awaitWaiterPid(putPidPromise, putPromise, 'PUT waiter pid')

      await withAdmin(r.cfg, 'observer', async (observer) => {
        await waitBlockedBy(observer, putPid, salePid, 'PUT FOR UPDATE blocked by sale FOR SHARE')
      })

      releaseSale.resolve()
      const saleResult = await salePromise
      const putResult = await putPromise
      if (!saleResult.ok) throw saleResult.error
      expect(saleResult.value.entries[0]?.commissionMinor).toBe(BigInt(0))
      if (!putResult.ok) throw putResult.error
      expect(putResult.value.status).toBe(200)
    } finally {
      releaseSale.resolve()
      await salePromise
      if (putPromise) await putPromise
    }

    const followUp = await postSalonSale(fix, '30.000', FIXED_INSTANT)
    expect(followUp.entries[0]?.commissionMinor).toBe(BigInt(2000))
    expect(followUp.entries[0]?.commissionMinor).not.toBe(BigInt(1000))

    const period = await r.admin.query<{ salary_basis: string | null }>(
      `SELECT salary_basis::text
         FROM public.salon_commission_periods
        WHERE tenant_id = $1 AND user_id = $2 AND tier_month = '2026-10-01'::date`,
      [fix.tenantId, fix.userId],
    )
    expect(period.rows[0]?.salary_basis).toBe('300.000')
  }, TIMEOUT_MS)

  it('serializes two concurrent first sales so sale 2 reuses the frozen salary basis and sampled timestamp', async () => {
    const r = ready()
    const fix = await seedSalaryFixture(r.admin)

    // Pre-seed and commit an empty period row (salary_basis NULL) so sale 2 skips INSERT ... ON CONFLICT
    // and blocks specifically on SELECT ... FROM salon_commission_periods ... FOR NO KEY UPDATE.
    await r.admin.query(
      `INSERT INTO public.salon_commission_periods (tenant_id, user_id, currency, tier_month)
       VALUES ($1, $2, 'KWD', '2026-10-01'::date)`,
      [fix.tenantId, fix.userId],
    )

    // Temporarily disable only unrelated tenant_usage counter triggers on the sale tables
    // so sale 2 reaches salon_commission_periods FOR NO KEY UPDATE instead of serializing
    // on tenant_usage during INSERT INTO public.sales. All 0158 commission constraint triggers
    // remain enabled.
    const FREEZE_INSTANT = '2026-10-15T10:00:05.000Z'
    const sale1AtGate = deferred()
    const releaseSale1 = deferred()
    let gatedOnce = false
    let clockSampleCalls = 0
    __setOperationClockSourceForTests(async (tx) => {
      await assertAppUserTenant(tx, fix.tenantId)
      clockSampleCalls += 1
      if (!gatedOnce) {
        gatedOnce = true
        sale1AtGate.resolve()
        await releaseSale1.promise
      }
      return FREEZE_INSTANT
    })

    const disabledUsageTriggers: Array<{ tbl: string; trg: string; mode: string }> = []
    let sale1Promise: Promise<Settled<SalonPostingResult>> | undefined
    let sale2Promise: Promise<Settled<SalonPostingResult>> | undefined
    let testPassed = false
    try {
      const usageTriggers = await r.admin.query<{ tbl: string; trg: string; mode: string }>(
        `SELECT c.relname AS tbl, t.tgname AS trg, t.tgenabled AS mode
           FROM pg_trigger t
           JOIN pg_class c ON c.oid = t.tgrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
           JOIN pg_proc p ON p.oid = t.tgfoid
          WHERE n.nspname = 'public'
            AND c.relname IN ('sales', 'sale_items', 'sale_item_performers')
            AND NOT t.tgisinternal
            AND p.proname IN ('update_tenant_usage_count', 'track_storage_bytes')
            AND t.tgenabled <> 'D'
          ORDER BY c.relname, t.tgname`,
      )
      for (const row of usageTriggers.rows) {
        if (!/^[a-z_][a-z0-9_]*$/.test(row.tbl) || !/^[a-z_][a-z0-9_]*$/.test(row.trg)) {
          throw new Error(`Unexpected trigger identifier: ${row.tbl}.${row.trg}`)
        }
        await r.admin.query(`ALTER TABLE public."${row.tbl}" DISABLE TRIGGER "${row.trg}"`)
        disabledUsageTriggers.push(row)
      }
      expect(disabledUsageTriggers.length).toBeGreaterThan(0)

      // Sale 1 holds salon_commission_periods FOR NO KEY UPDATE and employee_profiles FOR SHARE
      // when paused at sampleOperationClock.
      const sale1PidPromise = nextConnectedPid()
      sale1Promise = track(postSalonSale(fix, '590.000', FIXED_INSTANT))

      await awaitLockOrHolderExit(sale1AtGate.promise, sale1Promise, 'sale 1 holding period and profile locks')
      const sale1Pid = await awaitWaiterPid(sale1PidPromise, sale1Promise, 'sale 1 pid')

      const sale2PidPromise = nextConnectedPid()
      sale2Promise = track(postSalonSale(fix, '30.000', FIXED_INSTANT))
      const sale2Pid = await awaitWaiterPid(sale2PidPromise, sale2Promise, 'sale 2 pid')

      await withAdmin(r.cfg, 'observer', async (observer) => {
        await waitBlockedBy(observer, sale2Pid, sale1Pid, 'sale 2 blocked by sale 1 period lock')
        const waiting = await observer.query<{ query: string | null }>(
          'SELECT query FROM pg_stat_activity WHERE pid = $1',
          [sale2Pid],
        )
        const waitingSql = (waiting.rows[0]?.query ?? '').toLowerCase()
        expect(waitingSql).toContain('salon_commission_periods')
        expect(waitingSql).toContain('for no key update')
      })

      releaseSale1.resolve()
      const sale1Result = await sale1Promise
      const sale2Result = await sale2Promise
      if (!sale1Result.ok) throw sale1Result.error
      expect(sale1Result.value.entries[0]?.commissionMinor).toBe(BigInt(0))
      if (!sale2Result.ok) throw sale2Result.error
      expect(sale2Result.value.entries[0]?.commissionMinor).toBe(BigInt(2000))

      expect(clockSampleCalls).toBe(1)
      const period = await r.admin.query<{
        salary_basis: string | null
        salary_profile_id: string | null
        salary_sampled_at: string | null
        qualifying_amount: string
        last_seq: string
      }>(
        `SELECT salary_basis::text, salary_profile_id, salary_sampled_at::text, qualifying_amount::text, last_seq::text
           FROM public.salon_commission_periods
          WHERE tenant_id = $1 AND user_id = $2 AND tier_month = '2026-10-01'::date`,
        [fix.tenantId, fix.userId],
      )
      expect(period.rows[0]?.salary_basis).toBe('300.000')
      expect(period.rows[0]?.salary_profile_id).toBe(fix.profileId)
      const sampledAt = period.rows[0]?.salary_sampled_at
      expect(sampledAt).not.toBeNull()
      expect(new Date(sampledAt ?? '').toISOString()).toBe(FREEZE_INSTANT)
      expect(period.rows[0]?.qualifying_amount).toBe('620.000')
      expect(period.rows[0]?.last_seq).toBe('2')
      testPassed = true
    } finally {
      releaseSale1.resolve()
      if (sale1Promise) await sale1Promise
      if (sale2Promise) await sale2Promise
      const cleanupErrors: unknown[] = []
      for (const row of [...disabledUsageTriggers].reverse()) {
        const enableClause =
          row.mode === 'A'
            ? 'ENABLE ALWAYS TRIGGER'
            : row.mode === 'R'
              ? 'ENABLE REPLICA TRIGGER'
              : 'ENABLE TRIGGER'
        const enableRes = await track(
          r.admin.query(`ALTER TABLE public."${row.tbl}" ${enableClause} "${row.trg}"`),
        )
        if (!enableRes.ok) cleanupErrors.push(enableRes.error)
      }
      if (testPassed && cleanupErrors.length > 0) {
        throw cleanupErrors[0]
      }
    }
  }, TIMEOUT_MS)

  function updateSalary(fix: SalaryFixture, baseSalary: string) {
    jest.mocked(authWithCompany).mockResolvedValue(ownerSessionOf(fix) as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(fix.actorId)
    return updateEmployeeProfileRoute(
      makePutReq(`https://example.test/api/employee-profiles/${fix.profileId}`, { baseSalary }),
      { params: Promise.resolve({ id: fix.profileId }) },
    )
  }

  async function readSalaryPeriod(fix: SalaryFixture) {
    return (await ready().admin.query<{
      salary_basis: string | null; qualifying_amount: string; last_seq: string
    }>(`SELECT salary_basis::text, qualifying_amount::text, last_seq::text
        FROM public.salon_commission_periods
        WHERE tenant_id = $1 AND user_id = $2 AND tier_month = '2026-10-01'`,
    [fix.tenantId, fix.userId])).rows
  }

  function fulfilled<T>(outcome: Settled<T>): T {
    if (!outcome.ok) throw outcome.error
    return outcome.value
  }

  async function racePausedSalaryUpdate(fix: SalaryFixture, salary: string, rollBack: boolean) {
    const r = ready()
    const name = `test_salary_gate_${fix.profileId.replace(/-/g, '').slice(0, 12)}`
    const key = `test:${fix.profileId}`
    await r.admin.query(`CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql
      SET search_path = pg_catalog, public AS $$
      BEGIN
        IF NEW.id = '${fix.profileId}'::uuid THEN
          PERFORM pg_advisory_xact_lock(hashtextextended('${key}', 0));
          ${rollBack ? "RAISE EXCEPTION 'Fixture salary update rollback';" : ''}
        END IF;
        RETURN NEW;
      END;
      $$`)
    try {
      await r.admin.query(`CREATE TRIGGER ${name} BEFORE UPDATE ON public.employee_profiles
        FOR EACH ROW EXECUTE FUNCTION public.${name}()`)
      return await withAdmin(r.cfg, 'salary_gate', async (gate) => {
        let put: Promise<Settled<Response>> | undefined
        let sale: Promise<Settled<SalonPostingResult>> | undefined
        await gate.query('BEGIN')
        try {
          const gatePid = await getPid(gate)
          await gate.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key])
          const putConnection = nextConnectedPid()
          put = track(updateSalary(fix, salary))
          const putPid = await awaitWaiterPid(putConnection, put, 'paused salary PUT')
          await waitBlockedBy(r.admin, putPid, gatePid, 'salary PUT in BEFORE UPDATE trigger')

          const saleConnection = nextConnectedPid()
          sale = track(postSalonSale(fix, '590.000', FIXED_INSTANT))
          const salePid = await awaitWaiterPid(saleConnection, sale, 'first sale behind salary PUT')
          await waitBlockedBy(r.admin, salePid, putPid, 'salary snapshot FOR SHARE')

          await gate.query('ROLLBACK')
          return { put: fulfilled(await put), sale: fulfilled(await sale) }
        } finally {
          try { await gate.query('ROLLBACK') } finally { await Promise.all([put, sale]) }
        }
      })
    } finally {
      try {
        await r.admin.query(`DROP TRIGGER IF EXISTS ${name} ON public.employee_profiles`)
      } finally {
        await r.admin.query(`DROP FUNCTION public.${name}()`)
      }
    }
  }

  it('freezes an explicit zero from a committed PUT and commissions all qualifying sales', async () => {
    const fix = await seedSalaryFixture(ready().admin)
    const out = await racePausedSalaryUpdate(fix, '0.000', false)
    expect(out.put.status).toBe(200)
    expect(out.sale.entries.map((entry) => entry.commissionMinor)).toEqual([BigInt(59000)])
    expect(await readSalaryPeriod(fix)).toEqual([{ salary_basis: '0.000', qualifying_amount: '590.000', last_seq: '1' }])
  }, TIMEOUT_MS)

  it('retains a frozen zero across a blocked PUT that raises salary', async () => {
    const r = ready()
    const fix = await seedSalaryFixture(r.admin)
    await r.admin.query("UPDATE public.employee_profiles SET base_salary = '0.000' WHERE id = $1", [fix.profileId])
    const sampled = deferred()
    const release = deferred()
    let clockCalls = 0
    __setOperationClockSourceForTests(async (tx) => {
      await assertAppUserTenant(tx, fix.tenantId)
      clockCalls += 1
      sampled.resolve()
      await release.promise
      return FIXED_INSTANT
    })
    const saleConnection = nextConnectedPid()
    const sale = track(postSalonSale(fix, '590.000', FIXED_INSTANT))
    let put: Promise<Settled<Response>> | undefined
    try {
      await awaitLockOrHolderExit(sampled.promise, sale, 'zero salary sampled under profile lock')
      const salePid = await awaitWaiterPid(saleConnection, sale, 'zero salary holder')
      const putConnection = nextConnectedPid()
      put = track(updateSalary(fix, '300.000'))
      const putPid = await awaitWaiterPid(putConnection, put, 'salary raise waiter')
      await waitBlockedBy(r.admin, putPid, salePid, 'raise waits on zero salary FOR SHARE')
      release.resolve()
      expect(fulfilled(await sale).entries.map((entry) => entry.commissionMinor)).toEqual([BigInt(59000)])
      expect(fulfilled(await put).status).toBe(200)
      const followUp = await postSalonSale(fix, '30.000', FIXED_INSTANT)
      expect(followUp.entries.map((entry) => entry.commissionMinor)).toEqual([BigInt(3000)])
      expect(clockCalls).toBe(1)
      expect(await readSalaryPeriod(fix)).toEqual([{ salary_basis: '0.000', qualifying_amount: '620.000', last_seq: '2' }])
    } finally {
      release.resolve()
      await Promise.all([put, sale])
      __setOperationClockSourceForTests(null)
    }
  }, TIMEOUT_MS)

  it('rejects the first sale when its blocked salary read sees a committed non-monthly salary frequency', async () => {
    const r = ready()
    const fix = await seedSalaryFixture(r.admin)
    await withAdmin(r.cfg, 'non_monthly_salary_holder', async (holder) => {
      let sale: Promise<Settled<SalonPostingResult>> | undefined
      await holder.query('BEGIN')
      try {
        const holderPid = await getPid(holder)
        await holder.query('SET LOCAL ROLE app_user')
        await holder.query("SELECT set_config('app.tenant_id', $1, true)", [fix.tenantId])
        const locked = await holder.query('SELECT id FROM public.employee_profiles WHERE id = $1 FOR UPDATE', [fix.profileId])
        expect(locked.rows).toEqual([{ id: fix.profileId }])
        const saleConnection = nextConnectedPid()
        sale = track(postSalonSale(fix, '590.000', FIXED_INSTANT))
        const salePid = await awaitWaiterPid(saleConnection, sale, 'sale waiting on non-monthly salary')
        await waitBlockedBy(r.admin, salePid, holderPid, 'salary frequency write holds profile row')
        await holder.query("UPDATE public.employee_profiles SET salary_frequency = 'weekly' WHERE id = $1", [fix.profileId])
        await holder.query('COMMIT')
        const result = await sale
        if (result.ok) throw new Error('Sale unexpectedly posted without a monthly salary')
        expect(result.error).toBeInstanceOf(SalonPostingError)
        expect(result.error).toMatchObject({ code: 'NO_SALARY' })
      } finally {
        try { await holder.query('ROLLBACK') } finally { await sale }
      }
    })
    expect(await readSalaryPeriod(fix)).toEqual([])
    expect((await r.admin.query('SELECT id FROM public.salon_commission_entries WHERE tenant_id = $1', [fix.tenantId])).rows).toEqual([])
  }, TIMEOUT_MS)

  it('freezes the original salary after a blocked PUT rolls back', async () => {
    const fix = await seedSalaryFixture(ready().admin)
    const out = await racePausedSalaryUpdate(fix, '0.000', true)
    expect(out.put.status).toBe(500)
    expect(out.sale.entries.map((entry) => entry.commissionMinor)).toEqual([BigInt(0)])
    expect(await readSalaryPeriod(fix)).toEqual([{ salary_basis: '300.000', qualifying_amount: '590.000', last_seq: '1' }])
  }, TIMEOUT_MS)

  it('freezes salary once when the first sale crosses the threshold before the second sale', async () => {
    const r = ready()
    const fix = await seedSalaryFixture(r.admin)
    await r.admin.query(`INSERT INTO public.salon_commission_periods (tenant_id, user_id, currency, tier_month)
      VALUES ($1, $2, 'KWD', '2026-10-01')`, [fix.tenantId, fix.userId])
    const triggers = await r.admin.query<{ tbl: string; trg: string; mode: string }>(`
      SELECT c.relname AS tbl, t.tgname AS trg, t.tgenabled AS mode FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE n.nspname = 'public' AND c.relname IN ('sales', 'sale_items', 'sale_item_performers')
        AND NOT t.tgisinternal AND p.proname IN ('update_tenant_usage_count', 'track_storage_bytes') AND t.tgenabled <> 'D'`)
    expect(triggers.rows.length).toBeGreaterThan(0)
    const disabled: typeof triggers.rows = []
    const sampled = deferred()
    const release = deferred()
    const sampledAt = '2026-10-15T10:00:05.000Z'
    let clockCalls = 0
    let first: Promise<Settled<SalonPostingResult>> | undefined
    let second: Promise<Settled<SalonPostingResult>> | undefined
    try {
      for (const row of triggers.rows) {
        if (!/^[a-z_][a-z0-9_]*$/.test(row.tbl) || !/^[a-z_][a-z0-9_]*$/.test(row.trg)) {
          throw new Error(`Unexpected trigger identifier: ${row.tbl}.${row.trg}`)
        }
        await r.admin.query(`ALTER TABLE public."${row.tbl}" DISABLE TRIGGER "${row.trg}"`)
        disabled.push(row)
      }
      __setOperationClockSourceForTests(async (tx) => {
        await assertAppUserTenant(tx, fix.tenantId)
        clockCalls += 1
        sampled.resolve()
        await release.promise
        return sampledAt
      })
      const firstConnection = nextConnectedPid()
      first = track(postSalonSale(fix, '620.000', FIXED_INSTANT))
      await awaitLockOrHolderExit(sampled.promise, first, 'threshold-crossing sale holds period')
      const firstPid = await awaitWaiterPid(firstConnection, first, 'threshold-crossing sale')
      const secondConnection = nextConnectedPid()
      second = track(postSalonSale(fix, '590.000', FIXED_INSTANT))
      const secondPid = await awaitWaiterPid(secondConnection, second, 'marginal sale')
      await waitBlockedBy(r.admin, secondPid, firstPid, 'marginal sale waits for frozen period')
      const activity = await r.admin.query<{ query: string }>('SELECT query FROM pg_stat_activity WHERE pid = $1', [secondPid])
      expect(activity.rows[0]?.query).toMatch(/salon_commission_periods[\s\S]*for no key update/i)
      release.resolve()
      expect(fulfilled(await first).entries.map((entry) => entry.commissionMinor)).toEqual([BigInt(2000)])
      expect(fulfilled(await second).entries.map((entry) => entry.commissionMinor)).toEqual([BigInt(59000)])
      expect(clockCalls).toBe(1)
      expect(await readSalaryPeriod(fix)).toEqual([{ salary_basis: '300.000', qualifying_amount: '1210.000', last_seq: '2' }])
    } finally {
      release.resolve()
      await Promise.all([first, second])
      __setOperationClockSourceForTests(null)
      const restores = await Promise.all(disabled.reverse().map(({ tbl, trg, mode }) => {
        const enable = mode === 'A' ? 'ENABLE ALWAYS' : mode === 'R' ? 'ENABLE REPLICA' : 'ENABLE'
        return track(r.admin.query(`ALTER TABLE public."${tbl}" ${enable} TRIGGER "${trg}"`))
      }))
      restores.forEach(fulfilled)
    }
  }, TIMEOUT_MS)
})
