/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
import { login, request, pending, intent, opening, refused, transfer } from '@/lib/leave/test-support/routes'
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
let f: LeaveFixture
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXTAUTH_SECRET = randomUUID()
  f = await leaveFixture()
}, 120000)
afterAll(async () => { await f?.pg.close() })
import { POST as rosterPreview } from '@/app/api/attendance/roster/preview/route'
import { POST as roster } from '@/app/api/attendance/roster/route'
import { GET as review } from '@/app/api/leave/period/route'
import { controls } from '@/lib/attendance/test-support/attendance-controls'
import { evidence, interval } from '@/lib/attendance/test-support/fixtures'
import { protect } from '../test-support/routes'
import { decide } from '../test-support/decisions'
import { publishNight } from '../test-support/shifts'
import { readPayrollPeriod, type Reference } from '../period-facts'
import { POST } from '@/app/api/leave/overtime/[occurrenceId]/decision/route'

function read(from = '2026-12-01', to = '2026-12-31', previous: Reference[] = []) {
  return readPayrollPeriod(f.a.session(f.a.owner), { from, to, userId: f.a.employee }, previous)
}
test('repeatable read, one leave/decision statement, overnight start only, current decision replaces proposal', async () => {
  const { a, pg } = f
  await controls(pg, a)
  const spy = jest.spyOn(pg, 'query')
  const first = await read('2026-11-30', '2026-11-30')
  const sql = spy.mock.calls.map(([statement]) => String(statement))
  spy.mockRestore()
  expect(sql.join(' ')).toMatch(/repeatable read.*read only/i)
  const reads = sql.filter(s => /leave_dates|leave_events|overtime_decisions/.test(s))
  expect(reads).toHaveLength(1)
  for (const table of ['leave_dates', 'leave_events', 'overtime_decisions']) expect(reads[0]).toContain(table)
  expect(first.rows).toMatchObject([{
    scheduledMinutes: 480, workedMinutes: 300, workedUs: '18000000000',
    disposition: 'worked', provisional: false, approvedMinutes: 0
  }])
  expect((await read()).rows).toEqual([])
  await pg.query("update attendance_past_corrections set end_at='2026-12-01 08:00Z',end_local_time='08:00' where tenant_id=$1", [a.tenantId])
  const [changed] = (await read('2026-11-30', '2026-11-30', first.rows)).rows
  expect(changed).toMatchObject({ previousRevision: first.rows[0].revision, proposedMinutes: 60 })
  login(f, a.owner)
  const response = await POST(request({ action: 'partial', minutes: 12, reason: 'private', sourceRevision: changed.sourceRevision }),
    { params: Promise.resolve({ occurrenceId: changed.occurrenceId! }) })
  expect(response.status).toBe(200)
  const final = await read('2026-11-30', '2026-11-30', [changed])
  expect(final.rows[0]).toMatchObject({ previousRevision: changed.revision, approvedMinutes: 12, overtimeStatus: 'partial' })
  expect(final.totals.approvedMinutes).toBe(12)
  const day = '2026-11-30'
  const payroll = () => read(day, day)
  const manager = await review(request(undefined, undefined, '?from=' + day + '&to=' + day + '&userId=' + a.employee))
  expect(await manager.json()).toEqual(await payroll())
  await f.setTime('2026-12-04T10:00:00Z')
  const type = await opening(f)
  const id = await pending(f, intent(f, type, day))
  const [blocked] = (await payroll()).rows
  expect(blocked).toMatchObject({
    pending: true, approvedMinutes: 0, sourceRevision: changed.sourceRevision,
    decisionId: final.rows[0].decisionId, disposition: 'unresolved'
  })
  login(f, a.owner)
  expect((await decide(id, 'reject')).status).toBe(200)
  const [restored] = (await payroll()).rows
  expect(restored).toMatchObject({ pending: false, approvedMinutes: 12, sourceRevision: changed.sourceRevision })
  expect(restored.revision).not.toBe(final.rows[0].revision)
  const leave = await pending(f, intent(f, type, day))
  login(f, a.owner)
  expect((await decide(leave)).status).toBe(200)
  expect((await payroll()).rows[0]).toMatchObject({
    disposition: 'covered', workedOnLeave: true,
    units: 1, approvedMinutes: 0, proposedMinutes: null
  })
  expect((await decide(leave, 'cancel')).status).toBe(200)
  const [released] = (await payroll()).rows
  expect(released.sourceRevision).not.toBe(changed.sourceRevision)
  expect(released).toMatchObject({ units: 0, approvedMinutes: 0, decisionId: null, overtimeStatus: 'pending' })
  await f.setTime('2026-12-13T20:30:00Z')
  expect((await read(day, day, [released])).rows[0].previousRevision).toBeNull()
  await protect(f, 11)
  const [frozen] = (await payroll()).rows
  expect(frozen).toMatchObject({ overtimeStatus: 'review', approvedMinutes: 0, decisionId: null })
  expect(frozen.revision).not.toBe(released.revision)
})
test('covered dates, unresolved evidence, clear absence and released standalone tombstone', async () => {
  const { a, pg } = f
  await f.setTime('2026-12-13T20:30:00Z')
  const miss = await publishNight(f, '2026-12-18')
  await publishNight(f, '2026-12-20')
  const id = await pending(f, intent(f, await opening(f), '2026-12-20', '2026-12-21'))
  login(f, a.owner)
  expect((await decide(id)).status).toBe(200)
  await interval(pg, a, true)
  await f.setTime('2026-12-23T10:00:00Z')
  const first = await read()
  expect(first.unresolved).toHaveLength(1)
  expect(first.rows).toMatchObject([{ occurrenceId: miss, disposition: 'possible_absence' },
  { disposition: 'covered', units: 1 }, { occurrenceId: null, disposition: 'covered', units: 1, scheduledUs: null }])
  expect(first.totals).toMatchObject({ units: 2, possibleAbsences: 1, approvedMinutes: 0 })
  expect((await decide(id, 'cancel')).status).toBe(200)
  expect((await read()).rows).toHaveLength(2)
  const next = await read(undefined, undefined, first.rows)
  expect(next.totals).toMatchObject({ units: 0, possibleAbsences: 2 })
  expect(next.rows[1].previousRevision).toBe(first.rows[1].revision)
  expect(next.rows[2]).toMatchObject({ id: first.rows[2].id, tombstone: true, units: 0, previousRevision: first.rows[2].revision })
})

test('cancelling a shift retains its identity with no contribution and no absence', async () => {
  const day = '2026-12-27'
  const occurrenceId = await publishNight(f, day)
  const before = await read(day, day)
  const body = { action: 'cancel', occurrenceId, branchId: f.a.branchId }
  const plan = await (await rosterPreview(request(body))).json()
  expect((await roster(request({ ...body, previewRevision: plan.previewRevision }))).status).toBe(200)
  expect((await read(day, day)).rows).toEqual([])
  const after = await read(day, day, before.rows)
  expect(after.rows).toMatchObject([{
    occurrenceId, tombstone: true, scheduledUs: '0', units: 0, approvedMinutes: 0,
    previousRevision: before.rows[0].revision
  }])
  expect(after.totals.possibleAbsences).toBe(0)
})

test('a released standalone identity becomes a tombstone alongside its replacement shift', async () => {
  const day = '2026-12-29'
  const { a } = f
  const id = await pending(f, intent(f, await opening(f), day))
  login(f, a.owner)
  expect((await decide(id)).status).toBe(200)
  const before = await read(day, day)
  expect(before.rows[0].id).toMatch(/^leave-date:/)
  expect((await decide(id, 'cancel')).status).toBe(200)
  const occurrenceId = await publishNight(f, day)
  const after = await read(day, day, before.rows)
  expect(after.rows).toHaveLength(2)
  expect(after.rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: before.rows[0].id, previousRevision: before.rows[0].revision,
      tombstone: true, units: 0, approvedMinutes: 0 }),
    expect.objectContaining({ occurrenceId, tombstone: false, units: 0 }),
  ]))
  expect((await read(day, day)).rows).toMatchObject([{ occurrenceId }])
})

test('a known active standalone identity becomes a tombstone after shift publication and rebind', async () => {
  const { a, pg } = f
  const userId = await a.person('cashier', a.branchId, 'active')
  const day = '2026-12-11'
  await f.setTime('2026-12-10T12:00:00Z')
  const id = await pending(f, intent(f, await opening(f, userId), day), userId)
  const period = (previous: Reference[] = []) =>
    readPayrollPeriod(a.session(a.owner), { userId, from: day, to: day }, previous)
  await f.setTime('2026-12-13T12:00:00Z')
  const branch = { ...a, employee: userId, branchId: a.second }
  const visit = await interval(pg, branch, true)
  await evidence(pg, branch, visit, false)
  await evidence(pg, branch, visit, true)
  const [known] = (await period()).rows
  expect(known.id).toMatch(/^leave-date:/)
  expect(known).toMatchObject({ pending: true, provisional: false, conflict: true })
  await f.setTime('2026-12-10T12:00:00Z')
  const occurrenceId = await publishNight(f, day, userId)
  await f.setTime('2026-12-13T12:00:00Z')
  expect((await period()).rows).toMatchObject([{ occurrenceId, pending: true }])
  const removed = {
    id: known.id, previousRevision: known.revision, tombstone: true, disposition: 'removed',
    pending: false, units: 0, workedOnLeave: false, conflict: false, unresolvedVisitIds: [],
  }
  expect((await period([known])).rows).toMatchObject([removed, { occurrenceId, pending: true }])
  login(f, a.owner)
  expect((await decide(id)).status).toBe(200)
  expect((await period([known])).rows).toMatchObject([removed, { occurrenceId, disposition: 'covered', units: 1 }])
})

test('cross-branch pending day suppresses absence and blocks overtime without exposing leave identifiers', async () => {
  const { a, pg } = f
  const userId = await a.person('cashier', a.branchId, 'active')
  const day = '2026-12-25'
  await f.setTime('2026-12-20T12:00:00Z')
  const type = await opening(f, userId)
  const id = await pending(f, intent(f, type, day), userId)
  await transfer(f, userId, a.second)
  const occurrenceId = await publishNight(f, day, userId, a.second)
  await f.setTime('2026-12-27T12:00:00Z')
  const period = (branchId?: string) => readPayrollPeriod(a.session(a.owner), { userId, from: day, to: day, branchId })
  const missing = await period()
  expect(missing.rows).toHaveLength(1)
  expect(missing.rows[0]).toMatchObject({ occurrenceId, pending: true, disposition: 'unresolved' })
  expect(missing.totals.possibleAbsences).toBe(0)
  await workShift(occurrenceId, 1200)
  const narrow = await period(a.second)
  expect(narrow.rows).toMatchObject([{ occurrenceId, state: 'complete', workedMinutes: 380, pending: true,
    leave: null, proposedMinutes: null }])
  for (const secret of [id, type, a.branchId]) expect(JSON.stringify(narrow)).not.toContain(secret)
  login(f, a.owner)
  const sourceRevision = narrow.rows[0].sourceRevision
  const approve = () => POST(request({ action: 'approve', sourceRevision }), { params: Promise.resolve({ occurrenceId }) })
  await refused(await approve(), 409, 'SOURCE_CHANGED')
  expect((await pg.query('select id from overtime_decisions where occurrence_id=$1', [occurrenceId])).rows).toEqual([])
  expect((await decide(id, 'reject')).status).toBe(200)
  expect((await period(a.second)).rows).toMatchObject([{ sourceRevision, pending: false, proposedMinutes: 20 }])
  expect((await approve()).status).toBe(200)
})

test('approved leave links a same-day unmatched visit only within the visible branches', async () => {
  const { a, pg } = f
  const userId = await a.person('cashier', a.branchId, 'active')
  const day = '2026-12-11'
  await f.setTime('2026-12-13T20:30:00Z')
  const id = await pending(f, intent(f, await opening(f, userId), day), userId)
  login(f, a.owner)
  expect((await decide(id)).status).toBe(200)
  await transfer(f, userId, a.second)
  const branch = { ...a, employee: userId, branchId: a.second }
  const visit = await interval(pg, branch, true)
  await evidence(pg, branch, visit, false)
  await evidence(pg, branch, visit, true)
  const period = (branchId?: string) => readPayrollPeriod(a.session(a.owner), { userId, from: day, to: day, branchId })
  const all = await period()
  expect(all.rows).toMatchObject([{ workedOnLeave: true, unresolvedVisitIds: [all.unresolved[0].id] }])
  expect(all.unresolved).toMatchObject([{ workedOnLeave: true, leave: null }])
  const origin = await period(a.branchId)
  expect(origin.rows).toMatchObject([{ workedOnLeave: false, unresolvedVisitIds: [] }])
  const destination = await period(a.second)
  expect(destination.unresolved).toMatchObject([{ workedOnLeave: true, leave: null }])
  expect(JSON.stringify(destination)).not.toContain(id)
})

test('period totals sum the whole minutes shown on each shift', async () => {
  const { a } = f
  const userId = await a.person('cashier', a.branchId, 'active')
  await f.setTime('2026-12-20T12:00:00Z')
  await workShift(await publishNight(f, '2026-12-23', userId), 40)
  await workShift(await publishNight(f, '2026-12-24', userId), 35)
  await f.setTime('2026-12-27T12:00:00Z')
  const result = await readPayrollPeriod(a.session(a.owner), { userId, from: '2026-12-23', to: '2026-12-24' })
  expect(result.rows.map(row => row.workedMinutes)).toEqual([360, 360])
  expect(result.totals).toMatchObject({ workedMinutes: 720, scheduledMinutes: 720 })
})

async function workShift(occurrenceId: string, seconds: number) {
  await f.pg.query(`insert into attendance_past_corrections
    (tenant_id,user_id,branch_id,recorded_by,recorded_at,kind,reason,before_results,after_results,
      start_at,start_timezone,start_local_date,start_local_time,start_offset_minutes,
      end_at,end_timezone,end_local_date,end_local_time,end_offset_minutes)
    select tenant_id,user_id,branch_id,published_by,ends_at + interval '1 hour','visit','Test','[]','[]',
      starts_at,time_zone,working_date,start_time,start_offset_minutes,
      ends_at + make_interval(secs => $2),time_zone,end_date,end_time + make_interval(secs => $2),end_offset_minutes
    from attendance_occurrences where id=$1`, [occurrenceId, seconds])
}

test('unpaid leave-only day retains worked conflict after transfer and deactivation in original scope only', async () => {
  const { a, pg } = f
  const day = '2026-12-11'
  const employee = await a.person('cashier', a.branchId, 'active')
  await interval(pg, { ...a, employee }, true)
  const history = () => readPayrollPeriod(a.session(a.owner), { from: day, to: day, userId: employee })
  await f.setTime('2026-12-13T20:30:00Z')
  const id = await pending(f, intent(f, await opening(f, employee, 2026, 3, randomUUID(), false), day), employee)
  login(f, a.owner)
  expect((await decide(id)).status).toBe(200)
  const before = await history()
  expect(before.rows).toMatchObject([{ occurrenceId: null, leave: { paid: false }, workedOnLeave: true, conflict: true, units: 1 }])
  expect(before.unresolved).toHaveLength(1)
  await pg.query('update user_scopes set branch_id=$2 where user_id=$1', [employee, a.second])
  await pg.query("update employee_profiles set employment_status='terminated' where user_id=$1", [employee])
  await pg.query('update branches set is_active=false where id=$1', [a.branchId])
  expect(await history()).toEqual(before)
  const narrow = await readPayrollPeriod(a.session(a.owner), { from: day, to: day, userId: employee, branchId: a.second }, before.rows)
  expect(narrow.rows).toEqual([])
  expect(JSON.stringify(narrow)).not.toContain(id)
})
