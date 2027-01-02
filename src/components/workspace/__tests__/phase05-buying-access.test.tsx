import { fireEvent, screen } from '@testing-library/react'
import { useState } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import BuyingPage from '@/app/c/[slug]/buying/page'

let mockManagePurchases = false
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next/navigation', () => ({ useParams: () => ({ slug: 'salon' }) }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'cashier', tenantId: 't', role: 'cashier', businessType: 'salon' } } }) }))
jest.mock('@/hooks/usePermission', () => ({ useResolvedPermission: () => mockManagePurchases }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks', () => ({ useRealtimeData: jest.fn(), useModuleAccess: () => ({ isModuleEnabled: () => true }) }))

const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })

test('S117 buying workspace responds to the resolved supplier grant without hiding purchase requisitions', async () => {
  mockManagePurchases = false
  const config = { key: 'buying', title: 'Buying', description: '', icon: 'Truck', colorScheme: 'amber', blocks: [
    { id: 'supplier-shortcuts', type: 'shortcut', data: { shortcuts: [
      { label: 'Supplier private', href: '/c/salon/suppliers', icon: 'Truck' },
      { label: 'Requisitions', href: '/c/salon/purchase-requisitions', icon: 'Truck' },
    ] } },
    { id: 'supplier-card', type: 'number_card', data: { label: 'Supplier count', metricKey: 'total_suppliers', color: 'amber', href: '/c/salon/suppliers', icon: 'Truck' } },
  ] }
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    if (String(input).startsWith('/api/workspace/buying')) return { ok: true, json: async () => ({ config }) } as Response
    if (String(input).startsWith('/api/workspace/number-card')) return { ok: true, json: async () => ({ total_suppliers: { value: 5 } }) } as Response
    throw new Error(`Unexpected request: ${String(input)}`)
  }) as jest.Mock
  function Screen() {
    const [, refresh] = useState(0)
    return <><button onClick={() => { mockManagePurchases = !mockManagePurchases; refresh(n => n + 1) }}>Toggle</button><BuyingPage /></>
  }
  renderWithIntl(<Screen />)
  expect(await screen.findByRole('link', { name: /Requisitions/ })).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /Supplier private/ })).not.toBeInTheDocument()
  expect(screen.queryByText('Supplier count')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Customize' })).not.toBeInTheDocument()
  expect(jest.mocked(fetch).mock.calls.some(([url]) => String(url).includes('total_suppliers'))).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Toggle' }))
  expect(await screen.findByRole('link', { name: /Supplier private/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Customize' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Toggle' }))
  expect(screen.queryByRole('link', { name: /Supplier private/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Customize' })).not.toBeInTheDocument()
  expect(jest.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true)
})

test('S117 does not render or request protected purchase-order summaries without the grant', async () => {
  mockManagePurchases = false
  const config = { key: 'buying', title: 'Buying', description: '', icon: 'Truck', colorScheme: 'amber', blocks: [
    { id: 'po-card', type: 'number_card', data: { label: 'Private PO count', metricKey: 'pending_purchase_orders', color: 'blue', href: '/purchase-orders', icon: 'Truck' } },
    { id: 'po-chart', type: 'chart', data: { title: 'Private PO chart', chartKey: 'purchase_orders_by_status', chartType: 'doughnut' } },
    { id: 'po-list', type: 'quick_list', data: { title: 'Private PO list', listKey: 'recent_purchase_orders', href: '/purchase-orders' } },
    { id: 'shortcut', type: 'shortcut', data: { shortcuts: [
      { label: 'Request available', href: '/purchase-requisitions', icon: 'Truck' },
      { label: 'Private purchase invoice', href: '/purchases', icon: 'Truck' },
    ] } },
  ] }
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    if (String(input).startsWith('/api/workspace/buying')) return { ok: true, json: async () => ({ config }) } as Response
    throw new Error(`Unexpected request: ${String(input)}`)
  }) as jest.Mock
  renderWithIntl(<BuyingPage />)
  expect(await screen.findByRole('link', { name: /Request available/ })).toBeInTheDocument()
  for (const text of ['Private PO count', 'Private PO chart', 'Private PO list', 'Private purchase invoice']) {
    expect(screen.queryByText(text)).not.toBeInTheDocument()
  }
  expect(jest.mocked(fetch).mock.calls.every(([url]) => !/number-card|quick-list|chart-data/.test(String(url)))).toBe(true)
})
