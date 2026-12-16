/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { fixture, login, request, result, challenge, setupCheckedScans } from '../test-support/routes'
import { payroll } from '../test-support/attendance-controls'
import { interval, evidence } from '../test-support/fixtures'
import { POST as manual } from '@/app/api/attendance/manager-correction/route'
import { POST as scan } from '@/app/api/attendance/clock/route'
import { GET as results } from '@/app/api/my/attendance/results/route'

const checked = setupCheckedScans()
beforeAll(async () => {
  const { pg, a } = fixture
  await payroll(pg, a)
  const id = await interval(pg, a, true)
  await evidence(pg, a, id, false)
  await evidence(pg, a, id, true)
  await pg.exec('SET ROLE app_user')
})

test('app_user today-only manual assistance preserves date and future refusals and checks payroll', async () => {
  const { a, pg } = fixture
  login(a, a.manager)
  const send = (occurredAt: string, status: number) => manual(request('POST', {
    employeeUserId: a.employee, branchId: a.branchId, action: 'clock_in', reason: 'Lost scan', occurredAt,
  }, randomUUID())).then(r => result(r, status))
  expect((await send('2026-12-11T20:59:00Z', 422)).code).toBe('CORRECTION_OUTSIDE_BUSINESS_DAY')
  expect((await send('2026-12-12T20:06:00Z', 422)).code).toBe('CORRECTION_IN_FUTURE')
  await pg.exec('RESET ROLE')
  await pg.query("update salary_slips set status='submitted' where tenant_id=$1 and user_id=$2", [a.tenantId,a.employee])
  await pg.exec('SET ROLE app_user')
  expect((await send('2026-12-12T20:00:00Z', 409)).code).toBe('PERIOD_PROTECTED')
  await pg.exec('RESET ROLE')
  await pg.query("update salary_slips set status='draft' where tenant_id=$1 and user_id=$2", [a.tenantId,a.employee])
  await pg.exec('SET ROLE app_user')
  const open = await send('2026-12-12T20:00:00Z', 200)
  await fixture.setTime('2026-12-12T20:06:00Z')
  expect(await result(await manual(request('POST', {
    employeeUserId: a.employee, branchId: a.branchId, action: 'clock_out', reason: 'Lost scan',
    expectedAttendanceId: open.id,
  }, randomUUID())))).toMatchObject({ id: open.id, status: 'clocked_out' })
})

test('app_user live and manual starts cannot precede an adjustment at another branch', async () => {
  const { a, pg } = fixture
  await pg.exec('RESET ROLE')
  await pg.query(`insert into attendance_past_corrections
    (tenant_id,user_id,branch_id,kind,reason,recorded_by,recorded_at,before_results,after_results,
    start_at,start_timezone,start_local_date,start_local_time,start_offset_minutes,
    end_at,end_timezone,end_local_date,end_local_time,end_offset_minutes)
    values ($1,$2,$3,'visit','Gap',$4,'2026-12-14Z','[]','[]',
    '2026-12-12 19:00Z','UTC','2026-12-12','19:00',0,'2026-12-12 20:10Z','UTC','2026-12-12','20:10',0)`,
  [a.tenantId,a.colleague,a.second,a.owner])
  await pg.exec('SET ROLE app_user')
  login(a, a.colleague)
  const qr = await challenge(a)
  expect((await result(await scan(checked(qr)), 409)).code).toBe('INVALID_CHRONOLOGY')
  login(a, a.manager)
  const body = { employeeUserId: a.colleague, branchId: a.branchId, action: 'clock_in', reason: 'Lost scan' }
  expect((await result(await manual(request('POST', body, randomUUID())), 409)).code).toBe('INVALID_CHRONOLOGY')
  await fixture.setTime('2026-12-12T20:10:00Z')
  login(a, a.colleague)
  const open = await result(await scan(checked(await challenge(a))))
  await fixture.setTime('2026-12-12T20:11:00Z')
  expect(await result(await scan(checked(await challenge(a), open.id)))).toMatchObject({ id: open.id, status: 'clocked_out' })
  const { rows } = await result(await results(request('GET', undefined, undefined, '?from=2026-12-12&to=2026-12-12')))
  expect(rows.flatMap((row: { visits: { kind: string }[] }) => row.visits.map(v => v.kind)).sort()).toEqual(['interval','visit'])
})
