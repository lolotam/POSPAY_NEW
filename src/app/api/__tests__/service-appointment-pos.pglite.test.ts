/** @jest-environment node */
import { a, b, pg, login, request, result } from '@/lib/appointments/booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { GET as draft } from '../service-appointments/[id]/pos-draft/route'
import { GET as detail } from '../service-appointments/[id]/route'

it('returns ordered repeats and one performer per line without writing financial facts', async () => {
  login()
  const id = await reserveFixture(pg.query.bind(pg), a)
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query("update service_appointments set status='arrived' where id=$1", [id])
  await pg.query(`insert into service_appointment_lines (tenant_id,appointment_id,item_id,position,service_name,duration_minutes,buffer_minutes)
    values ($1,$2,$3,2,'Repeated service',30,0)`, [a.tenantId, id, a.item])
  const pos = (expectedVersion = '1', branchId = a.east) => draft(request('GET', undefined, undefined, { branchId, expectedVersion }),
    { params: Promise.resolve({ id }) })
  const snapshot = async () => (await pg.query(`select (select count(*) from sales) as sales,
    (select count(*) from journal_entries) as journals, (select count(*) from salon_commission_entries) as commissions,
    (select count(*) from service_appointment_events) as events`)).rows
  const before = await snapshot()
  const line = { itemId: a.item, performers: [{ userId: a.staff, shareBps: 10000 }] }
  // Station 4.11 (Carbon round 4, finding 6): the draft of the point of sale
  // carries the receipts of the deposit (their method and the money that may
  // still be spent) and the right of the person to pay the excess out: the
  // screen computes the ways the excess may leave the salon with them.
  const deposit = { available: '0.000', choices: [], payoutAllowed: false, sources: [],
    collectingBranchId: null, due: '0.000', excess: '0.000' }
  expect(await result(await pos(), 200)).toEqual({ appointment: { id, version: 1, depositVersion: null },
    deposit, customerId: a.customer, lines: [line, line] })
  await pg.query("update tenants set business_type='restaurant' where id=$1", [a.tenantId])
  expect(await result(await pos(), 409)).toEqual({ code: 'POS_DRAFT_UNAVAILABLE' })
  expect(await result(await detail(request(), { params: Promise.resolve({ id }) }), 200)).toMatchObject({ canPreparePos: false })
  await pg.query("update tenants set business_type='salon' where id=$1", [a.tenantId])
  expect(await snapshot()).toEqual(before)
  await result(await pos('1', a.west), 404)
  login(b)
  await result(await pos(), 404)
  login()
  await pg.query("update service_appointments set status='completed', version=2 where id=$1", [id])
  await result(await pos(), 409)
  expect(await result(await pos('2'), 200)).toEqual({ appointment: { id, version: 2, depositVersion: null },
    deposit, customerId: a.customer, lines: [line, line] })
  await pg.query("insert into role_permission_overrides (tenant_id,role,permission_key,is_granted) values ($1,'manager','createSales',false)", [a.tenantId])
  await result(await pos('2'), 403)
  await pg.query("delete from role_permission_overrides where tenant_id=$1 and permission_key='createSales'", [a.tenantId])
  await pg.query("update service_appointments set status='confirmed' where id=$1", [id])
  await result(await pos('2'), 409)
  await pg.query("update service_appointments set status='completed' where id=$1", [id])
  await pg.query("update employee_profiles set employment_status='terminated' where user_id=$1", [a.staff])
  expect(await result(await pos('2'), 409)).toEqual({ code: 'STAFF_UNAVAILABLE' })
  expect(await snapshot()).toEqual(before)
})
