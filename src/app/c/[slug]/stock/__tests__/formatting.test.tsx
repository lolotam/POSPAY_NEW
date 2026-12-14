import type { ReactNode } from 'react'
import { fireEvent, screen, within } from '@testing-library/react'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import StockMovementsPage from '../../stock-movements/page'
import TemperatureZonesPage from '../temperature-zones/page'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'market' }),
  useRouter: () => ({ push: jest.fn() }),
}))
jest.mock('@/hooks', () => ({
  usePaginatedData: ({ endpoint }: { endpoint: string }) => ({
    data: endpoint === '/api/stock-movements' ? [{
      id: 'movement',
      type: 'out',
      itemName: 'Bulk rice',
      quantity: '1234.560',
      createdAt: '2026-12-13T20:05:00Z',
    }, {
      id: 'purchase-movement',
      type: 'in',
      itemName: 'Olive oil',
      quantity: '1',
      referenceType: 'purchase',
      referenceId: 'purchase-1',
      notes: 'Purchase Invoice PI-0001 submitted',
      createdAt: '2026-12-13T20:05:00Z',
    }] : [],
    search: '',
    pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
  }),
  useRealtimeData: jest.fn(),
}))
jest.mock('@/components/layout/ListPageLayout', () => ({
  ListPageLayout: ({ children }: { children: ReactNode }) => children,
}))
jest.mock('@/components/auth/PermissionGuard', () => ({
  PermissionGuard: ({ children }: { children: ReactNode }) => children,
}))
jest.mock('@/components/import-export/ExportDialog', () => ({ ExportDialog: () => null }))

function renderSupermarket(page: ReactNode, locale: 'en' | 'ar' = 'ar') {
  renderWithIntl(
    <CompanyContextProvider value={{
      tenantId: 'tenant', tenantSlug: 'market', tenantName: 'Market', businessType: 'supermarket',
      role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD.MM.YYYY',
      timeFormat: '24h', timezone: 'Asia/Dubai',
    }}>
      {page}
    </CompanyContextProvider>,
    { locale },
  )
}

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

it('shows the ledger timestamp in the tenant zone across midnight', () => {
  renderSupermarket(<StockMovementsPage />)

  const row = within(screen.getByRole('row', { name: /Bulk rice/ }))
  expect(row.getByRole('cell', { name: '14.12.2026 00:05' })).toBeVisible()
})

it('shows outgoing ledger quantities with Latin digits and stored precision', () => {
  renderSupermarket(<StockMovementsPage />)

  const row = within(screen.getByRole('row', { name: /Bulk rice/ }))
  expect(row.getByRole('cell', { name: '-1,234.560' })).toBeVisible()
})

it.each([
  ['en', 'Purchase Invoice PI-0001 submitted'],
  ['ar', 'تم اعتماد فاتورة الشراء PI-0001'],
] as const)('localizes a purchase submission ledger note in %s', (locale, note) => {
  renderSupermarket(<StockMovementsPage />, locale)
  const row = within(screen.getByRole('row', { name: /Olive oil/ }))
  expect(row.getByRole('cell', { name: note })).toHaveAttribute('title', note)
})

it('shows expiry as a civil date with Latin digits', async () => {
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => ({
    ok: true,
    json: async () => String(input).includes('storageTemp=ambient') ? [{
      id: 'item', name: 'Pantry item', currentStock: '8', minStock: '2', expiryDate: '2026-12-13',
    }] : [],
  } as Response))
  renderSupermarket(<TemperatureZonesPage />)

  fireEvent.click(await screen.findByRole('button', { name: /محيط/ }))
  const row = within(await screen.findByRole('row', { name: /Pantry item/ }))
  expect(row.getByRole('cell', { name: '13.12.2026' })).toBeVisible()
})
