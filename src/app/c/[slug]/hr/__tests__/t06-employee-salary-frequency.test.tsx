import { act, fireEvent, screen, within } from '@testing-library/react'
import EmployeesPage from '@/app/c/[slug]/hr/employees/page'
import { createEmployeeProfileSchema } from '@/lib/validation/schemas/hr'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({
  useSession: () => ({
    status: 'authenticated',
    data: { user: { id: 'fixture-hr-manager', tenantId: 'fixture-company', role: 'hr_manager' } },
  }),
}))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => ({
    permissions: { manageEmployees: true }, loading: false, stale: false, failed: false,
  }),
}))
jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD' }) }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ isRealtime: false }) }))
jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [], loading: false, search: '',
    pagination: { page: 1, total: 0, totalPages: 1, pageSize: 25 },
    refresh: jest.fn(),
  }),
}))

const employee = { id: '550e8400-e29b-41d4-a716-446655440000', fullName: 'Synthetic employee' }
const originalFetch = global.fetch

beforeAll(() => {
  global.CSS = { ...global.CSS, supports: () => false } as typeof CSS
})

afterEach(() => { global.fetch = originalFetch })

function selectOption(option: HTMLOptionElement) {
  const select = option.closest('select')
  if (!select) throw new Error('Expected a native select for the employee form option')
  fireEvent.change(select, { target: { value: option.value } })
}

it.each([
  ['Bi-Weekly', 'biweekly'],
  ['Weekly', 'weekly'],
])('submits the %s employee salary option with the API spelling %s', async (label, salaryFrequency) => {
  const submissions: unknown[] = []
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (input === '/api/users/directory' && !init?.method) {
      return { ok: true, status: 200, json: async () => [employee] } as Response
    }
    if (input === '/api/employee-profiles' && init?.method === 'POST' && typeof init.body === 'string') {
      const body: unknown = JSON.parse(init.body)
      submissions.push(body)
      const { success } = createEmployeeProfileSchema.safeParse(body)
      return { ok: success, status: success ? 201 : 400, json: async () => ({}) } as Response
    }
    throw new Error('Unexpected request in the employee salary-frequency fixture')
  })

  renderWithIntl(<EmployeesPage />)
  fireEvent.click(screen.getByRole('button', { name: 'Add Employee' }))
  const dialog = within(await screen.findByRole('dialog'))
  selectOption(await dialog.findByRole<HTMLOptionElement>('option', { name: employee.fullName }))
  selectOption(dialog.getByRole<HTMLOptionElement>('option', { name: label }))
  await act(async () => {
    fireEvent.click(dialog.getByRole('button', { name: 'Create Employee' }))
  })

  expect(submissions).toEqual([expect.objectContaining({ userId: employee.id, salaryFrequency })])
  expect(createEmployeeProfileSchema.safeParse(submissions[0]).success).toBe(true)
})
