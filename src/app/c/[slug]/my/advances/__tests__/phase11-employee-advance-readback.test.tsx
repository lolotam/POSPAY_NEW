import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import { toast } from '@/components/ui/toast'
import { createMyAdvanceSchema } from '@/lib/validation/schemas/hr'
import EmployeeAdvancesPage from '@/app/c/[slug]/hr/employee-advances/page'
import MyAdvancesPage from '../page'

let mockRole: 'cashier' | 'hr_manager'
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { user: { role: mockRole } } }) }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ isRealtime: false, isConnected: false }) }))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

const originalFetch = global.fetch
beforeEach(() => {
  mockRole = 'cashier'
  jest.clearAllMocks()
  jest.replaceProperty(globalThis, 'CSS', { ...globalThis.CSS, supports: () => false })
  jest.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => { throw new Error('Network disabled for this test') })
})
afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks() })

const company: CompanyContext = {
  tenantId: 'fixture-salon', tenantSlug: 'phase11', tenantName: 'Synthetic salon', businessType: 'salon',
  role: 'cashier', isOwner: false, currency: 'KWD', dateFormat: 'YYYY-MM-DD', timeFormat: '24h',
}
const ownerRequest = { id: 'phase11-own-id', advanceNo: 'ADV-FIXTURE-ONLY', employeeName: 'Synthetic employee',
  requestedAmount: '2.000', approvedAmount: null, recoveredAmount: '0.000', balanceAmount: '0.000',
  status: 'pending_approval', createdAt: '2026-12-19T10:00:00Z' }
const colleague = { ...ownerRequest, id: 'phase11-colleague-id', employeeName: 'Synthetic colleague', advanceNo: 'ADV-FIXTURE-COLLEAGUE' }
const reply = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data } as Response)
const page = (data: object[]) => reply({ data, pagination: { page: 1, total: data.length, totalPages: 1, pageSize: 25 } })
const mount = (view: 'own' | 'hr') => renderWithIntl(<CompanyContextProvider value={{ ...company, role: mockRole }}>
  {view === 'own' ? <MyAdvancesPage /> : <EmployeeAdvancesPage />}
</CompanyContextProvider>)

it('S097 reads one request identity on the employee side and the HR list after the approved status is returned', async () => {
  let phase: 'pending_approval' | 'approved' = 'pending_approval'
  const read = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? 'GET') !== 'GET') throw new Error('This fixture allows only reads')
    const path = new URL(String(input), 'http://localhost').pathname
    if (path === '/api/my/advances' && mockRole === 'cashier') return page([{ ...ownerRequest, status: phase }])
    if (path === '/api/employee-advances' && mockRole === 'hr_manager') return page([{ ...ownerRequest, status: phase }, colleague])
    throw new Error('Unexpected mocked read route or role')
  })
  global.fetch = read
  const pending = mount('own')
  const pendingNumber = await screen.findByText(ownerRequest.advanceNo)
  expect(within(pendingNumber.closest('tr')!).getByText('Pending Approval')).toBeInTheDocument()
  expect(screen.queryByText(colleague.advanceNo)).not.toBeInTheDocument()
  pending.unmount()

  phase = 'approved'
  const employee = mount('own')
  const approvedNumber = await screen.findByText(ownerRequest.advanceNo)
  expect(within(approvedNumber.closest('tr')!).getByText('Approved')).toBeInTheDocument()
  expect(screen.getAllByText(ownerRequest.advanceNo)).toHaveLength(1)
  expect(screen.queryByText(colleague.advanceNo)).not.toBeInTheDocument()
  employee.unmount()

  mockRole = 'hr_manager'
  mount('hr')
  const hrRow = (await screen.findByText(ownerRequest.advanceNo)).closest('tr')!
  expect(within(hrRow).getByText('Approved')).toBeInTheDocument()
  expect(within(hrRow).getByRole('link')).toHaveAttribute('href', '/c/phase11/hr/employee-advances/phase11-own-id')
  expect(screen.getByText(colleague.advanceNo)).toBeInTheDocument()
})

it('S097 keeps a refused nonpositive request out of the list and allows only one held submit at a time', async () => {
  const waiting = Promise.withResolvers<Response>()
  const submissions: unknown[] = []
  const mockRequest = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (new URL(String(input), 'http://localhost').pathname !== '/api/my/advances') throw new Error('Unexpected mocked advance route')
    if ((init?.method ?? 'GET') === 'GET') return page([])
    if (init?.method !== 'POST' || typeof init.body !== 'string') throw new Error('Only mocked requests are allowed')
    const body: unknown = JSON.parse(init.body)
    submissions.push(body)
    if (!createMyAdvanceSchema.safeParse(body).success) return reply({ error: 'Synthetic invalid amount' }, 400)
    return waiting.promise
  })
  global.fetch = mockRequest
  mount('own')
  await screen.findByText('No advances found')
  fireEvent.click(screen.getByRole('button', { name: 'Request Advance' }))
  const dialog = await screen.findByRole('dialog')
  const amount = within(dialog).getByRole('spinbutton')
  const submit = within(dialog).getByRole('button', { name: 'Submit Request' })
  fireEvent.input(amount, { target: { value: '-1' } })
  fireEvent.click(submit)
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(screen.getByText('No advances found')).toBeInTheDocument()
  expect(toast.success).not.toHaveBeenCalled()
  const afterRefusal = submissions.length

  fireEvent.input(amount, { target: { value: '2' } })
  fireEvent.click(submit)
  await waitFor(() => expect(submissions).toHaveLength(afterRefusal + 1))
  expect(submit).toBeDisabled()
  fireEvent.click(submit)
  expect(submissions).toHaveLength(afterRefusal + 1)
  await act(async () => { waiting.resolve(reply({ error: 'Synthetic conflict; nothing stored' }, 409)); await waiting.promise })
  expect(submit).toBeEnabled()
  expect(screen.getByText('No advances found')).toBeInTheDocument()
  expect(toast.success).not.toHaveBeenCalled()
})
