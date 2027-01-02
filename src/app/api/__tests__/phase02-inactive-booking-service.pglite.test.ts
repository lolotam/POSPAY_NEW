/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { a, b, bookingFixtureDay, login, pg, request, result } from '@/lib/appointments/booking/test-support/service-booking'
import { GET as options } from '@/app/api/service-appointments/options/route'
import { POST as preview } from '@/app/api/service-appointments/preview/route'
import { POST as create } from '@/app/api/service-appointments/route'
import { GET as detail } from '@/app/api/service-appointments/[id]/route'

it('S001: retiring one service excludes stale and new selections without rewriting a booked visit', async () => {
  login()
  const active = randomUUID()
  await pg.query(`INSERT INTO items (tenant_id, id, name, kind, duration_minutes, track_stock)
    VALUES ($1, $2, 'Service alternative', 'service', 45, false)`, [a.tenantId, active])
  const list = async (search = '') => (await result(await options(request('GET', undefined, undefined,
    { branchId: a.east, kind: 'service', search })), 200)).rows
  const choice = { id: active, label: 'Service alternative', durationMinutes: 45, bufferMinutes: 0 }
  expect(await list()).toHaveLength(2)
  const original = { branchId: a.east, staffUserId: a.staff, customerId: a.customer, serviceItemIds: [a.item],
    scheduledDate: bookingFixtureDay(), scheduledTime: '09:00' }
  const prepare = async (intent: typeof original) => result(await preview(request('POST', intent, randomUUID())), 200)
  const { previewRevision } = await prepare(original)
  const visit = await result(await create(request('POST', { ...original, previewRevision }, randomUUID())), 201)
  const history = () => detail(request(), { params: Promise.resolve({ id: visit.id }) })
  const before = await result(await history(), 200)
  expect(before.lines).toMatchObject([{ itemId: a.item, serviceName: 'Service', durationMinutes: 30 }])
  const later = { ...original, scheduledTime: '11:00' }
  const stale = await prepare(later)
  const saved = async () => (await pg.query(`SELECT row_to_json(v) AS visit,
    (SELECT json_agg(l ORDER BY position) FROM service_appointment_lines l
      WHERE l.tenant_id=v.tenant_id AND l.appointment_id=v.id) AS lines,
    (SELECT json_agg(e ORDER BY version) FROM service_appointment_events e
      WHERE e.tenant_id=v.tenant_id AND e.appointment_id=v.id) AS events
    FROM service_appointments v WHERE v.tenant_id=$1 ORDER BY v.id`, [a.tenantId])).rows
  const savedBefore = await saved()
  expect(savedBefore).toHaveLength(1)

  await pg.query(`UPDATE items SET is_active=false, name='Retired', duration_minutes=60
    WHERE tenant_id=$1 AND id=$2`, [a.tenantId, a.item])
  expect(await list()).toEqual([choice])
  expect(await list('Retired')).toEqual([])
  expect(await result(await preview(request('POST', later, randomUUID())), 409)).toMatchObject({ code: 'SERVICE_UNAVAILABLE' })
  expect(await result(await create(request('POST', { ...later, previewRevision: stale.previewRevision }, randomUUID())), 409))
    .toMatchObject({ code: 'SERVICE_UNAVAILABLE' })
  expect((await result(await history(), 200)).lines).toEqual(before.lines)
  expect(await saved()).toEqual(savedBefore)
  expect(await prepare({ ...later, serviceItemIds: [active] })).toHaveProperty('previewRevision')
  login(b)
  await result(await history(), 404)
}, 60000)
