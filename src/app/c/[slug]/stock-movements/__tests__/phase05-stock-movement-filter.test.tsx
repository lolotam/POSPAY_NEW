import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import StockMovementsPage from '../page'

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { role: 'stock_manager' } }, status: 'authenticated' }) }))
jest.mock('@/hooks', () => ({ usePaginatedData: jest.requireActual('@/hooks/usePaginatedData').usePaginatedData }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ isRealtime: false, isConnected: false }) }))
jest.mock('@/components/import-export/ExportDialog', () => ({ ExportDialog: () => null }))
jest.mock('@/components/layout/ListPageLayout', () => ({
  ListPageLayout: ({ children, filterContent }: { children: React.ReactNode; filterContent: React.ReactNode }) =>
    <>{filterContent}{children}</>,
}))

const company: CompanyContext = {
  tenantId: 'company', tenantSlug: 'phase05', tenantName: 'Synthetic salon', businessType: 'salon',
  role: 'stock_manager', isOwner: false, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
}
const page = (data: object[]) => ({ ok: true, json: async () => ({
  data, pagination: { page: 1, pageSize: 25, total: data.length, totalPages: 1 },
}) } as Response)
const movement = (itemName: string, warehouseId: string) => ({
  id: itemName, type: 'in', quantity: '3.000', referenceType: 'purchase_order_receive', referenceId: `po-${warehouseId}`,
  itemId: 'product', itemName, itemSku: null, warehouseId, warehouseName: `Warehouse ${warehouseId}`,
  createdAt: '2026-12-10T00:00:00Z', notes: null, createdByName: null,
})
const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })

it('S007 displays only the newly selected warehouse after an older fetch resolves late', async () => {
  let resolveEast!: (res: Response) => void
  const delayedEast = new Promise<Response>(resolve => { resolveEast = resolve })
  const requests: string[] = []
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname === '/api/warehouses') return page([{ id: 'east', name: 'East stores' }, { id: 'west', name: 'West stores' }])
    const location = url.searchParams.get('warehouseId') ?? ''
    requests.push(location)
    if (location === 'east') return delayedEast
    if (location === 'west') return page([movement('Current west receipt item', 'west')])
    return page([movement('Original unfiltered item', 'all')])
  })
  renderWithIntl(<CompanyContextProvider value={company}><StockMovementsPage /></CompanyContextProvider>)
  expect(await screen.findByText('Original unfiltered item')).toBeInTheDocument()
  const select = (await screen.findByRole('option', { name: 'East stores' })).closest('select')!
  fireEvent.change(select, { target: { value: 'east' } })
  await waitFor(() => expect(requests).toContain('east'))
  fireEvent.change(select, { target: { value: 'west' } })
  expect(await screen.findByText('Current west receipt item')).toBeInTheDocument()
  await act(async () => { resolveEast(page([movement('Late east receipt item', 'east')])); await delayedEast })
  expect(select).toHaveValue('west')
  expect(screen.getByText('Current west receipt item')).toBeInTheDocument()
  expect(screen.queryByText('Late east receipt item')).not.toBeInTheDocument()
  expect(screen.queryByText('Original unfiltered item')).not.toBeInTheDocument()
  expect(document.querySelector('a[href="/c/phase05/purchase-orders/po-west"]')).toBeInTheDocument()
})
