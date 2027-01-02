import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import SuppliersPage from '../page'

const fixtureSuppliers = [
  { id: 'first', name: 'First supplier fixture', balance: '12.000', isActive: true },
  { id: 'second', name: 'Second supplier fixture', balance: '0.000', isActive: true },
]
const pagination = { page: 1, totalPages: 1, pageSize: 10, total: 0 }
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { user: { role: 'purchase_manager' } } }) }))
jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({ data: fixtureSuppliers, pagination, loading: false, search: '' }),
  useRealtimeData: jest.fn(),
  useCurrency: () => ({ currency: 'KWD' }),
}))
jest.mock('@/components/modals', () => ({ SupplierFormModal: () => null }))
jest.mock('@/components/import-export/ExportDialog', () => ({ ExportDialog: () => null }))
jest.mock('@/components/import-export/ImportWizard', () => ({ ImportWizard: () => null }))
jest.mock('@/components/layout/ListPageLayout', () => ({ ListPageLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))

const response = (data: object) => ({ ok: true, json: async () => data } as Response)
const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })

it('S024 keeps the second supplier’s empty history when the first supplier’s invoice arrives late', async () => {
  let resolveFirst!: (res: Response) => void
  const first = new Promise<Response>(resolve => { resolveFirst = resolve })
  const fetchSupplier = jest.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://localhost').pathname
    if (path === '/api/suppliers/first/balance-history') return first
    if (path === '/api/suppliers/second/balance-history') {
      return response({ supplier: { ...fixtureSuppliers[1], currentBalance: '0.000' }, records: [], pagination })
    }
    if (path.endsWith('/item-costs')) return response({ data: [], pagination })
    throw new Error('Unexpected supplier fetch')
  })
  global.fetch = fetchSupplier
  renderWithIntl(<SuppliersPage />)
  fireEvent.click(screen.getByText('First supplier fixture'))
  await waitFor(() => expect(fetchSupplier).toHaveBeenCalledWith('/api/suppliers/first/balance-history?page=1&pageSize=10'))
  fireEvent.click(screen.getByText('Second supplier fixture'))
  await screen.findByRole('heading', { name: 'Second supplier fixture' })
  await waitFor(() => expect(fetchSupplier).toHaveBeenCalledWith('/api/suppliers/second/balance-history?page=1&pageSize=10'))
  await screen.findByText('No balance history yet')
  await act(async () => {
    resolveFirst(response({
      supplier: { ...fixtureSuppliers[0], currentBalance: '12.000' }, pagination: { ...pagination, total: 1 },
      records: [{ id: 'synthetic-invoice', type: 'purchase', amount: '12.000', previousBalance: '0.000', newBalance: '12.000',
        createdAt: '2026-12-01T10:00:00Z', referenceDetails: { purchaseNo: 'PI-FIRST-SUPPLIER-FIXTURE' } }],
    }))
    await first
  })
  expect(screen.getByRole('heading', { name: 'Second supplier fixture' })).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'PI-FIRST-SUPPLIER-FIXTURE' })).not.toBeInTheDocument()
})
