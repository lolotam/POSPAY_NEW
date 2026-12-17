/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { seedBookingShift } from '@/lib/appointments/booking/test-support/fixtures'
import { a, b, pg, login, request, result } from './fixtures/service-booking'
import { POST as preview } from '../service-appointments/preview/route'
import { POST as create } from '../service-appointments/route'
import { GET as detail } from '../service-appointments/[id]/route'
import { POST as move } from '../service-appointments/[id]/move/route'
import { POST as status } from '../service-appointments/[id]/status/route'
import { broadcastChange } from '@/lib/websocket/broadcast'

beforeAll(async () => {
  await seedBookingShift(pg.query.bind(pg), a, { branchId: a.west, staffUserId: a.otherStaff })
})

const context = (id: string) => ({ params: Promise.resolve({ id }) })
async function planned(intent: object) {
  const { previewRevision } = await result(await preview(request('POST', intent)), 200)
  return { ...intent, previewRevision }
}

async function book(time: string, branchId = a.east, staffUserId = a.staff) {
  const intent = { branchId, customerId: a.customer, staffUserId, serviceItemIds: [a.item],
    scheduledDate: '2099-01-02', scheduledTime: time }
  return result(await create(request('POST', await planned(intent), randomUUID())), 201)
}

it('replays a move before stale checks, refuses replay after source grant revocation and hides East history', async () => {
  login()
  const { id } = await book('09:00', a.west, a.otherStaff)
  const east = await planned({ appointmentId: id, expectedVersion: 1, branchId: a.east, staffUserId: a.staff,
    scheduledDate: '2099-01-02', scheduledTime: '09:00' })
  await result(await move(request('POST', east, randomUUID()), context(id)), 200)
  const west = await planned({ appointmentId: id, expectedVersion: 2, branchId: a.west, staffUserId: a.otherStaff,
    scheduledDate: '2099-01-02', scheduledTime: '09:00' })
  const key = randomUUID()
  const receipt = await result(await move(request('POST', west, key), context(id)), 200)
  expect(receipt).toEqual({ id, status: 'scheduled', version: 3 })
  expect(broadcastChange).toHaveBeenLastCalledWith(a.tenantId, 'service-appointment', 'updated', id, undefined,
    { branchIds: [a.east, a.west] })
  expect((await move(request('POST', west, key), context(id))).headers.get('Idempotent-Replay')).toBe('true')
  await pg.query("update users set access_mode='scoped' where id=$1", [a.actor])
  await pg.query('insert into user_scopes (tenant_id,user_id,branch_id) values ($1,$2,$3)', [a.tenantId, a.actor, a.west])
  try {
    const forbidden = await result(await move(request('POST', west, key), context(id)), 403)
    expect(forbidden).toEqual({ code: 'REPLAY_FORBIDDEN' })
    const visible = await result(await detail(request(), context(id)), 200)
    expect(visible.events.map((event: { version: number }) => event.version)).toEqual([1, 3])
    expect(JSON.stringify(visible)).not.toContain(a.east)
    login(b)
    await result(await detail(request(), context(id)), 404)
  } finally {
    await pg.query("update users set access_mode='company' where id=$1", [a.actor])
  }
})

it('keeps departed assignments and permits a reasoned future cancellation', async () => {
  login()
  const { id } = await book('11:00')
  await pg.query("update employee_profiles set employment_status='terminated' where tenant_id=$1 and user_id=$2",
    [a.tenantId, a.staff])
  const current = await result(await detail(request(), context(id)), 200)
  expect(current).toMatchObject({ version: 1, needsResolution: true, actions: ['move', 'cancel'] })
  await result(await status(request('POST', { expectedVersion: 1, action: 'no_show' }, randomUUID()), context(id)), 400)
  const confirm = await result(await status(request('POST', { expectedVersion: 1, action: 'confirm' }, randomUUID()), context(id)), 409)
  expect(confirm).toEqual({ code: 'STAFF_UNAVAILABLE' })
  await result(await status(request('POST', { expectedVersion: 2, action: 'cancel', reason: 'Some reason' }, randomUUID()), context(id)), 409)
  const cancelled = await result(await status(request('POST', { expectedVersion: 1, action: 'cancel', reason: '  Staff left  ' }, randomUUID()), context(id)), 200)
  expect(cancelled).toEqual({ id, status: 'cancelled', version: 2 })
  const recorded = await result(await detail(request(), context(id)), 200)
  expect(recorded.blockedUntil).toBe(current.blockedUntil)
  expect(recorded.events.at(-1)).toMatchObject({ reason: 'Staff left', status: 'cancelled', version: 2 })
})

it('allows an eligible late confirmation, refuses future-only edits and rolls back a failed event write', async () => {
  login()
  const { id } = await book('15:00', a.west, a.otherStaff)
  await pg.query(`with clock as (select date_trunc('minute', clock_timestamp()) - interval '1 minute' as start)
    update service_appointments set starts_at = clock.start, blocked_until = clock.start + interval '30 minutes',
      scheduled_date = (clock.start at time zone 'UTC')::date, scheduled_time = (clock.start at time zone 'UTC')::time
    from clock where id=$1`, [id])
  const reject = await result(await status(request('POST', { expectedVersion: 1, action: 'cancel', reason: 'Late change' }, randomUUID()), context(id)), 409)
  expect(reject).toEqual({ code: 'APPOINTMENT_CHANGED' })
  const key = randomUUID()
  const command = { expectedVersion: 1, action: 'confirm' }
  await pg.exec(`create function fail_booking_event() returns trigger language plpgsql as $$
    begin if new.kind = 'confirmed' then raise exception 'injected event write failure'; end if; return new; end $$;
    create trigger fail_booking_event before insert on service_appointment_events
    for each row execute function fail_booking_event()`)
  try {
    await result(await status(request('POST', command, key), context(id)), 503)
    const unchanged = await result(await detail(request(), context(id)), 200)
    expect(unchanged).toMatchObject({ version: 1, status: 'scheduled' })
    expect(unchanged.events).toHaveLength(1)
  } finally {
    await pg.exec('drop trigger fail_booking_event on service_appointment_events; drop function fail_booking_event()')
  }
  expect(await result(await status(request('POST', command, key), context(id)), 200))
    .toEqual({ id, version: 2, status: 'confirmed' })
})

it('retains the recorded branch and refuses attribution after the performer transfers', async () => {
  login()
  const { id } = await book('17:00', a.west, a.otherStaff)
  await pg.query("update users set access_mode='scoped' where id=$1", [a.otherStaff])
  await pg.query('insert into user_scopes (tenant_id,user_id,branch_id) values ($1,$2,$3)', [a.tenantId, a.otherStaff, a.east])
  const read = await result(await detail(request(), context(id)), 200)
  expect(read).toMatchObject({ branchId: a.west, staffUserId: a.otherStaff, version: 1, needsResolution: true })
  expect(await result(await status(request('POST', { expectedVersion: 1, action: 'confirm' }, randomUUID()), context(id)), 409))
    .toEqual({ code: 'STAFF_UNAVAILABLE' })
})

it('moves frozen lines to an eligible branch after retirement without enabling bookings there', async () => {
  login(b)
  await seedBookingShift(pg.query.bind(pg), b)
  await seedBookingShift(pg.query.bind(pg), b, { branchId: b.west, staffUserId: b.otherStaff })
  const initial = { branchId: b.east, staffUserId: b.staff, customerId: b.customer, serviceItemIds: [b.item],
    scheduledDate: '2099-01-02', scheduledTime: '09:00' }
  const { id } = await result(await create(request('POST', await planned(initial), randomUUID())), 201)
  await pg.query('update items set is_active=false where tenant_id=$1 and id=$2', [b.tenantId, b.item])
  const read = await result(await detail(request(), context(id)), 200)
  expect(read.destinations).toContainEqual(expect.objectContaining({ id: b.west }))
  await result(await preview(request('POST', { ...initial, branchId: b.west, staffUserId: b.otherStaff })), 404)
  const transfer = await planned({ appointmentId: id, expectedVersion: 1, branchId: b.west,
    staffUserId: b.otherStaff, scheduledDate: initial.scheduledDate, scheduledTime: '10:00' })
  const key = randomUUID()
  await result(await move(request('POST', transfer, key), context(id)), 200)
  expect((await move(request('POST', transfer, key), context(id))).headers.get('Idempotent-Replay')).toBe('true')
})
