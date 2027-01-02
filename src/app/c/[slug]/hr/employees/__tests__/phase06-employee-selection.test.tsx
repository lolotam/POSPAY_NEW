import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import EmployeesPage from '../page'
import { toast } from '@/components/ui/toast'

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/components/pospay/CompanyScopeGuard', () => ({ CompanyScopeGuard: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
jest.mock('@/components/auth/PermissionGuard', () => ({ PermissionGuard: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD' }) }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => undefined }))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))
jest.mock('@/components/ui/pagination', () => ({ Pagination: () => null }))
jest.mock('@/hooks', () => ({ usePaginatedData: () => ({
  data: [
    { id: 'a', tenantId: 'salon', userId: 'user-a', employeeCode: 'CODE-A', fullName: 'Employee A', baseSalary: '100', updatedAt: 'rev-a', employmentStatus: 'active' },
    { id: 'b', tenantId: 'salon', userId: 'user-b', employeeCode: 'CODE-B', fullName: 'Employee B', baseSalary: '200', updatedAt: 'rev-b', employmentStatus: 'active' },
  ], pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 }, loading: false, search: '',
  setSearch: jest.fn(), setPage: jest.fn(), setPageSize: jest.fn(), refresh: jest.fn(),
}) }))

const initialFetch = global.fetch
const initialSupports = CSS.supports
beforeAll(() => { CSS.supports = jest.fn(() => false) })
afterAll(() => { CSS.supports = initialSupports })
const response = (value: unknown) => ({ ok: true, json: async () => value }) as Response
afterEach(() => { global.fetch = initialFetch })

it('S044 does not put employee A fields into employee B after A responds late', async () => {
  let releaseA!: (result: Response) => void
  const delayedA = new Promise<Response>((resolve) => { releaseA = resolve })
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === '/api/users/directory') return response([])
    if (String(input) === '/api/employee-profiles/b' && init?.method === 'PUT') return response({})
    if (String(input) === '/api/employee-profiles/a') return delayedA
    if (String(input) === '/api/employee-profiles/b') return response({ bankName: 'Bank B', bankBranch: 'Synthetic west bank branch' })
    throw new Error(`Unexpected request: ${String(input)}`)
  }) as jest.Mock

  render(<EmployeesPage />)
  const employeeA = screen.getByText('Employee A').closest('tr')!
  const employeeB = screen.getByText('Employee B').closest('tr')!
  fireEvent.click(within(employeeA).getByRole('button', { name: 'employees.editAction' }))
  fireEvent.click(within(employeeB).getByRole('button', { name: 'employees.editAction' }))
  const employeeCode = await screen.findByPlaceholderText('employees.placeholders.employeeCode')
  await waitFor(() => expect(employeeCode).toHaveValue('CODE-B'))
  expect(screen.getByDisplayValue('Synthetic west bank branch')).toBeInTheDocument()
  await act(async () => {
    releaseA(response({ bankName: 'Bank A', bankBranch: 'Synthetic east bank branch' }))
    await delayedA
  })
  expect(employeeCode).toHaveValue('CODE-B')
  expect(screen.getByPlaceholderText('employees.placeholders.bankName')).toHaveValue('Bank B')
  expect(screen.getByDisplayValue('Synthetic west bank branch')).toBeInTheDocument()
  expect(screen.queryByDisplayValue('Synthetic east bank branch')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'employees.updateEmployee' }))
  await waitFor(() => {
    const update = jest.mocked(fetch).mock.calls.find(([url, options]) =>
      String(url) === '/api/employee-profiles/b' && options?.method === 'PUT')
    expect(update).toBeDefined()
    expect(JSON.parse(String(update?.[1]?.body))).toMatchObject({
      employeeCode: 'CODE-B', bankName: 'Bank B', bankBranch: 'Synthetic west bank branch',
      expectedUpdatedAt: 'rev-b',
    })
  })
})

it('S044 does not open an editable employee with missing details when loading fails', async () => {
  jest.mocked(toast.error).mockClear()
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    if (String(input) === '/api/users/directory') return response([])
    if (String(input) === '/api/employee-profiles/b') return { ok: false, status: 503 } as Response
    throw new Error(`Unexpected request: ${String(input)}`)
  }) as jest.Mock
  render(<EmployeesPage />)
  fireEvent.click(within(screen.getByText('Employee B').closest('tr')!).getByRole('button', { name: 'employees.editAction' }))
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(screen.queryByPlaceholderText('employees.placeholders.employeeCode')).not.toBeInTheDocument()
})

it('S044 does not fill a new employee form with an earlier delayed edit response', async () => {
  let release!: (result: Response) => void
  const delayed = new Promise<Response>(resolve => { release = resolve })
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    if (String(input) === '/api/users/directory') return response([])
    if (String(input) === '/api/employee-profiles/a') return delayed
    throw new Error(`Unexpected request: ${String(input)}`)
  }) as jest.Mock
  render(<EmployeesPage />)
  fireEvent.click(within(screen.getByText('Employee A').closest('tr')!).getByRole('button', { name: 'employees.editAction' }))
  fireEvent.click(screen.getByRole('button', { name: 'employees.addEmployee' }))
  const employeeCode = screen.getByPlaceholderText('employees.placeholders.employeeCode')
  await act(async () => { release(response({ bankName: 'Bank A' })); await delayed })
  expect(employeeCode).toHaveValue('')
  expect(screen.getByPlaceholderText('employees.placeholders.bankName')).toHaveValue('')
  expect(screen.getByRole('button', { name: 'employees.createEmployee' })).toBeInTheDocument()
})
