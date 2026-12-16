/** @jest-environment node */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Pool, type PoolClient } from 'pg'
import { NextRequest } from 'next/server'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import * as tenantContext from '@/lib/db/tenant-context'
import { applyJournaledMigration } from '@/lib/db/test-support/replay-migrations'
import { signingFixture } from '../test-support/fixtures'
import { POST as scan } from '@/app/api/attendance/clock/route'
import { POST as preview } from '@/app/api/attendance/past-corrections/preview/route'
import { POST as confirm } from '@/app/api/attendance/past-corrections/route'
import { POST as submitSlip } from '@/app/api/salary-slips/[id]/submit/route'
import { PUT as grant } from '@/app/api/attendance/past-grants/route'
import { POST as display } from '@/app/api/attendance/display-token/route'
import { reading } from '../test-support/attendance-controls'

const url = process.env.SALON413_PG_URL
const suite = url ? describe : describe.skip
const worker = new AsyncLocalStorage<{ id: string; pool: Pool; role?: 'owner' }>()
const tenantId = randomUUID()
const activityId = randomUUID()
const namespace = 'race_' + tenantId.replaceAll('-', '')
let admin: Pool
let left: Pool
let right: Pool
let db: ReturnType<typeof drizzle>
let manager: string
let other: string
let branchId: string

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => worker.getStore()!.pool, getSharedPool: () => admin }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), notifyUserScopeChanged: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: { id: worker.getStore()!.id, tenantId, role: worker.getStore()!.role } }),
}))

async function person(role: 'cashier' | 'manager' | 'owner' = 'cashier', id: string = randomUUID()) {
  await db.insert(schema.users).values({
    id, tenantId, role, fullName: role, accessMode: 'company',
    email: id + '@example.test', passwordHash: randomUUID(),
  })
  await db.insert(schema.employeeProfiles).values({ tenantId, userId: id, employmentStatus: 'active' })
  return id
}

async function branch(zone?: string) {
  const id = randomUUID()
  await db.insert(schema.branches).values({ id, tenantId, activityId, code: id.slice(0, 8), name: id, timezone: zone })
  return id
}

async function at(instant: string) {
  await admin.query(`UPDATE ${namespace}.instant SET value=$1`, [instant])
}

let tick = Date.parse('2026-12-12T10:00:00Z')
const advance = () => at(new Date(tick += 61000).toISOString())

type Handler = (request: Request) => Promise<Response>

async function send(pool: Pool, id: string, handler: Handler, body: object, key: string = randomUUID()) {
  const response = await worker.run({ id, pool }, () => handler(new Request('https://example.test/api/attendance', {
    method: handler === grant ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  })))
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  return { status: response.status, replay: response.headers.get('Idempotent-Replay'), body: await response.json() }
}


async function waitForWriter(blocker: number, kind: 'branch' | 'subject' | 'policy' | 'grant', until: number) {
  // Use a separate, autocommit observer so each poll sees current lock waits.
  while (Date.now() < until) {
    const waiting = await admin.query<{ pid: number }>(`SELECT pid FROM pg_stat_activity
      WHERE application_name=$1 AND wait_event_type='Lock' AND $2::int=ANY(pg_blocking_pids(pid))
        AND CASE $3::text WHEN 'branch' THEN wait_event='advisory'
          WHEN 'policy' THEN query ILIKE '%attendance_policies%for share%'
          WHEN 'grant' THEN query ILIKE '%attendance_past_grants%for update%'
          ELSE query ILIKE '%users%for no key update%' END`,
    [namespace, blocker, kind])
    if (waiting.rows.length === 1) return waiting.rows[0].pid
  }
  throw new Error(`Expected one ${kind} writer blocked by PID ${blocker}`)
}

async function waitForPeriodLock(blocker: number, mode: 'ShareLock' | 'ExclusiveLock', contender: Promise<unknown>) {
  // A writer that finishes before we release its blocker bypassed the barrier.
  let finished = false
  const done = () => { finished = true }
  void contender.then(done, done)
  const until = Date.now() + 10000
  while (!finished && Date.now() < until) {
    const waiting = await admin.query(`SELECT a.pid FROM pg_stat_activity a
      JOIN pg_locks l ON l.pid=a.pid
      WHERE a.application_name=$1 AND a.wait_event_type='Lock' AND a.wait_event='advisory'
        AND $2::int=ANY(pg_blocking_pids(a.pid)) AND NOT l.granted AND l.mode=$3
        AND l.locktype='advisory' AND l.objsubid=1
        AND (l.classid::bigint << 32 | l.objid::bigint)=hashtextextended($4,0)`,
    [namespace, blocker, mode, 'attendance-payroll:' + tenantId])
    if (waiting.rowCount === 1) return true
  }
  return false
}

suite('independent attendance writers on disposable local PostgreSQL', () => {
  beforeAll(async () => {
    if (!URL.canParse(url!)) throw new Error('Invalid disposable PostgreSQL connection')
    const target = new URL(url!)
    if (!['postgres:', 'postgresql:'].includes(target.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) ||
      [...target.searchParams.keys()].some(key => key !== 'sslmode')) {
      throw new Error('A disposable loopback PostgreSQL database is required')
    }
    admin = new Pool({ connectionString: url, max: 4 })
    const present = await admin.query("SELECT to_regclass('public.attendance_past_corrections') AS records")
    if (!present.rows[0].records) {
      const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8'))
      for (const { tag } of journal.entries) {
        await applyJournaledMigration({ exec: sql => admin.query(sql) }, tag)
      }
    }

    // Both pools see the same controlled database instant. No public clock or
    // cluster setting is replaced, including on a repeated run.
    await admin.query(`CREATE SCHEMA ${namespace};
      CREATE TABLE ${namespace}.instant (value timestamptz NOT NULL);
      INSERT INTO ${namespace}.instant VALUES ('2026-12-12T10:00:00Z');
      CREATE FUNCTION ${namespace}.clock_timestamp() RETURNS timestamptz LANGUAGE sql VOLATILE
        AS $$ SELECT value FROM ${namespace}.instant $$;
      GRANT USAGE ON SCHEMA ${namespace} TO app_user;
      GRANT SELECT ON ${namespace}.instant TO app_user`)
    const options = { connectionString: url, max: 10, application_name: namespace,
      options: `-c search_path=${namespace},public,pg_catalog -c statement_timeout=20000` }
    left = new Pool(options)
    right = new Pool(options)
    process.env.DATABASE_APP_ROLE = 'app_user'
    Object.assign(process.env, signingFixture())
    db = drizzle(admin)
    await db.insert(schema.tenants).values({
      id: tenantId, name: namespace, slug: 'race-' + tenantId, email: tenantId + '@example.test',
      businessType: 'retail', timezone: 'Asia/Kuwait',
    })
    await db.insert(schema.activities).values({ id: activityId, tenantId, name: 'Store', businessType: 'retail', isDefault: true })
    branchId = await branch()
    manager = await person('manager')
    other = await person('manager')
    await db.insert(schema.attendanceAreas).values({
      tenantId, branchId, latitude: 1, longitude: 2, updatedBy: manager, version: 1,
    })
    await db.insert(schema.attendancePolicies).values({ tenantId, updatedBy: manager, version: 1, lookbackDays: 7 })
    await db.insert(schema.attendancePastGrants).values([manager, other].map(userId => ({
      userId, tenantId, updatedBy: manager, version: 1, enabled: true,
    })))
  }, 180000)

  afterAll(async () => {
    await left?.end()
    await right?.end()
    await admin?.end()
  })

  const base = (userId: string) => ({ userId, branchId, reason: 'Missing', kind: 'clock_in',
    occurredAt: '2026-12-11T09:00:00+03:00' })
  async function ready(actor: string, body: object) {
    const response = await send(left, actor, preview, body)
    expect(response.status).toBe(200)
    return { ...body, previewRevision: response.body.previewRevision }
  }

  async function holdWindow<T>(run: (pid: number) => Promise<T>) {
    const blocker = await admin.connect()
    try {
      await blocker.query('BEGIN')
      const lock = await blocker.query('SELECT pg_backend_pid() pid, pg_advisory_xact_lock(hashtextextended($1,0))',
        ['attendance-window:' + tenantId + ':' + branchId])
      return await run(lock.rows[0].pid)
    } finally {
      await blocker.query('ROLLBACK')
      blocker.release()
    }
  }

  async function payrollRace() {
    await advance()
    const owner = await person('owner'), userId = await person(), id = randomUUID()
    const profile = await admin.query('SELECT id FROM employee_profiles WHERE tenant_id=$1 AND user_id=$2',
      [tenantId, userId])
    await db.insert(schema.salarySlips).values({
      id, tenantId, userId, employeeProfileId: profile.rows[0].id, slipNo: id, employeeName: 'Employee',
      payrollYear: 2026, payrollMonth: 12, startDate: '2026-12-01', endDate: '2026-12-31',
      baseSalary: '500.000', grossPay: '500.000', netPay: '500.000', status: 'draft',
    })
    const draft = await ready(manager, base(userId))
    const correct = () => send(left, manager, confirm, draft)
    async function submit(beforeCommit: (client: PoolClient) => Promise<void>) {
      // Observe the real submit transaction after its UPDATE and before Drizzle commits.
      // Both routes acquire their own locks. The observer never takes the period lock.
      const transact = tenantContext.withTenantTransaction
      const spy = jest.spyOn(tenantContext, 'withTenantTransaction').mockImplementationOnce((ctx, run) =>
        transact(ctx, async (tx, client) => {
          const result = await run(tx, client)
          await beforeCommit(client)
          return result
        }))
      try {
        const request = new NextRequest(`https://example.test/api/salary-slips/${id}/submit`, { method: 'POST' })
        const response = await worker.run({ id: owner, pool: right, role: 'owner' },
          () => submitSlip(request, { params: Promise.resolve({ id }) }))
        return { status: response.status, body: await response.json() }
      } finally {
        spy.mockRestore()
      }
    }
    return { correct, submit, userId, id }
  }

  test('past correction first: salary submission waits and sees the committed correction in its transaction', async () => {
    const { correct, submit, id, userId } = await payrollRace()
    let visible: { id: string }[] = []
    const { past, payroll, blocked } = await holdWindow(async pid => {
      const past = correct()
      const writer = await waitForWriter(pid, 'branch', Date.now() + 10000)
      const payroll = submit(async client => {
        visible = (await client.query<{ id: string }>(`SELECT c.id FROM salary_slips s
          JOIN attendance_past_corrections c ON c.tenant_id=s.tenant_id AND c.user_id=s.user_id
          JOIN attendance_records r ON r.tenant_id=c.tenant_id AND r.id=c.attendance_id
          WHERE s.tenant_id=$1 AND s.id=$2 AND s.status='submitted'
            AND r.clock_in_local_date BETWEEN s.start_date AND s.end_date`, [tenantId, id])).rows
      })
      const blocked = await waitForPeriodLock(writer, 'ExclusiveLock', payroll)
      return { past, payroll, blocked }
    })
    const [correction, slip] = await Promise.all([past, payroll])
    expect(blocked).toBe(true)
    expect(correction).toMatchObject({ status: 200 })
    expect(slip).toMatchObject({ status: 200, body: { id, userId, status: 'submitted' } })
    expect(visible).toEqual([{ id: correction.body.id }])
  }, 45000)

  test('salary submission first: past correction waits for commit and refuses the protected period', async () => {
    const { correct, submit, id, userId } = await payrollRace()
    let past: ReturnType<typeof correct> | undefined
    let blocked = false
    const payroll = await submit(async client => {
      const { rows: [writer] } = await client.query('SELECT pg_backend_pid() AS pid')
      past = correct()
      blocked = await waitForPeriodLock(writer.pid, 'ShareLock', past)
    })
    const correction = await past
    expect(blocked).toBe(true)
    expect(payroll).toMatchObject({ status: 200, body: { id, userId, status: 'submitted' } })
    expect(correction).toMatchObject({ status: 409, body: { code: 'PERIOD_PROTECTED' } })
    for (const table of ['attendance_past_corrections', 'attendance_records']) {
      expect((await admin.query(`SELECT id FROM ${table} WHERE tenant_id=$1 AND user_id=$2`,
        [tenantId, userId])).rows).toEqual([])
    }
  }, 45000)

  test('first recorder closes, second waits for subject then sees a stale interval', async () => {
    await advance()
    const userId = await person()
    const open = await send(left, manager, confirm, await ready(manager, base(userId)))
    expect(open.status).toBe(200)
    await advance()
    const body = { ...base(userId), kind: 'clock_out', expectedAttendanceId: open.body.attendanceId,
      occurredAt: '2026-12-11T11:00:00+03:00' }
    const a = await ready(manager, body), b = await ready(other, body)
    let winner, loser
    await holdWindow(async pid => {
      winner = send(left, manager, confirm, a)
      const first = await waitForWriter(pid, 'branch', Date.now() + 10000)
      loser = send(right, other, confirm, b)
      await waitForWriter(first, 'subject', Date.now() + 10000)
    })
    expect(await winner).toMatchObject({ status: 200 })
    expect(await loser).toMatchObject({ status: 409 })
    expect((await admin.query(`SELECT c.recorded_by FROM attendance_past_corrections c
      JOIN activity_logs a ON a.tenant_id=$1 AND a.entity_id=c.id
      WHERE c.tenant_id=$1 AND c.user_id=$2 AND c.kind='clock_out'`, [tenantId,userId])).rows)
      .toEqual([{ recorded_by: manager }])
  }, 45000)

  test('live opening wins the user lock and invalidates a previously empty adjacent gap', async () => {
    await advance()
    const userId = await person()
    const gap = await ready(manager, { userId, branchId, kind: 'visit', reason: 'Gap',
      startAt: '2026-12-11T11:00:00+03:00', endAt: '2026-12-11T12:00:00+03:00' })
    const challenge = await send(left, manager, display, { branchId })
    expect(challenge.status).toBe(200)
    let live, past
    await holdWindow(async pid => {
      live = send(left, userId, scan, { branchId, token: challenge.body.token,
        action: 'clock_in', reading: reading(new Date(tick).toISOString()) })
      const first = await waitForWriter(pid, 'branch', Date.now() + 10000)
      past = send(right, manager, confirm, gap)
      await waitForWriter(first, 'subject', Date.now() + 10000)
    })
    expect(await live).toMatchObject({ status: 200 })
    expect(await past).toMatchObject({ status: 409, body: { code: 'STALE_PREVIEW' } })
    expect(await send(right, manager, confirm, await ready(manager, { userId, branchId, kind: 'visit', reason: 'Gap',
      startAt: '2026-12-11T11:00:00+03:00', endAt: '2026-12-11T12:00:00+03:00' }))).toMatchObject({ status: 200 })
  }, 45000)

  test('a gap holding the subject lock commits before the waiting QR, preserving both sources', async () => {
    await advance()
    const userId = await person()
    const gap = await ready(manager, { userId, branchId, kind: 'visit', reason: 'Gap',
      startAt: '2026-12-11T11:00:00+03:00', endAt: '2026-12-11T12:00:00+03:00' })
    const challenge = await send(left, manager, display, { branchId })
    expect(challenge.status).toBe(200)
    const blocker = await admin.connect()
    let past, live
    try {
      await blocker.query('BEGIN')
      const lock = await blocker.query('SELECT pg_backend_pid() pid FROM attendance_policies WHERE tenant_id=$1 FOR UPDATE', [tenantId])
      past = send(left, manager, confirm, gap)
      const first = await waitForWriter(lock.rows[0].pid, 'policy', Date.now() + 10000)
      live = send(right, userId, scan, { branchId, token: challenge.body.token,
        action: 'clock_in', reading: reading(new Date(tick).toISOString()) })
      await waitForWriter(first, 'subject', Date.now() + 10000)
    } finally {
      await blocker.query('ROLLBACK')
      blocker.release()
    }
    expect(await past).toMatchObject({ status: 200 })
    expect(await live).toMatchObject({ status: 200 })
    expect((await admin.query(`SELECT c.kind FROM attendance_past_corrections c
      JOIN attendance_records r ON r.tenant_id=$1 AND r.user_id=c.user_id AND r.clock_in_at>=c.end_at
      WHERE c.tenant_id=$1 AND c.user_id=$2 AND r.clock_out_at IS NULL`, [tenantId,userId])).rows)
      .toEqual([{ kind: 'visit' }])
  }, 45000)

  test('owner revokes a personal grant while the confirmation waits on the recorder', async () => {
    await advance()
    const owner = await person('owner'), userId = await person(), recorder = await person('manager')
    await db.insert(schema.attendancePastGrants).values({
      tenantId, userId: recorder, enabled: true, version: 1, updatedBy: owner,
    })
    const draft = await ready(recorder, base(userId))
    const blocker = await admin.connect()
    let revoke, past
    try {
      await blocker.query('BEGIN')
      const lock = await blocker.query(`SELECT pg_backend_pid() pid FROM attendance_past_grants
        WHERE tenant_id=$1 AND user_id=$2 FOR UPDATE`, [tenantId,recorder])
      revoke = send(left, owner, grant, { userId: recorder, enabled: false, expectedVersion: 1 })
      const first = await waitForWriter(lock.rows[0].pid, 'grant', Date.now() + 10000)
      past = send(right, recorder, confirm, draft)
      await waitForWriter(first, 'subject', Date.now() + 10000)
    } finally {
      await blocker.query('ROLLBACK')
      blocker.release()
    }
    expect(await revoke).toMatchObject({ status: 200 })
    expect(await past).toMatchObject({ status: 403 })
  }, 45000)

  test.each(['midnight','revocation'])('rechecks %s after window wait', async change => {
    await advance()
    const userId = await person()
    const draft = await ready(other, base(userId))
    let response
    await holdWindow(async pid => {
      response = send(right, other, confirm, draft)
      await waitForWriter(pid, 'branch', Date.now() + 10000)
      if (change === 'midnight') {
        tick = Date.parse('2026-12-12T21:00:00Z')
        await at(new Date(tick).toISOString())
      }
      else await admin.query('UPDATE attendance_past_grants SET enabled=false WHERE tenant_id=$1 AND user_id=$2',
        [tenantId,other])
    })
    expect(await response).toMatchObject(change === 'midnight'
      ? { status: 409, body: { code: 'STALE_PREVIEW' } } : { status: 403 })
    expect((await admin.query('SELECT id FROM attendance_records WHERE tenant_id=$1 AND user_id=$2',
      [tenantId,userId])).rows).toHaveLength(0)
  }, 30000)
})
