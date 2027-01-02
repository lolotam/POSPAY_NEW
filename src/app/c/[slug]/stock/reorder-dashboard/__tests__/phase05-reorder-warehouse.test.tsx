import { fireEvent, screen, waitFor } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import ReorderDashboardPage from '../page'

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('@/hooks', () => ({ useRealtimeData: jest.fn() }))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

const company: CompanyContext = {
  tenantId: 'company', tenantSlug: 'phase05', tenantName: 'Synthetic salon', businessType: 'salon',
  role: 'purchase_manager', isOwner: false, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
}
const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })
const response = (data: unknown) => ({ ok: true, json: async () => data } as Response)

it('S009 prepares a draft order for the only recommended warehouse, not the first listed warehouse', async () => {
  const suggestion = {
    itemId: 'synthetic-item', itemName: 'West warehouse shortage', itemSku: 'P05-only-west', categoryName: 'Supplies',
    supplierId: 'synthetic-supplier', supplierName: 'Synthetic reorder supplier', warehouseId: 'warehouse-west',
    currentStock: 2, minStock: 5, suggestedQty: 3, estimatedCost: 6, leadTimeDays: null,
  }
  const submitted: object[] = []
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    switch (String(input)) {
      case '/api/reports/reorder-suggestions':
        return response({ data: [suggestion], supplierGroups: [{ supplierId: suggestion.supplierId, supplierName: suggestion.supplierName,
          items: [suggestion], totalCost: 6 }], summary: { totalItemsBelowReorder: 1, suppliersAffected: 1, estimatedReorderValue: 6 } })
      case '/api/warehouses?all=true':
        return response([{ id: 'warehouse-east' }, { id: 'warehouse-west' }])
      case '/api/purchase-orders':
        if (init?.method !== 'POST' || typeof init.body !== 'string') throw new Error('Unexpected purchase-order request')
        submitted.push(JSON.parse(init.body))
        return response({ id: 'synthetic-po', orderNo: 'PO-FIXTURE' })
      default:
        throw new Error('Unexpected fetch')
    }
  })
  renderWithIntl(<CompanyContextProvider value={company}><ReorderDashboardPage /></CompanyContextProvider>)
  expect(await screen.findAllByText('West warehouse shortage')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Create PO' }))
  await waitFor(() => expect(submitted).toHaveLength(1))
  expect(submitted[0]).toMatchObject({
    warehouseId: 'warehouse-west', supplierId: 'synthetic-supplier', items: [{ itemId: suggestion.itemId, quantity: 3 }],
  })
})
