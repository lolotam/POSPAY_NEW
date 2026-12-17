/** @jest-environment node */
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
import { login, intent, opening, pending, request } from '@/lib/leave/test-support/routes'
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
import { interval } from '../test-support/fixtures'
import { publishNight } from '@/lib/leave/test-support/shifts'
import { GET as mine } from '@/app/api/my/attendance/results/route'
import { GET as staff } from '@/app/api/attendance/results/route'

test('approved overlay follows authorised personal and management facts without revising punches', async () => {
  const { a } = f
  await publishNight(f, '2026-12-10')
  await interval(f.pg, a, true)
  const id = await pending(f, intent(f, await opening(f), '2026-12-10', '2026-12-11'))
  const read = async (actor = a.employee) => {
    login(f, actor)
    const result = await (actor === a.employee ? mine : staff)(request(undefined, undefined, '?from=2026-12-10&to=2026-12-11'))
    expect(result.status).toBe(200)
    return (await result.json()).rows
  }
  const before = await read()
  expect(before).toHaveLength(2)
  login(f, a.owner)
  expect((await decide(id)).status).toBe(200)
  for (const actor of [a.employee, a.manager]) {
    const rows = await read(actor)
    expect(rows).toMatchObject([{ leaveCovered: true, workedOnLeave: false, revision: before[0].revision },
    { leaveCovered: true, workedOnLeave: true, revision: before[1].revision }])
    expect(JSON.stringify(rows)).not.toContain('private')
  }
  expect(await read(await a.person('manager', a.second))).toEqual([])
  login(f, a.owner)
  expect((await decide(id, 'cancel')).status).toBe(200)
  expect(await read()).toEqual(before)
})

test('unresolved visits count as work on an approved leave shift', async () => {
  const { a, pg } = f
  const user = (await a.linked()).id
  const occurrenceId = await publishNight(f, '2026-12-15', user)
  const id = await pending(f, intent(f, await opening(f, user), '2026-12-15'), user)
  login(f, a.owner)
  expect((await decide(id)).status).toBe(200)
  await pg.query(`insert into attendance_records (tenant_id,user_id,branch_id,
    clock_in_at,clock_in_timezone,clock_in_local_date,clock_in_local_time,clock_in_offset_minutes,
    clock_out_at,clock_out_timezone,clock_out_local_date,clock_out_local_time,clock_out_offset_minutes)
    values ($1,$2,$3,'2026-12-15 17:00Z','Asia/Kuwait','2026-12-15','20:00',180,
      '2026-12-15 19:00Z','Asia/Kuwait','2026-12-15','22:00',180),
    ($1,$2,$3,'2026-12-15 18:00Z','Asia/Kuwait','2026-12-15','21:00',180,
      '2026-12-15 20:00Z','Asia/Kuwait','2026-12-15','23:00',180)`, [a.tenantId, user, a.branchId])
  const previousTime = f.now()
  try {
    await f.setTime('2026-12-16T12:00:00Z')
    login(f, user)
    const result = await mine(request(undefined, undefined, '?from=2026-12-15&to=2026-12-15'))
    expect(result.status).toBe(200)
    expect((await result.json()).rows.find((row: { occurrenceId: string | null }) => row.occurrenceId === occurrenceId))
      .toMatchObject({ leaveCovered: true, workedOnLeave: true, visits: [], unresolvedVisitIds: [expect.any(String), expect.any(String)] })
  } finally { await f.setTime(previousTime) }
})
