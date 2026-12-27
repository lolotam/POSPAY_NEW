import { act, fireEvent, screen, within } from '@testing-library/react'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import AccountingSettingsPage from '@/app/c/[slug]/accounting/settings/page'
import StockTransferPage from '@/app/c/[slug]/stock-transfers/[id]/page'
import AdvancePage from '@/app/c/[slug]/hr/employee-advances/[id]/page'
import DeliveriesPage from '@/app/c/[slug]/restaurant/deliveries/page'
import ReservationsPage from '@/app/c/[slug]/restaurant/reservations/page'
import StockMovementPage from '@/app/c/[slug]/accounting/reports/stock-movement/page'
import MyAdvancesPage from '@/app/c/[slug]/my/advances/page'
import MyCommissionsPage from '@/app/c/[slug]/my/commissions/page'
import WarrantyPage from '@/app/c/[slug]/dealership/warranties/page'
import AILogsPage from '@/app/c/[slug]/settings/ai-logs/page'
import WarehouseStockPage from '@/app/c/[slug]/settings/warehouses/[id]/stock/page'
import PurchaseOrderPage from '@/app/c/[slug]/purchase-orders/[id]/page'
import { buildItemSearchOption } from '@/lib/utils/item-display'

const router = { push: jest.fn(), back: jest.fn() }

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'shop', id: 'fixture' }),
  useRouter: () => router,
  usePathname: () => '/c/shop',
  useSearchParams: () => new URLSearchParams(),
}))
jest.mock('@/hooks/useSelectedBranch', () => ({ useSelectedBranch: () => ({ branchId: null }) }))
const mockPlatformAccess = {
  configure: true,
  takeOrders: true,
  settle: true,
  prepare: true,
  cancelSubmitted: true,
  refund: true,
  void: true,
  viewCommercialReports: true,
}

// The screen of the deliveries asks the permission to dispatch; the person of
// this suite is the owner of the company, so the dispatch is his.
jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useResolvedPermission: () => true,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway', 'delivery', 'drive_through'],
  useCanDispatchDelivery: () => true,
  useDeliveryPlatformAccess: () => mockPlatformAccess,
}))
jest.mock('@/components/auth/PermissionGuard', () => ({ PermissionGuard: ({ children }: { children: React.ReactNode }) => children }))
jest.mock('@/components/pospay/CompanyScopeGuard', () => ({ CompanyScopeGuard: ({ children }: { children: React.ReactNode }) => children }))
jest.mock('@/components/ui/document-comments', () => ({ DocumentCommentsAndActivity: () => null }))
jest.mock('@/hooks', () => ({
  useUnsavedChangesWarning: jest.fn(),
  useRealtimeData: (load: () => void, options?: { enabled?: boolean; refreshOnMount?: boolean }) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react')
    const loadOnMount = options?.enabled !== false && options?.refreshOnMount !== false
    useEffect(() => { if (loadOnMount) void load() }, [load, loadOnMount])
    return { refresh: load }
  },
  useRealtimeDocument: (_entity: string, _id: string, load: () => void) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react')
    useEffect(() => { load() }, [load])
  },
  usePaginatedData: ({ endpoint }: { endpoint: string }) => ({
    data: [{
      id: 'fixture',
      createdAt: '2026-01-05T23:15:00Z',
      ...({
        '/api/restaurant-orders': { orderNo: 'DEL-001', deliveryStatus: 'pending', total: '1234.567' },
        '/api/my/advances': { advanceNo: 'ADV-001', status: 'approved', requestedAmount: '10.000', recoveredAmount: '0.000', balanceAmount: '10.000' },
        '/api/my/commissions': { description: 'Fixture commission', amount: '10.000', status: 'pending' },
        '/api/reservations': { customerName: 'Reservation fixture', status: 'confirmed', reservationDate: '2026-01-05', reservationTime: '13:00', partySize: 4 },
        '/api/warehouses/fixture/stock': { currentStock: '1234.567', minStock: '1.125', item: { id: 'item', name: 'Warehouse fixture', unit: 'kg' } },
        '/api/vehicle-warranties': { provider: 'Warranty fixture', startDate: '2026-01-05', endDate: '2026-02-07', status: 'expired' },
        '/api/ai/error-logs': { level: 'error', message: 'Log fixture', source: 'system' },
      }[endpoint]),
    }],
    pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
  }),
}))

function renderPage(page: React.ReactNode, locale: 'ar' | 'en') {
  return renderWithIntl(
    <CompanyContextProvider value={{
      tenantId: 'tenant', tenantSlug: 'shop', tenantName: 'Shop', businessType: 'retail',
      role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD.MM.YYYY',
      timeFormat: '24h', timezone: 'Asia/Kuwait',
    }}>
      {page}
    </CompanyContextProvider>,
    { locale },
  )
}

function respond(data: unknown) {
  globalThis.fetch = jest.fn(async () => jsonResponse(data))
}

function jsonResponse(data: unknown) {
  return { ok: true, headers: new Headers(), json: async () => data } as Response
}

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

it.each(['ar', 'en'] as const)('keeps fractional stock-transfer quantities in %s', async (locale) => {
  respond({
    transferNo: 'ST-001', status: 'completed', createdAt: '2026-01-05T23:15:00Z',
    fromWarehouse: { name: 'Main' }, toWarehouse: { name: 'Outlet' },
    items: [{ id: 'line', quantity: '1234.567', receivedQuantity: '1234.125', item: { name: 'Bulk rice', sku: '00042' } }],
  })
  renderPage(<StockTransferPage />, locale)
  const row = within((await screen.findByText(/Bulk rice/)).closest('tr')!)
  expect(row.getByText('1,234.567')).toBeInTheDocument()
  expect(row.getByText('1,234.125')).toBeInTheDocument()
})

it('preserves fractions in item selector labels', () => {
  const item = { id: 'item', name: 'Bulk rice', availableStock: '1234.567' }
  expect(buildItemSearchOption(item, 'retail', { showStock: true })).toMatchObject({
    label: 'Bulk rice (1,234.567 avail)',
    data: { availableStock: '1234.567' },
  })
})

it.each(['ar', 'en'] as const)('uses the tenant date for warranty civil dates in %s', (locale) => {
  renderPage(<WarrantyPage />, locale)
  const row = within(screen.getByText('Warranty fixture').closest('tr')!)
  expect(row.getByText('05.01.2026')).toBeInTheDocument()
  expect(row.getByText('07.02.2026')).toBeInTheDocument()
})

it.each(['ar', 'en'] as const)('uses the tenant date and clock for settings log instants in %s', (locale) => {
  respond({})
  renderPage(<AILogsPage />, locale)
  fireEvent.click(screen.getByRole('button', { name: /Log fixture/ }))
  expect(screen.getByText(/06\.01\.2026.*02:15/)).toBeInTheDocument()
})

it.each(['ar', 'en'] as const)('keeps fractional quantities in warehouse settings in %s', async (locale) => {
  respond({ id: 'fixture', name: 'Warehouse', code: 'WH' })
  await act(async () => { renderPage(<WarehouseStockPage params={Promise.resolve({ slug: 'shop', id: 'fixture' })} />, locale) })
  const row = within((await screen.findByText('Warehouse fixture')).closest('tr')!)
  expect(row.getByText('1,234.567')).toBeInTheDocument()
  expect(row.getByText('1.125')).toBeInTheDocument()
})

it('localizes the delivery status filter in Arabic', async () => {
  renderPage(<DeliveriesPage />, 'ar')
  expect(screen.getByRole('button', { name: 'إرسال للتوصيل' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('combobox', { name: 'كل الحالات' }))
  expect(await screen.findByRole('option', { name: 'كل الحالات' })).toBeInTheDocument()
  expect(screen.queryByRole('option', { name: 'All Statuses' })).toBeNull()
})

it('localizes the reservations table caption in Arabic', async () => {
  respond([])
  renderPage(<ReservationsPage />, 'ar')
  expect(await screen.findByRole('table', { name: 'قائمة الحجوزات' })).toBeInTheDocument()
})

it.each(['ar', 'en'] as const)('keeps total, received and rejected receipt quantities in %s', async (locale) => {
  globalThis.fetch = jest.fn(async (url) => jsonResponse(
    url === '/api/purchase-orders/fixture'
      ? { id: 'fixture', orderNo: 'PO-001', status: 'fully_received', items: [], total: '1.000' }
      : url === '/api/purchase-orders/fixture/receipts'
        ? [{
          id: 'receipt', receiptNo: 'PR-001', status: 'completed', receiptDate: '2026-01-05',
          totalItems: 1, totalQtyReceived: '1234.567',
          items: [{ id: 'line', itemName: 'Bulk rice', quantityReceived: '1234.567', quantityRejected: '0.125' }],
        }]
        : [],
  ))
  renderPage(<PurchaseOrderPage />, locale)
  fireEvent.click(await screen.findByRole('button', { name: /receiving history|سجل الاستلام/i }))
  expect(await screen.findByText('PR-001')).toBeInTheDocument()
  expect(screen.getAllByText(/1,234\.567/)).toHaveLength(2)
  expect(screen.getByText(/0\.125/)).toBeInTheDocument()
})

it.each(['ar', 'en'] as const)('uses the tenant day for HR recovery instants in %s', async (locale) => {
  respond({
    advanceNo: 'ADV-001', employeeName: 'Employee', status: 'fully_recovered',
    requestedAmount: '10.000', recoveredAmount: '10.000', balanceAmount: '0.000',
    recoveryRecords: [{ id: 'recovery', createdAt: '2026-01-05T23:15:00Z', amount: '10.000', balanceAfter: '0.000' }],
  })
  await act(async () => { renderPage(<AdvancePage params={Promise.resolve({ slug: 'shop', id: 'fixture' })} />, locale) })
  expect(await screen.findByText('06.01.2026')).toBeInTheDocument()
})

it.each(['ar', 'en'] as const)('uses the tenant clock for delivery instants in %s', async (locale) => {
  renderPage(<DeliveriesPage />, locale)
  expect(await screen.findByText(locale === 'ar' ? 'د.ك 1,234.567' : 'KWD 1,234.567')).toBeVisible()
  expect(await screen.findByText('02:15')).toBeInTheDocument()
})

it.each(['ar', 'en'] as const)('uses the tenant date in staff self-service in %s', (locale) => {
  renderPage(<><MyAdvancesPage /><MyCommissionsPage /></>, locale)
  expect(screen.getAllByText('06.01.2026')).toHaveLength(2)
})

it.each(['ar', 'en'] as const)('formats report dates and quantities in %s', async (locale) => {
  respond([{ id: 'move', date: '2026-01-05T23:15:00Z', itemName: 'Bulk rice', sku: '00042', type: 'in', qtyIn: 1234.567, qtyOut: 0 }])
  const { container } = renderPage(<StockMovementPage />, locale)
  const [from, to] = container.querySelectorAll('input[type="date"]')
  fireEvent.change(from, { target: { value: '2026-01-01' } })
  fireEvent.change(to, { target: { value: '2026-01-31' } })
  fireEvent.click(screen.getByRole('button', { name: /generate|توليد/i }))
  const row = within((await screen.findByText('00042')).closest('tr')!)
  expect(row.getByText('06.01.2026')).toBeInTheDocument()
  expect(row.getByText('1,234.567')).toBeInTheDocument()
})

it('keeps an inactive saved delivery account visible and lets the user clear it', async () => {
  let settings = { id: 'settings', deliveryRevenueAccountId: 'inactive', autoPostSales: false }
  const writes: Array<Record<string, unknown>> = []
  globalThis.fetch = jest.fn(async (url, options) => {
    if (options?.method === 'PUT') {
      const payload = JSON.parse(String(options.body))
      writes.push(payload)
      settings = { ...settings, ...payload }
      return jsonResponse(settings)
    }
    if (url === '/api/accounting/accounts?all=true') return jsonResponse([
      { id: 'inactive', name: 'Old delivery income', accountNumber: '4130', rootType: 'income',
        accountType: 'income_account', isActive: false, isGroup: false },
    ])
    return jsonResponse(url === '/api/accounting/settings' ? settings : [])
  })

  renderPage(<AccountingSettingsPage />, 'en')
  const select = await screen.findByRole('combobox', { name: 'Delivery Revenue Account' })
  expect(select).toHaveValue('inactive')
  expect(within(select).getByRole('option', { name: /Old delivery income/ })).toBeDisabled()
  await act(async () => {
    fireEvent.click(screen.getByRole('checkbox', { name: /Auto-post sales to General Ledger/ }))
  })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save Settings' })) })
  expect(writes[0]).toMatchObject({ autoPostSales: true })
  expect(writes[0]).not.toHaveProperty('deliveryRevenueAccountId')
  expect(select).toHaveValue('inactive')
  await act(async () => {
    fireEvent.change(select, { target: { value: '' } })
  })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save Settings' })) })
  expect(writes[1]).toMatchObject({ deliveryRevenueAccountId: null })
})

it.each([
  ['en', 'Delivery Revenue Account', 'Save Settings'],
  ['ar', 'حساب إيرادات التوصيل', 'حفظ الإعدادات'],
] as const)('selects and clears the delivery revenue account in %s', async (locale, label, saveLabel) => {
  const account = { id: 'delivery', name: 'Delivery income', accountNumber: '4130', rootType: 'income',
    accountType: 'income_account', isActive: true, isGroup: false }
  const writes: unknown[] = []
  globalThis.fetch = jest.fn(async (url, options) => {
    if (options?.method === 'PUT') {
      const data = JSON.parse(options.body as string)
      writes.push(data.deliveryRevenueAccountId)
      return jsonResponse({ ...data, id: 'settings' })
    }
    if (url === '/api/accounting/accounts?all=true') return jsonResponse([
      account,
      { ...account, id: 'inactive', name: 'Inactive income', isActive: false },
      { ...account, id: 'group', name: 'Income group', isGroup: true },
      { ...account, id: 'expense', name: 'Expense', rootType: 'expense' },
    ])
    return jsonResponse(url === '/api/accounting/settings' ? {} : [])
  })

  renderPage(<AccountingSettingsPage />, locale)
  const select = await screen.findByRole('combobox', { name: label })
  expect(within(select).getAllByRole('option')).toHaveLength(2)
  expect(select).toHaveValue('')
  await act(async () => {
    fireEvent.change(select, { target: { value: account.id } })
  })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: saveLabel })) })
  expect(select).toHaveValue(account.id)
  await act(async () => {
    fireEvent.change(select, { target: { value: '' } })
  })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: saveLabel })) })
  expect(writes).toEqual([account.id, null])
})

it('keeps a stale platform clearing mapping visible and omits it from a legacy save', async () => {
  let settings: Record<string, unknown> = {
    id: 'settings',
    platformClearingAccountId: 'stale-clearing',
    autoPostSales: false,
  }
  const writes: Array<Record<string, unknown>> = []
  globalThis.fetch = jest.fn(async (url, options) => {
    if (options?.method === 'PUT') {
      const payload = JSON.parse(String(options.body)) as Record<string, unknown>
      writes.push(payload)
      settings = { ...settings, ...payload }
      return jsonResponse(settings)
    }
    if (url === '/api/accounting/accounts?all=true') return jsonResponse([
      {
        id: 'eligible',
        name: 'Platform Clearing',
        accountNumber: '1150',
        rootType: 'asset',
        accountType: 'current_asset',
        isActive: true,
        isGroup: false,
      },
    ])
    if (url === '/api/accounting/settings') return jsonResponse(settings)
    return jsonResponse([])
  })

  renderPage(<AccountingSettingsPage />, 'en')
  const trigger = await screen.findByRole('combobox', { name: /platform clearing account/i })
  expect(trigger).toHaveTextContent(/Not eligible for the platform clearing/i)

  fireEvent.click(trigger)
  const listbox = await screen.findByRole('listbox')
  const staleOption = within(listbox).getByRole('option', {
    name: /Not eligible for the platform clearing/i,
  })
  expect(
    staleOption.hasAttribute('disabled') ||
    staleOption.hasAttribute('data-disabled') ||
    staleOption.getAttribute('aria-disabled') === 'true',
  ).toBe(true)

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }))
  })
  expect(writes).toHaveLength(1)
  expect(writes[0]).not.toHaveProperty('platformClearingAccountId')
  expect(writes[0]).toMatchObject({ autoPostSales: false })
})
