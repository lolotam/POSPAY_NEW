/** @jest-environment node */
import { fixture as f, login, request, result } from '@/lib/attendance/test-support/routes'
import { evidence, interval } from '@/lib/attendance/test-support/fixtures'
import { GET } from '../my/attendance/route'

test('self only, active profile, no parameters', async () => {
  login(f.a, f.a.manager)
  await result(await GET(request('GET')), 403)
  login(f.a)
  await result(await GET(request('GET', undefined, undefined, '?userId=' + f.b.employee)), 400)
})

test('mixed active branches, empty scope and personal endpoints are isolated both ways', async () => {
  for (const c of [f.a, f.b]) {
    const id = await interval(f.pg, c)
    await evidence(f.pg, c, id, false)
    login(c)
    expect(await result(await GET(request('GET')))).toMatchObject({
      openAttendance: { id, branch: { id: c.branchId } }, allowedActions: ['clock_out'],
      latestAction: { attendanceId: id, action: 'clock_in', localTime: '23:00:00.000' },
    })
    login(c, c.companyUser)
    const personal = await result(await GET(request('GET')))
    expect(personal).toMatchObject({ latestAction: null, openAttendance: null, allowedActions: ['clock_in'] })
    expect(personal.eligibleBranches.map((b: { id: string }) => b.id).sort()).toEqual([c.shop, c.branchId, c.second].sort())
    login(c, c.empty)
    expect(await result(await GET(request('GET')))).toMatchObject({ eligibleBranches: [], allowedActions: [] })
  }
})

test('hidden open branch discloses no history and blocks another clock in', async () => {
  const { a, pg } = f
  login(a)
  await pg.query('delete from user_scopes where tenant_id=$1 and user_id=$2', [a.tenantId, a.employee])
  expect(await result(await GET(request('GET')))).toEqual({
    status: 'assistance_required', reason: 'OPEN_ATTENDANCE_UNAVAILABLE',
    openAttendance: null, latestAction: null, eligibleBranches: [], allowedActions: []
  })
})

test('manual endpoint uses effective time without exposing recording details', async () => {
  const c = { ...f.b, employee: f.b.companyUser }
  const id = await interval(f.pg, c, true)
  await evidence(f.pg, c, id, true)
  login(c)
  const data = await result(await GET(request('GET')))
  expect(data.latestAction).toMatchObject({ action: 'clock_out', recordedAt: '2026-12-12T00:01:00.000Z' })
  expect(JSON.stringify(data)).not.toMatch(/recordedBy|reason|Missed scan/)
})
