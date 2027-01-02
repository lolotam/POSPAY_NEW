import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { Suspense, useState } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import SalarySlipsPage from '../page'
import PayrollRunsPage from '../../payroll-runs/page'
import PayrollRunDetailPage from '../../payroll-runs/[id]/page'

let mockViewPayroll = true
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'manager', tenantId: 't', role: 'manager' } }, status: 'authenticated' }) }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/usePermission', () => ({ useResolvedPermission: (name: string) => name === 'viewPayroll' && mockViewPayroll }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ isRealtime: false }) }))
jest.mock('@/hooks', () => ({
  ...jest.requireActual('@/hooks'),
  useRealtimeDocument: (_type: string, id: string, read: () => void) => {
    const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react')
    const readRef = useRef(read)
    useEffect(() => { readRef.current = read })
    useEffect(() => { if (id) readRef.current() }, [id])
    return { isRealtime: false, otherUsers: [] }
  },
}))

const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })

test('S118 a late salary list is hidden after the viewer grant is revoked', async () => {
  mockViewPayroll = true
  let release!: (value: Response) => void
  global.fetch = jest.fn(() => new Promise<Response>(resolve => { release = resolve })) as jest.Mock
  function Screen() {
    const [, rerender] = useState(0)
    return <><button onClick={() => { mockViewPayroll = false; rerender(n => n + 1) }}>Revoke</button><SalarySlipsPage /></>
  }
  renderWithIntl(<CompanyContextProvider value={{ tenantId: 't', tenantSlug: 'salon', tenantName: 'Salon', businessType: 'retail', role: 'manager', isOwner: false, currency: 'KWD', dateFormat: 'YYYY-MM-DD', timeFormat: '24h' }}><Screen /></CompanyContextProvider>)
  await waitFor(() => expect(fetch).toHaveBeenCalled())
  fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
  await act(async () => release({ ok: true, json: async () => ({ data: [{ id: 'slip', slipNo: 'PRIVATE-SLIP', employeeName: 'Private Employee', payrollMonth: 1, payrollYear: 2026, netPay: '777', status: 'draft' }], pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 } }) } as Response))
  expect(screen.queryByText('PRIVATE-SLIP')).not.toBeInTheDocument()
  expect(screen.queryByText('Private Employee')).not.toBeInTheDocument()
})


test('S118 a late payroll run list is hidden after the viewer grant is revoked', async () => {
  mockViewPayroll = true
  let release!: (value: Response) => void
  global.fetch = jest.fn(() => new Promise<Response>(resolve => { release = resolve })) as jest.Mock
  function Screen() {
    const [, rerender] = useState(0)
    return <><button onClick={() => { mockViewPayroll = false; rerender(n => n + 1) }}>Revoke</button><PayrollRunsPage /></>
  }
  renderWithIntl(<CompanyContextProvider value={{ tenantId: 't', tenantSlug: 'salon', tenantName: 'Salon', businessType: 'retail', role: 'manager', isOwner: false, currency: 'KWD', dateFormat: 'YYYY-MM-DD', timeFormat: '24h' }}><Screen /></CompanyContextProvider>)
  await waitFor(() => expect(fetch).toHaveBeenCalled())
  fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
  await act(async () => release({ ok: true, json: async () => ({ data: [{ id: 'run', runNo: 'PRIVATE-RUN', payrollMonth: 1, payrollYear: 2026, totalEmployees: 1, totalGrossPay: '777', totalNetPay: '777', status: 'draft' }], pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 } }) } as Response))
  expect(screen.queryByText('PRIVATE-RUN')).not.toBeInTheDocument()
})


test('S118 a late payroll run detail is hidden after the viewer grant is revoked', async () => {
  mockViewPayroll = true
  let release!: (value: Response) => void
  global.fetch = jest.fn(() => new Promise<Response>(resolve => { release = resolve })) as jest.Mock
  const params = Promise.resolve({ slug: 'salon', id: 'run' })
  function Screen() {
    const [, rerender] = useState(0)
    return <><button onClick={() => { mockViewPayroll = false; rerender(n => n + 1) }}>Revoke</button><Suspense fallback={null}><PayrollRunDetailPage params={params} /></Suspense></>
  }
  await act(async () => { renderWithIntl(<CompanyContextProvider value={{ tenantId: 't', tenantSlug: 'salon', tenantName: 'Salon', businessType: 'retail', role: 'manager', isOwner: false, currency: 'KWD', dateFormat: 'YYYY-MM-DD', timeFormat: '24h' }}><Screen /></CompanyContextProvider>) })
  await waitFor(() => expect(fetch).toHaveBeenCalled())
  fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
  await act(async () => release({ ok: true, json: async () => ({ id: 'run', runNo: 'PRIVATE-RUN', payrollMonth: 1, payrollYear: 2026, totalEmployees: 1, totalGrossPay: '777', totalNetPay: '777', totalDeductions: '0', totalEmployerContributions: '0', totalCommissions: '0', status: 'draft', salarySlips: [] }) } as Response))
  expect(screen.queryAllByText('PRIVATE-RUN')).toHaveLength(0)
})
