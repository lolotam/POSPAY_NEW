import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import EmployeesPage from '../page'

const employee = (key: 'A' | 'B') => ({
  id: key, userId: 'fixture-user-' + key, fullName: 'Synthetic employee ' + key, employeeCode: 'FIXTURE-' + key,
  employmentType: 'full_time', employmentStatus: 'active', department: 'Synthetic department ' + key,
  baseSalary: '0.000', salaryFrequency: 'monthly', updatedAt: key === 'A' ? '2026-12-30T10:01:00Z' : '2026-12-30T10:02:00Z',
})
const fixtures = [employee('A'), employee('B')]
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { user: { role: 'hr_manager' } } }) }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ isRealtime: false, isConnected: false }) }))
jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD' }) }))
jest.mock('@/hooks', () => ({ usePaginatedData: () => ({
  data: fixtures, loading: false, search: '', pagination: { page: 1, total: 2, totalPages: 1, pageSize: 25 },
}) }))

const originalFetch = global.fetch
beforeEach(() => {
  jest.replaceProperty(globalThis, 'CSS', { ...globalThis.CSS, supports: () => false })
  jest.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => { throw new Error('Network disabled for this test') })
})
afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks() })
const response = (data: object, status = 200) => ({ ok: status < 400, status, json: async () => data } as Response)

const expectedB = {
  url: '/api/employee-profiles/B', userId: fixtures[1].userId, employeeCode: fixtures[1].employeeCode,
  department: fixtures[1].department, bankBranch: 'Synthetic B bank branch', expectedUpdatedAt: fixtures[1].updatedAt,
}

function setup() {
  const lateA = Promise.withResolvers<Response>()
  const updates: object[] = []
  const fetchFixture = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (method === 'PUT' && /^\/api\/employee-profiles\/[AB]$/.test(url) && typeof init?.body === 'string') {
      const { userId, employeeCode, department, bankBranch, expectedUpdatedAt } = JSON.parse(init.body)
      updates.push({ url, userId, employeeCode, department, bankBranch, expectedUpdatedAt })
      return response({ error: 'Fixture intercepted without storing' }, 409)
    }
    if (method === 'GET') {
      if (url === '/api/users/directory') return response(fixtures.map(p => ({ id: p.userId, fullName: p.fullName })))
      if (url === '/api/employee-profiles/A') return lateA.promise
      if (url === '/api/employee-profiles/B') return response({ bankBranch: expectedB.bankBranch })
    }
    throw new Error('Unexpected mocked employee request')
  })
  global.fetch = fetchFixture
  renderWithIntl(<EmployeesPage />)
  const choose = (key: 'A' | 'B') => {
    const row = screen.getByText('Synthetic employee ' + key).closest('tr')!
    fireEvent.click(within(row).getByRole('button', { name: 'Edit employee' }))
  }
  return { choose, lateA, updates, fetchFixture }
}

it('S044 control: saving B without a pending selection sends B fields and revision to the mocked B endpoint', async () => {
  const { choose, updates } = setup()
  choose('B')
  const save = await screen.findByRole('button', { name: 'Update Employee' })
  await act(async () => { fireEvent.click(save) })
  expect(updates).toEqual([expectedB])
})

it('S044 does not submit another employee’s fields to B after a late A detail response', async () => {
  const { choose, lateA, updates, fetchFixture } = setup()
  choose('A')
  await waitFor(() => expect(fetchFixture).toHaveBeenCalledWith('/api/employee-profiles/A'))
  choose('B')
  await screen.findByRole('button', { name: 'Update Employee' })
  await act(async () => { lateA.resolve(response({ bankBranch: 'Synthetic A bank branch' })); await lateA.promise })
  const save = screen.queryByRole('button', { name: 'Update Employee' })
  if (save && !save.hasAttribute('disabled')) await act(async () => { fireEvent.click(save) })
  expect(updates).toEqual(updates.length === 0 ? [] : [expectedB])
})
