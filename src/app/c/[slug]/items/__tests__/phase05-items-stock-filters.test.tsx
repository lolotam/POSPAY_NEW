import { fireEvent, screen, waitFor } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import ItemsPage from '../page'

let mockFilter: string
beforeEach(() => { mockFilter = '' })
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams({ filter: mockFilter }),
  useParams: () => ({ slug: 'phase05' }),
}))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => ({ hasPermission: () => false, loading: false, stale: false }),
}))
jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({ data: [], pagination: { page: 1, totalPages: 1 }, loading: false, search: '', refresh: jest.fn() }),
  useRealtimeData: jest.fn(),
}))
jest.mock('@/components/modals', () => ({ ItemFormModal: () => null }))
jest.mock('@/components/import-export/ExportDialog', () => ({ ExportDialog: () => null }))
jest.mock('@/components/import-export/ImportWizard', () => ({ ImportWizard: () => null }))
jest.mock('@/components/labels/PrintLabelsModal', () => ({ PrintLabelsModal: () => null }))
jest.mock('@/components/ui/warehouse-selector', () => ({ WarehouseSelector: () => null }))
jest.mock('@/components/ui/pagination', () => ({ Pagination: () => null }))
jest.mock('@/components/layout/ListPageLayout', () => ({
  ListPageLayout: ({ children, filterContent, onRefresh }: { children: React.ReactNode; filterContent: React.ReactNode; onRefresh: () => void }) =>
    <>{filterContent}<button type="button" onClick={onRefresh}>Refresh fixture</button>{children}</>,
}))

const company: CompanyContext = {
  tenantId: 'company', tenantSlug: 'phase05', tenantName: 'Synthetic business', businessType: 'salon',
  role: 'stock_manager', isOwner: false, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
}
const sample = (name: string, changes: object) => ({
  id: name, name, kind: 'product', costPrice: '1.000', sellingPrice: '2.000', unit: 'pcs', isActive: true,
  trackStock: true, hasStockHistory: true, currentStock: '10', reservedStock: '5', availableStock: '5', minStock: '5', ...changes,
})
const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })

it('S008 uses available stock at and below the boundary, and removes replenished stock when refreshed', async () => {
  mockFilter = 'low-stock'
  const atLimit = sample('Reserved down to the limit', {})
  const below = sample('Reserved below the limit', { reservedStock: '6', availableStock: '4' })
  const enough = sample('Available above the limit', { reservedStock: '4', availableStock: '6' })
  const untracked = sample('Untracked product', { trackStock: false })
  const neverStocked = sample('No stock movement history', { hasStockHistory: false })
  const fetchItems = jest.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => [atLimit, below, enough, untracked, neverStocked] })
    .mockResolvedValueOnce({ ok: true, json: async () => [{ ...atLimit, currentStock: '11', availableStock: '6' }, below] })
  global.fetch = fetchItems
  renderWithIntl(<CompanyContextProvider value={company}><ItemsPage /></CompanyContextProvider>)
  expect(await screen.findByText(atLimit.name)).toBeInTheDocument()
  expect(screen.getByText(below.name)).toBeInTheDocument()
  for (const hidden of [enough, untracked, neverStocked]) expect(screen.queryByText(hidden.name)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh fixture' }))
  await waitFor(() => expect(screen.queryByText(atLimit.name)).not.toBeInTheDocument())
  expect(screen.getByText(below.name)).toBeInTheDocument()
})

it.each([['salon', false], ['supermarket', true]])('S143 exposes the legacy expiry option for activity %s: %s', (businessType, visible) => {
  renderWithIntl(<CompanyContextProvider value={{ ...company, businessType }}><ItemsPage /></CompanyContextProvider>)
  const expiry = document.querySelector('option[value="expiring"]')
  if (visible) expect(expiry).toBeInTheDocument()
  else expect(expiry).not.toBeInTheDocument()
})
