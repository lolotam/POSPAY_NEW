/** @jest-environment node */
import { attendanceNavigation } from '@/lib/attendance/navigation'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { loadBranchScope } from '@/lib/branches/scope'
import { gate } from '@/lib/attendance/test-support/attendance-controls'
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
import { getModuleFromPathname, getModuleSidebar } from '../module-sidebar'
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
let f: LeaveFixture
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  f = await leaveFixture()
}, 120000)
afterAll(async () => { await f?.pg.close() })

test('HR personal link follows fresh profile, scope and enablement', async () => {
  const { a } = f
  expect(getModuleFromPathname('/c/shop/leave')).toBe('hr')
  async function visible(id: string) {
    const session = a.session(id)
    return withTenantTransaction(session, async tx => {
      const scope = await loadBranchScope(tx, a.tenantId, id)
      const attendance = await attendanceNavigation(tx, session, scope)
      const items = getModuleSidebar('hr', 'retail', 'cashier', undefined, { mode: scope.mode, attendance }).flatMap(s => s.items)
      expect(items.some(i => i.href === '/leave')).toBe(!!attendance?.myLeave)
      return !!attendance?.myLeave
    })
  }
  expect(await visible(a.employee)).toBe(true)
  for (const id of [a.empty, a.inactive, a.suspended, a.manager]) expect(await visible(id)).toBe(false)
  const disabled = gate(a.tenantId)
  try { expect(await visible(a.employee)).toBe(false) } finally { disabled.mockRestore() }
})

test('decision sidebar follows personal approval grants without an employee profile', async () => {
  const { a } = f
  const session = a.session(a.manager)
  const links = () => withTenantTransaction(session, async tx => {
    const scope = await loadBranchScope(tx, a.tenantId, a.manager)
    const attendance = await attendanceNavigation(tx, session, scope)
    return getModuleSidebar('hr', 'retail', 'manager', undefined, { mode: scope.mode, attendance })
      .flatMap(s => s.items).map(item => item.href)
  })
  expect(await links()).not.toContain('/leave/period')
  expect(await links()).not.toContain('/leave/requests')
  await f.grantPerson(a.manager)
  expect(await links()).toContain('/leave/requests')
  expect(await links()).toContain('/leave/overtime')
  expect(await links()).toContain('/leave/period')
  expect(await links()).not.toContain('/leave/allowances')
  expect(await links()).not.toContain('/leave')
})

test('only company HR receives the balance administration link', async () => {
  const { a } = f
  async function visible(id: string) {
    const session = a.session(id)
    return withTenantTransaction(session, async tx => {
      const scope = await loadBranchScope(tx, a.tenantId, id)
      const attendance = await attendanceNavigation(tx, session, scope)
      return getModuleSidebar('hr', 'retail', 'hr_manager', undefined, { mode: scope.mode, attendance })
        .flatMap(section => section.items).some(item => item.href === '/leave/allowances')
    })
  }
  expect(await visible(await a.person('hr_manager', 'company'))).toBe(true)
  expect(await visible(await a.person('hr_manager', a.branchId))).toBe(false)
  expect(await visible(a.companyUser)).toBe(false)
})
