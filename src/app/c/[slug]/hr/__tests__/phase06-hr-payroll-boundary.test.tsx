import { act, screen, waitFor } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import HrPage from '../page'
import PayrollRunsPage from '../payroll-runs/page'

let mockViewPayroll: boolean
const mockHasPermission = (permission: string) => permission === 'manageStaffDocuments' || (permission === 'viewPayroll' && mockViewPayroll)
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { user: {
  id: 'phase06-hr', tenantId: 'company', tenantSlug: 'phase06', role: 'hr_manager', customRoleId: 'custom-hr',
} } }) }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/usePermission', () => ({ useResolvedPermission: (key: string) => mockHasPermission(key) }))
jest.mock('@/hooks/useEffectivePermissions', () => ({ useEffectivePermissions: () => ({
  permissions: mockViewPayroll ? ['viewPayroll', 'manageStaffDocuments'] : ['manageStaffDocuments'],
  hasPermission: mockHasPermission, stale: false, loading: false,
}) }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ isRealtime: false, isConnected: false }) }))

const company: CompanyContext = {
  tenantId: 'company', tenantSlug: 'phase06', tenantName: 'Synthetic salon', businessType: 'salon',
  role: 'hr_manager', isOwner: false, currency: 'KWD', dateFormat: 'YYYY-MM-DD', timeFormat: '24h',
}
const runNo = 'PAY-P06-SYNTHETIC'
const payroll = { ok: true, json: async () => ({
  data: [{ id: 'run-fixture', runNo, payrollMonth: 12, payrollYear: 2026, totalEmployees: 1,
    totalGrossPay: '12.000', totalNetPay: '11.000', status: 'completed', createdAt: '2026-12-30T00:00:00Z' }],
  pagination: { page: 1, total: 1, totalPages: 1, pageSize: 25 },
}) } as Response
const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })
const view = (destination: 'hr' | 'payroll') => <CompanyContextProvider value={company}>
  {destination === 'hr' ? <HrPage /> : <PayrollRunsPage />}
</CompanyContextProvider>

it('S118 distinguishes the payroll card on the HR landing from payroll data', async () => {
  mockViewPayroll = true
  const read = jest.fn(async () => payroll)
  global.fetch = read
  const rendered = renderWithIntl(view('hr'))
  expect(document.querySelector('a[href="/c/phase06/hr/payroll-runs"]')).toBeInTheDocument()
  expect(screen.queryByText(runNo)).not.toBeInTheDocument()
  expect(read).not.toHaveBeenCalled()
  rendered.rerender(view('payroll'))
  expect(await screen.findByText(runNo)).toBeInTheDocument()
})

it('S118 ignores an outstanding payroll read when the custom role retains only staff-document access', async () => {
  mockViewPayroll = true
  const delayed = Promise.withResolvers<Response>()
  const read = jest.fn(() => delayed.promise)
  global.fetch = read
  const rendered = renderWithIntl(view('payroll'))
  await waitFor(() => expect(read).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/payroll-runs\?/), expect.anything()))
  mockViewPayroll = false
  rendered.rerender(view('payroll'))
  await act(async () => { delayed.resolve(payroll); await delayed.promise })
  expect(screen.queryByText(runNo)).not.toBeInTheDocument()
})
