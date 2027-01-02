import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import EmployeesPage from '../page'

const profile = (suffix: 'A' | 'B') => ({
  id: suffix, userId: 'user-' + suffix, fullName: 'Synthetic employee ' + suffix, employeeCode: 'P06-' + suffix,
  employmentType: 'full_time', employmentStatus: 'active', department: 'Operations', designation: 'Test fixture',
  baseSalary: '0.000', salaryFrequency: 'monthly', updatedAt: '2026-12-30T10:00:00Z',
})
const fixtures = [profile('A'), profile('B')]
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { user: { role: 'hr_manager' } } }) }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ isRealtime: false, isConnected: false }) }))
jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD' }) }))
jest.mock('@/hooks', () => ({ usePaginatedData: () => ({
  data: fixtures, loading: false, search: '', pagination: { page: 1, total: 2, totalPages: 1, pageSize: 25 },
}) }))

const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })
const response = (data: object) => ({ ok: true, json: async () => data } as Response)

it('S044 keeps the selected employee and bank branch fields when a previous detail request finishes last', async () => {
  const prior = Promise.withResolvers<Response>()
  const read = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') throw new Error('Only fixture reads are allowed')
    switch (String(input)) {
      case '/api/users/directory': return response(fixtures.map(p => ({ id: p.userId, fullName: p.fullName })))
      case '/api/employee-profiles/A': return prior.promise
      case '/api/employee-profiles/B': return response({ bankBranch: 'Synthetic west bank branch' })
      default: throw new Error('Unexpected employee fixture request')
    }
  })
  global.fetch = read
  renderWithIntl(<EmployeesPage />)
  const choose = (suffix: string) => {
    const row = screen.getByText('Synthetic employee ' + suffix).closest('tr')!
    fireEvent.click(within(row).getByRole('button', { name: 'Edit employee' }))
  }
  choose('A')
  await waitFor(() => expect(read).toHaveBeenCalledWith('/api/employee-profiles/A'))
  choose('B')
  expect(await screen.findByDisplayValue('P06-B')).toBeInTheDocument()
  expect(screen.getByDisplayValue('Synthetic west bank branch')).toBeInTheDocument()
  await act(async () => { prior.resolve(response({ bankBranch: 'Synthetic east bank branch' })); await prior.promise })
  expect(screen.getByDisplayValue('P06-B')).toBeInTheDocument()
  expect(screen.getByDisplayValue('Synthetic west bank branch')).toBeInTheDocument()
  expect(screen.queryByDisplayValue('Synthetic east bank branch')).not.toBeInTheDocument()
})
