/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { reserveFixture, seedBookingCompany } from '@/lib/appointments/booking/test-support/fixtures'
import { a, b, pg, login, request, result, bookingFixtureDay } from '@/lib/appointments/booking/test-support/service-booking'
import { broadcastChange } from '@/lib/websocket/broadcast'
import { GET as agenda, POST as create } from '../service-appointments/route'
import { GET as options } from '../service-appointments/options/route'
import { POST as preview } from '../service-appointments/preview/route'
import { GET as navigation } from '../my/service-appointments/navigation/route'
import { GET as buffer, PUT as editBuffer } from '../service-appointments/buffers/[itemId]/route'
import { DELETE as deleteItem } from '../items/[id]/route'
import { DELETE as deleteCustomer } from '../customers/[id]/route'

const day = bookingFixtureDay()

function draft(time: string, itemIds = [a.item]) {
  return { branchId: a.east, customerId: a.customer, staffUserId: a.staff, serviceItemIds: itemIds,
    scheduledDate: day, scheduledTime: time }
}

it('previews ordered snapshots, rejects forged inputs, and records a single replayable create', async () => {
  login()
  const intent = draft('09:00', [a.item.toUpperCase(), a.item])
  const bad = await result(await preview(request('POST', { ...intent, durationMinutes: 1 })), 400)
  expect(bad.code).toBe('INVALID_INPUT')
  await result(await preview(request('POST', { ...intent, customerId: b.customer })), 404)
  await result(await preview(request('POST', { ...intent, serviceItemIds: [b.item] })), 409)
  const evidence = await result(await preview(request('POST', intent)), 200)
  expect(evidence).toMatchObject({ durationMinutes: 60, bufferMinutes: 0, blockedUntil: `${day}T10:00:00.000Z` })
  const key = randomUUID()
  const input = { ...intent, previewRevision: evidence.previewRevision }
  const receipt = await result(await create(request('POST', input, key)), 201)
  expect(Object.keys(receipt).sort()).toEqual(['id', 'status', 'version'])
  const replay = await create(request('POST', input, key))
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await result(replay, 201)).toEqual(receipt)
  await result(await create(request('POST', { ...input, scheduledTime: '10:00' }, key)), 422)
  expect(broadcastChange).toHaveBeenCalledTimes(1)
  expect(await result(await preview(request('POST', draft('09:45'))), 409)).toEqual({ code: 'STAFF_UNAVAILABLE' })
  await result(await preview(request('POST', draft('10:00'))), 200)
  const rows = await pg.query('select position from service_appointment_lines where appointment_id=$1 order by position', [receipt.id])
  expect(rows.rows).toEqual([{ position: 1 }, { position: 2 }])
})

it('paginates 60 recorded rows, binds cursors and opens only scoped catalogue/history', async () => {
  login()
  const list = { branchId: a.east, day: bookingFixtureDay(31) }
  for (let n = 0; n < 60; n++) await reserveFixture(pg.query.bind(pg), a, { status: 'cancelled', day: list.day })
  const first = await result(await agenda(request('GET', undefined, undefined, list)), 200)
  const second = await result(await agenda(request('GET', undefined, undefined, { ...list, cursor: first.nextCursor })), 200)
  expect(first.rows).toHaveLength(50)
  expect(second.rows).toHaveLength(10)
  expect(new Set([...first.rows, ...second.rows].map(row => row.id))).toHaveProperty('size', 60)
  expect(second.nextCursor).toBeNull()
  await result(await agenda(request('GET', undefined, undefined, { ...list, day: bookingFixtureDay(32), cursor: first.nextCursor })), 400)
  await result(await agenda(request('GET', undefined, undefined, { ...list, branchId: b.east })), 404)
  expect(await result(await options(request('GET', undefined, undefined, { branchId: a.east, kind: 'service' })), 200))
    .toEqual({ rows: [{ id: a.item, label: 'Service', durationMinutes: 30, bufferMinutes: 0 }], nextCursor: null })
  expect(await result(await navigation(request()), 200)).toEqual({ canOpenServiceAppointments: true })
})

it('preserves buffer revisions including zero and refuses dependency deletes', async () => {
  login()
  const context = { params: Promise.resolve({ itemId: a.item }) }
  expect(await result(await buffer(request(), context), 200)).toMatchObject({ version: 0, bufferMinutes: 0 })
  const key = randomUUID()
  const input = { expectedVersion: 0, bufferMinutes: 0 }
  expect(await result(await editBuffer(request('PUT', input, key), context), 200)).toMatchObject({ version: 1, bufferMinutes: 0 })
  expect((await editBuffer(request('PUT', input, key), context)).headers.get('Idempotent-Replay')).toBe('true')
  await result(await editBuffer(request('PUT', input, randomUUID()), context), 409)
  const itemResult = await result(await deleteItem(request('DELETE'), { params: Promise.resolve({ id: a.item }) }), 400)
  expect(itemResult).toMatchObject({ suggestion: 'deactivate', dependencies: ['service booking buffer', 'service appointment history'] })
  const customerResult = await result(await deleteCustomer(request('DELETE', undefined, undefined, undefined, true),
    { params: Promise.resolve({ id: a.customer }) }), 400)
  expect(customerResult.issue).toMatchObject({ code: 'CUSTOMER_HAS_DEPENDENCIES',
    params: { dependencies: [{ kind: 'appointment', count: 61 }] } })
})

it('redacts a conflict in another branch and rejects the company write before parsing', async () => {
  login()
  const conflict = await reserveFixture(pg.query.bind(pg), a, { branch: a.west, time: '17:00' })
  await pg.query(`update service_appointments set scheduled_date=$2::date, starts_at=$3::timestamptz,
    blocked_until=$4::timestamptz where id=$1`, [conflict, day, `${day}T17:00:00Z`, `${day}T17:40:00Z`])
  await pg.query("update users set access_mode='scoped' where id=$1", [a.actor])
  await pg.query('insert into user_scopes(tenant_id,user_id,branch_id) values ($1,$2,$3)', [a.tenantId, a.actor, a.east])
  try {
    expect(await result(await preview(request('POST', draft('17:00'))), 409)).toEqual({ code: 'STAFF_UNAVAILABLE' })
    const context = { params: Promise.resolve({ itemId: 'not-a-uuid' }) }
    const malformed = new NextRequest('https://example.test/api/service-appointments/buffers/unknown', { method: 'PUT', body: '{' })
    const response = await editBuffer(malformed, context)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
  } finally {
    await pg.query("update users set access_mode='company' where id=$1", [a.actor])
  }
})

it('sanitizes only the named racing foreign-key failures after rollback', async () => {
  login(b)
  await pg.exec(`create function fail_booking_parent_delete() returns trigger language plpgsql as $$
    begin
      raise foreign_key_violation using message='private fixture detail',
        constraint=case tg_table_name when 'items' then 'service_appointment_lines_item_fk' else 'service_appointments_customer_fk' end;
    end $$;
    create trigger fail_booking_parent_delete before delete on items for each row execute function fail_booking_parent_delete();
    create trigger fail_booking_parent_delete before delete on customers for each row execute function fail_booking_parent_delete()`)
  try {
    const itemResult = await result(await deleteItem(request('DELETE'), { params: Promise.resolve({ id: b.item }) }), 409)
    expect(itemResult).toMatchObject({ suggestion: 'deactivate' })
    const customerResult = await result(await deleteCustomer(request('DELETE', undefined, undefined, undefined, true),
      { params: Promise.resolve({ id: b.customer }) }), 409)
    expect(customerResult.issue).toMatchObject({ code: 'CUSTOMER_HAS_DEPENDENCIES' })
    expect(JSON.stringify([itemResult, customerResult])).not.toContain('private fixture detail')
  } finally {
    await pg.exec(`drop trigger fail_booking_parent_delete on customers;
      drop trigger fail_booking_parent_delete on items;
      drop function fail_booking_parent_delete()`)
  }
})

it('protects a zero default by itself and preserves historical lines without a default', async () => {
  login(b)
  const bufferOnly = await result(await editBuffer(request('PUT', { expectedVersion: 0, bufferMinutes: 0 }, randomUUID()),
    { params: Promise.resolve({ itemId: b.item }) }), 200)
  expect(bufferOnly).toMatchObject({ version: 1, bufferMinutes: 0 })
  const first = await result(await deleteItem(request('DELETE'), { params: Promise.resolve({ id: b.item }) }), 400)
  expect(first).toMatchObject({ dependencies: ['service booking buffer'], suggestion: 'deactivate' })
  const item = randomUUID()
  await pg.query(`insert into items (id,tenant_id,name,kind,duration_minutes,track_stock)
    values($1,$2,'Frozen service','service',30,false)`, [item, b.tenantId])
  const appointment = await reserveFixture(pg.query.bind(pg), b, { status: 'cancelled' })
  await pg.query(`insert into service_appointment_lines (tenant_id,appointment_id,item_id,position,service_name,duration_minutes,buffer_minutes)
    values($1,$2,$3,1,'Frozen service',30,10)`, [b.tenantId, appointment, item])
  const second = await result(await deleteItem(request('DELETE'), { params: Promise.resolve({ id: item }) }), 400)
  expect(second).toMatchObject({ dependencies: ['service appointment history'], suggestion: 'deactivate' })
})

it('counts every booking status for customers without credit history', async () => {
  login(b)
  for (const status of ['scheduled', 'confirmed', 'arrived', 'completed', 'cancelled', 'no_show']) {
    const customer = randomUUID()
    await pg.query("insert into customers (id,tenant_id,name) values($1,$2,'Buyer without credit')", [customer, b.tenantId])
    const id = await reserveFixture(pg.query.bind(pg), b, { customer, status, time: '12:00' })
    const context = { params: Promise.resolve({ id: customer }) }
    const plain = await result(await deleteCustomer(request('DELETE'), context), 400)
    expect(plain.dependencies).toEqual(['1 service appointment(s)'])
    const typed = await result(await deleteCustomer(request('DELETE', undefined, undefined, undefined, true), context), 400)
    expect(typed.issue).toMatchObject({ code: 'CUSTOMER_HAS_DEPENDENCIES', params: { dependencies: [{ kind: 'appointment', count: 1 }] } })
    await pg.query('delete from service_appointments where id=$1 and tenant_id=$2', [id, b.tenantId])
  }
})

it('finds an active retail service or scoped history without exposing another branch', async () => {
  const query = pg.query.bind(pg)
  const retail = await seedBookingCompany(query)
  login(retail)
  await query("update tenants set business_type='retail' where id=$1", [retail.tenantId])
  await query("update users set access_mode='scoped' where id=$1", [retail.actor])
  await query('insert into user_scopes(tenant_id,user_id,branch_id) values ($1,$2,$3)',
    [retail.tenantId, retail.actor, retail.east])
  const read = async () => result(await navigation(request()), 200)

  expect(await read()).toEqual({ canOpenServiceAppointments: true })
  await query('update items set is_active=false where id=$1', [retail.item])
  await reserveFixture(query, retail, { branch: retail.west, status: 'cancelled' })
  expect(await read()).toEqual({ canOpenServiceAppointments: false })
  await reserveFixture(query, retail, { branch: retail.east, status: 'cancelled' })
  expect(await read()).toEqual({ canOpenServiceAppointments: true })
})
