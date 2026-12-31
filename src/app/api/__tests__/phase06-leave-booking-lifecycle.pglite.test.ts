/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
import { intent, login, opening, pending, refused, request } from '@/lib/leave/test-support/routes'
import { decide } from '@/lib/leave/test-support/decisions'
import { publishNight } from '@/lib/leave/test-support/shifts'
import { GET as requests } from '@/app/api/my/leave/route'
import { GET as balances } from '@/app/api/my/leave/balances/route'
import { GET as roster } from '@/app/api/my/attendance/roster/route'
import { POST as previewBooking } from '@/app/api/service-appointments/preview/route'
import { POST as createBooking } from '@/app/api/service-appointments/route'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn() }))

let f: LeaveFixture
const originalRole = process.env.DATABASE_APP_ROLE
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  f = await leaveFixture()
}, 120_000)
afterAll(async () => {
  if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = originalRole
  await f?.pg.close()
})

async function json(response: Promise<Response>, status = 200) {
  const res = await response
  const body = await res.json()
  expect({ status: res.status, body }).toMatchObject({ status })
  return body
}

it('S032/S033/S036/S037 reconciles an unpaid decision and its reversal with the same overnight booking and roster assignment', async () => {
  const { a, b, pg } = f
  const day = '2026-12-20'
  const nextDay = '2026-12-21'
  const dateQuery = `?from=${day}&to=${nextDay}`
  const type = await opening(f, a.employee, 2026, 5, randomUUID(), false)
  const customer = randomUUID()
  const item = randomUUID()
  await pg.query("insert into customers (tenant_id,id,name) values ($1,$2,'Phase 06 client')", [a.tenantId, customer])
  await pg.query(`insert into items (tenant_id,id,name,kind,duration_minutes,track_stock)
    values ($1,$2,'Phase 06 service','service',30,false)`, [a.tenantId, item])
  const occurrenceId = await publishNight(f, day)
  const booking = {
    branchId: a.branchId, customerId: customer, staffUserId: a.employee, serviceItemIds: [item],
    scheduledDate: nextDay, scheduledTime: '01:30',
  }
  const balance = () => json(balances(request(undefined, undefined, `?year=2026&typeId=${type}`)))
  const mine = () => json(requests(request(undefined, undefined, dateQuery)))
  const myRoster = () => json(roster(request(undefined, undefined, dateQuery)))
  const coverage = { id: occurrenceId, workingDate: day, endDate: nextDay, branch: { id: a.branchId } }
  const expectBinding = async (id: string, active: boolean) => {
    const binding = await pg.query(`select user_id, branch_id, day::text, occurrence_id, active from leave_dates
      where tenant_id=$1 and request_id=$2`, [a.tenantId, id])
    expect(binding.rows).toEqual([{ user_id: a.employee, branch_id: a.branchId, day, occurrence_id: occurrenceId, active }])
  }
  const id = await pending(f, intent(f, type, day))
  expect(await balance()).toMatchObject({ balances: [{ available: 5, pending: 1 }] })
  expect(await mine()).toMatchObject({ requests: [{ id, state: 'pending' }] })
  expect(await myRoster()).toMatchObject({ occurrences: [coverage] })
  login(f, a.colleague)
  expect(await mine()).toMatchObject({ requests: [] })
  login(f, f.retailEmployee, b)
  expect(await mine()).toMatchObject({ requests: [] })

  login(f, a.owner)
  expect(await json(previewBooking(request(booking)))).toMatchObject({ blockedUntil: '2026-12-20T23:00:00.000Z' })
  expect(await json(decide(id))).toMatchObject({ state: 'approved', quantities: [{ year: 2026, deltaDays: -1 }] })
  await expectBinding(id, true)
  expect(await json(previewBooking(request(booking)), 409)).toMatchObject({ code: 'STAFF_UNAVAILABLE' })
  login(f)
  expect(await balance()).toMatchObject({ balances: [{ available: 4, pending: 0 }] })
  expect(await mine()).toMatchObject({ requests: [{ id, state: 'approved' }] })
  expect(await myRoster()).toMatchObject({ occurrences: [coverage] })

  login(f, a.owner)
  expect(await json(decide(id, 'cancel'))).toMatchObject({ state: 'cancelled', quantities: [{ year: 2026, deltaDays: 1 }] })
  await expectBinding(id, false)
  const { previewRevision } = await json(previewBooking(request(booking)))
  await json(createBooking(request({ ...booking, previewRevision })), 201)
  const nextRequest = await pending(f, intent(f, type, day))
  login(f, a.owner)
  await refused(await decide(nextRequest), 409, 'BOOKING_DEPENDENCY')
  expect((await pg.query(`select request_id, delta_days from leave_movements
    where tenant_id=$1 and user_id=$2 order by delta_days`, [a.tenantId, a.employee])).rows)
    .toEqual([{ request_id: id, delta_days: -1 }, { request_id: id, delta_days: 1 }])
  login(f)
  expect(await balance()).toMatchObject({ balances: [{ available: 5, pending: 1 }] })
  expect(await mine()).toMatchObject({ requests: expect.arrayContaining([
    expect.objectContaining({ id, state: 'cancelled' }), expect.objectContaining({ id: nextRequest, state: 'pending' }),
  ]) })
  expect(await myRoster()).toMatchObject({ occurrences: [coverage] })
})
