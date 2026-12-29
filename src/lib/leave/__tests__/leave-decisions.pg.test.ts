/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Client, Pool } from 'pg'
import { NextRequest, type NextResponse } from 'next/server'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as s from '@/lib/db/schema'
import { applyJournaledMigration } from '@/lib/db/test-support/replay-migrations'
import { leaveResponse } from '../http'
import { previewRoster, writeRoster } from '@/lib/attendance/roster'
import { POST as processRun } from '@/app/api/payroll-runs/[id]/process/route'
import { PUT as transfer } from '@/app/api/users/[id]/scope/route'
import { previewLeave, submitLeave, withdrawLeave } from '../requests'
import { decideLeave, requestQueue } from '../decisions'
import { changeGrant } from '../approval-grants'
import { balance, adjustAllowance } from '../allowances'
import { stationPgUrl } from '../test-support/leave-overtime'

const url = process.env.SALON49_PG_URL
const suite = url ? describe : describe.skip

let pool: Pool
let ownerSession: { user: { id: string; tenantId: string; role: string } }
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: async () => ownerSession }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => pool, getSharedPool: () => pool }))
jest.mock('@/lib/db', () => ({
  get db() { return drizzle(pool, { schema: s }) },
  get withTenant() { return jest.requireActual('@/lib/db/tenant-context').withTenant },
  get withTenantTransaction() { return jest.requireActual('@/lib/db/tenant-context').withTenantTransaction }
}))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), notifyUserScopeChanged: jest.fn() }))

function options() {
  const connectionString = stationPgUrl()
  if (!/test/i.test(new URL(connectionString).pathname)) throw Error('SALON49_PG_URL must name a test database')
  return { connectionString, connectionTimeoutMillis: 5000, statement_timeout: 30000 }
}
async function setupDatabase() {
  process.env.DATABASE_APP_ROLE = 'app_user'
  const setup = new Client(options())
  try {
    await setup.connect()
    const { rows: [state] } = await setup.query("select to_regclass('public.leave_requests') ready,to_regclass('public.tenants') existing")
    if (state.ready) return
    if (state.existing) throw Error('Empty or fully migrated test database required')
    for (const { tag } of JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')).entries)
      await applyJournaledMigration({ exec: statement => setup.query(statement) }, tag)
  } finally { await setup.end() }
}

const userLock = /from "users".*order by "users"."id" for no key update/i
async function blocked(observer: Client, holder: number, waiter: number, statement: RegExp, done: () => boolean) {
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    if (done()) throw Error('Writer finished before the expected wait')
    const { rows: [row] } = await observer.query(`select query,pg_blocking_pids(pid) blockers from pg_stat_activity
      where pid=$1 and wait_event_type='Lock'`, [waiter])
    if (!row) continue
    expect(row.blockers).toEqual([holder])
    expect(row.query).toMatch(statement)
    return
  }
  throw Error('Expected lock not observed: ' + statement)
}

// edit first: remove decisions.ts refusal after insufficient(). Approval must no longer return the slices.
// approve then edit: remove allowances.ts expectedRevision comparison. The stale edit would reach insufficient days.
const cases = [
  ['edit first', 'balance'], ['approve then edit', 'expectedRevision'],
  ['double', 'users'], ['rollback', 'users'], ['overlap', 'users'], ['K first', 'balance'], ['D first', 'balance'],
  ['withdraw first', 'users'], ['approve first', 'users'], ['cancel retry', 'users'], ['reject retry', 'users'],
  ['publish then approve', 'rebind'], ['move then approve', 'branch'], ['approve then publish', 'coverage'],
  ['publish then submit', 'preview'], ['submit then publish', 'roster users'], ['revoke', 'authority'], ['transfer', 'destination'],
  ['payroll then approve', 'barrier'], ['payroll then cancel', 'barrier'], ['payroll then withdraw', 'barrier'],
  ['payroll then reject', 'barrier'], ['approve then payroll', 'barrier'],
] as const

// Negative controls by case label. Remove one guard in the coordinator's isolated run.
// users         leave/access.ts:82  startLeaveChange .for('no key update')
// barrier       leave/access.ts:78  if (dated) await lockAttendancePeriods(tx, tenantId)
// roster users  attendance/roster.ts:338  writeRoster .for('no key update')
// expectedRevision  leave/allowances.ts:168  if (before.revision !== input.expectedRevision) return stale()
// balance       leave/decisions.ts:141  if (refusal) return refusal
// rebind        leave/decisions.ts:158  await rebind(...)
// branch        leave/decisions.ts:139  if (roster.conflict) return failure(...)
// coverage      attendance/roster.ts:250  if (covered.length) refusal block
// preview       leave/requests.ts:132  if (result.previewRevision !== previewRevision) ...
// authority     leave/access.ts:56  return null on refused fresh approval permission
// destination   leave/access.ts:176  remove the first post-wait verify() by retaining before.
// The later verification still refuses stale authority, but 403 loses the required hidden 404.
async function runCase(mode: (typeof cases)[number][0], guard: (typeof cases)[number][1]) {
  const tenantId = randomUUID(), activityId = randomUUID(), K = randomUUID(), D = randomUUID(), owner = randomUUID()
  const employee = randomUUID(), accountId = randomUUID(), manager = randomUUID(), next = randomUUID(), typeId = randomUUID()
  const other = randomUUID(), definitionId = randomUUID(), run = randomUUID(), day = '2099-01-10'
  ownerSession = { user: { id: owner, tenantId, role: 'owner' } }
  const staff = { user: { id: employee, tenantId, accountId } }
  const approver = { user: { id: manager, tenantId } }
  const company = { mode: 'company' } as const
  const [observer, a, b, h, verify] = Array.from({ length: 5 }, () => new Client(options()))
  pool = new Pool({ ...options(), max: 1, idleTimeoutMillis: 0 })
  const monitor = drizzle(observer)
  const tag = 'pause_' + employee.replaceAll('-', '')
  let seeded = false, trigger = false
  const running: Promise<unknown>[] = []
  const begin = async (client: Client) => {
    await client.query('begin isolation level read committed')
    await client.query("select set_config('app.tenant_id',$1,true),set_config('app.branch_ids','*',true)", [tenantId])
    await client.query('set local role app_user')
    const { rows: [identity] } = await client.query('select current_user,pg_backend_pid() pid')
    expect(identity.current_user).toBe('app_user')
    return identity.pid as number
  }
  const db = (client: Client) => drizzle(client, { schema: s })
  const decision = (client: Client, id: string, action: 'approve' | 'cancel' | 'reject' = 'approve', key: string = randomUUID()) =>
    decideLeave(db(client), client === a && (mode === 'double' || mode === 'rollback' || mode === 'K first' || mode === 'D first')
      ? ownerSession : approver, mode === 'transfer' ? { mode: 'scoped', branchIds: [K] } : company, id, action === 'approve' ? { action, expectedVersion: 1 } :
      { action, expectedVersion: action === 'cancel' ? 2 : 1, reason: 'test' }, key)
  const withdraw = (client: Client, id: string) => withdrawLeave(db(client), staff, company, id, { expectedVersion: 1 }, randomUUID())
  const processPayroll = () => processRun(new NextRequest('http://localhost/', { method: 'POST' }), { params: Promise.resolve({ id: run }) })
  const ok = async (response: NextResponse) => {
    expect(response.status).toBe(200)
    return response.json()
  }
  try {
    await observer.connect()
    await monitor.transaction(async tx => {
      await tx.insert(s.tenants).values({ id: tenantId, name: tenantId, slug: 'test-' + tenantId, email: tenantId + '@example.test', businessType: 'retail' })
      await tx.insert(s.activities).values({ id: activityId, tenantId, name: 'Salon', businessType: 'salon', isDefault: true })
      for (const [id, code] of [[K, 'K'], [D, 'D']]) await tx.insert(s.branches).values({ tenantId, id, activityId, code, name: code })
      await tx.insert(s.accounts).values({ id: accountId, email: accountId + '@example.test', fullName: 'Test', passwordHash: randomUUID() })
      await tx.insert(s.accountTenants).values({ tenantId, accountId })
      for (const id of [owner, employee, manager, next]) {
        const scoped = id === next || mode === 'transfer' && id !== owner
        await tx.insert(s.users).values({
          tenantId, id, role: id === owner ? 'owner' : 'cashier', fullName: id,
          accountId: id === employee ? accountId : null, accessMode: scoped ? 'scoped' : 'company', email: id + '@example.test', passwordHash: randomUUID()
        })
        if (scoped) await tx.insert(s.userScopes).values({ tenantId, userId: id, branchId: id === next ? D : K })
      }
      for (const userId of [manager, next]) await tx.insert(s.leaveApprovalGrants).values({ tenantId, userId, updatedBy: owner, enabled: true, version: 1 })
      const [profile] = await tx.insert(s.employeeProfiles).values({ tenantId, userId: employee, employmentStatus: 'active' }).returning()
      for (const id of [typeId, other]) {
        await tx.insert(s.leaveTypes).values({ tenantId, id, name: id, paid: true, createdBy: owner })
        await tx.insert(s.leaveAllowances).values({ tenantId, userId: employee, typeId: id, calendarYear: 2099, openingDays: 3, createdBy: owner })
      }
      await tx.insert(s.attendancePolicies).values({ tenantId, updatedBy: owner, version: 1, graceMinutes: 0 })
      await tx.insert(s.attendanceShiftDefinitions).values({
        tenantId, branchId: mode === 'move then approve' ? D : K, id: definitionId,
        updatedBy: owner, version: 1, retired: false, name: 'Day', startTime: '10:00', endTime: '12:00'
      })
      await tx.insert(s.payrollRuns).values({ id: run, tenantId, runNo: 'R', payrollMonth: 1, payrollYear: 2099 })
      if (guard === 'barrier') await tx.insert(s.salarySlips).values({
        tenantId, userId: employee, employeeProfileId: profile.id, slipNo: 'S', employeeName: 'Employee',
        payrollRunId: run, payrollMonth: 1, payrollYear: 2099, startDate: '2099-01-01', endDate: '2099-01-31', baseSalary: '0',
      })
    })
    seeded = true
    await Promise.all([a.connect(), b.connect(), h.connect()])
    const routePid = (await pool.query('select pg_backend_pid() pid')).rows[0].pid
    await begin(a)
    const draft = async (branchId: string, type: string, startDate: string, endDate: string) => {
      const input = { branchId, typeId: type, startDate, endDate }
      const view = await ok(await previewLeave(db(a), staff, company, input))
      return { ...input, previewRevision: view.previewRevision }
    }
    const spend = mode === 'K first' || mode === 'D first'
    const initial = await draft(mode === 'D first' ? D : K, typeId, day, mode === 'overlap' ? day : '2099-01-11')
    const submit = (c: Client, input = initial) => submitLeave(db(c), staff, company, input, randomUUID())
    const overlap = mode === 'overlap' ? await draft(D, other, day, '2099-01-11') : undefined
    const noRequest = ['overlap', 'publish then submit', 'submit then publish'].includes(mode)
    let id = noRequest ? '' : (await ok(await submit(a))).id as string
    const second = spend ? (await ok(await submit(a, await draft(mode === 'K first' ? D : K, typeId, '2099-01-12', '2099-01-13')))).id : ''
    if (mode.includes('cancel')) await ok(await decision(a, id))
    const intent = {
      action: 'publish' as const, date: day, branchId: mode === 'move then approve' ? D : K, definitionId,
      definitionVersion: 1, userIds: [employee], offsets: []
    }
    const needsRoster = mode.includes('publish') || mode === 'move then approve'
    const revision = needsRoster ? (await ok(await previewRoster(db(a), ownerSession, company, intent))).previewRevision : undefined
    const publish = (c: Client) => writeRoster(db(c), ownerSession, company, { intent, previewRevision: revision, key: randomUUID() })
    await a.query('commit')
    const aPid = await begin(a), bPid = await begin(b)
    if (mode === 'edit first' || mode === 'approve then edit') {
      const editFirst = mode === 'edit first'
      const start = await balance(db(a), tenantId, { userId: employee, typeId, year: 2099 })
      expect(start.available).toBe(3)
      const edit = (client: Client) => adjustAllowance(db(client), ownerSession, start.id!, {
        deltaDays: -2, expectedRevision: start.revision!, reason: 'Correction',
      }, randomUUID())
      const first = await ok(editFirst ? await edit(a) : await decision(a, id))
      expect(first).toMatchObject(editFirst ? { available: 1 } : { id, state: 'approved', version: 2 })
      let done = false
      const waiting = leaveResponse(() => editFirst ? decision(b, id) : edit(b)).finally(() => { done = true })
      running.push(waiting)
      await blocked(observer, aPid, bPid, userLock, () => done)
      await a.query('commit')
      const reply = await waiting
      expect(reply.status).toBe(409)
      expect(await reply.json()).toEqual(editFirst
        ? { code: 'INSUFFICIENT_DAYS', slices: [{ year: 2099, days: 2, available: 1 }] }
        : { code: 'STALE_VERSION' })
      await b.query('rollback')
      await verify.connect()
      expect((await verify.query(`select r.state,m.kind,m.delta_days,
        (select count(*)::int from leave_dates where tenant_id=$1 and active) active,
        (select count(*)::int from activity_logs where tenant_id=$1) audits,
        (select count(*)::int from idempotency_keys where tenant_id=$1 and status='done') receipts,
        (select count(*)::int from leave_decision_notices where tenant_id=$1) notices
        from leave_requests r join leave_movements m on m.tenant_id=r.tenant_id where r.tenant_id=$1`, [tenantId])).rows)
        .toEqual([{ state: editFirst ? 'pending' : 'approved', kind: editFirst ? 'adjust' : 'debit',
          delta_days: -2, active: 2, audits: 2, receipts: 2, notices: editFirst ? 0 : 1 }])
      return
    }
    let holder = aPid, waiter = bPid, expected = userLock
    let first: Promise<NextResponse> | undefined, firstDone = false
    const retryKey = randomUUID()
    let originalReceipt: unknown
    const approval = { id, state: 'approved', version: 2, quantities: [{ year: 2099, deltaDays: -2 }] }
    const routeFirst = mode.startsWith('payroll then') || mode === 'transfer'
    let shiftId: string | undefined
    if (routeFirst) {
      const hPid = await begin(h)
      if (mode === 'transfer') {
        // Pause only this fixture's real scope route after its user update.
        await observer.query(`create function ${tag}() returns trigger language plpgsql as $$
          begin perform pg_advisory_xact_lock(hashtextextended(TG_ARGV[0],0)); return NEW; end $$;
          create trigger ${tag} after update on users for each row when (NEW.id='${employee}')
          execute function ${tag}('${tag}')`)
        trigger = true
        await h.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [tag])
        first = transfer(new NextRequest('http://localhost/', {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accessMode: 'scoped', branchIds: [D] })
        }), { params: Promise.resolve({ id: employee }) })
      } else {
        await h.query('select id from payroll_runs where tenant_id=$1 and id=$2 for update', [tenantId, run])
        first = processPayroll()
        expected = /pg_advisory_xact_lock_shared/i
      }
      holder = routePid
      running.push(first.finally(() => { firstDone = true }))
      await blocked(observer, hPid, holder, mode === 'transfer' ? /update "users"/i : /from "payroll_runs".*for update/i, () => firstDone)
    } else {
      const response = mode === 'withdraw first' ? await withdraw(a, id) :
        mode === 'revoke' ? await changeGrant(db(a), ownerSession, { userId: manager, enabled: false, expectedVersion: 1 }, randomUUID()) :
          mode === 'cancel retry' || mode === 'reject retry' ? await decision(a, id, mode === 'cancel retry' ? 'cancel' : 'reject', retryKey) :
            mode.startsWith('publish') || mode === 'move then approve' ? await publish(a) :
              noRequest ? await submit(a) : await decision(a, id)
      const receipt = await ok(response)
      if (mode === 'withdraw first') expect(receipt).toEqual({ id, state: 'withdrawn', version: 2 })
      else if (mode === 'revoke') expect(receipt).toMatchObject({ enabled: false, version: 2 })
      else if (mode.endsWith('retry')) {
        originalReceipt = receipt
        expect(receipt).toEqual(mode === 'cancel retry'
          ? { id, state: 'cancelled', version: 3, quantities: [{ year: 2099, deltaDays: 2 }] }
          : { id, state: 'rejected', version: 2, quantities: [] })
      } else if (mode.startsWith('publish') || mode === 'move then approve') {
        expect(receipt).toEqual({ id: expect.any(String), occurrenceIds: [receipt.id] })
        shiftId = receipt.id
      } else if (noRequest) {
        expect(receipt).toEqual({ id: expect.any(String), state: 'pending', version: 1 })
        id = receipt.id
      } else expect(receipt).toEqual(approval)
    }
    if (mode === 'approve then payroll') { waiter = routePid; expected = /pg_advisory_xact_lock\(/i }
    let done = false
    const result = leaveResponse(async () => mode === 'approve then payroll' ? processPayroll() :
      mode === 'overlap' ? submit(b, overlap) : mode === 'publish then submit' ? submit(b) :
        mode === 'approve then publish' || mode === 'submit then publish' ? publish(b) :
          mode === 'approve first' || mode === 'payroll then withdraw' ? withdraw(b, id) :
            mode === 'cancel retry' || mode === 'reject retry' ? decision(b, id, mode === 'cancel retry' ? 'cancel' : 'reject', retryKey) :
              decision(b, second || id, mode === 'payroll then cancel' ? 'cancel' : mode === 'payroll then reject' ? 'reject' : 'approve'))
      .finally(() => { done = true })
    running.push(result)
    await blocked(observer, holder, waiter, expected, () => done)
    if (first) {
      expect(firstDone).toBe(false)
      await h.query('commit')
      const committed = await ok(await first)
      if (mode === 'transfer') expect(committed).toMatchObject({ accessMode: 'scoped', grants: [{ branchId: D }] })
      else expect(committed).toMatchObject({ status: 'completed', submittedSlips: 1 })
    } else await a.query(mode === 'rollback' ? 'rollback' : 'commit')
    const reply = await result
    const code = spend ? 'INSUFFICIENT_DAYS' : mode === 'overlap' ? 'DATE_CONFLICT' :
      ['double', 'withdraw first', 'approve first'].includes(mode) ? 'REQUEST_STALE' :
        mode === 'move then approve' || mode === 'publish then submit' ? 'ROSTER_CHANGED' :
          mode === 'approve then publish' ? 'LEAVE_COVERED' : mode === 'transfer' ? 'LEAVE_UNAVAILABLE' :
            mode === 'revoke' ? 'LEAVE_FORBIDDEN' : mode === 'payroll then approve' || mode === 'payroll then cancel' ? 'PERIOD_PROTECTED' : null
    expect(reply.status).toBe(mode === 'transfer' ? 404 : mode === 'revoke' ? 403 : code ? 409 : 200)
    const body = await reply.json()
    if (spend) expect(body).toEqual({ code, slices: [{ year: 2099, days: 2, available: 1 }] })
    else if (mode === 'approve then publish') expect(body).toEqual({ code, conflicts: [{ userId: employee, workingDate: day }] })
    else if (code) expect(body).toEqual({ code })
    else if (mode.endsWith('retry')) {
      expect(reply.headers.get('Idempotent-Replay')).toBe('true')
      expect(body).toEqual(originalReceipt)
    } else if (mode === 'approve then payroll') expect(body).toMatchObject({ id: run, status: 'completed', submittedSlips: 1 })
    else if (mode === 'submit then publish') {
      expect(body).toEqual({ id: expect.any(String), occurrenceIds: [body.id] })
      shiftId = body.id
    } else if (mode === 'payroll then withdraw') expect(body).toEqual({ id, state: 'withdrawn', version: 2 })
    else if (mode === 'payroll then reject') expect(body).toEqual({ id, state: 'rejected', version: 2, quantities: [] })
    else expect(body).toEqual(approval)
    await b.query(reply.ok ? 'commit' : 'rollback')
    if (mode === 'submit then publish') {
      await begin(b)
      await ok(await decision(b, id))
      await b.query('commit')
    }
    if (mode === 'transfer') {
      await begin(b)
      const queue = await ok(await requestQueue(db(b), { user: { id: next, tenantId } }, { mode: 'scoped', branchIds: [D] }, { from: day, to: '2099-01-11' }))
      expect(queue).toMatchObject({ total: 1, requests: [{ id, decisionBranchId: D }] })
      await b.query('commit')
    }
    await verify.connect()
    const state = mode === 'publish then submit' ? null : mode === 'withdraw first' || mode === 'payroll then withdraw' ? 'withdrawn' :
      mode === 'cancel retry' ? 'cancelled' : mode === 'reject retry' || mode === 'payroll then reject' ? 'rejected' :
        ['transfer', 'revoke', 'overlap', 'payroll then approve', 'move then approve'].includes(mode) ? 'pending' : 'approved'
    const notices = state === 'cancelled' ? 2 : state === 'approved' || state === 'rejected' ? 1 : 0
    const events = (state ? 1 : 0) + (spend ? 1 : 0) + notices + (state === 'withdrawn' ? 1 : 0)
    const { rows: [facts] } = await verify.query(`select
      (select count(*)::int from leave_requests where tenant_id=$1) requests,
      (select count(*)::int from leave_dates where tenant_id=$1 and active) active,
      (select count(*)::int from leave_events where tenant_id=$1) events,
      (select count(*)::int from leave_decision_notices where tenant_id=$1) notices,
      (select count(*)::int from account_notifications where account_id=$2) inbox,
      (select count(*)::int from activity_logs where tenant_id=$1 and entity_type='leave_request') audits,
      (select count(*)::int from idempotency_keys where tenant_id=$1 and scope in
        ('leave.submit.v1','leave.withdraw.v1','leave.decision.v1') and status='done') receipts,
      (select count(*)::int from leave_movements where tenant_id=$1) movements,
      (select 3+coalesce(sum(delta_days),0)::int from leave_movements where tenant_id=$1 and type_id=$3) remaining`,
      [tenantId, accountId, typeId])
    expect(facts).toEqual({
      requests: spend ? 2 : state ? 1 : 0, active: spend ? 4 : mode === 'overlap' ? 1 : state === 'pending' || state === 'approved' ? 2 : 0,
      events, notices, inbox: notices, audits: events, receipts: events, movements: state === 'cancelled' ? 2 : state === 'approved' ? 1 : 0,
      remaining: state === 'approved' ? 1 : 3
    })
    if (state) expect((await verify.query('select state from leave_requests where tenant_id=$1 and id=$2', [tenantId, id])).rows).toEqual([{ state }])
    if (spend) expect((await verify.query('select state from leave_requests where tenant_id=$1 and id=$2', [tenantId, second])).rows).toEqual([{ state: 'pending' }])
    if (guard === 'rebind' || mode === 'submit then publish')
      expect((await verify.query('select occurrence_id from leave_dates where tenant_id=$1 and day=$2', [tenantId, day])).rows).toEqual([{ occurrence_id: shiftId }])
    if (guard === 'barrier') expect((await verify.query(
      'select user_id,status from salary_slips where tenant_id=$1 and payroll_run_id=$2', [tenantId, run]
    )).rows).toEqual([{ user_id: employee, status: 'submitted' }])
    if (guard === 'barrier') expect((await verify.query('select status from payroll_runs where tenant_id=$1', [tenantId])).rows).toEqual([{ status: 'completed' }])
    const published = ['publish then approve', 'move then approve', 'publish then submit', 'submit then publish'].includes(mode)
    expect((await verify.query('select id from attendance_occurrences where tenant_id=$1 and cancelled_at is null', [tenantId])).rows)
      .toHaveLength(published ? 1 : 0)
    if (mode === 'revoke') expect((await verify.query('select enabled from leave_approval_grants where tenant_id=$1 and user_id=$2',
      [tenantId, manager])).rows).toEqual([{ enabled: false }])
  } finally {
    await Promise.allSettled([a.end(), h.end()])
    await Promise.allSettled(running)
    await Promise.allSettled([b.end(), verify.end(), pool.end()])
    try {
      if (trigger) await observer.query(`drop trigger ${tag} on users; drop function ${tag}()`)
      if (seeded) await monitor.transaction(async tx => {
        await tx.delete(s.accountNotifications).where(eq(s.accountNotifications.accountId, accountId))
        for (const table of [s.leaveDecisionNotices, s.leaveMovements, s.leaveEvents, s.leaveDates, s.leaveRequests, s.leaveAllowances,
        s.leaveTypes, s.leaveApprovalGrants, s.activityLogs, s.idempotencyKeys, s.attendanceOccurrences, s.attendanceShiftDefinitions,
        s.attendancePolicies, s.salarySlips, s.payrollRuns, s.userScopes, s.employeeProfiles, s.users, s.accountTenants, s.branches, s.activities])
          await tx.delete(table).where(eq(table.tenantId, tenantId))
        await tx.delete(s.tenants).where(eq(s.tenants.id, tenantId))
        await tx.delete(s.accounts).where(eq(s.accounts.id, accountId))
      })
    } finally { await observer.end() }
  }
}

suite('leave decisions against PostgreSQL', () => {
  beforeAll(setupDatabase, 180000)
  test.each(cases)('%s (remove %s)', runCase, 90000)
})
