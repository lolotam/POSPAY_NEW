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
import { decideLeave } from '../decisions'
import { changeGrant } from '../approval-grants'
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
import { readAttendanceFacts } from '@/lib/attendance/results'
import { previewPastCorrection, writePastCorrection } from '@/lib/attendance/past-correction'
import { previewLeave, submitLeave } from '../requests'
import { decideOvertime, overtimeSource } from '../overtime'

// Each label names a single production guard. Removing it must lose the
// observed wait or the required rejection, never change the fixture.
// users: leave/access.ts:82 startLeaveChange .for('no key update')
// barrier: leave/access.ts:78 if (dated) await lockAttendancePeriods(...)
// revision: leave/overtime.ts:125 remove the whole if (current.sourceRevision !== sourceRevision || current.covered) refusal
// pending: leave/overtime.ts:126 if (current.pending) throw ...
// authority: leave/access.ts:56 leaveAccess return null after refused permission
// correction: attendance/access.ts:99 authorizeAttendance .for('no key update')
const cases = [
  ['payroll first', 'barrier'], ['overtime then payroll', 'barrier'],
  ['rollback', 'users'], ['duplicate', 'users'], ['revoke', 'authority'],
  ['leave approval', 'revision'], ['leave cancellation', 'revision'], ['submission', 'pending'],
  ['overtime then submit', 'users'], ['pending then approve', 'pending'],
  ...Array.from({ length: 50 }, (_, i) => [i % 2 ? 'correction first' : 'overtime first',
    i % 2 ? 'revision' : 'correction', i] as const),
] as const

const testCases = cases.map(([mode, guard], index) => ({ mode, guard, index }))

async function runCase({ mode, guard }: (typeof testCases)[number]) {
  const tenantId = randomUUID(), activityId = randomUUID(), K = randomUUID(), D = randomUUID(), owner = randomUUID()
  const employee = randomUUID(), accountId = randomUUID(), manager = randomUUID(), next = randomUUID(), typeId = randomUUID()
  const other = randomUUID(), definitionId = randomUUID(), run = randomUUID(), day = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10)
  const year = Number(day.slice(0, 4)), month = Number(day.slice(5, 7))
  ownerSession = { user: { id: owner, tenantId, role: 'owner' } }
  const staff = { user: { id: employee, tenantId, accountId } }
  const approver = { user: { id: manager, tenantId } }
  const company = { mode: 'company' } as const
  const [observer, a, b, h, verify] = Array.from({ length: 5 }, () => new Client(options()))
  pool = new Pool({ ...options(), max: 1, idleTimeoutMillis: 0 })
  const monitor = drizzle(observer)
  let seeded = false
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
  const processPayroll = () => processRun(new NextRequest('http://localhost/', { method: 'POST' }), { params: Promise.resolve({ id: run }) })
  const ok = async (response: NextResponse) => {
    expect(response.status).toBe(200)
    return response.json()
  }
  try {
    await observer.connect()
    await monitor.transaction(async tx => {
      await tx.insert(s.tenants).values({ id: tenantId, name: tenantId, slug: 'test-' + tenantId, email: tenantId + '@example.test', businessType: 'retail', timezone: 'UTC' })
      await tx.insert(s.activities).values({ id: activityId, tenantId, name: 'Salon', businessType: 'salon', isDefault: true })
      for (const [id, code] of [[K, 'K'], [D, 'D']]) await tx.insert(s.branches).values({ tenantId, id, activityId, code, name: code, timezone: 'UTC' })
      await tx.insert(s.accounts).values({ id: accountId, email: accountId + '@example.test', fullName: 'Test', passwordHash: randomUUID() })
      await tx.insert(s.accountTenants).values({ tenantId, accountId })
      for (const id of [owner, employee, manager, next]) {
        const scoped = id === next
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
        await tx.insert(s.leaveAllowances).values({ tenantId, userId: employee, typeId: id, calendarYear: year, openingDays: 3, createdBy: owner })
      }
      await tx.insert(s.attendancePolicies).values({ tenantId, updatedBy: owner, version: 1, graceMinutes: 0, lookbackDays: 7 })
      await tx.insert(s.attendanceShiftDefinitions).values({
        tenantId, branchId: K, id: definitionId,
        updatedBy: owner, version: 1, retired: false, name: 'Day', startTime: '10:00', endTime: '12:00'
      })
      await tx.insert(s.payrollRuns).values({ id: run, tenantId, runNo: 'R', payrollMonth: month, payrollYear: year })
      if (guard === 'barrier') await tx.insert(s.salarySlips).values({
        tenantId, userId: employee, employeeProfileId: profile.id, slipNo: 'S', employeeName: 'Employee',
        payrollRunId: run, payrollMonth: month, payrollYear: year, startDate: day, endDate: day, baseSalary: '0',
      })
    })
    seeded = true
    await Promise.all([a.connect(), b.connect(), h.connect()])
    const routePid = (await pool.query('select pg_backend_pid() pid')).rows[0].pid
    await begin(a)
    const publish = { action: 'publish' as const, date: day, branchId: K, definitionId,
      definitionVersion: 1, userIds: [employee], offsets: [] }
    const plan = await ok(await previewRoster(db(a), ownerSession, company, publish))
    const shift = await ok(await writeRoster(db(a), ownerSession, company, {
      intent: publish, previewRevision: plan.previewRevision, key: randomUUID(),
    }))
    const occurrenceId = shift.id as string
    const visit = (start: string, end: string) => ({
      kind: 'visit' as const, reason: 'Correct visit', userId: employee, branchId: K,
      startAt: day + 'T' + start + ':00+00:00', endAt: day + 'T' + end + ':00+00:00',
    })
    const correction = async (start: string, end: string) => {
      const intent = visit(start, end)
      const view = await ok(await previewPastCorrection(db(a), ownerSession, company, intent))
      return (client: Client) => writePastCorrection(db(client), ownerSession, company, {
        intent, previewRevision: view.previewRevision, actorId: owner, key: randomUUID(),
      })
    }
    await ok(await (await correction('09:20','11:40'))(a))
    const correct = await correction('11:45','12:00')
    const source = async (client: Client) => {
      const [fact] = await readAttendanceFacts(db(client), ownerSession, company, {
        userId: employee, branchId: K, from: day, to: day, asOf: new Date().toISOString(),
      })
      return overtimeSource(db(client), fact)
    }
    const original = await source(a)
    expect(original.proposedMinutes).toBe(20)
    const { sourceRevision } = original
    const approve = (client: Client) => decideOvertime(db(client), approver, company, occurrenceId,
      { action: 'approve', sourceRevision }, randomUUID())
    const input = { branchId: K, typeId, startDate: day, endDate: day }
    const draft = await ok(await previewLeave(db(a), staff, company, input))
    const submit = (client: Client) => submitLeave(db(client), staff, company,
      { ...input, previewRevision: draft.previewRevision }, randomUUID())
    let id = ''
    const leave = (client: Client) => decideLeave(db(client), ownerSession, company, id,
      { action: 'approve', expectedVersion: 1 }, randomUUID())
    if (['leave approval','leave cancellation','pending then approve'].includes(mode)) id = (await ok(await submit(a))).id
    if (mode === 'leave cancellation') await ok(await leave(a))
    await a.query('commit')
    const pidA = await begin(a), pidB = await begin(b)
    let first: Promise<NextResponse> | undefined
    let firstDone = false
    if (mode === 'payroll first') {
      const pidH = await begin(h)
      await h.query('select id from payroll_runs where tenant_id=$1 and id=$2 for update', [tenantId, run])
      first = processPayroll().finally(() => { firstDone = true })
      running.push(first)
      await blocked(observer, pidH, routePid, /from "payroll_runs".*for update/i, () => firstDone)
    } else if (mode === 'pending then approve') {
      const reply = await leaveResponse(() => approve(a))
      expect(reply.status).toBe(409)
      expect(await reply.json()).toEqual({ code: 'SOURCE_CHANGED' })
    } else {
      const result = await ok(await (mode === 'revoke'
        ? changeGrant(db(a), ownerSession, { userId: manager, enabled: false, expectedVersion: 1 }, randomUUID())
        : mode === 'leave approval' ? leave(a)
        : mode === 'leave cancellation' ? decideLeave(db(a), ownerSession, company, id,
          { action: 'cancel', expectedVersion: 2, reason: 'Cancelled' }, randomUUID())
        : mode === 'submission' ? submit(a)
        : mode === 'correction first' || mode === 'rollback' ? correct(a) : approve(a)))
      if (mode === 'submission') expect(result.state).toBe('pending')
      else if (mode === 'leave approval') expect(result.state).toBe('approved')
      else if (mode === 'leave cancellation') expect(result.state).toBe('cancelled')
      else if (mode === 'revoke') expect(result.enabled).toBe(false)
      else if (mode === 'correction first' || mode === 'rollback') expect(result.kind).toBe('visit')
      else expect(result).toMatchObject({ approvedMinutes: 20, sourceRevision })
    }
    let done = false
    const waiting = leaveResponse(() => mode === 'overtime then payroll' ? processPayroll()
      : mode === 'overtime then submit' ? submit(b) : mode === 'overtime first' ? correct(b)
      : mode === 'pending then approve' ? leave(b) : approve(b)).finally(() => { done = true })
    running.push(waiting)
    await blocked(observer, first ? routePid : pidA, mode === 'overtime then payroll' ? routePid : pidB,
      first ? /pg_advisory_xact_lock_shared/i : mode === 'overtime then payroll' ? /pg_advisory_xact_lock\(/i : userLock, () => done)
    if (first) {
      await h.query('commit')
      expect(await ok(await first)).toMatchObject({ submittedSlips: 1, status: 'completed' })
    } else await a.query(mode === 'rollback' || mode === 'pending then approve' ? 'rollback' : 'commit')
    const response = await waiting
    const error = mode === 'payroll first' ? 'PERIOD_PROTECTED' : mode === 'revoke' ? 'LEAVE_FORBIDDEN'
      : mode === 'duplicate' ? 'ALREADY_DECIDED' :
        ['submission','leave approval','leave cancellation','correction first'].includes(mode) ? 'SOURCE_CHANGED' : null
    expect(response.status).toBe(error ? mode === 'revoke' ? 403 : 409 : 200)
    const body = await response.json()
    if (error) expect(body).toEqual({ code: error })
    else if (mode === 'overtime then payroll') expect(body).toMatchObject({ submittedSlips: 1, status: 'completed' })
    else if (mode === 'overtime then submit') { expect(body.state).toBe('pending'); id = body.id }
    else if (mode === 'overtime first') expect(body.kind).toBe('visit')
    else if (mode === 'pending then approve') expect(body).toMatchObject({ id, state: 'approved' })
    else expect(body).toMatchObject({ sourceRevision, approvedMinutes: 20 })
    await b.query(error ? 'rollback' : 'commit')
    await verify.connect()
    await begin(verify)
    const current = await source(verify)
    const corrected = mode === 'correction first' || mode === 'overtime first'
    const changed = corrected || ['leave approval','leave cancellation','pending then approve'].includes(mode)
    expect(current.sourceRevision === sourceRevision).toBe(!changed)
    expect(current.pending).toBe(mode === 'submission' || mode === 'overtime then submit')
    if (corrected) expect(current.proposedMinutes).toBe(35)
    const count = ['rollback','duplicate','overtime first','overtime then payroll','overtime then submit'].includes(mode) ? 1 : 0
    const facts = await verify.query(`select
      (select count(*)::int from overtime_decisions where tenant_id=$1) decisions,
      (select count(*)::int from overtime_decisions where tenant_id=$1 and source_revision=$2 and approved_minutes=20) original,
      (select count(*)::int from activity_logs where tenant_id=$1 and entity_type='overtime_decision') audits,
      (select count(*)::int from idempotency_keys where tenant_id=$1 and scope='leave.overtime.v1' and status='done') receipts,
      (select count(*)::int from leave_movements where tenant_id=$1) movements,
      (select count(*)::int from leave_decision_notices where tenant_id=$1) notices,
      (select count(*)::int from leave_dates where tenant_id=$1 and active) active`, [tenantId, sourceRevision])
    const changes = mode === 'leave cancellation' ? 2 : ['leave approval','pending then approve'].includes(mode) ? 1 : 0
    expect(facts.rows).toEqual([{ decisions: count, original: count, audits: count, receipts: count,
      movements: changes, notices: changes, active: current.pending || changes === 1 ? 1 : 0 }])
    await verify.query('commit')
    if (mode === 'overtime then submit') {
      await begin(b)
      await ok(await leave(b))
      await b.query('commit')
      await begin(verify)
      expect((await source(verify)).sourceRevision).not.toBe(sourceRevision)
      await verify.query('commit')
    }
  } finally {
    await Promise.allSettled([a.end(), h.end()])
    await Promise.allSettled(running)
    await Promise.allSettled([b.end(), verify.end(), pool.end()])
    try {
      if (seeded) await monitor.transaction(async tx => {
        await tx.delete(s.accountNotifications).where(eq(s.accountNotifications.accountId, accountId))
        for (const table of [s.overtimeDecisions, s.attendancePastCorrections, s.leaveDecisionNotices, s.leaveMovements, s.leaveEvents, s.leaveDates, s.leaveRequests, s.leaveAllowances,
        s.leaveTypes, s.leaveApprovalGrants, s.activityLogs, s.idempotencyKeys, s.attendanceOccurrences, s.attendanceShiftDefinitions,
        s.attendancePolicies, s.salarySlips, s.payrollRuns, s.userScopes, s.employeeProfiles, s.users, s.accountTenants, s.branches, s.activities])
          await tx.delete(table).where(eq(table.tenantId, tenantId))
        await tx.delete(s.tenants).where(eq(s.tenants.id, tenantId))
        await tx.delete(s.accounts).where(eq(s.accounts.id, accountId))
      })
    } finally { await observer.end() }
  }
}

suite('overtime against PostgreSQL', () => {
  beforeAll(setupDatabase, 180000)
  test.each(testCases)('$index $mode (remove $guard)', runCase, 90000)
})

