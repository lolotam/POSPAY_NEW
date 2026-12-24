/** @jest-environment node */
import { fixture as f, login, request, result } from '@/lib/attendance/test-support/routes'
import { evidence, interval } from '@/lib/attendance/test-support/fixtures'
import { GET } from '../my/attendance/route'
import { withTenantTransaction, type TenantSessionContext } from '@/lib/db/tenant-context'
import { attendanceNavigation as resolveLinks } from '@/lib/attendance/navigation'
import * as scopes from '@/lib/branches/scope'

test('an unresolved request scope fails closed without exposing data', async () => {
  login(f.a)
  const scope = jest.spyOn(scopes, 'scopeOf').mockImplementation(() => { throw new Error('scope missing') })
  try {
    expect((await result(await GET(request('GET')), 403)).code).toBe('SCOPE_UNAVAILABLE')
  } finally { scope.mockRestore() }
})

test('navigation resolves personal eligibility and permission grants independently', async () => {
  const { a, b } = f
  const attendanceNavigation = (session: TenantSessionContext) =>
    withTenantTransaction(session, tx => resolveLinks(tx, session, scopes.scopeOf(session)))
  expect(await attendanceNavigation(a.session(a.employee))).toEqual({ personal: true, display: false, correction: false,
    settings: false, personalRoster: true, management: false, past: false,
    leaveRequests: false, leavePeriod: false, leaveAllowances: false, myLeave: true })
  expect(await attendanceNavigation(a.session(a.manager))).toEqual({ personal: false, display: true, correction: true,
    settings: true, personalRoster: false, management: true, past: false,
    leaveRequests: false, leavePeriod: false, leaveAllowances: false, myLeave: false })
  expect(await attendanceNavigation(a.session(a.suspended))).toEqual({ personal: false, display: false, correction: false,
    settings: false, personalRoster: false, management: false, past: false,
    leaveRequests: false, leavePeriod: false, leaveAllowances: false, myLeave: false })
  expect(await attendanceNavigation(a.session(b.manager))).toBeUndefined()
  expect(await attendanceNavigation(a.session(a.revoked.id))).toBeUndefined()
})

test('mixed endpoints keep the stored calendar, break ties by recording time and hide inactive activity', async () => {
  const { a, pg } = f
  const employee = await a.person('cashier', 'company', 'active')
  const c = { ...a, employee, branchId: a.shop }
  const id = await interval(pg, c, true)
  await evidence(pg, c, id, false)
  await evidence(pg, c, id, true, { occurred_at: '2026-12-11 23:00Z' })
  await pg.query("update attendance_records set clock_out_at=clock_in_at,clock_out_local_time=clock_in_local_time, clock_out_local_date=clock_in_local_date where tenant_id=$1 and id=$2", [a.tenantId, id])
  await pg.query("update branches set timezone='Asia/Dubai' where tenant_id=$1 and id=$2", [a.tenantId, a.shop])
  login(c)
  const data = await result(await GET(request('GET')))
  expect(data.latestAction).toMatchObject({ action: 'clock_out', timeZone: 'UTC', localDate: '2026-12-11', localTime: '23:00:00.000' })
  expect(JSON.stringify(data)).not.toMatch(/reason|recordedBy|source|Missed scan/)
  await pg.query("update activities set is_active=false where tenant_id=$1 and name='Shop'", [a.tenantId])
  try { expect((await result(await GET(request('GET')))).latestAction).toBeNull() }
  finally { await pg.query("update activities set is_active=true where tenant_id=$1 and name='Shop'", [a.tenantId]) }
})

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
