/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
import { login, request, pending, intent, opening } from '@/lib/leave/test-support/routes'
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
let f: LeaveFixture
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXTAUTH_SECRET = randomUUID()
  f = await leaveFixture()
}, 120000)
afterAll(async () => { await f?.pg.close() })
import { interval, evidence } from '@/lib/attendance/test-support/fixtures'
import { path, protect, refused, transfer } from '@/lib/leave/test-support/routes'
import { controls, gate } from '@/lib/attendance/test-support/attendance-controls'
import { GET } from '../payroll-runs/[id]/pending-items/route'
import { publishNight } from '@/lib/leave/test-support/shifts'
async function run(month: number, year = 2026) {
  const id = randomUUID()
  await f.pg.query('insert into payroll_runs(tenant_id,id,run_no,payroll_year,payroll_month) values ($1,$2,$3,$5,$4)',
    [f.a.tenantId, id, randomUUID(), month, year])
  return id
}
const get = (id: string) => GET(request(), path(id))
test('only company payroll authority on an enabled, tenant-local run', async () => {
  const { a, b } = f
  const id = await run(10)
  await f.grantPerson(a.companyUser)
  login(f, a.companyUser)
  await refused(await get(id), 403)
  await f.grantRole('cashier', 'processPayroll')
  login(f, a.employee)
  await refused(await get(id), 403, 'COMPANY_SCOPE_REQUIRED')
  login(f, await a.person('cashier', 'company', 'active'))
  expect(await (await get(id)).json()).toEqual({ pendingLeaveCount: 0, pendingOvertimeCount: 0 })
  login(f, b.owner, b)
  await refused(await get(id), 404)
  login(f, a.owner)
  const disabled = gate(a.tenantId)
  try { await refused(await get(id), 403) } finally { disabled.mockRestore() }
  const response = await get(id)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(await response.json()).toEqual({ pendingLeaveCount: 0, pendingOvertimeCount: 0 })
})
test('distinct requests, eligible proposals by start month, blocked and no-shift excluded, draft unchanged', async () => {
  const { a, pg } = f
  await controls(pg, a)
  await pg.query("update attendance_past_corrections set end_at='2026-12-01 08:00Z',end_local_time='08:00' where tenant_id=$1", [a.tenantId])
  const nov = await run(11), dec = await run(12)
  const visit = await interval(pg, a, true)
  await evidence(pg, a, visit, false)
  await evidence(pg, a, visit, true)
  const type = await opening(f)
  await f.setTime('2026-11-25T12:00:00Z')
  await pending(f, intent(f, type, '2026-11-26', '2026-11-27'))
  login(f, a.owner)
  expect(await (await get(nov)).json()).toEqual({ pendingLeaveCount: 1, pendingOvertimeCount: 0 })
  await f.setTime('2026-12-02T12:00:00Z')
  expect(await (await get(nov)).json()).toEqual({ pendingLeaveCount: 1, pendingOvertimeCount: 1 })
  expect(await (await get(dec)).json()).toEqual({ pendingLeaveCount: 0, pendingOvertimeCount: 0 })
  await transfer(f, a.employee, a.second)
  expect(await (await get(nov)).json()).toEqual({ pendingLeaveCount: 1, pendingOvertimeCount: 1 })
  await transfer(f, a.employee, a.branchId)
  await pending(f, intent(f, type, '2026-11-30', '2026-12-01'))
  login(f, a.owner)
  expect(await (await get(nov)).json()).toEqual({ pendingLeaveCount: 2, pendingOvertimeCount: 0 })
  expect(await (await get(dec)).json()).toEqual({ pendingLeaveCount: 1, pendingOvertimeCount: 0 })
  await f.setTime('2026-12-14T12:00:00Z')
  expect(await (await get(dec)).json()).toEqual({ pendingLeaveCount: 1, pendingOvertimeCount: 0 })
  expect((await pg.query('select status from payroll_runs where id=$1', [nov])).rows).toEqual([{ status: 'draft' }])
})

test('leave warning only counts eligible routable employees outside protected months, including the payroll actor', async () => {
  const { a, pg } = f
  const id = await run(1, 2027)
  await f.setTime('2026-12-28T12:00:00Z')
  const payrollActor = await a.person('cashier', 'company', 'active')
  const add = async (user: typeof a.employee) => pending(f, intent(f, await opening(f, user, 2027), '2027-01-06'), user)
  await add(payrollActor)
  const inactive = await a.linked()
  await add(inactive.id)
  await pg.query('update account_tenants set is_active=false where id=$1', [inactive.membershipId])
  const terminated = await a.person('cashier', a.branchId, 'active')
  await add(terminated)
  await pg.query("update employee_profiles set employment_status='terminated' where user_id=$1", [terminated])
  const disabled = await a.person('cashier', a.branchId, 'active')
  await add(disabled)
  await pg.query('update users set is_active=false where id=$1', [disabled])
  const unroutable = await a.person('cashier', a.branchId, 'active')
  await add(unroutable)
  await transfer(f, unroutable, a.shop)
  await pg.query('update branches set is_active=false where id=$1', [a.shop])
  const protectedUser = await a.person('cashier', a.branchId, 'active')
  await add(protectedUser)
  await protect(f, 1, 2027, [protectedUser])
  login(f, payrollActor)
  expect(await (await get(id)).json()).toEqual({ pendingLeaveCount: 1, pendingOvertimeCount: 0 })
})

test('leave warning checks protected months across requests and overnight shifts', async () => {
  const { a, pg } = f
  await f.setTime('2026-09-25T12:00:00Z')
  const user = await a.person('cashier', a.branchId, 'active')
  const overnight = await a.person('cashier', a.branchId, 'active')
  const earlier = await run(9)
  const later = await run(10)
  await publishNight(f, '2026-09-30', overnight)
  await pending(f, intent(f, await opening(f, user), '2026-09-30', '2026-10-01'), user)
  await pending(f, intent(f, await opening(f, overnight), '2026-09-30'), overnight)
  login(f, a.owner)
  expect(await (await get(later)).json()).toMatchObject({ pendingLeaveCount: 1 })
  expect(await (await get(earlier)).json()).toMatchObject({ pendingLeaveCount: 2 })
  const protectedEarlier = await protect(f, 9, 2026, [user])
  const protectedLater = await protect(f, 10, 2026, [overnight])
  await pg.query("update payroll_runs set status='completed' where id in ($1,$2)", [protectedEarlier, protectedLater])
  expect(await (await get(later)).json()).toMatchObject({ pendingLeaveCount: 0 })
  expect(await (await get(earlier)).json()).toMatchObject({ pendingLeaveCount: 0 })
})
