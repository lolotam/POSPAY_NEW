/** @jest-environment node */
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
let f: LeaveFixture
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  f = await leaveFixture()
}, 120000)
afterAll(async () => { await f?.pg.close() })
import { controls } from '../test-support/attendance-controls'
import { readHistoricalAttendanceFacts, readAttendanceFactsBatch } from '../results'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { transfer } from '@/lib/leave/test-support/routes'
test('historical review and payroll preserve original identity across move, termination and closure', async () => {
  const { a, pg } = f
  await controls(pg,a)
  const input = { userId: a.employee, from: '2026-11-30', to: '2026-12-01', asOf: f.now() }
  const scope = { mode: 'company' } as const
  const session = a.session(a.owner)
  const read = (audience: 'review' | 'payroll') => withTenantTransaction(session, tx =>
    readHistoricalAttendanceFacts(tx, session, scope, input, audience))
  const original = await read('review')
  expect(original).toMatchObject([{ branchId: a.branchId, workedUs: '18000000000' }])
  await transfer(f, a.employee, a.second)
  expect(await read('review')).toEqual(original)
  await pg.query("update employee_profiles set employment_status='terminated' where user_id=$1", [a.employee])
  await pg.query('update users set is_active=false where id=$1', [a.employee])
  await pg.query('update branches set is_active=false where id=$1', [a.branchId])
  expect(await read('payroll')).toEqual(original)
  expect(await read('review')).toEqual(original)
  await withTenantTransaction(session, async tx => {
    expect(await readAttendanceFactsBatch(tx, session, scope, input)).toEqual([])
    expect(await readHistoricalAttendanceFacts(tx, session, { mode: 'scoped', branchIds: [a.second] }, input, 'review')).toEqual([])
  })
  await f.grantPerson(a.otherBranch)
  const restricted = a.session(a.otherBranch)
  expect(await withTenantTransaction(restricted, tx =>
    readHistoricalAttendanceFacts(tx, restricted, scope, input, 'review'))).toEqual([])
  await f.grantPerson(a.companyUser)
  const reviewer = a.session(a.companyUser)
  await expect(withTenantTransaction(reviewer, tx => readHistoricalAttendanceFacts(tx, reviewer, scope, input, 'payroll')))
    .rejects.toThrow('ATTENDANCE_FORBIDDEN')
})
