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
import { refused } from '@/lib/leave/test-support/routes'
import { decide } from '@/lib/leave/test-support/decisions'
import { publishNight } from '@/lib/leave/test-support/shifts'
import { GET } from '../leave/period/route'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { periodOptions, readPayrollPeriod } from '@/lib/leave/period-facts'

const get = (extra = '') => GET(request(undefined, undefined,
  '?userId=' + f.a.employee + '&from=2026-01-01&to=2027-01-01' + extra))
test('fresh review, payroll independence, scope and bounds', async () => {
  const { a, b } = f
  const denied = await a.person('cashier', 'company', 'active')
  login(f, denied)
  await refused(await get(), 403)
  await f.grantPerson(denied)
  login(f, denied)
  await expect(readPayrollPeriod(a.session(denied), {
    userId: a.employee, from: '2026-12-01', to: '2026-12-31'
  })).rejects.toThrow()
  await refused(await get('&branchId=' + b.branchId), 404)
  await refused(await get('&cursor=broken'), 400, 'INVALID_CURSOR')
  await refused(await get('&pageSize=51'), 400, 'ATTENDANCE_PAGE_SIZE_LIMIT')
  await refused(await get('&asOf=2026-01-01'), 400)
  await refused(await GET(request(undefined, undefined, '?from=2026-01-01&to=2027-01-02&userId=' + a.employee)), 400, 'ROSTER_DAY_LIMIT')
  expect((await get('&pageSize=50')).status).toBe(200)
})
test('cursor pins time, scope and evidence, refresh advances provisional work without payroll writes', async () => {
  const { a, pg } = f
  const id = await pending(f, intent(f, await opening(f), '2026-12-14', '2026-12-15'))
  await publishNight(f, '2026-12-19')
  const payroll = () => pg.query('select (select count(*) from payroll_runs) runs, (select count(*) from salary_slips) slips')
  const before = await payroll()
  const first = await (await get('&pageSize=1')).json()
  expect(first.rows[0]).toMatchObject({ provisional: true, pending: true, units: 0 })
  expect(JSON.stringify(first)).not.toMatch(/private|reason|salary|latitude|longitude|commission|ratePer/i)
  const page = '&pageSize=1&cursor=' + first.nextCursor
  await f.grantPerson(a.companyUser)
  login(f, a.companyUser)
  await refused(await get(page), 400, 'INVALID_CURSOR')
  login(f, a.owner)
  await refused(await get(page + 'x'), 400, 'INVALID_CURSOR')
  await refused(await get(page + '&branchId=' + a.branchId), 400, 'INVALID_CURSOR')
  await f.setTime('2026-12-22T12:00:00Z')
  expect(await (await get(page)).json()).toMatchObject({ asOf: first.asOf, rows: [{ provisional: true }] })
  const refreshed = await (await get()).json()
  expect(refreshed.rows[2]).toMatchObject({ provisional: false, disposition: 'possible_absence' })
  await f.setTime('2026-12-23T00:00:00Z')
  expect((await (await get()).json()).rows).toEqual(refreshed.rows)
  expect((await decide(id, 'reject')).status).toBe(200)
  await refused(await get(page), 409, 'PERIOD_CHANGED')
  expect((await payroll()).rows).toEqual(before.rows)
  await f.grantPerson(a.otherBranch)
  const picker = (actor: string) => {
    const session = a.session(actor)
    return withTenantTransaction(session, tx => periodOptions(tx, session), { readSnapshot: true })
  }
  expect((await picker(a.owner)).employees).toContainEqual(expect.objectContaining({ id: a.employee }))
  expect((await picker(a.otherBranch)).employees).toEqual([])
  login(f, a.otherBranch)
  expect((await (await get()).json()).rows).toEqual([])
  await refused(await get('&branchId=' + a.branchId), 404)
  login(f, f.b.owner, f.b)
  expect((await (await get()).json()).rows).toEqual([])
})
