/** @jest-environment node */
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
import { login, intent, opening, pending, refused, reviewed } from '@/lib/leave/test-support/routes'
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
import { protect, request } from '../test-support/routes'
import { shift, publishNight } from '../test-support/shifts'
import { POST as preview } from '@/app/api/attendance/roster/preview/route'
import { POST as publish } from '@/app/api/attendance/roster/route'
import { POST as submit } from '@/app/api/my/leave/route'

test('pending day off accepts a shift, approval rebinds, cancellation frees the roster', async () => {
  const { a, pg } = f
  const day = '2026-12-20'
  const id = await pending(f, intent(f, await opening(f), day))
  const occurrenceId = await publishNight(f, day)
  const body = { action: 'cancel', branchId: a.branchId, occurrenceId }
  const plan = await (await preview(request(body))).json()
  expect((await decide(id)).status).toBe(200)
  expect((await pg.query('select occurrence_id from leave_dates where request_id=$1', [id])).rows).toEqual([{ occurrence_id: occurrenceId }])
  for (const result of [await preview(request(body)), await publish(request({ ...body, previewRevision: plan.previewRevision }))]) {
    expect(result.status).toBe(409)
    expect(await result.json()).toMatchObject({ code: 'LEAVE_COVERED', conflicts: [{ userId: a.employee, workingDate: day }] })
  }
  expect((await decide(id, 'cancel')).status).toBe(200)
  expect((await preview(request(body))).status).toBe(200)
})
test('other branch blocks approval, hidden day off gives generic conflict', async () => {
  const { a } = f
  const type = await opening(f, a.colleague)
  const id = await pending(f, intent(f, type, '2026-12-21'), a.colleague)
  await publishNight(f, '2026-12-21', a.colleague, a.second)
  await refused(await decide(id), 409, 'ROSTER_CHANGED')
  const off = await pending(f, intent(f, type, '2026-12-22', undefined, a.second), a.colleague)
  login(f, a.owner)
  expect((await decide(off)).status).toBe(200)
  const change = await shift(f, '2026-12-22', a.colleague, a.branchId, a.manager)
  const result = await change.plan()
  expect(result.status).toBe(409)
  expect(await result.json()).toMatchObject({ code: 'LEAVE_COVERED', conflicts: [] })
})
test('both removed and newly added overnight bindings protect the end month', async () => {
  const { a } = f
  const day = '2026-12-31'
  const occurrenceId = await publishNight(f, day)
  const old = await pending(f, intent(f, await opening(f), day))
  login(f, a.owner)
  const body = { action: 'cancel', occurrenceId, branchId: a.branchId }
  const plan = await (await preview(request(body))).json()
  expect((await publish(request({ ...body, previewRevision: plan.previewRevision }))).status).toBe(200)
  const added = await pending(f, intent(f, await opening(f, a.member.id), day), a.member.id)
  await publishNight(f, day, a.member.id)
  await protect(f, 1, 2027, [a.employee, a.member.id])
  for (const id of [old, added]) await refused(await decide(id), 409, 'PERIOD_PROTECTED')
})

test('a November overnight visit does not protect December 1 leave on a day off', async () => {
  const { a, pg } = f
  const user = (await a.linked()).id
  const previousTime = f.now()
  try {
    await f.setTime('2026-11-29T12:00:00Z')
    await publishNight(f, '2026-11-30', user)
    await f.setTime('2026-12-02T12:00:00Z')
    await pg.query(`insert into attendance_records (tenant_id,user_id,branch_id,
      clock_in_at,clock_in_timezone,clock_in_local_date,clock_in_local_time,clock_in_offset_minutes,
      clock_out_at,clock_out_timezone,clock_out_local_date,clock_out_local_time,clock_out_offset_minutes)
      values ($1,$2,$3,'2026-11-30 17:00Z','Asia/Kuwait','2026-11-30','20:00',180,
        '2026-11-30 23:00Z','Asia/Kuwait','2026-12-01','02:00',180)`, [a.tenantId, user, a.branchId])
    const payroll = await protect(f, 11, 2026, [user])
    await pg.query("update payroll_runs set status='completed' where id=$1", [payroll])
    const type = await opening(f, user)
    login(f, user)
    await refused(await submit(request(await reviewed(intent(f, type, '2026-11-30')))), 409, 'PERIOD_PROTECTED')
    expect((await submit(request(await reviewed(intent(f, type, '2026-12-01'))))).status).toBe(200)
  } finally { await f.setTime(previousTime) }
})

test.each(['attendance_records', 'attendance_past_corrections'])(
  'cross-branch overnight %s protects the end month for leave changes', async table => {
    const { a, pg } = f
    const user = await a.person('cashier', a.branchId, 'active')
    const day = '2026-12-31'
    const input = intent(f, await opening(f, user), day)
    const id = await pending(f, input, user)
    if (table === 'attendance_records') {
      await pg.query(`insert into attendance_records (tenant_id,user_id,branch_id,
        clock_in_at,clock_in_timezone,clock_in_local_date,clock_in_local_time,clock_in_offset_minutes,
        clock_out_at,clock_out_timezone,clock_out_local_date,clock_out_local_time,clock_out_offset_minutes)
        values ($1,$2,$3,'2026-12-31 22:00Z','UTC','2026-12-31','22:00',0,
          '2027-01-01 02:00Z','UTC','2027-01-01','02:00',0)`, [a.tenantId, user, a.second])
    } else {
      await pg.query(`insert into attendance_past_corrections (tenant_id,user_id,branch_id,kind,recorded_by,recorded_at,
        reason,before_results,after_results,start_at,start_timezone,start_local_date,start_local_time,start_offset_minutes,
        end_at,end_timezone,end_local_date,end_local_time,end_offset_minutes)
        values ($1,$2,$3,'visit',$4,'2027-01-01 03:00Z','Overnight','[]','[]',
          '2026-12-31 22:00Z','UTC','2026-12-31','22:00',0,
          '2027-01-01 02:00Z','UTC','2027-01-01','02:00',0)`, [a.tenantId, user, a.second, a.owner])
    }
    await protect(f, 1, 2027, [user])
    login(f, a.owner)
    await refused(await decide(id), 409, 'PERIOD_PROTECTED')
  })
