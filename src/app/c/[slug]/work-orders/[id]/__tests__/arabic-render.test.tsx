import * as React from 'react'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  prefetch: jest.fn(),
  back: jest.fn(),
}

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/acme/work-orders/wo-1',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        name: 'Owner',
        role: 'owner',
        businessType: 'auto_service',
        accountId: 'acct-1',
        tenantName: 'Acme Auto',
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Auto',
    businessType: 'auto_service',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
  useCompanyOptional: () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Auto',
    businessType: 'auto_service',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeDataMultiple: () => ({ refreshAll: jest.fn(), isRealtime: false, isConnected: false }),
  useRealtimeData: jest.fn(() => ({ refresh: jest.fn(), isRealtime: false, isConnected: false })),
  useRealtimeDocument: jest.fn(() => ({
    refresh: jest.fn(),
    otherUsers: [],
    isRealtime: false,
    isConnected: false,
  })),
}))

jest.mock('@/components/print', () => ({ PrintPreview: () => null }))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/inspection', () => ({
  InspectionSummaryCard: () => null,
  InspectionModal: () => null,
}))

jest.mock('@/components/modals', () => ({
  ServiceTypeModal: () => null,
  ItemModal: () => null,
  CancellationReasonModal: () => null,
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

import WorkOrderDetailPage from '@/app/c/[slug]/work-orders/[id]/page'

const workOrder = {
  id: 'wo-1',
  orderNo: 'WO-0042',
  status: 'draft',
  priority: 'normal',
  odometerIn: 45000,
  subtotal: '4.000',
  taxAmount: '0.000',
  total: '4.000',
  saleId: null,
  customerId: 'customer-1',
  createdAt: '2026-02-12T09:00:00.000Z',
  updatedAt: '2026-02-12T10:00:00.000Z',
  customer: { id: 'customer-1', name: 'Ali', phone: '555-0100' },
  services: [{ id: 'service-1', description: 'Alignment', hours: '2', rate: '1.000', amount: '2.000' }],
  parts: [{
    id: 'part-1',
    itemId: 'item-1',
    quantity: '1',
    unitPrice: '2.000',
    total: '2.000',
    item: { id: 'item-1', name: 'Oil filter', currentStock: '7', availableStock: '7' },
  }],
}

const originalFetch = global.fetch
afterEach(() => {
  global.fetch = originalFetch
})

async function renderArabicOrder(invoiced = false) {
  global.fetch = jest.fn(async (url: RequestInfo | URL) => {
    const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as Response
    if (url === '/api/work-orders/wo-1') {
      return ok(invoiced ? { ...workOrder, status: 'invoiced', saleId: 'sale-1' } : workOrder)
    }
    if (url === '/api/sales/sale-1/payments') {
      return ok({
        balanceDue: '0.000',
        payments: [{ id: 'payment-1', amount: '1.000', method: 'cash', createdAt: workOrder.createdAt }],
        paymentEntries: [
          { id: 'pe-1', paymentEntryId: 'entry-1', entryNumber: 'PE-001', postingDate: workOrder.createdAt, allocatedAmount: '1.000' },
          { id: 'pe-2', paymentEntryId: 'entry-2', entryNumber: 'PE-002', postingDate: workOrder.createdAt, allocatedAmount: '2.000' },
        ],
      })
    }
    return ok([])
  })

  const params = Promise.resolve({ slug: 'acme', id: 'wo-1' })
  const result = await act(async () => renderWithIntl(
    <React.Suspense fallback={null}><WorkOrderDetailPage params={params} /></React.Suspense>,
    { locale: 'ar' },
  ))
  expect(await screen.findByRole('heading', { name: 'WO-0042' })).toBeVisible()
  return result
}

function expectNoEnglishControls() {
  for (const name of ['Vehicle & Customer', 'Notes', 'Services', 'Parts', 'Payment History', 'Order Summary', 'Details']) {
    expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument()
  }
  for (const name of ['Add Service', 'Add Part', 'Print', 'Discard', 'Save', 'Submit', 'Get Payment']) {
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
  }
}

it('renders the Arabic draft, including both editable grids and Latin digits', async () => {
  const { container } = await renderArabicOrder()
  expect(screen.getAllByText('مسودة').length).toBeGreaterThan(0)
  for (const name of ['المركبة والعميل', 'الملاحظات', 'الخدمات', 'قطع الغيار', 'ملخص أمر العمل']) {
    expect(screen.getByRole('heading', { name })).toBeVisible()
  }
  expect(screen.getByRole('button', { name: 'إضافة خدمة' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'إضافة قطعة غيار' })).toBeVisible()
  expect(screen.getByPlaceholderText('أدخل التشخيص...')).toBeVisible()
  expect(screen.getByRole('combobox', { name: 'ابحث عن خدمة...' })).toHaveValue('Alignment')
  expect(screen.getByRole('combobox', { name: 'ابحث عن قطعة غيار...' })).toHaveValue('Oil filter')
  expect(screen.getByPlaceholderText('أدخل قراءة عداد المسافة')).toHaveValue(45000)
  expect(container.textContent).not.toMatch(/[٠-٩۰-۹]/)
  expectNoEnglishControls()
})

it('renders the Arabic invoiced order and paid history with Latin digits', async () => {
  const { container } = await renderArabicOrder(true)
  expect(screen.getAllByText('صدرت فاتورته').length).toBeGreaterThan(0)
  expect(await screen.findByText('دفعتان')).toBeVisible()
  expect(screen.getByRole('link', { name: 'عرض الفاتورة' })).toHaveAttribute('href', '/c/acme/sales/sale-1')
  const history = screen.getByRole('button', { name: /سجل الدفعات/ })
  fireEvent.click(history)
  fireEvent.click(history)
  const cash = screen.getByRole('row', { name: /نقداً/ })
  expect(within(cash).getByText(/1\.000/)).toBeVisible()
  expect(screen.getByRole('link', { name: 'PE-001' })).toBeVisible()
  expect(container.textContent).not.toMatch(/[٠-٩۰-۹]/)
  expectNoEnglishControls()
})
