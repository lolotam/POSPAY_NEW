/** @jest-environment node */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { Client, Pool } from 'pg';
import type { PoolClient } from 'pg';
import { runPayrollWrite } from '../transaction';

type WriterPoolFacade = { connect: () => Promise<PoolClient> };
type WriterIdentity = { pid: number; startedAt: string; backendStartedAt: string };
let mockWriterPool: Pool | undefined;
let borrowVerifiedWriter: (() => Promise<PoolClient>) | undefined;
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/db/pool', () => ({
  getTenantPool: (): WriterPoolFacade => {
    if (!borrowVerifiedWriter) throw new Error('Verified writer borrower is not initialized');
    return {
      connect: async (): Promise<PoolClient> => {
        if (!borrowVerifiedWriter) throw new Error('Verified writer borrower is not initialized');
        return borrowVerifiedWriter();
      },
    };
  },
}));

const HOST = '127.0.0.1';
const APP_ROLE = 'app_user';
const TENANT_ROLE = 'pospay_tenant';
const TIMEOUT_MS = 30000;
const CONN_TIMEOUT_MS = 5000;
const QUERY_TIMEOUT_MS = 15000;
const OBSERVER_DEADLINE_MS = 5000;
const PROBE_LOCK_TIMEOUT_SQL = "SET LOCAL lock_timeout = '250ms'";
const PG_OPTIONS = '-c lock_timeout=10000 -c statement_timeout=15000';
const PERIOD_LOCK_SQL = 'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))';
const RUN_LOCK_SQL = 'SELECT id FROM payroll_runs WHERE tenant_id = $1 AND id = $2 FOR UPDATE';
const SLIP_LOCK_SQL = 'SELECT id FROM salary_slips WHERE tenant_id = $1 AND id = $2 FOR UPDATE';
const IDEMP_INSERT_SQL =
  "INSERT INTO idempotency_keys (tenant_id, scope, key, user_id, request_hash, status) VALUES ($1, 'payroll.review', $2, $3, repeat('a', 64), 'in_progress')";

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };
type TxControl = { commit: () => Promise<void>; rollback: () => Promise<void> };
type LockConfig = {
  tag: string; port: number; sysid: string; dataDir: string; database: string;
  adminUser: string; writerUser: string; adminPassword: string; writerPassword: string; writerAppName: string;
};
type Fixture = {
  tenantId: string; actorId: string; profileId: string; runId: string;
  slipLow: string; slipHigh: string; key: string; periodKey: string;
};

function track<T>(p: Promise<T>): Promise<Settled<T>> {
  return p.then((value): Settled<T> => ({ ok: true, value }), (error: unknown): Settled<T> => ({ ok: false, error }));
}
function pgCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string' ? err.code : undefined;
}
function requireEnv(name: string): string {
  const v = process.env[name];
  if (typeof v !== 'string' || v.length === 0) throw new Error(`Missing required environment variable: ${name}`);
  return v;
}
function normalizeWinPath(input: string): string {
  return input.replace(/\\/g, '/').replace(/\/+$/, '').replace(/^([a-z]):\//, (_, d: string) => `${d.toUpperCase()}:/`);
}
function loadConfig(): LockConfig {
  const tag = requireEnv('PAYROLL_LOCKS_TAG');
  if (!/^[0-9a-f]{24}$/.test(tag)) throw new Error('PAYROLL_LOCKS_TAG must be 24 lowercase hex chars');
  const portRaw = requireEnv('PAYROLL_LOCKS_PORT');
  const port = Number(portRaw);
  if (!/^[0-9]{5}$/.test(portRaw) || !Number.isInteger(port) || port < 49152 || port > 65535) {
    throw new Error('PAYROLL_LOCKS_PORT must be a decimal port in 49152..65535');
  }
  const sysid = requireEnv('PAYROLL_LOCKS_SYSID');
  if (!/^[0-9]+$/.test(sysid)) throw new Error('PAYROLL_LOCKS_SYSID must contain digits only');
  const devRoot = existsSync('F:/Dev/Projects') ? 'F:/Dev' : 'E:/Dev';
  const expectedDataDir = normalizeWinPath(`${devRoot}/Temp/payroll-${tag}/data`);
  const dataDir = normalizeWinPath(requireEnv('PAYROLL_LOCKS_DIR'));
  if (dataDir !== expectedDataDir) {
    throw new Error(`PAYROLL_LOCKS_DIR must be ${devRoot}/Temp/payroll-<tag>/data`);
  }
  const adminPassword = requireEnv('PAYROLL_LOCKS_ADMIN_PASSWORD');
  const writerPassword = requireEnv('PAYROLL_LOCKS_WRITER_PASSWORD');
  if (requireEnv('DATABASE_APP_ROLE') !== APP_ROLE) throw new Error(`DATABASE_APP_ROLE must equal ${APP_ROLE}`);
  return {
    tag, port, sysid, dataDir, database: `payroll_${tag}`, adminUser: `admin_${tag}`, writerUser: `writer_${tag}`,
    adminPassword, writerPassword, writerAppName: `payroll_locks_writer_${tag}`,
  };
}
const clientOpts = (cfg: LockConfig, user: string, password: string, application_name: string) => ({
  host: HOST, port: cfg.port, database: cfg.database, user, password, ssl: false as const,
  connectionTimeoutMillis: CONN_TIMEOUT_MS, query_timeout: QUERY_TIMEOUT_MS, application_name, options: PG_OPTIONS,
});
async function openAdmin(cfg: LockConfig, suffix: string): Promise<Client> {
  const client = new Client(clientOpts(cfg, cfg.adminUser, cfg.adminPassword, `payroll_locks_${suffix}_${cfg.tag}`));
  await client.connect();
  try {
    await verifyCluster(client, cfg);
    return client;
  } catch (err) {
    await client.end();
    throw err;
  }
}
async function withAdmin<R>(cfg: LockConfig, suffix: string, fn: (c: Client) => Promise<R>): Promise<R> {
  const client = await openAdmin(cfg, suffix);
  let ok = false;
  try { const out = await fn(client); ok = true; return out; }
  finally { const res = await track(client.end()); if (ok && !res.ok) throw res.error; }
}
async function withTx<R>(client: Client, fn: (tx: TxControl) => Promise<R>): Promise<R> {
  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  let open = true;
  const finish = async (verb: 'COMMIT' | 'ROLLBACK'): Promise<void> => { if (!open) return; open = false; await client.query(verb); };
  try { return await fn({ commit: () => finish('COMMIT'), rollback: () => finish('ROLLBACK') }); }
  finally { if (open) await finish('ROLLBACK'); }
}
async function getPid(client: Client): Promise<number> {
  const pid = (await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid;
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) throw new Error('Invalid backend PID');
  return pid;
}
async function waitBlockedBy(obs: Client, blockedPid: number, blockerPid: number, label: string): Promise<void> {
  const deadline = Date.now() + OBSERVER_DEADLINE_MS;
  while (Date.now() < deadline) {
    const res = await obs.query<{ pids: number[] }>('SELECT pg_blocking_pids($1) AS pids', [blockedPid]);
    if (res.rows[0]?.pids.includes(blockerPid)) return;
  }
  throw new Error(`Timed out waiting for PID ${blockedPid} blocked by PID ${blockerPid} (${label})`);
}
async function expectLockNotAvailable(p: Promise<unknown>, label: string): Promise<void> {
  const settled = await track(p);
  if (settled.ok) throw new Error(`${label}: expected SQLSTATE 55P03, but query succeeded`);
  if (pgCode(settled.error) !== '55P03') throw settled.error;
}
const probeNowaitLocked = (probe: Client, query: string, params: readonly string[], label: string): Promise<void> =>
  withTx(probe, () => expectLockNotAvailable(probe.query(query, [...params]), label));

async function verifyCluster(admin: Client, cfg: LockConfig): Promise<void> {
  const info = await admin.query<{
    db: string; usr: string; addr: string; port: number; data_dir: string;
    listen_addrs: string; sysid: string; ver_num: number; iso: string;
  }>(`SELECT current_database() AS db, current_user AS usr, host(inet_server_addr()) AS addr,
    inet_server_port() AS port, current_setting('data_directory') AS data_dir,
    current_setting('listen_addresses') AS listen_addrs, (pg_control_system()).system_identifier::text AS sysid,
    current_setting('server_version_num')::int AS ver_num, current_setting('default_transaction_isolation') AS iso`);
  const row = info.rows[0];
  if (!row || row.db !== cfg.database || row.usr !== cfg.adminUser || row.addr !== HOST || row.port !== cfg.port ||
    normalizeWinPath(row.data_dir) !== cfg.dataDir || row.listen_addrs !== HOST || row.sysid !== cfg.sysid ||
    row.ver_num < 180000 || row.ver_num >= 190000 || row.iso !== 'read committed') {
    throw new Error('Cluster preflight identity mismatch');
  }
  const roles = await admin.query<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>(
    'SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = ANY($1::text[])', [[APP_ROLE, cfg.writerUser]],
  );
  if (roles.rows.length !== 2 || roles.rows.some((r) => r.rolsuper || r.rolbypassrls)) {
    throw new Error('Expected non-superuser, non-bypassrls app_user and writer roles');
  }
  const membership = await admin.query<{ app_member: boolean; app_set: boolean; tenant_member: boolean }>(
    `SELECT pg_has_role($1::name, $2::name, 'MEMBER'::text) AS app_member,
      pg_has_role($1::name, $2::name, 'SET'::text) AS app_set,
      pg_has_role($1::name, $3::name, 'MEMBER'::text) AS tenant_member`,
    [cfg.writerUser, APP_ROLE, TENANT_ROLE],
  );
  const m = membership.rows[0];
  if (!m || m.app_member !== true || m.app_set !== true || m.tenant_member !== true) {
    throw new Error('Expected writer role to have MEMBER+SET on app_user and membership in pospay_tenant');
  }
}
type ObserverRow = {
  pid: number;
  usename: string;
  datname: string;
  application_name: string;
  backend_type: string;
  state: string;
  started_at: string;
  backend_started_at: string;
};
async function verifyWriterClient(wc: PoolClient, cfg: LockConfig, expected?: WriterIdentity): Promise<WriterIdentity> {
  const row = (await wc.query<{
    db: string; login: string; usr: string; pid: number; app: string;
    addr: string | null; port: number | null; iso: string; started_at: string;
  }>(
    `SELECT current_database() AS db, session_user AS login, current_user AS usr,
      pg_backend_pid() AS pid, current_setting('application_name') AS app,
      host(inet_server_addr()) AS addr, inet_server_port() AS port,
      current_setting('transaction_isolation') AS iso,
      to_char(pg_postmaster_start_time() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS started_at`,
  )).rows[0];
  if (
    !row ||
    row.db !== cfg.database ||
    row.login !== cfg.writerUser ||
    row.usr !== cfg.writerUser ||
    !Number.isInteger(row.pid) ||
    row.pid <= 0 ||
    (expected && row.pid !== expected.pid) ||
    row.app !== cfg.writerAppName ||
    row.addr !== HOST ||
    row.port !== cfg.port ||
    row.iso !== 'read committed' ||
    typeof row.started_at !== 'string' ||
    row.started_at.length === 0 ||
    (expected && row.started_at !== expected.startedAt)
  ) {
    throw new Error('Writer checkout identity mismatch');
  }
  const observer = new Client(clientOpts(cfg, cfg.adminUser, cfg.adminPassword, `payroll_locks_observer_${cfg.tag}`));
  let observerError: unknown;
  observer.on('error', (err: Error) => {
    if (observerError === undefined) observerError = err;
  });
  let hasPrimaryError = false;
  try {
    await observer.connect();
    await verifyCluster(observer, cfg);
    const obs = await observer.query<ObserverRow>(
      `SELECT pid, usename, datname, application_name, backend_type, state,
        to_char(pg_postmaster_start_time() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS started_at,
        to_char(backend_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS backend_started_at
      FROM pg_stat_activity
      WHERE pid = $1 AND usename = $2 AND datname = $3 AND pid <> pg_backend_pid()`,
      [row.pid, cfg.writerUser, cfg.database],
    );
    if (observerError !== undefined) throw observerError;
    if (obs.rows.length !== 1) {
      throw new Error('Writer backend not uniquely visible in admin observer pg_stat_activity');
    }
    const obsRow = obs.rows[0];
    if (
      !obsRow ||
      obsRow.pid !== row.pid ||
      obsRow.usename !== cfg.writerUser ||
      obsRow.datname !== cfg.database ||
      obsRow.application_name !== cfg.writerAppName ||
      obsRow.backend_type !== 'client backend' ||
      obsRow.state !== 'idle' ||
      typeof obsRow.started_at !== 'string' ||
      obsRow.started_at.length === 0 ||
      obsRow.started_at !== row.started_at ||
      typeof obsRow.backend_started_at !== 'string' ||
      obsRow.backend_started_at.length === 0 ||
      (expected && (obsRow.started_at !== expected.startedAt || obsRow.backend_started_at !== expected.backendStartedAt))
    ) {
      throw new Error('Writer backend observer verification mismatch');
    }
    return { pid: row.pid, startedAt: row.started_at, backendStartedAt: obsRow.backend_started_at };
  } catch (err) {
    hasPrimaryError = true;
    throw err;
  } finally {
    const endResult = await track(observer.end());
    if (!hasPrimaryError) {
      if (observerError !== undefined) throw observerError;
      if (!endResult.ok) throw endResult.error;
    }
  }
}
async function verifyWriterSetLocalRole(wc: PoolClient, cfg: LockConfig): Promise<void> {
  let inTx = false;
  let hasPrimaryError = false;
  try {
    await wc.query('BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED');
    inTx = true;
    await wc.query('SET LOCAL ROLE app_user');
    const row = (await wc.query<{ usr: string; login: string; iso: string }>(
      "SELECT current_user AS usr, session_user AS login, current_setting('transaction_isolation') AS iso",
    )).rows[0];
    if (!row || row.usr !== APP_ROLE || row.login !== cfg.writerUser || row.iso !== 'read committed') {
      throw new Error('Writer SET LOCAL ROLE app_user verification mismatch');
    }
  } catch (err) {
    hasPrimaryError = true;
    throw err;
  } finally {
    if (inTx) {
      const rb = await track(wc.query('ROLLBACK'));
      if (!rb.ok && !hasPrimaryError) throw rb.error;
    }
  }
  const after = (await wc.query<{ usr: string; login: string; iso: string }>(
    "SELECT current_user AS usr, session_user AS login, current_setting('transaction_isolation') AS iso",
  )).rows[0];
  if (!after || after.usr !== cfg.writerUser || after.login !== cfg.writerUser || after.iso !== 'read committed') {
    throw new Error('Writer role did not reset after ROLLBACK');
  }
}
async function seedFixture(admin: Client): Promise<Fixture> {
  const [tenantId, actorId, secondUserId, profileId, secondProfileId, runId, slipA, slipB] = [
    randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(),
  ];
  const slipLow = slipA < slipB ? slipA : slipB;
  const slipHigh = slipA < slipB ? slipB : slipA;
  expect(slipLow < slipHigh).toBe(true);
  const fix: Fixture = { tenantId, actorId, profileId, runId, slipLow, slipHigh, key: randomUUID(), periodKey: `attendance-payroll:${tenantId}` };
  await withTx(admin, async (tx) => {
    await admin.query(`INSERT INTO tenants (id, name, slug, email, business_type, currency, status)
      VALUES ($1, 'Fixture Salon', $2, $3, 'salon', 'KWD', 'active')`, [tenantId, `salon-${tenantId}`, `tenant-${tenantId}@example.test`]);
    for (const user of [
      { id: actorId, email: `actor-${actorId}@example.test`, fullName: 'Fixture HR' },
      { id: secondUserId, email: `employee-${secondUserId}@example.test`, fullName: 'Fixture Employee 2' },
    ]) {
      await admin.query(`INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)
        VALUES ($1, $2, $3, $4, $5, 'hr_manager', 'company', true)`, [user.id, tenantId, user.email, randomUUID(), user.fullName]);
    }
    for (const profile of [
      { id: profileId, userId: actorId },
      { id: secondProfileId, userId: secondUserId },
    ]) {
      await admin.query('INSERT INTO employee_profiles (id, tenant_id, user_id) VALUES ($1, $2, $3)', [profile.id, tenantId, profile.userId]);
    }
    await admin.query(`INSERT INTO payroll_runs (id, tenant_id, run_no, payroll_year, payroll_month, status, review_version)
      VALUES ($1, $2, $3, 2026, 11, 'draft', 1)`, [runId, tenantId, `PR-${runId.slice(0, 12)}`]);
    for (const slip of [
      { id: slipHigh, profileId, userId: actorId, name: 'Fixture Employee' },
      { id: slipLow, profileId: secondProfileId, userId: secondUserId, name: 'Fixture Employee 2' },
    ]) {
      await admin.query(`INSERT INTO salary_slips (id, tenant_id, slip_no, employee_profile_id, user_id, employee_name,
        payroll_month, payroll_year, start_date, end_date, base_salary, payroll_run_id)
        VALUES ($1, $2, $3, $4, $5, $6, 11, 2026, '2026-11-01', '2026-11-30', '300.000', $7)`,
      [slip.id, tenantId, `SL-${slip.id.slice(0, 12)}`, slip.profileId, slip.userId, slip.name, runId]);
    }
    await tx.commit();
  });
  return fix;
}
function invokeReview(fix: Fixture, expectedPid: number, onEnter: () => void): Promise<NextResponse> {
  const req = new Request(`https://example.test/api/payroll-runs/${fix.runId}/review`, { method: 'POST', headers: { 'Idempotency-Key': fix.key } });
  return runPayrollWrite(
    { user: { tenantId: fix.tenantId, id: fix.actorId } }, req,
    { operation: 'payroll.review', resourceId: fix.runId, payload: { note: 'fixture' } },
    async ({ tx, tenantId, actorId, audit }) => {
      onEnter();
      if (tenantId !== fix.tenantId || actorId !== fix.actorId) throw new Error('Actor context mismatch');
      const idRow = (await tx.execute<{ usr: string; iso: string; pid: number }>(
        sql`SELECT current_user AS usr, current_setting('transaction_isolation') AS iso, pg_backend_pid() AS pid`,
      )).rows[0];
      if (!idRow || idRow.usr !== APP_ROLE || idRow.iso !== 'read committed' || idRow.pid !== expectedPid) {
        throw new Error(`Unexpected writer identity: usr=${idRow?.usr} iso=${idRow?.iso} pid=${idRow?.pid}`);
      }
      const upd = await tx.execute<{ review_version: number }>(
        sql`UPDATE payroll_runs SET review_version = review_version + 1 WHERE tenant_id = ${tenantId} AND id = ${fix.runId} RETURNING review_version`,
      );
      if (upd.rows.length !== 1 || upd.rows[0]?.review_version !== 2) throw new Error(`Unexpected review_version: ${upd.rows[0]?.review_version}`);
      await audit({ version: 2, reason: 'fixture' });
      return NextResponse.json({ id: fix.runId, reviewVersion: 2 });
    },
  );
}
async function withWriterBlocked(
  cfg: LockConfig, fix: Fixture, writerPid: number, lockSql: string, lockParams: readonly string[],
  label: string, whileBlocked: (observer: Client) => Promise<void>,
): Promise<{ settled: Settled<NextResponse>; entered: number }> {
  return withAdmin(cfg, 'holder', (holder) => withAdmin(cfg, 'observer', (observer) => withTx(holder, async (hTx) => {
    const holderPid = await getPid(holder);
    await holder.query(lockSql, [...lockParams]);
    let entered = 0;
    const writer = track(invokeReview(fix, writerPid, () => { entered += 1; }));
    try {
      await waitBlockedBy(observer, writerPid, holderPid, label);
      await whileBlocked(observer);
      await hTx.rollback();
      return { settled: await writer, entered };
    } finally {
      await hTx.rollback();
      await writer;
    }
  })));
}
async function expectSuccess(out: Settled<NextResponse>, fix: Fixture, entered: number): Promise<void> {
  if (!out.ok) throw out.error;
  expect(entered).toBe(1);
  expect(out.value.status).toBe(200);
  const body: unknown = await out.value.json();
  expect(body).toEqual({ id: fix.runId, reviewVersion: 2 });
}
async function assertLocksReleased(cfg: LockConfig, fix: Fixture): Promise<void> {
  await withAdmin(cfg, 'verify', (c) => withTx(c, async () => {
    const adv = await c.query<{ locked: boolean }>('SELECT pg_try_advisory_xact_lock(hashtextextended($1::text, 0)) AS locked', [fix.periodKey]);
    expect(adv.rows[0]?.locked).toBe(true);
    expect((await c.query<{ id: string }>(`${RUN_LOCK_SQL} NOWAIT`, [fix.tenantId, fix.runId])).rows).toEqual([{ id: fix.runId }]);
    const slips = await c.query<{ id: string }>('SELECT id FROM salary_slips WHERE tenant_id = $1 AND payroll_run_id = $2 ORDER BY id FOR UPDATE NOWAIT', [fix.tenantId, fix.runId]);
    expect(slips.rows.map((r) => r.id)).toEqual([fix.slipLow, fix.slipHigh]);
  }));
}

const describePg = process.env.PAYROLL_LOCKS_RUN === '1' ? describe : describe.skip;
describePg('runPayrollWrite PostgreSQL 18 lock ordering', () => {
  let cfg: LockConfig; let admin: Client | undefined; let writerPid = 0; let writerIdentity: WriterIdentity | undefined; let writerPoolError: unknown;
  const ready = (): { cfg: LockConfig; admin: Client } => { if (!admin) throw new Error('Suite not initialized'); return { cfg, admin }; };
  beforeAll(async () => {
    cfg = loadConfig();
    admin = await openAdmin(cfg, 'preflight');
    const pool = new Pool({ ...clientOpts(cfg, cfg.writerUser, cfg.writerPassword, cfg.writerAppName), max: 1, idleTimeoutMillis: 0 });
    pool.on('error', (err: Error) => { if (writerPoolError === undefined) writerPoolError = err; });
    mockWriterPool = pool;
    try {
      const wc = await pool.connect();
      let initialError = false;
      try {
        const initialIdentity = await verifyWriterClient(wc, cfg);
        await verifyWriterSetLocalRole(wc, cfg);
        const pinned = await verifyWriterClient(wc, cfg, initialIdentity);
        if (writerPoolError !== undefined) throw writerPoolError;
        writerIdentity = pinned;
        writerPid = pinned.pid;
        borrowVerifiedWriter = async (): Promise<PoolClient> => {
          const activePool = mockWriterPool;
          const expected = writerIdentity;
          if (!activePool || !expected || writerPid <= 0 || expected.pid !== writerPid) {
            throw new Error('Verified writer borrower is not initialized');
          }
          if (writerPoolError !== undefined) throw writerPoolError;
          const client = await activePool.connect();
          try {
            if (writerPoolError !== undefined) throw writerPoolError;
            await verifyWriterClient(client, cfg, expected);
            if (writerPoolError !== undefined) throw writerPoolError;
            return client;
          } catch (err) {
            try {
              client.release(true);
            } catch {
              // preserve verification failure
            }
            throw err;
          }
        };
      } catch (err) {
        initialError = true;
        throw err;
      } finally {
        if (initialError) {
          try {
            wc.release(true);
          } catch {
            // preserve initialization failure
          }
        } else {
          wc.release();
        }
      }
    } catch (err) {
      borrowVerifiedWriter = undefined;
      writerIdentity = undefined;
      writerPid = 0;
      const p = mockWriterPool;
      mockWriterPool = undefined;
      if (p) await track(p.end());
      throw err;
    }
  }, TIMEOUT_MS);
  afterAll(async () => {
    borrowVerifiedWriter = undefined;
    writerIdentity = undefined;
    writerPid = 0;
    const pool = mockWriterPool; mockWriterPool = undefined;
    const poolEnd = pool ? await track(pool.end()) : undefined;
    const c = admin; admin = undefined;
    const adminEnd = c ? await track(c.end()) : undefined;
    if (poolEnd && !poolEnd.ok) throw poolEnd.error;
    if (adminEnd && !adminEnd.ok) throw adminEnd.error;
    if (writerPoolError !== undefined) throw writerPoolError;
  }, TIMEOUT_MS);

  it('blocks on period barrier before locking run or reserving idempotency key', async () => {
    const r = ready(); const fix = await seedFixture(r.admin);
    const out = await withWriterBlocked(r.cfg, fix, writerPid, PERIOD_LOCK_SQL, [fix.periodKey], 'period barrier', () =>
      withAdmin(r.cfg, 'probe', (probe) => withTx(probe, async () => {
        expect((await probe.query<{ id: string }>(`${RUN_LOCK_SQL} NOWAIT`, [fix.tenantId, fix.runId])).rows).toEqual([{ id: fix.runId }]);
        await probe.query(PROBE_LOCK_TIMEOUT_SQL);
        expect((await probe.query(IDEMP_INSERT_SQL, [fix.tenantId, fix.key, fix.actorId])).rowCount).toBe(1);
      })));
    await expectSuccess(out.settled, fix, out.entered);
    await assertLocksReleased(r.cfg, fix);
  }, TIMEOUT_MS);

  it('holds period lock and idempotency reservation while waiting on run row', async () => {
    const r = ready(); const fix = await seedFixture(r.admin);
    await withAdmin(r.cfg, 'contender', (contender) => withTx(contender, async (cTx) => {
      const contenderState: { lock?: Promise<Settled<unknown>> } = {};
      try {
        const out = await withWriterBlocked(r.cfg, fix, writerPid, RUN_LOCK_SQL, [fix.tenantId, fix.runId], 'run row', async (observer) => {
          const contenderPid = await getPid(contender);
          contenderState.lock = track(contender.query(PERIOD_LOCK_SQL, [fix.periodKey]));
          await waitBlockedBy(observer, contenderPid, writerPid, 'contender on period lock');
          await withAdmin(r.cfg, 'probe', (probe) => withTx(probe, async () => {
            const probePid = await getPid(probe);
            await probe.query("SET LOCAL lock_timeout = '3000ms'");
            const probeInsert = track(probe.query(IDEMP_INSERT_SQL, [fix.tenantId, fix.key, fix.actorId]));
            try {
              await waitBlockedBy(observer, probePid, writerPid, 'same key');
              const res = await probeInsert;
              if (res.ok) throw new Error('Expected same-key insert to fail with 55P03');
              const code = pgCode(res.error);
              if (code !== '55P03') throw res.error;
            } finally {
              await probeInsert;
            }
          }));
        });
        await expectSuccess(out.settled, fix, out.entered);
        if (!contenderState.lock) throw new Error('Contender lock was not started');
        const cOut = await contenderState.lock;
        if (!cOut.ok) throw cOut.error;
        await cTx.rollback();
      } finally { if (contenderState.lock) await contenderState.lock; }
    }));
    await assertLocksReleased(r.cfg, fix);
  }, TIMEOUT_MS);

  it('locks run and lower salary slip before waiting on higher salary slip', async () => {
    const r = ready(); const fix = await seedFixture(r.admin);
    const out = await withWriterBlocked(r.cfg, fix, writerPid, SLIP_LOCK_SQL, [fix.tenantId, fix.slipHigh], 'higher slip', () =>
      withAdmin(r.cfg, 'probe', async (probe) => {
        await probeNowaitLocked(probe, `${SLIP_LOCK_SQL} NOWAIT`, [fix.tenantId, fix.slipLow], 'lower slip');
        await probeNowaitLocked(probe, `${RUN_LOCK_SQL} NOWAIT`, [fix.tenantId, fix.runId], 'payroll run');
      }));
    await expectSuccess(out.settled, fix, out.entered);
    await assertLocksReleased(r.cfg, fix);
  }, TIMEOUT_MS);

  it('leaves higher salary slip available while waiting on lower salary slip', async () => {
    const r = ready(); const fix = await seedFixture(r.admin);
    const out = await withWriterBlocked(r.cfg, fix, writerPid, SLIP_LOCK_SQL, [fix.tenantId, fix.slipLow], 'lower slip', () =>
      withAdmin(r.cfg, 'probe', async (probe) => {
        await probeNowaitLocked(probe, `${RUN_LOCK_SQL} NOWAIT`, [fix.tenantId, fix.runId], 'payroll run');
        await withTx(probe, async () => {
          expect((await probe.query<{ id: string }>(`${SLIP_LOCK_SQL} NOWAIT`, [fix.tenantId, fix.slipHigh])).rows).toEqual([{ id: fix.slipHigh }]);
        });
      }));
    await expectSuccess(out.settled, fix, out.entered);
    await assertLocksReleased(r.cfg, fix);
  }, TIMEOUT_MS);

  it('rejects with 403 and no receipt, mutation, reservation, or audit if role revoked while waiting', async () => {
    const r = ready(); const fix = await seedFixture(r.admin);
    const out = await withWriterBlocked(r.cfg, fix, writerPid, RUN_LOCK_SQL, [fix.tenantId, fix.runId], 'run row before revoke', () =>
      withAdmin(r.cfg, 'revoker', (revoker) => withTx(revoker, async (rTx) => {
        const revoked = await revoker.query<{ role: string }>(
          'UPDATE users SET role = $1 WHERE tenant_id = $2 AND id = $3 AND role = $4 RETURNING role',
          ['cashier', fix.tenantId, fix.actorId, 'hr_manager'],
        );
        expect(revoked.rowCount).toBe(1);
        expect(revoked.rows).toEqual([{ role: 'cashier' }]);
        await rTx.commit();
      })));
    if (!out.settled.ok) throw out.settled.error;
    expect(out.entered).toBe(0);
    expect(out.settled.value.status).toBe(403);
    const body = await out.settled.value.text();
    expect(body).not.toContain('reviewVersion');
    expect(body).not.toMatch(/"id"\s*:/);
    await withAdmin(r.cfg, 'check', (c) => withTx(c, async () => {
      expect((await c.query<{ review_version: number }>('SELECT review_version FROM payroll_runs WHERE tenant_id = $1 AND id = $2', [fix.tenantId, fix.runId])).rows).toEqual([{ review_version: 1 }]);
      expect((await c.query<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM idempotency_keys WHERE tenant_id = $1 AND key = $2', [fix.tenantId, fix.key])).rows[0]?.cnt).toBe(0);
      expect((await c.query<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM activity_logs WHERE tenant_id = $1 AND entity_id = $2', [fix.tenantId, fix.runId])).rows[0]?.cnt).toBe(0);
    }));
    await assertLocksReleased(r.cfg, fix);
  }, TIMEOUT_MS);

  it('acquires legacy commission cutover lock after period barrier and before locking payroll run or reserving idempotency key', async () => {
    const r = ready(); const fix = await seedFixture(r.admin);
    const cutoverLockSql = "SELECT pg_advisory_xact_lock(hashtext('salon_legacy_cutover_'::text || $1))";
    const out = await withWriterBlocked(r.cfg, fix, writerPid, cutoverLockSql, [fix.tenantId], 'legacy commission cutover lock', () =>
      withAdmin(r.cfg, 'probe', (probe) => withTx(probe, async () => {
        const periodProbe = await probe.query<{ locked: boolean }>(
          'SELECT pg_try_advisory_xact_lock(hashtextextended($1::text, 0)) AS locked',
          [fix.periodKey],
        );
        expect(periodProbe.rows[0]?.locked).toBe(false);
        expect((await probe.query<{ id: string }>(`${RUN_LOCK_SQL} NOWAIT`, [fix.tenantId, fix.runId])).rows).toEqual([{ id: fix.runId }]);
        await probe.query(PROBE_LOCK_TIMEOUT_SQL);
        expect((await probe.query(IDEMP_INSERT_SQL, [fix.tenantId, fix.key, fix.actorId])).rowCount).toBe(1);
      })));
    await expectSuccess(out.settled, fix, out.entered);
    await assertLocksReleased(r.cfg, fix);
    await withAdmin(r.cfg, 'verify', (c) => withTx(c, async () => {
      const cutoverReleased = await c.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_xact_lock(hashtext('salon_legacy_cutover_'::text || $1)) AS locked",
        [fix.tenantId],
      );
      expect(cutoverReleased.rows[0]?.locked).toBe(true);
    }));
  }, TIMEOUT_MS);

  const cutoverLock = "SELECT pg_advisory_xact_lock(hashtext('salon_legacy_cutover_'::text || $1))";

  async function assertNoReviewEffects(fix: Fixture): Promise<void> {
    const r = ready();
    const result = await r.admin.query(`SELECT review_version,
      (SELECT count(*)::int FROM idempotency_keys WHERE tenant_id = $1 AND key = $3) AS reservations,
      (SELECT count(*)::int FROM activity_logs WHERE tenant_id = $1 AND entity_id = $2) AS audits
      FROM payroll_runs WHERE tenant_id = $1 AND id = $2`, [fix.tenantId, fix.runId, fix.key]);
    expect(result.rows).toEqual([{ review_version: 1, reservations: 0, audits: 0 }]);
    await assertLocksReleased(r.cfg, fix);
    await withAdmin(r.cfg, 'cutover_probe', (probe) => withTx(probe, async () => {
      const out = await probe.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_xact_lock(hashtext('salon_legacy_cutover_'::text || $1)) AS locked",
        [fix.tenantId],
      );
      expect(out.rows).toEqual([{ locked: true }]);
    }));
  }

  async function revokeWhileBlocked(
    fix: Fixture, lock: string, params: string[], label: string,
  ): Promise<void> {
    const r = ready();
    const out = await withWriterBlocked(r.cfg, fix, writerPid, lock, params, label, async (observer) => {
      const revoked = await observer.query(
        "UPDATE users SET role = 'cashier' WHERE tenant_id = $1 AND id = $2 AND role = 'hr_manager' RETURNING role",
        [fix.tenantId, fix.actorId],
      );
      expect(revoked.rows).toEqual([{ role: 'cashier' }]);
    });
    if (!out.settled.ok) throw out.settled.error;
    expect(out.entered).toBe(0);
    expect(out.settled.value.status).toBe(403);
    expect(await out.settled.value.json()).toEqual({ error: 'Forbidden' });
    await assertNoReviewEffects(fix);
  }

  it('rejects a review when authority is revoked at the period barrier', async () => {
    const fix = await seedFixture(ready().admin);
    await revokeWhileBlocked(fix, PERIOD_LOCK_SQL, [fix.periodKey], 'period barrier before revoke');
  }, TIMEOUT_MS);

  it('rejects a review when authority is revoked while waiting on the higher slip', async () => {
    const fix = await seedFixture(ready().admin);
    await revokeWhileBlocked(fix, SLIP_LOCK_SQL, [fix.tenantId, fix.slipHigh], 'higher slip before revoke');
  }, TIMEOUT_MS);

  it('rejects a review when authority is revoked at the legacy cutover lock', async () => {
    const fix = await seedFixture(ready().admin);
    await revokeWhileBlocked(fix, cutoverLock, [fix.tenantId], 'cutover before revoke');
  }, TIMEOUT_MS);

  it('rolls back the review, audit and key when the callback throws after locking both slips', async () => {
    const r = ready();
    const fix = await seedFixture(r.admin);
    const abort = new Error('Fixture abort after review mutation');
    await withAdmin(r.cfg, 'abort_contender', (contender) => withTx(contender, async () => {
      const contenderPid = await getPid(contender);
      let pendingLock: Promise<Settled<unknown>> | undefined;
      try {
        const request = new Request(`https://example.test/api/payroll-runs/${fix.runId}/review`, {
          method: 'POST', headers: { 'Idempotency-Key': fix.key },
        });
        const review = runPayrollWrite(
          { user: { tenantId: fix.tenantId, id: fix.actorId } }, request,
          { operation: 'payroll.review', resourceId: fix.runId, payload: {} },
          async ({ tx, audit }) => {
            const updated = await tx.execute<{ review_version: number }>(sql`
              UPDATE payroll_runs SET review_version = 2
              WHERE tenant_id = ${fix.tenantId} AND id = ${fix.runId} RETURNING review_version
            `);
            expect(updated.rows).toEqual([{ review_version: 2 }]);
            await audit({ version: 2, reason: 'fixture abort' });
            pendingLock = track(contender.query(SLIP_LOCK_SQL, [fix.tenantId, fix.slipHigh]));
            await waitBlockedBy(r.admin, contenderPid, writerPid, 'higher slip held inside callback');
            throw abort;
          },
        );
        await expect(review).rejects.toBe(abort);
        const acquired = await pendingLock;
        if (!acquired) throw new Error('Contender lock was not started');
        if (!acquired.ok) throw acquired.error;
      } finally {
        await pendingLock;
      }
    }));
    await assertNoReviewEffects(fix);
  }, TIMEOUT_MS);
});
