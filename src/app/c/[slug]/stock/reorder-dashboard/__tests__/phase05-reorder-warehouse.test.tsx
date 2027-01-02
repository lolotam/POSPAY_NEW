import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import ReorderDashboardPage from '../page'
import { toast } from '@/components/ui/toast'

jest.mock('next-intl', () => {
  const translate = (key: string) => key
  return { useTranslations: () => translate }
})
jest.mock('@/hooks/useMoneyLocale', () => ({ useMoneyLocale: () => 'en' }))
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantSlug: 'salon-test', currency: 'KWD' }),
}))
jest.mock('@/hooks', () => ({ useRealtimeData: () => undefined }))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

const initialFetch = global.fetch

afterEach(() => { global.fetch = initialFetch })

it('S009 creates an order for the recommendation warehouse, not the first warehouse returned', async () => {
  const item = {
    itemId: 'item-1', itemName: 'Synthetic product', itemSku: 'sku-1', categoryName: 'Products',
    supplierId: 'supplier-1', supplierName: 'Supplier one', warehouseId: 'west',
    currentStock: 2, minStock: 4, suggestedQty: 2, estimatedCost: 4, leadTimeDays: null,
  }
  const report = {
    data: [item], supplierGroups: [{ supplierId: 'supplier-1', supplierName: 'Supplier one', items: [item], totalCost: 4 }],
    summary: { totalItemsBelowReorder: 1, suppliersAffected: 1, estimatedReorderValue: 4 },
  }
  const orders: Array<Record<string, unknown>> = []
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === '/api/reports/reorder-suggestions') return { ok: true, json: async () => report } as Response
    if (url === '/api/warehouses?all=true') return { ok: true, json: async () => [{ id: 'east' }, { id: 'west' }] } as Response
    if (url === '/api/purchase-orders' && init?.method === 'POST') {
      orders.push(JSON.parse(String(init.body)))
      return { ok: true, json: async () => ({ id: 'po-1', orderNo: 'PO-1' }) } as Response
    }
    throw new Error(`Unexpected request: ${url}`)
  }) as jest.Mock

  render(<ReorderDashboardPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'stock.reorderDashboard.createPO' }))
  await waitFor(() => expect(orders).toHaveLength(1))
  expect(orders[0]).toMatchObject({
    supplierId: 'supplier-1', warehouseId: 'west',
    items: [{ itemId: item.itemId, quantity: item.suggestedQty }],
  })
})

it.each([
  ['missing', [null]],
  ['mixed', ['west', 'east']],
])('S009 does not create an order with %s warehouse identity', async (_label, warehouses) => {
  const items = warehouses.map((warehouseId, index) => ({
    itemId: `item-${index}`, itemName: `Product ${index}`, itemSku: `sku-${index}`, categoryName: 'Products',
    supplierId: 'supplier-1', supplierName: 'Supplier one', warehouseId,
    currentStock: 2, minStock: 4, suggestedQty: 2, estimatedCost: 4, leadTimeDays: null,
  }))
  const report = {
    data: items, supplierGroups: [{ supplierId: 'supplier-1', supplierName: 'Supplier one', items, totalCost: 4 }],
    summary: { totalItemsBelowReorder: items.length, suppliersAffected: 1, estimatedReorderValue: 4 },
  }
  const requests: string[] = []
  jest.mocked(toast.error).mockClear()
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    requests.push(url)
    if (url === '/api/reports/reorder-suggestions') return { ok: true, json: async () => report } as Response
    if (url === '/api/warehouses?all=true') return { ok: true, json: async () => [{ id: 'east' }, { id: 'west' }] } as Response
    if (url === '/api/purchase-orders') return { ok: true, json: async () => ({ id: 'po-1', orderNo: 'PO-1' }) } as Response
    throw new Error(`Unexpected request: ${url}`)
  }) as jest.Mock
  render(<ReorderDashboardPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'stock.reorderDashboard.createPO' }))
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(requests).not.toContain('/api/purchase-orders')
})
