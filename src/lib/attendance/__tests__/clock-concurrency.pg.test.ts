/** @jest-environment node */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { Client, Pool } from 'pg'
import { NextRequest } from 'next/server'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { applyJournaledMigration } from '@/lib/db/test-support/replay-migrations'
import { signingFixture } from '../test-support/fixtures'
import { POST as scan } from '@/app/api/attendance/clock/route'
import { POST as manual } from '@/app/api/attendance/manager-correction/route'
import { POST as revokeSessions } from '@/app/api/users/[id]/revoke-sessions/route'
import { POST as display } from '@/app/api/attendance/display-token/route'
import { PUT as configure } from '@/app/api/attendance/settings/route'
import { PUT as saveArea } from '@/app/api/attendance/area/route'
import { reading } from '../test-support/attendance-controls'
import { admitAttendance } from '../rate-limit'

const url = process.env.SALON413_PG_URL
const suite = url ? describe : describe.skip
const worker = new AsyncLocalStorage<{ id: string; pool: Pool }>()
const tenantId = randomUUID()
const activityId = randomUUID()
const namespace = 'race_' + tenantId.replaceAll('-', '')
const sqlStates: string[] = []
let admin: Pool
let left: Pool
let right: Pool
let db: ReturnType<typeof drizzle>
let manager: string
let other: string
let branchId: string
let second: string

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => worker.getStore()!.pool, getSharedPool: () => admin }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), notifyUserScopeChanged: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: { id: worker.getStore()!.id, tenantId } }),
}))

async function person(role: 'cashier' | 'manager' = 'cashier', id: string = randomUUID()) {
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
    method: handler === configure || handler === saveArea ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  })))
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  return { status: response.status, replay: response.headers.get('Idempotent-Replay'), body: await response.json() }
}

async function issue(id = branchId, pool = left) {
  const response = await send(pool, manager, display, { branchId: id })
  expect(response.status).toBe(200)
  return response.body as { token: string; window: { start: string; seconds: number } }
}

const action = (expectedAttendanceId?: string) => expectedAttendanceId
  ? { action: 'clock_out', expectedAttendanceId } : { action: 'clock_in' }
const qr = (token: string, expected?: string, branch = branchId) =>
  ({ branchId: branch, token, ...action(expected), reading: reading(new Date(tick).toISOString()) })
const correction = (employeeUserId: string, expected?: string, branch = branchId) =>
  ({ branchId: branch, employeeUserId, reason: 'Missed scan', ...action(expected) })

type Reply = Awaited<ReturnType<typeof send>>

async function waitForWriter(blocker: number, kind: 'branch' | 'subject', until: number, count = 1) {
  // Use a separate, autocommit observer so each poll sees current lock waits.
  while (Date.now() < until) {
    const waiting = await admin.query<{ pid: number }>(`SELECT pid FROM pg_stat_activity
      WHERE application_name=$1 AND wait_event_type='Lock' AND $2::int=ANY(pg_blocking_pids(pid))
        AND CASE WHEN $3='branch' THEN wait_event='advisory' ELSE query ILIKE '%users%for no key update%' END`,
    [namespace, blocker, kind])
    if (waiting.rows.length === count) return waiting.rows[0].pid
  }
  throw new Error(`Expected ${count} ${kind} writer(s) blocked by PID ${blocker}`)
}

function winner(pair: Reply[]) {
  expect(pair.map(r => r.status).sort()).toEqual([200, 409])
  return pair.find(r => r.status === 200)!.body.id as string
}

function retried(pair: Reply[]) {
  expect(pair.map(r => r.status)).toEqual([200, 200])
  expect(pair.filter(r => r.replay === 'true')).toHaveLength(1)
  expect(pair[0].body).toEqual(pair[1].body)
  return pair[0].body.id as string
}

async function check(userId: string, endpoints: number, open: number, audits?: number) {
  const params = [tenantId, userId]
  const { rows } = await admin.query(`
    SELECT count(*)::int AS total, count(*) FILTER (WHERE source='manual')::int AS manual,
      count(DISTINCT (attendance_id, action))::int AS unique_actions
    FROM attendance_window_consumptions WHERE tenant_id=$1 AND user_id=$2`, params)
  expect(rows[0]).toEqual({ total: endpoints, manual: audits ?? rows[0].manual, unique_actions: endpoints })
  const intervals = await admin.query(`SELECT count(*)::int AS total,
    count(*) FILTER (WHERE clock_out_at IS NULL)::int AS opened
    FROM attendance_records WHERE tenant_id=$1 AND user_id=$2`, params)
  expect(intervals.rows[0]).toEqual({ total: (endpoints + open) / 2, opened: open })
  const logs = await admin.query(`SELECT l.entity_id FROM activity_logs l
    JOIN attendance_records r ON r.tenant_id=$1 AND r.id=l.entity_id
    WHERE l.tenant_id=$1 AND r.user_id=$2 AND l.entity_type='attendance_record'`, params)
  expect(logs.rowCount).toBe(rows[0].manual)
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
    const present = await admin.query("SELECT to_regclass('public.attendance_records') AS records")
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
    // Capture SQLSTATE before the handlers translate database errors into HTTP responses.
    for (const pool of [left, right]) {
      pool.on('connect', client => {
        if (!(client instanceof Client)) throw new Error('Expected a PostgreSQL client')
        client.connection.on('errorMessage', ({ code }: { code: string }) => sqlStates.push(code))
      })
    }
    const [a, b] = await Promise.all([left, right].map(pool => pool.query('SELECT pg_backend_pid() AS pid, clock_timestamp() AS now')))
    expect(a.rows[0].pid).not.toBe(b.rows[0].pid)
    expect(a.rows[0].now.toISOString()).toBe(new Date(tick).toISOString())
    process.env.DATABASE_APP_ROLE = 'app_user'
    Object.assign(process.env, signingFixture())
    db = drizzle(admin)
    await db.insert(schema.tenants).values({
      id: tenantId, name: namespace, slug: 'race-' + tenantId, email: tenantId + '@example.test',
      businessType: 'retail', timezone: 'Asia/Kuwait',
    })
    await db.insert(schema.activities).values({ id: activityId, tenantId, name: 'Store', businessType: 'retail', isDefault: true })
    branchId = await branch()
    second = await branch('Asia/Dubai')
    manager = await person('manager')
    other = await person('manager')
    await db.insert(schema.attendanceAreas).values([branchId, second].map(id => ({
      tenantId, branchId: id, latitude: 1, longitude: 2, updatedBy: manager, version: 1,
    })))
  }, 180000)

  afterAll(async () => {
    await Promise.all([left?.end(), right?.end()])
    await admin?.end()
  })

  test('100 QR races: competing openings and closures, opposite actions, cross-branch, retries and key rotation', async () => {
    for (let i = 0; i < 100; i++) {
      await advance()
      const employee = await person()
      const mode = i % 5
      const { token } = await issue()
      let body = qr(token)
      if (mode === 1 || mode === 2) {
        const initial = await send(left, employee, scan, body)
        expect(initial.status).toBe(200)
        await advance()
        body = qr((await issue()).token, initial.body.id)
      }
      const alternative = mode === 2 ? qr(body.token) :
        mode === 3 ? qr((await issue(second)).token, undefined, second) : body
      const key = randomUUID()
      process.env.ATTENDANCE_QR_ACTIVE_KID = i % 2 ? 'first' : 'second'
      const pair = await Promise.all([
        send(left, employee, scan, body, key),
        send(right, employee, scan, alternative, mode === 4 ? key : randomUUID()),
      ])
      if (mode === 4) retried(pair)
      else winner(pair)
      const closing = mode === 1 || mode === 2
      await check(employee, closing ? 2 : 1, closing ? 0 : 1, 0)
    }
  }, 300000)

  test('30 employees consume a common challenge independently, counters admit exactly 12 of 20', async () => {
    await advance()
    const employees = await Promise.all(Array.from({ length: 30 }, () => person()))
    const { token } = await issue()
    const results = await Promise.all(employees.map((id, i) => send(i % 2 ? left : right, id, scan, qr(token))))
    expect(results.every(r => r.status === 200)).toBe(true)
    expect(new Set(results.map(r => r.body.id)).size).toBe(30)
    for (const employee of employees) await check(employee, 1, 1, 0)
    const id = await person()
    const tries = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      worker.run({ id, pool: i % 2 ? left : right }, () => admitAttendance({ user: { id, tenantId } }, 'attendance-scan'))))
    expect(tries.filter(r => r.ok)).toHaveLength(12)
    expect(tries.filter(r => !r.ok && r.status === 429 && Number(r.headers?.['Retry-After']) > 0)).toHaveLength(8)
    const counts = await admin.query(`SELECT attempts FROM attendance_rate_limits
      WHERE tenant_id=$1 AND user_id=$2 AND category='attendance-scan'`, [tenantId, id])
    expect(counts.rows).toEqual([{ attempts: 20 }])
  }, 90000)

  test('50 mixed races: both actions, competing managers, opposite actions, branches and identical retries', async () => {
    for (let i = 0; i < 50; i++) {
      await advance()
      const employee = await person()
      const mode = i % 7
      const closing = mode === 1 || mode === 3 || mode === 4
      let expected: string | undefined
      if (closing) {
        const start = await send(left, manager, manual, correction(employee))
        expect(start.status).toBe(200)
        expected = start.body.id
        await advance()
      }
      const competing = mode === 2 || mode === 3
      const retry = mode === 6
      const key = randomUUID()
      const first = correction(employee, expected, mode === 5 ? second : branchId)
      const token = competing || retry ? '' : (await issue()).token
      const pair = await Promise.all([
        send(left, manager, manual, first, key),
        retry ? send(right, manager, manual, first, key) :
          competing ? send(right, other, manual, first) :
            send(right, employee, scan, qr(token, mode === 4 ? undefined : expected)),
      ])
      const id = retry ? retried(pair) : winner(pair)
      if (closing) expect(id).toBe(expected)
      const manualWon = pair[0].status === 200 || competing
      await check(employee, closing ? 2 : 1, closing ? 0 : 1, Number(closing) + Number(manualWon))
    }
  }, 240000)

  test.each(['qr', 'manual'])('a stale %s close cannot capture a replacement interval', async source => {
    await advance()
    const employee = await person()
    const start = await send(left, manager, manual, correction(employee))
    expect(start.status).toBe(200)
    await advance()
    const closed = await send(left, manager, manual, correction(employee, start.body.id))
    expect(closed.status).toBe(200)
    await advance()
    // Display takes the same branch key, so issue before holding it.
    const token = source === 'qr' ? (await issue()).token : ''
    const staleClose = (challenge: string) => source === 'qr'
      ? send(left, employee, scan, qr(challenge, start.body.id))
      : send(left, manager, manual, correction(employee, start.body.id))
    const lock = await admin.connect()
    const pending: Promise<Reply>[] = []
    let replies: Reply[]
    try {
      await lock.query('BEGIN')
      const blocker = await lock.query('SELECT pg_backend_pid() AS pid, pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`attendance-window:${tenantId}:${branchId}`])
      // The replacement holds the employee while waiting for our branch key.
      // Release only once the stale close is itself blocked by the replacement.
      const until = Date.now() + 4000
      pending.push(send(right, other, manual, correction(employee)))
      const writer = await waitForWriter(blocker.rows[0].pid, 'branch', until)
      pending.push(staleClose(token))
      await waitForWriter(writer, 'subject', until)
    } finally {
      await lock.query('ROLLBACK')
      lock.release()
      replies = await Promise.all(pending)
    }
    const [replacement, stale] = replies
    expect(replacement.status).toBe(200)
    expect(replacement.body.id).not.toBe(start.body.id)
    expect(stale).toMatchObject({ status: 409, body: { code: 'WINDOW_ALREADY_USED' } })
    // A new window removes the consumption guard and exercises the interval ID check.
    await advance()
    const fresh = source === 'qr' ? (await issue()).token : ''
    expect(await staleClose(fresh)).toMatchObject({ status: 409, body: { code: 'ATTENDANCE_CHANGED' } })
    const open = await admin.query('SELECT id FROM attendance_records WHERE tenant_id=$1 AND user_id=$2 AND clock_out_at IS NULL',
      [tenantId, employee])
    expect(open.rows).toEqual([{ id: replacement.body.id }])
    await check(employee, 3, 1, 3)
  })

  test('display refresh, rotation changes and first manual writes coordinate the same window', async () => {
    for (const mode of ['refresh', 'configure-display', 'configure-manual', 'display-manual']) {
      await advance()
      const id = await branch()
      const employee = await person()
      const setting = { branchId: id, scope: 'branch', rotationSeconds: 45 }
      const [one, two] = await Promise.all([
        mode.startsWith('configure') ? send(left, other, configure, setting) : send(left, manager, display, { branchId: id }),
        mode.endsWith('manual') ? send(right, other, manual, correction(employee, undefined, id)) :
          send(right, manager, display, { branchId: id }),
      ])
      expect([one.status, two.status]).toEqual([200, 200])
      const current = await issue(id)
      for (const response of [one, two]) {
        if (response.body.window) {
          expect(response.body.window).toEqual(current.window)
          expect(response.body.token === current.token).toBe(true)
        }
      }
      if (mode.endsWith('manual')) {
        const used = await admin.query(`SELECT window_start, window_seconds FROM attendance_window_consumptions
          WHERE tenant_id=$1 AND branch_id=$2 AND user_id=$3`, [tenantId, id, employee])
        expect(used.rows).toEqual([{ window_start: new Date(current.window.start), window_seconds: current.window.seconds }])
        await check(employee, 1, 1, 1)
      }
      if (mode.startsWith('configure')) {
        await advance()
        expect((await issue(id)).window.seconds).toBe(45)
      }
    }
  }, 30000)

  test('first writers wait on the same branch key before creating its settings', async () => {
    await advance()
    await issue() // Establish the tenant default on a different branch even when run alone.
    const id = await branch()
    const employee = await person()
    const supervisor = await person('manager')
    const editor = await person('manager')
    const lock = await admin.connect()
    const pending: Promise<Reply>[] = []
    let replies: Reply[]
    try {
      await lock.query('BEGIN')
      const blocker = await lock.query('SELECT pg_backend_pid() AS pid, pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`attendance-window:${tenantId}:${id}`])
      pending.push(
        send(left, manager, display, { branchId: id }),
        send(right, manager, display, { branchId: id }),
        send(left, other, configure, { scope: 'branch', branchId: id, rotationSeconds: 45 }),
        send(right, supervisor, manual, correction(employee, undefined, id)),
        send(left, editor, saveArea, { branchId: id, latitude: 1, longitude: 2, expectedVersion: 0 }),
      )
      const until = Date.now() + 10000
      for (;;) {
        const waiting = await admin.query(`SELECT pid FROM pg_stat_activity WHERE application_name=$1
          AND $2::int=ANY(pg_blocking_pids(pid)) AND wait_event='advisory'`, [namespace, blocker.rows[0].pid])
        if (waiting.rowCount === pending.length) break
        if (Date.now() >= until) throw new Error(`Only ${waiting.rowCount} writers waiting on the branch key`)
        await delay(10)
      }
      // The settings writer must already protect updated_by against a concurrent
      // correction's user lock before it takes the branch lock.
      const actor = await lock.query('SELECT id FROM users WHERE tenant_id=$1 AND id=$2 FOR UPDATE SKIP LOCKED',
        [tenantId, other])
      expect(actor.rows).toEqual([])
      const areaActor = await lock.query('SELECT id FROM users WHERE tenant_id=$1 AND id=$2 FOR UPDATE SKIP LOCKED',
        [tenantId, editor])
      expect(areaActor.rows).toEqual([])
    } finally {
      await lock.query('ROLLBACK')
      lock.release()
      replies = await Promise.all(pending)
    }
    expect(replies.map(reply => reply.status)).toEqual([200, 200, 200, 200, 200])
    expect(replies[0].body.token === replies[1].body.token).toBe(true)
    expect(replies[0].body.window).toEqual(replies[1].body.window)
    await check(employee, 1, 1, 1)
  }, 30000)

  test('manager correction and session revocation lock the lower-id employee before the manager', async () => {
    await advance()
    const [targetId, actorId] = [randomUUID(), randomUUID()].sort()
    const employee = await person('cashier', targetId)
    const actor = await person('manager', actorId)
    expect(employee < actor).toBe(true)
    sqlStates.length = 0

    async function waitForLock(blocker: number, mode: 'update' | 'no key update') {
      const until = Date.now() + 10000
      while (Date.now() < until) {
        const waiting = await admin.query<{ pid: number }>(`SELECT pid FROM pg_stat_activity
          WHERE application_name=$1 AND $2::int=ANY(pg_blocking_pids(pid)) AND query ILIKE $3`,
        [namespace, blocker, '%users%for ' + mode + '%'])
        if (waiting.rows.length === 1) return waiting.rows[0].pid
        await delay(10)
      }
      throw new Error('No user lock wait observed for ' + mode)
    }

    // Queue revoke first on T, then correction behind revoke. Once T is released,
    // an early KEY SHARE on A would block revoke while correction waits for T.
    const lock = await admin.connect()
    let revoke: Promise<Response> | undefined
    let punch: Promise<Reply> | undefined
    try {
      await lock.query('BEGIN')
      const blocker = await lock.query('SELECT pg_backend_pid() AS pid FROM users WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
        [tenantId, employee])
      revoke = worker.run({ id: actor, pool: left }, () => revokeSessions(
        new NextRequest(`https://example.test/api/users/${employee}/revoke-sessions`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
        }), { params: Promise.resolve({ id: employee }) }))
      const revoker = await waitForLock(blocker.rows[0].pid, 'update')
      punch = send(right, actor, manual, correction(employee))
      await waitForLock(revoker, 'no key update')
    } finally {
      await lock.query('ROLLBACK')
      lock.release()
      await Promise.all([revoke, punch])
    }
    expect(sqlStates).not.toContain('40P01')
    const response = await revoke
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true })
    expect(await punch).toMatchObject({ status: 200, body: {
      employeeUserId: employee, action: 'clock_in', status: 'clocked_in', source: 'manual',
    } })
    const versions = await admin.query(`SELECT id, session_version FROM users
      WHERE tenant_id=$1 AND id IN ($2, $3) ORDER BY id`, [tenantId, employee, actor])
    expect(versions.rows).toEqual([{ id: employee, session_version: 1 }, { id: actor, session_version: 0 }])
    await check(employee, 1, 1, 1)
  }, 30000)

  test.each(['first', 'replace', 'expire'])('%s area vs both QR actions, in both queue orders', async mode => {
    for (const closing of [false, true]) for (const saveFirst of [false, true]) {
      await advance()
      const id = await branch()
      const editor = await person('manager')
      const employee = await person()
      const start = closing ? await send(left, manager, manual, correction(employee, undefined, id)) : undefined
      if (start) expect(start.status).toBe(200)
      await advance()
      const area = { branchId: id, latitude: 1, longitude: 2, expectedVersion: 0 }
      if (mode !== 'first') expect((await send(left, editor, saveArea, area)).status).toBe(200)
      const update = mode === 'first' ? area : { ...area, latitude: 3, radiusM: 25, expectedVersion: 1 }
      const body = qr((await issue(id)).token, start?.body.id, id)
      const lock = await admin.connect()
      const pending: Promise<Reply>[] = []
      try {
        await lock.query('BEGIN')
        const blocker = await lock.query('SELECT pg_backend_pid() AS pid, pg_advisory_xact_lock(hashtextextended($1,0))',
          [`attendance-window:${tenantId}:${id}`])
        const save = () => send(left, editor, saveArea, update)
        const punch = () => send(right, employee, scan, body)
        for (const launch of saveFirst ? [save, punch] : [punch, save]) {
          pending.push(launch())
          await waitForWriter(blocker.rows[0].pid, 'branch', Date.now() + 8000, pending.length)
        }
        expect((await lock.query('SELECT id FROM users WHERE tenant_id=$1 AND id IN ($2,$3) FOR UPDATE SKIP LOCKED',
          [tenantId, employee, editor])).rows).toEqual([])
        expect((await lock.query('SELECT id FROM attendance_qr_settings WHERE tenant_id=$1 AND branch_id IS NULL FOR UPDATE SKIP LOCKED',
          [tenantId])).rows).toEqual([])
        if (closing) expect((await lock.query('SELECT id FROM attendance_records WHERE tenant_id=$1 AND user_id=$2 FOR UPDATE SKIP LOCKED',
          [tenantId, employee])).rowCount).toBe(1)
        if (mode === 'expire') await advance()
      } finally {
        await lock.query('ROLLBACK')
        lock.release()
      }
      const replies = await Promise.all(pending)
      const [saved, scanned] = saveFirst ? replies : replies.reverse()
      expect(saved.status).toBe(200)
      const refusal = mode === 'expire' ? 'QR_EXPIRED' : mode === 'first'
        ? (saveFirst ? null : 'AREA_UNSET') : (saveFirst ? 'OUTSIDE_AREA' : null)
      if (refusal) expect(scanned.body.code).toBe(refusal)
      else expect(scanned.status).toBe(200)
      const checked = await admin.query("SELECT area_version FROM attendance_window_consumptions WHERE tenant_id=$1 AND user_id=$2 AND source='qr'",
        [tenantId, employee])
      expect(checked.rows).toEqual(refusal ? [] : [{ area_version: 1 }])
    }
  }, 120000)

  test('overlapping manager and employee identities use a deterministic user lock order', async () => {
    await advance()
    const pair = await Promise.all([
      send(left, manager, manual, correction(other)),
      send(right, other, manual, correction(manager)),
    ])
    expect(pair.map(r => r.status)).toEqual([200, 200])
    await check(manager, 1, 1, 1)
    await check(other, 1, 1, 1)
  }, 30000)

  test.each(['clock_in', 'clock_out'])('blocked %s uses the Dubai date after the subject lock', async actionName => {
    const employee = await person()
    const closing = actionName === 'clock_out'
    const day = closing ? '2026-12-14' : '2026-12-13'
    await at(day + 'T19:58:00Z')
    const initial = closing ? await send(left, manager, manual, correction(employee, undefined, second)) : undefined
    if (initial) expect(initial.status).toBe(200)
    await at(day + 'T19:59:59.999Z')
    const lock = await admin.connect()
    const key = randomUUID()
    let pending: Promise<Reply> | undefined
    try {
      await lock.query('BEGIN')
      const blocker = await lock.query('SELECT pg_backend_pid() AS pid FROM users WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
        [tenantId, employee])
      pending = send(right, manager, manual, {
        ...correction(employee, initial?.body.id, second), occurredAt: day + 'T19:59:59.999Z',
      }, key)
      const until = Date.now() + 10000
      for (;;) {
        const waiting = await admin.query(`SELECT pid FROM pg_stat_activity WHERE application_name=$1
          AND $2::int=ANY(pg_blocking_pids(pid)) AND query ILIKE '%users%for no key update%'`,
        [namespace, blocker.rows[0].pid])
        if (waiting.rowCount) break
        if (Date.now() >= until) throw new Error('No subject lock wait observed')
        await delay(10)
      }
      await at(day + 'T20:00:00Z')
    } finally {
      await lock.query('ROLLBACK')
      lock.release()
    }
    expect(await pending).toMatchObject({ status: 422, body: { code: 'CORRECTION_OUTSIDE_BUSINESS_DAY' } })
    const retained = await admin.query('SELECT status FROM idempotency_keys WHERE tenant_id=$1 AND key=$2', [tenantId, key])
    expect(retained.rows).toEqual([])
    await check(employee, Number(closing), Number(closing), Number(closing))
    const midnight = await send(left, manager, manual, {
      ...correction(employee, initial?.body.id, second), occurredAt: day + 'T20:00:00.000Z',
    })
    expect(midnight).toMatchObject({ status: 200, body: {
      timeZone: 'Asia/Dubai', localTime: '00:00:00.000', recordedAt: day + 'T20:00:00.000Z',
    } })
  }, 30000)
})
