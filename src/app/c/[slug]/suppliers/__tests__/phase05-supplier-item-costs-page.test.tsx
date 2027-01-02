import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import SuppliersPage from '../page'

const fixtureSuppliers = [
  { id: 'a', name: 'Synthetic price supplier A', balance: '0.000', isActive: true },
  { id: 'b', name: 'Synthetic price supplier B', balance: '0.000', isActive: true },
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
const costs = (key: string, lastCostPrice: string, page: number, totalPages: number) => response({
  data: [{ id: key, itemId: 'product', itemName: key, lastCostPrice, totalPurchasedQty: '3.000' }],
  pagination: { ...pagination, page, totalPages, total: 10 * (totalPages - 1) + 1 },
})
const originalFetch = global.fetch
beforeEach(() => {
  jest.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => { throw new Error('Network disabled for this test') })
})
afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks() })

it('S024 keeps the selected supplier’s first price page when an older supplier’s second price page arrives late', async () => {
  const lateA2 = Promise.withResolvers<Response>()
  const fetchFixture = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.origin !== 'http://localhost' || (init?.method ?? 'GET') !== 'GET') throw new Error('Only local mocked reads are allowed')
    if (/^\/api\/suppliers\/[ab]\/balance-history$/.test(url.pathname)) return response({ records: [], pagination })
    const page = url.searchParams.get('page')
    if (url.pathname === '/api/suppliers/a/item-costs') {
      if (page === '2') return lateA2.promise
      return costs('Supplier A first price fixture', '11.111', 1, 2)
    }
    if (url.pathname === '/api/suppliers/b/item-costs') {
      if (page === '2') return costs('Supplier B second price fixture', '44.444', 2, 3)
      return costs('Supplier B first price fixture', '22.222', 1, 3)
    }
    throw new Error('Unexpected mocked item-costs request')
  })
  global.fetch = fetchFixture
  renderWithIntl(<SuppliersPage />)
  fireEvent.click(screen.getByText('Synthetic price supplier A'))
  fireEvent.click(await screen.findByRole('button', { name: 'Item Pricing' }))
  expect(await screen.findByText('Supplier A first price fixture')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Next', exact: true }))
  await waitFor(() => expect(fetchFixture).toHaveBeenCalledWith('/api/suppliers/a/item-costs?page=2&pageSize=10'))

  fireEvent.click(screen.getByText('Synthetic price supplier B'))
  await screen.findByText('Supplier B first price fixture')
  expect(fetchFixture).toHaveBeenCalledWith('/api/suppliers/b/item-costs?page=1&pageSize=10')
  expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
  expect(screen.getByText(/22\.222/)).toBeInTheDocument()
  await act(async () => { lateA2.resolve(costs('Supplier A late price fixture', '33.333', 2, 2)); await lateA2.promise })

  expect({
    selectedB: !!screen.queryByRole('heading', { name: 'Synthetic price supplier B' }),
    firstPageB: !!screen.queryByText('Page 1 of 3'),
    priceB: !!screen.queryByText(/22\.222/),
    stalePageA: !!screen.queryByText('Page 2 of 2'),
    stalePriceA: !!screen.queryByText(/33\.333/),
  }).toEqual({ selectedB: true, firstPageB: true, priceB: true, stalePageA: false, stalePriceA: false })
})
