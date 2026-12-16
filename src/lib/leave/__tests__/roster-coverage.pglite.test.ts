/** @jest-environment node */
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
import { login, intent, opening, pending, refused } from '@/lib/leave/test-support/routes'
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
