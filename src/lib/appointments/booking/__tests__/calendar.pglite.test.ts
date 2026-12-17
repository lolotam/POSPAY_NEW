/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { a, b, pg, login, request, result, bookingFixtureDay } from '@/lib/appointments/booking/test-support/service-booking'
import { withTenant } from '@/lib/db'
import { seedBookingShift } from '../test-support/fixtures'
import { approvedLeaveClashesWithBooking, bookingWorkingDates, checkBookingCalendar, rosterClashesWithBooking } from '../calendar'
import { POST as create } from '@/app/api/service-appointments/route'
import { POST as preview } from '@/app/api/service-appointments/preview/route'
import { POST as move } from '@/app/api/service-appointments/[id]/move/route'
import { POST as status } from '@/app/api/service-appointments/[id]/status/route'
import { attendanceOccurrences as shifts } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'

const session = () => ({ user: { id: a.actor, tenantId: a.tenantId } })
const day = bookingFixtureDay(31)
const input = () => ({ branchId: a.east, staffUserId: a.staff, customerId: a.customer, serviceItemIds: [a.item],
  scheduledDate: day, scheduledTime: '03:00' })
let shiftId: string

beforeAll(async () => {
  shiftId = await seedBookingShift(pg.query.bind(pg), a, { day, start: '02:00', end: '06:00' })
  await pg.query("update branches set timezone='Asia/Kuwait' where id=$1", [a.east])
})

async function save() {
  login()
  const { previewRevision } = await result(await preview(request('POST', input())), 200)
  await result(await create(request('POST', { ...input(), previewRevision }, randomUUID())), 201)
}

it.each([false, true])('keeps create, cross-month reassignment, confirmation and cancellation operational with a linked slip=%s', async linked => {
  login()
  const run = randomUUID()
  const month = Number(day.slice(5, 7))
  const year = Number(day.slice(0, 4))
  const nextMonth = new Date(Date.UTC(year, month, linked ? 3 : 2)).toISOString().slice(0, 10)
  await seedBookingShift(pg.query.bind(pg), a, { branchId: a.west, staffUserId: a.otherStaff, day: nextMonth })
  await pg.query(`insert into payroll_runs(id,tenant_id,run_no,payroll_year,payroll_month,status)
    values ($1::uuid,$2,$1::uuid::text,$3,$4,'completed')`, [run, a.tenantId, year, month])
  if (linked) await pg.query(`insert into salary_slips
    (tenant_id,slip_no,employee_profile_id,user_id,employee_name,payroll_month,payroll_year,start_date,end_date,base_salary,payroll_run_id)
    select tenant_id,$1,id,user_id,'Fixture',$2,$3,$4,$4,0,$5 from employee_profiles where user_id=$6`,
  [randomUUID(), month, year, day, run, a.staff])
  const payroll = () => pg.query(`select to_jsonb(r) as run, to_jsonb(s) as slip from payroll_runs r
    left join salary_slips s on s.payroll_run_id=r.id where r.id=$1`, [run]).then(result => result.rows)
  const before = await payroll()
  try {
    const intent = { ...input(), scheduledTime: linked ? '05:00' : '04:00' }
    const evidence = await result(await preview(request('POST', intent)), 200)
    const { id } = await result(await create(request('POST', { ...intent, previewRevision: evidence.previewRevision }, randomUUID())), 201)
    const context = { params: Promise.resolve({ id }) }
    await result(await status(request('POST', { expectedVersion: 1, action: 'confirm' }, randomUUID()), context), 200)
    const destination = { appointmentId: id, expectedVersion: 2, branchId: a.west, staffUserId: a.otherStaff,
      scheduledDate: nextMonth, scheduledTime: '09:00' }
    const next = await result(await preview(request('POST', destination)), 200)
    await result(await move(request('POST', { ...destination, previewRevision: next.previewRevision }, randomUUID()), context), 200)
    await result(await status(request('POST', { expectedVersion: 3, action: 'cancel', reason: 'Fixture' }, randomUUID()), context), 200)
    const second = await result(await create(request('POST', { ...intent, previewRevision: evidence.previewRevision }, randomUUID())), 201)
    const secondContext = { params: Promise.resolve({ id: second.id }) }
    for (const [version, action] of ['confirm', 'arrive', 'complete'].entries()) {
      await result(await status(request('POST', { expectedVersion: version + 1, action }, randomUUID()), secondContext), 200)
    }
    expect(await payroll()).toEqual(before)
  } finally {
    await pg.query('delete from salary_slips where payroll_run_id=$1', [run])
    await pg.query('delete from payroll_runs where id=$1', [run])
  }
})

it('tests captured unbound leave in both directions after changing the branch zone', async () => {
  await save()
  const leaveDay = { day: bookingFixtureDay(), timeZone: 'America/New_York', boundStart: null, boundEnd: null }
  expect(await withTenant(session(), tx => approvedLeaveClashesWithBooking(tx, a.tenantId, a.staff, [leaveDay]))).toBe(true)
  expect(await withTenant(session(), tx => approvedLeaveClashesWithBooking(tx, a.tenantId, b.staff, [leaveDay]))).toBe(false)
  await pg.query('delete from service_appointment_events where tenant_id=$1', [a.tenantId])
  await pg.query('delete from service_appointment_lines where tenant_id=$1', [a.tenantId])
  await pg.query('delete from service_appointments where tenant_id=$1', [a.tenantId])
  const type = randomUUID()
  const leave = randomUUID()
  await pg.query("insert into leave_types(id,tenant_id,name,paid,created_by) values ($1,$2,'Annual',true,$3)", [type, a.tenantId, a.actor])
  await pg.query(`insert into leave_requests (id,tenant_id,branch_id,user_id,type_id,type_name,paid,start_date,end_date,time_zone,state,version)
    values ($1,$2,$3,$4,$5,'Annual',true,$6,$6,'America/New_York','approved',2)`,
  [leave, a.tenantId, a.west, a.staff, type, leaveDay.day])
  await pg.query(`insert into leave_dates (tenant_id,request_id,user_id,branch_id,day,active,binding_revision)
    values ($1,$2,$3,$4,$5,true,'off')`, [a.tenantId, leave, a.staff, a.west, leaveDay.day])
  await pg.query("update branches set timezone='Asia/Dubai' where id=$1", [a.east])
  expect(await result(await preview(request('POST', input())), 409)).toEqual({ code: 'STAFF_UNAVAILABLE' })
  await pg.query("update leave_requests set state='cancelled', version=3 where id=$1", [leave])
  await pg.query('update leave_dates set active=false where request_id=$1', [leave])
  await result(await preview(request('POST', input())), 200)
})

it('allows equivalent shift replacement but refuses projected loss of live coverage', async () => {
  await save()
  await withTenant(session(), async tx => {
    const [shift] = await tx.select().from(shifts).where(and(eq(shifts.tenantId, a.tenantId), eq(shifts.id, shiftId)))
    expect(await rosterClashesWithBooking(tx, a.tenantId, [a.staff], [], shift)).toBe(true)
    expect(await rosterClashesWithBooking(tx, a.tenantId, [a.staff], [{ ...shift, id: randomUUID() }], shift)).toBe(false)
    const booking = { staffUserId: a.staff, branchId: a.east, branchZone: 'Asia/Dubai',
      startsAt: new Date(day + 'T02:00Z'), blockedUntil: new Date(day + 'T03:00Z') }
    expect(await checkBookingCalendar(tx, a.tenantId, booking)).toMatchObject({ id: shiftId })
  })
})

it('finds carry-in shift coverage and excludes an exact midnight release from the next day', async () => {
  const occurrence = await seedBookingShift(pg.query.bind(pg), a, { day: '2099-01-04', start: '22:00', end: '04:00' })
  const interval = { staffUserId: a.staff, branchId: a.east, branchZone: 'UTC',
    startsAt: new Date('2099-01-04T23:30:00Z'), blockedUntil: new Date('2099-01-05T00:00:00Z') }
  await withTenant(session(), async tx => {
    const shift = await checkBookingCalendar(tx, a.tenantId, interval)
    expect(shift?.id).toBe(occurrence)
    expect(bookingWorkingDates(interval, shift!.workingDate)).toEqual(['2099-01-04'])
    const carryIn = { ...interval, startsAt: new Date('2099-01-05T00:00:00Z'), blockedUntil: new Date('2099-01-05T00:30:00Z') }
    expect((await checkBookingCalendar(tx, a.tenantId, carryIn))?.workingDate).toBe('2099-01-04')
    expect(bookingWorkingDates(carryIn, shift!.workingDate)).toEqual(['2099-01-04', '2099-01-05'])
  })
})
