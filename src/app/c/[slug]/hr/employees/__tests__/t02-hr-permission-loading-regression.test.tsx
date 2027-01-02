import { act, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import EmployeesPage from '@/app/c/[slug]/hr/employees/page'

let mockRole: 'hr_manager' | 'stock_manager'
let mockGrant: { loading: boolean; stale: boolean; failed: boolean; permissions: Record<string, boolean> | null }

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({
  useSession: () => ({
    status: 'authenticated',
    data: { user: { id: 'synthetic-hr-actor', tenantId: 'synthetic-hr-tenant', role: mockRole } },
  }),
}))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD' }) }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ isRealtime: false, isConnected: false }) }))
jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => mockGrant,
}))
jest.mock('@/hooks', () => ({ usePaginatedData: jest.requireActual('@/hooks/usePaginatedData').usePaginatedData }))

const originalFetch = global.fetch
const employee = {
  id: 'fixture-hr-employee', userId: 'fixture-actor', fullName: 'Synthetic payroll reference',
  employmentType: 'full_time', employmentStatus: 'active', baseSalary: '0.000',
  salaryFrequency: 'monthly', department: null, employeeCode: null, updatedAt: null,
}

function installRead() {
  const requests = jest.fn(async (input: string | URL | Request) => {
    const pathname = new URL(String(input), 'http://localhost:43107').pathname
    if (pathname !== '/api/employee-profiles') throw new Error('Unexpected fixture read')
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: [employee], pagination: { pageSize: 25, page: 1, total: 1, totalPages: 1 } }),
    } as Response
  })
  global.fetch = requests as typeof fetch
  return requests
}

function grant(manageEmployees: boolean) {
  return { loading: false, stale: false, failed: false, permissions: { manageEmployees } }
}

beforeEach(() => {
  mockRole = 'hr_manager'
  mockGrant = grant(true)
})
afterEach(() => { global.fetch = originalFetch })

it('starts no employee read while the authenticated HR grant is loading', async () => {
  mockGrant = { ...grant(true), loading: true, permissions: null }
  const read = installRead()
  renderWithIntl(<EmployeesPage />)
  await act(async () => {})
  expect(read).not.toHaveBeenCalled()
  expect(screen.queryByText(employee.fullName)).toBeNull()
})

it('starts no employee read after a confirmed explicit revocation on the HR role', async () => {
  mockGrant = grant(false)
  const read = installRead()
  renderWithIntl(<EmployeesPage />)
  await act(async () => {})
  expect(read).not.toHaveBeenCalled()
  expect(screen.queryByText(employee.fullName)).toBeNull()
})

it('preserves a confirmed company grant on the existing HR role', async () => {
  const read = installRead()
  renderWithIntl(<EmployeesPage />)
  expect(await screen.findByText(employee.fullName)).toBeVisible()
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1))
})

it('uses the confirmed company grant when the base role has no employee access', async () => {
  mockRole = 'stock_manager'
  const read = installRead()
  renderWithIntl(<EmployeesPage />)
  expect(await screen.findByText(employee.fullName)).toBeVisible()
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1))
})
