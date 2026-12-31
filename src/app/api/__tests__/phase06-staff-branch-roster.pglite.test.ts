/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { a, b, bookingFixtureDay, login, pg, result } from '@/lib/appointments/booking/test-support/service-booking'
import { PUT as defineShift } from '@/app/api/attendance/shifts/route'
import { POST as previewRoster } from '@/app/api/attendance/roster/preview/route'
import { GET as roster, POST as publishRoster } from '@/app/api/attendance/roster/route'
import { GET as personalRoster } from '@/app/api/my/attendance/roster/route'
import { POST as previewBooking } from '@/app/api/service-appointments/preview/route'
import { GET as agenda, POST as createBooking } from '@/app/api/service-appointments/route'
import { GET as performers } from '@/app/api/pos/performers/route'

function get(path: string, query: Record<string, string>) {
  return new NextRequest(`http://localhost/api/${path}?${new URLSearchParams(query)}`)
}

function write(path: string, method: 'PUT' | 'POST', body: object) {
  return new NextRequest(`http://localhost/api/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
    body: JSON.stringify(body),
  })
}

it('S106/S037 joins a published shift to booking and POS staff eligibility on the same branch and work day', async () => {
  const day = bookingFixtureDay(33)
  const range = { from: day, to: day }
  await pg.query('insert into attendance_policies(tenant_id,updated_by,version,grace_minutes) values ($1,$2,1,0)', [a.tenantId, a.actor])
  await pg.query("update users set access_mode='scoped' where tenant_id=$1 and id in ($2,$3)", [a.tenantId, a.staff, a.otherStaff])
  await pg.query('insert into user_scopes(tenant_id,user_id,branch_id) values ($1,$2,$3),($1,$4,$5)',
    [a.tenantId, a.staff, a.east, a.otherStaff, a.west])
  login()
  const eastRoster = get('attendance/roster', { ...range, branchId: a.east })
  expect((await result(await roster(eastRoster), 200)).occurrences).toEqual([])

  const { definitionId, version } = await result(await defineShift(write('attendance/shifts', 'PUT', {
    branchId: a.east, name: 'Synthetic morning', startTime: '08:00', endTime: '12:00', expectedVersion: 0, retired: false,
  })), 200)
  const intent = { action: 'publish', branchId: a.east, definitionId, definitionVersion: version, date: day, userIds: [a.staff] }
  const { previewRevision } = await result(await previewRoster(write('attendance/roster/preview', 'POST', intent)), 200)
  const { occurrenceIds: [occurrenceId] } = await result(await publishRoster(write('attendance/roster', 'POST', { ...intent, previewRevision })), 200)
  const coverage = { id: occurrenceId, workingDate: day, startsAt: `${day}T08:00:00.000Z`, endsAt: `${day}T12:00:00.000Z` }
  expect((await result(await roster(eastRoster), 200)).occurrences).toMatchObject([{ ...coverage, userId: a.staff, branch: { id: a.east } }])

  const booking = { branchId: a.east, customerId: a.customer, staffUserId: a.staff, serviceItemIds: [a.item], scheduledDate: day, scheduledTime: '11:30' }
  expect(await result(await previewBooking(write('service-appointments/preview', 'POST', {
    ...booking, scheduledTime: '11:31',
  })), 409)).toMatchObject({ code: 'STAFF_UNAVAILABLE' })
  const available = await result(await previewBooking(write('service-appointments/preview', 'POST', booking)), 200)
  expect(available.blockedUntil).toBe(coverage.endsAt)
  const appointment = await result(await createBooking(write('service-appointments', 'POST', { ...booking, previewRevision: available.previewRevision })), 201)
  const eastAgenda = get('service-appointments', { branchId: a.east, day, staffUserId: a.staff })
  expect((await result(await agenda(eastAgenda), 200)).rows).toMatchObject([{
    id: appointment.id, branchId: a.east, staffUserId: a.staff, startsAt: `${day}T11:30:00.000Z`,
  }])
  expect(await result(await performers(get('pos/performers', { branchId: a.east })), 200))
    .toContainEqual(expect.objectContaining({ id: a.staff }))
  expect(await result(await performers(get('pos/performers', { branchId: a.west })), 200))
    .not.toContainEqual(expect.objectContaining({ id: a.staff }))

  login(a, a.staff)
  expect((await result(await personalRoster(get('my/attendance/roster', range)), 200)).occurrences).toMatchObject([coverage])
  login(a, a.otherStaff)
  expect((await result(await personalRoster(get('my/attendance/roster', range)), 200)).occurrences).toEqual([])
  expect((await roster(eastRoster)).status).toBe(403)
  expect((await agenda(eastAgenda)).status).toBe(404)
  expect((await performers(get('pos/performers', { branchId: a.east }))).status).toBe(403)
  login(b)
  expect((await agenda(eastAgenda)).status).toBe(404)
  expect(await result(await performers(get('pos/performers', { branchId: a.east })), 200)).toEqual([])
})
