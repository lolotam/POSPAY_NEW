/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { pg, login, request, bookingFixtureDay, observedAdvisoryLocks } from '../booking/test-support/service-booking'
import { seedDepositCompany } from '../test-support/service-deposit'
import { seedBookingShift, reserveFixture, seedBookingEvidence } from '../booking/test-support/fixtures'
import { POST as changeStatus } from '@/app/api/service-appointments/[id]/status/route'
import { POST as join, GET as list, PUT as leave } from '@/app/api/service-appointments/waitlist/route'
import { GET as matches } from '@/app/api/service-appointments/waitlist/matches/route'
import { POST as promote } from '@/app/api/service-appointments/waitlist/[entryId]/promote/route'
import { POST as message } from '@/app/api/service-appointments/waitlist/[entryId]/message/route'
import { runDepositWork } from '../deposits/work'
import { sendEmailWithLogging } from '@/lib/notifications/email/send'
jest.mock('@/lib/notifications/email/send', () => ({ sendEmailWithLogging: jest.fn() }))

it('rejects a preferred date beyond the two-year booking window and accepts an in-window join', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  login(a)
  const input = { branchId: a.east, itemId: a.item, customerId: a.customer }
  const rejected = await join(request('POST', { ...input, preferredDate: bookingFixtureDay(1100) }, randomUUID()))
  expect(rejected.status).toBe(422)
  expect(await rejected.json()).toEqual({ code: 'INVALID_INPUT' })
  const accepted = await join(request('POST', { ...input, preferredDate: bookingFixtureDay() }, randomUUID()))
  expect(accepted.status).toBe(201)
})

it('deduplicates aliases, suggests without booking, and promotes only on acceptance', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  login(a)
  const day = bookingFixtureDay()
  await seedBookingShift(pg.query.bind(pg), a, { day })
  await pg.query("UPDATE customers SET email='wait@example.test',mobile_phone='+96550000000' WHERE id=$1", [a.customer])
  const fields = { branchId: a.east, itemId: a.item, preferredDate: day }
  const first = await join(request('POST', { ...fields, customerId: a.customer }, randomUUID()))
  expect(first.status).toBe(201)
  const { id } = await first.json()
  expect((await join(request('POST', { ...fields, email: 'WAIT@example.test' }, randomUUID()))).status).toBe(200)
  expect((await join(request('POST', { ...fields, phone: '50000000' }, randomUUID()))).status).toBe(200)
  const query = { branchId: a.east, preferredDate: day, staffUserId: a.staff, scheduledDate: day,
    scheduledTime: '09:00', availableMinutes: '40' }
  const suggestions = await matches(request('GET', undefined, undefined, query))
  expect(suggestions.status).toBe(200)
  const { rows } = await suggestions.json()
  expect(rows).toEqual([expect.objectContaining({ id })])
  expect((await pg.query('SELECT id FROM service_appointments WHERE tenant_id=$1 AND scheduled_date=$2', [a.tenantId,day])).rows).toEqual([])
  const input = { version: 1, confirmed: true, booking: rows[0].booking }
  observedAdvisoryLocks.splice(0)
  expect((await promote(request('POST', input, randomUUID()), { params: Promise.resolve({ entryId: id }) })).status).toBe(201)
  expect(observedAdvisoryLocks).toEqual(['staff', 'waitlist', 'deposit'])
  expect((await list(request('GET', undefined, undefined, { branchId: a.east, preferredDate: day }))).status).toBe(200)
  expect((await pg.query('SELECT state,appointment_id FROM service_waitlist_entries WHERE id=$1',[id])).rows)
    .toEqual([{ state: 'booked', appointment_id: expect.any(String) }])
})

it('links a contact-only request only after resolving it to a verified customer', async () => {
  const a=await seedDepositCompany(pg.query.bind(pg),{country:'KW',currency:'KWD',autoPost:false})
  login(a)
  const day=bookingFixtureDay()
  await seedBookingShift(pg.query.bind(pg),a,{day})
  const {id}=await (await join(request('POST',{branchId:a.east,itemId:a.item,preferredDate:day,phone:'50000000'},randomUUID()))).json()
  const query={branchId:a.east,preferredDate:day,staffUserId:a.staff,scheduledDate:day,scheduledTime:'09:00',availableMinutes:'40'}
  expect((await (await matches(request('GET',undefined,undefined,query))).json()).rows[0].booking).toBeNull()
  await pg.query("UPDATE customers SET mobile_phone='50000000' WHERE id=$1",[a.customer])
  const {rows}=await (await matches(request('GET',undefined,undefined,query))).json()
  expect(rows[0].booking.customerId).toBe(a.customer)
  expect((await promote(request('POST',{version:1,confirmed:true,booking:rows[0].booking},randomUUID()),{params:Promise.resolve({entryId:id})})).status).toBe(201)
})

it('skips a longer service, refuses stale promotion, and never exposes a hidden duplicate', async () => {
  const a=await seedDepositCompany(pg.query.bind(pg),{country:'KW',currency:'KWD',autoPost:false})
  login(a)
  const day=bookingFixtureDay()
  await seedBookingShift(pg.query.bind(pg),a,{day})
  const longer=randomUUID()
  await pg.query("INSERT INTO items (id,tenant_id,name,kind,duration_minutes,track_stock) VALUES ($1,$2,'Long','service',50,false)",[longer,a.tenantId])
  const fields={branchId:a.east,preferredDate:day,customerId:a.customer}
  expect((await join(request('POST',{...fields,itemId:longer},randomUUID()))).status).toBe(201)
  const {id}=await (await join(request('POST',{...fields,itemId:a.item},randomUUID()))).json()
  const query={branchId:a.east,preferredDate:day,staffUserId:a.staff,scheduledDate:day,scheduledTime:'09:00',availableMinutes:'40'}
  const {rows}=await (await matches(request('GET',undefined,undefined,query))).json()
  expect(rows).toEqual([expect.objectContaining({id})])
  await pg.query("UPDATE users SET access_mode='scoped' WHERE id=$1",[a.actor])
  await pg.query('INSERT INTO user_scopes (tenant_id,user_id,branch_id) VALUES ($1,$2,$3)',[a.tenantId,a.actor,a.west])
  expect((await join(request('POST',{...fields,branchId:a.west,itemId:a.item},randomUUID()))).status).toBe(409)
  await pg.query("UPDATE users SET access_mode='company' WHERE id=$1",[a.actor])
  await pg.query('UPDATE attendance_occurrences SET cancelled_at=now(), cancelled_by=$3 WHERE tenant_id=$1 AND user_id=$2',[a.tenantId,a.staff,a.actor])
  const failed=await promote(request('POST',{version:1,confirmed:true,booking:rows[0].booking},randomUUID()),{params:Promise.resolve({entryId:id})})
  expect(failed.status).toBe(409)
  expect((await pg.query('SELECT state FROM service_waitlist_entries WHERE id=$1',[id])).rows).toEqual([{state:'waiting'}])
  expect((await leave(request('PUT',{entryId:id,version:1},randomUUID()))).status).toBe(200)
  expect((await pg.query('SELECT state FROM service_waitlist_entries WHERE id=$1',[id])).rows).toEqual([{state:'withdrawn'}])
})

it('suggests a newly cancelled slot in queue order, without booking or sending', async () => {
  const a=await seedDepositCompany(pg.query.bind(pg),{country:'KW',currency:'KWD',autoPost:false})
  login(a)
  const day=bookingFixtureDay()
  await seedBookingShift(pg.query.bind(pg),a,{day})
  const visit=await reserveFixture(pg.query.bind(pg),a,{day})
  await seedBookingEvidence(pg.query.bind(pg),a,visit)
  const {id}=await (await join(request('POST',{branchId:a.east,itemId:a.item,preferredDate:day,customerId:a.customer},randomUUID()))).json()
  const query={branchId:a.east,preferredDate:day}
  expect((await (await matches(request('GET',undefined,undefined,query))).json()).rows).toEqual([])
  expect((await changeStatus(request('POST',{action:'cancel',expectedVersion:1,reason:'Customer request'},randomUUID()),{params:Promise.resolve({id:visit})})).status).toBe(200)
  expect((await (await matches(request('GET',undefined,undefined,query))).json()).rows).toEqual([expect.objectContaining({id})])
  expect((await pg.query('SELECT state FROM service_waitlist_entries WHERE id=$1',[id])).rows).toEqual([{state:'waiting'}])
  expect((await pg.query('SELECT id FROM service_deposit_work WHERE waitlist_id=$1',[id])).rows).toEqual([])
})

it('queues only an explicit message and dispatches once; a changed scope cancels delivery',async()=>{
  const a=await seedDepositCompany(pg.query.bind(pg),{country:'KW',currency:'KWD',autoPost:false})
  login(a)
  jest.mocked(sendEmailWithLogging).mockResolvedValue({success:true,messageId:'fixture'})
  await pg.query("UPDATE customers SET email='wait@example.test' WHERE id=$1",[a.customer])
  const {id}=await (await join(request('POST',{branchId:a.east,itemId:a.item,preferredDate:bookingFixtureDay(),customerId:a.customer},randomUUID()))).json()
  expect((await pg.query('SELECT id FROM service_deposit_work WHERE waitlist_id=$1',[id])).rows).toEqual([])
  const key=randomUUID()
  const send=()=>message(request('POST',{version:1,channel:'email',locale:'en'},key),{params:Promise.resolve({entryId:id})})
  expect((await send()).status).toBe(202)
  expect((await send()).status).toBe(202)
  expect(sendEmailWithLogging).not.toHaveBeenCalled()
  await runDepositWork(a.tenantId)
  await runDepositWork(a.tenantId)
  expect(sendEmailWithLogging).toHaveBeenCalledTimes(1)
  expect((await pg.query('SELECT state FROM service_deposit_work WHERE waitlist_id=$1',[id])).rows).toEqual([{state:'sent'}])
  expect((await message(request('POST',{version:1,channel:'email',locale:'en'},randomUUID()),{params:Promise.resolve({entryId:id})})).status).toBe(202)
  await pg.query("UPDATE users SET access_mode='scoped' WHERE id=$1",[a.actor])
  await pg.query('INSERT INTO user_scopes (tenant_id,user_id,branch_id) VALUES ($1,$2,$3)',[a.tenantId,a.actor,a.west])
  await runDepositWork(a.tenantId)
  expect(sendEmailWithLogging).toHaveBeenCalledTimes(1)
  expect((await pg.query('SELECT state FROM service_deposit_work WHERE waitlist_id=$1 ORDER BY created_at',[id])).rows)
    .toEqual([{state:'sent'},{state:'cancelled'}])
})
