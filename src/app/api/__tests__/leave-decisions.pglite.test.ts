/** @jest-environment node */
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
import { login, intent, opening, pending, refused } from '@/lib/leave/test-support/routes'
import { decide } from '@/lib/leave/test-support/decisions'
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
let f: LeaveFixture
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  f = await leaveFixture()
}, 120000)
afterAll(async () => { await f?.pg.close() })
import { randomUUID } from 'node:crypto'
import { failWrite } from '@/lib/attendance/test-support/attendance-controls'
import { protect, request } from '@/lib/leave/test-support/routes'
import { GET as balances } from '../my/leave/balances/route'

import { PUT as defineShift } from '../attendance/shifts/route'
import { POST as previewRoster } from '../attendance/roster/preview/route'
import { POST as publishRoster } from '../attendance/roster/route'

test('a visit ending at the next month shift start does not protect that leave day', async () => {
  const { a, pg } = f
  const user = await a.person('cashier', a.branchId, 'active')
  await f.setTime('2026-11-29T12:00:00Z')
  const type = await opening(f, user)
  const shift = async (date: string, startTime: string, endTime: string) => {
    login(f, a.owner)
    const def = await defineShift(request({ branchId: a.branchId, name: date, startTime, endTime, retired: false, expectedVersion: 0 }))
    expect(def.status).toBe(200)
    const { definitionId } = await def.json()
    const body = { action: 'publish', definitionId, definitionVersion: 1, date, userIds: [user], branchId: a.branchId }
    const plan = await previewRoster(request(body))
    expect(plan.status).toBe(200)
    const publish = await publishRoster(request({ ...body, previewRevision: (await plan.json()).previewRevision }))
    expect(publish.status).toBe(200)
  }
  await pg.query('insert into attendance_policies(tenant_id,updated_by,version,grace_minutes) values ($1,$2,1,0) on conflict do nothing',
    [a.tenantId, a.owner])
  await shift('2026-11-30', '22:00', '06:00')
  const day = '2026-12-01'
  await shift(day, '06:00', '14:00')
  await pg.query(`insert into attendance_records
    (tenant_id,user_id,branch_id,clock_in_at,clock_in_timezone,clock_in_local_date,clock_in_local_time,clock_in_offset_minutes,
      clock_out_at,clock_out_timezone,clock_out_local_date,clock_out_local_time,clock_out_offset_minutes)
    select tenant_id,user_id,branch_id,starts_at,time_zone,working_date,start_time,start_offset_minutes,
      ends_at,time_zone,end_date,end_time,end_offset_minutes
    from attendance_occurrences where tenant_id=$1 and user_id=$2 and working_date='2026-11-30'`, [a.tenantId, user])
  await f.setTime('2026-12-02T12:00:00Z')
  await protect(f, 11, 2026, [user])
  const id = await pending(f, intent(f, type, day), user)
  login(f, a.owner)
  expect((await decide(id)).status).toBe(200)
  expect((await decide(id, 'cancel')).status).toBe(200)
})

test('prior year credit once, exact audit and no change to entered carryover', async () => {
  const { a, pg } = f
  await f.setTime('2025-12-28T12:00:00Z')
  const type = await opening(f, a.employee, 2025)
  await opening(f, a.employee, 2026, 12, type)
  const id = await pending(f, intent(f, type, '2025-12-29', '2025-12-30'))
  await f.grantPerson(a.employee)
  await refused(await decide(id), 404)
  login(f, a.owner)
  await refused(await decide(id, 'approve', randomUUID(), 'text'), 400)
  expect(await (await decide(id)).json()).toMatchObject({ state: 'approved', version: 2, quantities: [{ year: 2025, deltaDays: -2 }] })
  await refused(await decide(id), 409, 'REQUEST_STALE')
  const later = async () => {
    login(f)
    return (await (await balances(request(undefined, undefined, '?year=2026&typeId=' + type))).json()).balances[0]
  }
  const before = await later()
  expect(before).toMatchObject({ opening: 12, available: 12, history: [] })
  await f.setTime('2026-01-15T00:00:00Z')
  login(f, a.owner)
  const key = randomUUID()
  await refused(await decide(id, 'cancel', key, ' '), 400)
  expect(await (await decide(id, 'cancel', key)).json()).toMatchObject({ state: 'cancelled', quantities: [{ year: 2025, deltaDays: 2 }] })
  expect((await decide(id, 'cancel', key)).headers.get('Idempotent-Replay')).toBe('true')
  await refused(await decide(id, 'cancel', key, 'changed'), 422)
  expect(await later()).toEqual(before)
  expect((await pg.query("select metadata from activity_logs where entity_id=$1 and metadata->>'state'='cancelled'", [id])).rows)
    .toMatchObject([{ metadata: { movements: [{ calendarYear: 2025, daysReturned: 2, balanceBefore: 3, balanceAfter: 5 }] } }])
  expect((await pg.query('select delta_days from leave_movements where request_id=$1 order by delta_days', [id])).rows)
    .toEqual([{ delta_days: -2 }, { delta_days: 2 }])
})
test('cross-year reversal and second-year overdraw roll back atomically', async () => {
  const { a, pg } = f
  const type = await opening(f)
  await opening(f, a.employee, 2027, 1, type)
  const id = await pending(f, intent(f, type, '2026-12-31', '2027-01-01'))
  const other = await pending(f, intent(f, type, '2027-01-02'))
  login(f, a.owner)
  expect((await decide(other)).status).toBe(200)
  await refused(await decide(id), 409, 'INSUFFICIENT_DAYS')
  const changes = async () => (await pg.query('select calendar_year,delta_days from leave_movements where request_id=$1 order by calendar_year,delta_days', [id])).rows
  expect(await changes()).toEqual([])
  expect((await decide(other, 'cancel')).status).toBe(200)
  expect((await decide(id)).status).toBe(200)
  expect((await decide(id, 'cancel')).status).toBe(200)
  expect(await changes()).toEqual([2026, 2027].flatMap(calendar_year => [-1, 1].map(delta_days => ({ calendar_year, delta_days }))))
})
test('audit failure rolls back notice, receipt, approval and debit', async () => {
  const { a, pg } = f
  const id = await pending(f, intent(f, await opening(f, a.member.id)), a.member.id)
  login(f, a.owner)
  const key = randomUUID()
  await failWrite(pg, 'activity_logs', 'INSERT')
  try { await refused(await decide(id, 'approve', key), 503) } finally { await pg.exec('drop trigger fail_control on activity_logs') }
  expect((await pg.query('select state from leave_events where request_id=$1', [id])).rows).toEqual([{ state: 'pending' }])
  expect((await pg.query('select * from leave_movements where request_id=$1', [id])).rows).toEqual([])
  expect((await pg.query('select * from idempotency_keys where key=$1', [key])).rows).toEqual([])
  expect((await pg.query('select * from account_notifications')).rows).toEqual([])
})
test('protected approval and cancellation refused, pending rejection releases without debit', async () => {
  const { a } = f
  const type = await opening(f)
  const id = await pending(f, intent(f, type))
  const approved = await pending(f, intent(f, type, '2026-12-27'))
  login(f, a.owner)
  expect((await decide(approved)).status).toBe(200)
  const excluded = a.member.id
  const open = await pending(f, intent(f, await opening(f, excluded), '2026-12-27'), excluded)
  login(f, a.owner)
  const run = await protect(f)
  await f.pg.query("update payroll_runs set status='completed' where id=$1", [run])
  await f.setTime('2027-01-20T00:00:00Z')
  expect((await decide(open)).status).toBe(200)
  expect((await decide(open, 'cancel')).status).toBe(200)
  await refused(await decide(approved, 'cancel'), 409, 'PERIOD_PROTECTED')
  await refused(await decide(id), 409, 'PERIOD_PROTECTED')
  await refused(await decide(id, 'reject', randomUUID(), '  '), 400)
  expect(await (await decide(id, 'reject')).json()).toMatchObject({ state: 'rejected', quantities: [] })
  expect((await f.pg.query('select active from leave_dates where request_id=$1', [id])).rows).toEqual([{ active: false }])
})
