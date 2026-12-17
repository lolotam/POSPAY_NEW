/**
 * The list of the restaurant orders.
 *
 * A cancelled order shows the caption of the reason the product knows, in the
 * language of the screen, and a reason the tenant typed keeps its own text.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react'
import { toast } from '@/components/ui/toast'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/test-shop/restaurant/orders',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'user-1', role: 'owner' } }, status: 'authenticated' }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

const CANCELLED_ORDER = {
  id: 'order-1',
  orderNo: 'ORD-1001',
  tableId: 'table-5',
  customerId: null,
  orderType: 'dine_in',
  status: 'cancelled',
  customerCount: 2,
  subtotal: '7.000',
  taxAmount: '0.000',
  tipAmount: '0.000',
  total: '7.000',
  cancellationReason: 'Wrong order',
  cancelledAt: '2026-12-05T11:00:00.000Z',
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T11:00:00.000Z',
  table: { id: 'table-5', name: 'Table 5', area: 'Main Hall', capacity: 4, status: 'free' },
  customer: null,
  items: [],
}

const CUSTOM_ORDER = { ...CANCELLED_ORDER, id: 'order-2', orderNo: 'ORD-1002', cancellationReason: 'VIP came late' }

const BASE_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'restaurant',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

let orders: unknown[] = []

jest.mock('@/hooks/usePaginatedData', () => ({
  usePaginatedData: () => ({
    data: orders,
    pagination: { page: 1, pageSize: 25, total: orders.length, totalPages: 1 },
    loading: false,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    refresh: jest.fn(),
    isRealtime: false,
  }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

jest.mock('@/hooks/useExport', () => ({
  useExport: () => ({
    showExportDialog: false,
    openExport: jest.fn(),
    closeExport: jest.fn(),
  }),
}))

import RestaurantOrdersPage from '../page'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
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

beforeEach(() => {
  orders = [CANCELLED_ORDER, CUSTOM_ORDER]
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => [] })) as unknown as typeof fetch
})

function renderPage(locale: 'en' | 'ar') {
  return renderWithIntl(
    <CompanyContextProvider value={BASE_COMPANY}>
      <RestaurantOrdersPage />
    </CompanyContextProvider>,
    { locale },
  )
}

describe('restaurant orders list', () => {
  it('shows the Arabic caption of a known cancellation reason', async () => {
    renderPage('ar')

    expect(await screen.findByText('طلب خاطئ')).toBeInTheDocument()
    expect(screen.queryByText('Wrong order')).toBeNull()
  })

  it('keeps a custom cancellation reason in its own text', async () => {
    renderPage('ar')

    expect(await screen.findByText('VIP came late')).toBeInTheDocument()
  })

  it('shows the English caption of a known cancellation reason', async () => {
    renderPage('en')

    expect(await screen.findByText('Wrong order')).toBeInTheDocument()
  })
})

describe.each(['ar','en'] as const)('order creation errors in %s', locale=>{
  it.each(['network','table'])('localizes %s failures without exposing raw text',async failure=>{
    const report=jest.spyOn(toast,'error').mockImplementation(()=>undefined)
    const ar=locale==='ar'
    try {
      global.fetch=jest.fn(async (url:string,init?:RequestInit)=>{
        if(init?.method==='POST'){
          if(failure==='network')throw new Error('Private network detail')
          return {ok:false,json:async()=>({code:'TABLE_UNAVAILABLE',error:'Private SQL detail'})}
        }
        return {ok:true,json:async()=>url.includes('/api/items')?[{id:'item',name:'Hummus',sellingPrice:'1.250'}]:[]}
      }) as unknown as typeof fetch
      renderPage(locale)
      fireEvent.click(await screen.findByRole('button',{name:ar?'طلب جديد':'New Order'}))
      const firstItem = await screen.findByRole('button',{name:'Hummus'})
      expect(firstItem).toHaveClass('min-h-[44px]', 'min-w-[44px]')
      fireEvent.click(firstItem)
      fireEvent.click(await screen.findByRole('button',{name:ar?'إنشاء الطلب':'Create Order'}))
      const expected=failure==='table'
        ? (ar?'الطاولة غير متاحة. اختر طاولة أخرى.':'Table is not available. Choose another table.')
        : (ar?'تعذّر إنشاء الطلب':'Failed to create order')
      await waitFor(()=>expect(report).toHaveBeenCalledWith(expected))
    } finally {report.mockRestore()}
  })
})

it('validates the fee in tenant currency before sending the delivery details', async () => {
  const post = jest.fn()
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      post(JSON.parse(String(init.body)))
      return { ok: false, json: async () => ({}) }
    }
    return { ok: true, json: async () => url.includes('/api/items') ? [{ id:'item', name:'Hummus', sellingPrice:'1.250' }] : [] }
  }) as unknown as typeof fetch
  renderPage('en')
  fireEvent.click(await screen.findByRole('button', { name: 'New Order' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Hummus' }))
  const select = screen.getAllByRole('option', { name: 'Delivery' }).find(el => el.closest('select'))!
  fireEvent.change(select.closest('select')!, { target: { value: 'delivery' } })
  expect(screen.getAllByLabelText('Delivery address')).toHaveLength(1)
  expect(screen.getAllByLabelText('Delivery phone')).toHaveLength(1)
  expect(screen.getAllByLabelText('Delivery fee')).toHaveLength(1)
  const fill = (label: string, value: string) => fireEvent.input(screen.getByLabelText(label), { target: { value } })
  fill('Delivery address', 'Block 2')
  fill('Delivery phone', '00123456')
  fill('Delivery fee', '1.2345')
  fireEvent.click(screen.getByRole('button', { name: 'Create Order' }))
  expect(post).not.toHaveBeenCalled()
  expect(screen.getByText('Enter a valid delivery fee')).toBeInTheDocument()
  fill('Delivery fee', '1.234')
  expect(screen.queryByText('Enter a valid delivery fee')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Create Order' }))
  await waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({
    orderType: 'delivery', deliveryAddress: 'Block 2', deliveryPhone: '00123456', deliveryFee: '1.234',
  })))
})
