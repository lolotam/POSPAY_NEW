import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { OrderDetailDrawer } from '@/components/restaurant/OrderDetailDrawer'

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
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

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
  signOut: jest.fn(),
}))

// The drawer reads the permissions and the order types of the person; this suite is about the texts, so the person may do everything.
jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useResolvedPermission: () => true,
  usePermissionsPending: () => false,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway', 'delivery', 'drive_through'],
}))

// Every live listener of the drawer (the drawer and its split panel) gets
// the reload, as a real realtime event reaches them all.
const mockListeners=new Set<()=>Promise<void>|void>()
const mockReload=async()=>{ for(const listener of [...mockListeners]) await listener() }
beforeEach(()=>mockListeners.clear())
jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (callback:()=>Promise<void>|void) => {
    mockListeners.add(callback)
    return {refresh:jest.fn(),isRealtime:false,isConnected:false}
  },
}))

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

const ORDER = {
  id: 'order-1',
  orderNo: 'ORD-1001',
  tableId: 'table-5',
  customerId: null,
  orderType: 'dine_in',
  status: 'open',
  customerCount: 3,
  subtotal: '7.000',
  taxAmount: '0.000',
  tipAmount: '0.000',
  total: '7.000',
  cancellationReason: null,
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  // The route of the order answers canOpenPos: the person may open the register on this order, so the drawer offers its money.
  canOpenPos: true,
  table: { id: 'table-5', name: 'Table 5', area: 'Main Hall' },
  customer: null,
  items: [
    {
      id: 'item-1',
      itemId: 'menu-1',
      itemName: 'Shawarma Plate',
      quantity: 2,
      unitPrice: '3.500',
      modifiers: [],
      notes: 'No pickles',
      status: 'pending',
    },
  ],
}

const MENU_ITEMS = [
  {
    id: 'menu-1',
    name: 'Shawarma Plate',
    sellingPrice: '3.500',
    categoryId: null,
    availableFrom: '08:00',
    availableTo: null,
  },
]

const mockFetch = jest.fn()

beforeEach(() => {
  mockFetch.mockReset()
  mockFetch.mockImplementation(async (url: string) => {
    if (url.includes('/api/restaurant-orders/order-1')) {
      return { ok: true, json: async () => ORDER }
    }
    if (url.includes('/api/items')) {
      return { ok: true, json: async () => ({ data: MENU_ITEMS }) }
    }
    return { ok: true, json: async () => ({}) }
  })
  global.fetch = mockFetch as unknown as typeof fetch
})

function renderDrawer(locale: 'en' | 'ar') {
  return renderWithIntl(
    <CompanyContextProvider value={BASE_COMPANY}>
      <OrderDetailDrawer orderId="order-1" isOpen onClose={jest.fn()} />
    </CompanyContextProvider>,
    { locale },
  )
}

/**
 * The bill of the settle dialog: the part of the screen that holds its
 * title and its confirm button. It is the dialog itself and not the drawer
 * behind it, which is a dialog too.
 */
function billOfTheSettleDialog(): HTMLElement {
  const title = screen.getByText('Settle the bill')
  const confirm = screen.getByRole('button', { name: 'Confirm payment' })
  let node: HTMLElement | null = title
  while (node) {
    if (node.contains(confirm)) return node
    node = node.parentElement
  }
  throw new Error('The settle dialog is not on the screen')
}

describe('restaurant namespace — order detail drawer', () => {
  it('translates the order status, order type and actions in Arabic', async () => {
    renderDrawer('ar')

    // Known order status caption is translated.
    expect(await screen.findByText('مفتوح')).toBeInTheDocument()
    // Known order type caption is translated (pos.orderType.dineIn).
    expect(screen.getByText('محلي')).toBeInTheDocument()
    // Actions are translated.
    expect(screen.getByRole('button', { name: 'إلغاء الطلب' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إغلاق الطلب' })).toBeInTheDocument()
    expect(screen.getByText('أصناف الطلب')).toBeInTheDocument()
  })

  it('keeps the English order detail contract unchanged', async () => {
    renderDrawer('en')

    expect(await screen.findByText('Open')).toBeInTheDocument()
    expect(screen.getByText('Dine In')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel Order' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close Order' })).toBeInTheDocument()
    expect(screen.getByText('Order Items')).toBeInTheDocument()
  })

  it('keeps tenant table names, item names and notes untouched', async () => {
    renderDrawer('ar')

    expect(await screen.findByText(/Table 5/)).toBeInTheDocument()
    expect(screen.getAllByText('Shawarma Plate').length).toBeGreaterThan(0)
    expect(screen.getByText('No pickles')).toBeInTheDocument()
  })

  it('sends the raw order status payload when an action runs', async () => {
    const user = userEvent.setup({ delay: null })
    renderDrawer('ar')

    await user.click(await screen.findByRole('button', { name: 'إغلاق الطلب' }))

    await waitFor(() => {
      const call = mockFetch.mock.calls.find(
        ([url, init]) => String(url).includes('/api/restaurant-orders/order-1') && init?.method === 'PUT',
      )
      expect(call).toBeDefined()
      expect(JSON.parse(String((call as [string, RequestInit])[1].body)).status).toBe('closed')
    })
  })

  it('renders the same availability time value in English and Arabic', async () => {
    const { unmount } = renderDrawer('en')
    expect(await screen.findByText('From 8:00 AM')).toBeInTheDocument()
    unmount()

    renderDrawer('ar')
    expect(await screen.findByText('من 8:00 AM')).toBeInTheDocument()
  })

  it('sends raw completed status payload when completing a closed order in Arabic', async () => {
    const user = userEvent.setup({ delay: null })
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/api/restaurant-orders/order-1')) {
        return { ok: true, json: async () => ({ ...ORDER, status: 'closed' }) }
      }
      if (url.includes('/api/items')) {
        return { ok: true, json: async () => ({ data: MENU_ITEMS }) }
      }
      return { ok: true, json: async () => ({}) }
    })

    renderDrawer('ar')

    expect(await screen.findByText('مغلق')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'إتمام الطلب' }))

    // B9: the tenders are chosen before the bill is settled. The default is
    // the whole bill in cash.
    await user.click(await screen.findByRole('button', { name: 'تأكيد الدفع' }))

    await waitFor(() => {
      const call = mockFetch.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/restaurant-orders/order-1') && init?.method === 'PUT',
      )
      expect(call).toBeDefined()
      const body = JSON.parse(String((call as [string, RequestInit])[1].body))
      expect(body.status).toBe('completed')
      expect(body.payments).toEqual([{ method: 'cash', amount: '7.000' }])
    })
  })

  // B9/R2 (HIGH-1): a table that was completed and still owes money shows
  // its balance, and the drawer collects that balance (not the total of the
  // table).
  it('shows the balance of a completed table and collects it from the drawer', async () => {
    const user = userEvent.setup({ delay: null })
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/api/restaurant-orders/order-1')) {
        return { ok: true, json: async () => ({ ...ORDER, status: 'completed', outstanding: '4.250' }) }
      }
      if (url.includes('/api/items')) {
        return { ok: true, json: async () => ({ data: MENU_ITEMS }) }
      }
      return { ok: true, json: async () => ({}) }
    })

    renderDrawer('ar')

    expect(await screen.findByText('مكتمل')).toBeInTheDocument()
    // The balance of the invoice of the table is shown next to the total.
    expect(screen.getByText('الرصيد المتبقي')).toBeInTheDocument()
    expect(screen.getByText(/4\.250/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'تحصيل المتبقي' }))
    await user.click(await screen.findByRole('button', { name: 'تأكيد الدفع' }))

    await waitFor(() => {
      const call = mockFetch.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/restaurant-orders/order-1') && init?.method === 'PUT',
      )
      expect(call).toBeDefined()
      const body = JSON.parse(String((call as [string, RequestInit])[1].body))
      expect(body.status).toBe('completed')
      // The balance is what the drawer collects, not the total of the table.
      expect(body.payments).toEqual([{ method: 'cash', amount: '4.250' }])
    })
  })

  // B9 (R2 HIGH-1): a table that stays CLOSED after its invoice was issued
  // and paid in part still owes the rest of its money. The bill of the
  // drawer is the balance of that invoice, never the total of the table.
  it('settles the balance of a closed table that has an invoice, not its total', async () => {
    const user = userEvent.setup({ delay: null })
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/api/restaurant-orders/order-1')) {
        return {
          ok: true,
          json: async () => ({ ...ORDER, status: 'closed', outstanding: '4.250' }),
        }
      }
      if (url.includes('/api/items')) {
        return { ok: true, json: async () => ({ data: MENU_ITEMS }) }
      }
      return { ok: true, json: async () => ({}) }
    })

    renderDrawer('en')

    expect(await screen.findByText('Closed')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Complete Order' }))

    // The bill of the dialog is the balance of the invoice of the table, and
    // not the total of the table.
    const bill = billOfTheSettleDialog()
    expect(within(bill).getByText('4.250')).toBeInTheDocument()
    expect(within(bill).queryByText('7.000')).toBeNull()
    // The tender the cashier confirms is the balance, too.
    expect(screen.getByDisplayValue('4.250')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Confirm payment' }))

    await waitFor(() => {
      const call = mockFetch.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/restaurant-orders/order-1') && init?.method === 'PUT',
      )
      expect(call).toBeDefined()
      const body = JSON.parse(String((call as [string, RequestInit])[1].body))
      expect(body.status).toBe('completed')
      expect(body.payments).toEqual([{ method: 'cash', amount: '4.250' }])
    })
  })

  it('sends raw cancelled status and canonical Customer request reason from Arabic drawer', async () => {
    const user = userEvent.setup({ delay: null })
    renderDrawer('ar')

    await user.click(await screen.findByRole('button', { name: 'إلغاء الطلب' }))
    await user.click(await screen.findByRole('button', { name: 'طلب العميل' }))
    await user.click(screen.getByRole('button', { name: 'نعم، ألغِ المستند' }))

    await waitFor(() => {
      const call = mockFetch.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/restaurant-orders/order-1') && init?.method === 'PUT',
      )
      expect(call).toBeDefined()
      expect(JSON.parse(String((call as [string, RequestInit])[1].body))).toEqual({
        status: 'cancelled',
        cancellationReason: 'Customer request',
        expectedUpdatedAt: ORDER.updatedAt,
      })
    })
  })
})

describe('restaurant cancellation reasons (T011)', () => {
  const CANCELLED_ORDER = {
    ...ORDER,
    status: 'cancelled',
    cancellationReason: 'Wrong order',
  }

  beforeEach(() => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/api/restaurant-orders/order-1')) {
        return { ok: true, json: async () => CANCELLED_ORDER }
      }
      if (url.includes('/api/items')) {
        return { ok: true, json: async () => ({ data: MENU_ITEMS }) }
      }
      return { ok: true, json: async () => ({}) }
    })
  })

  it('shows the Arabic caption of a known cancellation reason in the drawer', async () => {
    renderDrawer('ar')

    expect(await screen.findByText('طلب خاطئ')).toBeInTheDocument()
    expect(screen.queryByText('Wrong order')).toBeNull()
  })

  it('shows the Arabic caption of a known cancellation reason in English too', async () => {
    renderDrawer('en')

    expect(await screen.findByText('Wrong order')).toBeInTheDocument()
  })

  it('keeps a custom cancellation reason in its own text', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/api/restaurant-orders/order-1')) {
        return {
          ok: true,
          json: async () => ({ ...ORDER, status: 'cancelled', cancellationReason: 'VIP came late' }),
        }
      }
      if (url.includes('/api/items')) {
        return { ok: true, json: async () => ({ data: MENU_ITEMS }) }
      }
      return { ok: true, json: async () => ({}) }
    })

    renderDrawer('ar')

    expect(await screen.findByText('VIP came late')).toBeInTheDocument()
  })
})

it.each(['ar', 'en'] as const)('shows accepted modifier and quantities on the %s order line', async locale => {
  mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({
    ...ORDER, items: [{ ...ORDER.items[0], sentQuantity: 1, unsentQuantity: 1,
      modifiers: [{ id: 'cheese', name: 'Extra Cheese', price: '0.250' }] }],
  }) })
  renderDrawer(locale)
  expect(await screen.findByText(/Extra Cheese/)).toBeInTheDocument()
  expect(screen.getByText(locale === 'en' ? /1 unsent/i : /غير مرسل/)).toBeInTheDocument()
})

test('delivery version conflict and actions have matching Arabic and English messages', async () => {
  const en = (await import('../../../../messages/en/restaurant.json')).default
  const ar = (await import('../../../../messages/ar/restaurant.json')).default
  for (const key of ['conflict','dispatch','transit','deliver','fail']) {
    const text = (catalog:object) => Reflect.get(Reflect.get(catalog,'deliveryActions') ?? {},key)
    expect(text(en)).toMatch(/[a-z]/i)
    expect(text(ar)).toMatch(/[ء-ي]/)
  }
})

it.each(['ar','en'] as const)('keeps an accessible full-size filter and sends the raw key in %s',async locale=>{
 const {RestaurantSelect}=await import('../RestaurantSelect')
 const user=userEvent.setup(),change=jest.fn()
 const label=locale==='ar'?'كل الحالات':'All statuses'
 const ready=locale==='ar'?'جاهز':'Ready'
 renderWithIntl(<RestaurantSelect label={label} value="" options={{ready}} onChange={change}/>,{locale})
 const trigger=screen.getByLabelText(label)
 expect(trigger).toHaveClass('min-h-[44px]')
 await user.click(trigger)
 await user.click(await screen.findByRole('option',{name:ready}))
 expect(change).toHaveBeenCalledWith('ready')
})

it('requires fresh review when an equal-total order changes during tender entry',async()=>{
 const user=userEvent.setup({delay:null})
 let version='2026-12-01T10:00:00.000Z'
 mockFetch.mockImplementation(async(url:string)=>({ok:true,json:async()=>url.includes('/api/items')?{data:MENU_ITEMS}:{...ORDER,status:'closed',updatedAt:version}}))
 renderDrawer('en')
 await user.click(await screen.findByRole('button',{name:'Complete Order'}))
 expect(screen.getByText('Settle the bill')).toBeVisible()
 await act(async()=>mockReload())
 expect(screen.getByText('Settle the bill')).toBeVisible()
 version='2026-12-01T10:00:01.000Z'
 await act(async()=>mockReload())
 await waitFor(()=>expect(screen.queryByText('Settle the bill')).not.toBeInTheDocument())
 expect(mockFetch.mock.calls.some(([,init])=>init?.method==='PUT')).toBe(false)
})

import {toast} from '@/components/ui/toast'

it.each([
  ['en', 'Decrease Shawarma Plate', 'Customer request', 'Confirm withdrawal', 'Kitchen item withdrawal confirmed'],
  ['ar', 'تقليل كمية Shawarma Plate', 'طلب العميل', 'تأكيد السحب', 'تم تأكيد سحب الصنف من المطبخ'],
] as const)('only confirms a withdrawal after the response in %s', async (locale, decrease, reason, confirm, message) => {
  const user = userEvent.setup()
  const order = { ...ORDER, items: [{ ...ORDER.items[0], sentQuantity: 2 }] }
  const saved = { ...order, items: [{ ...order.items[0], quantity: 1, sentQuantity: 1 }] }
  const success = jest.spyOn(toast, 'success').mockImplementation(() => undefined)
  const error = jest.spyOn(toast, 'error').mockImplementation(() => undefined)
  let finish!: (response: ReturnType<typeof jsonResponse>) => void
  const write = jest.fn(() => new Promise<ReturnType<typeof jsonResponse>>(resolve => { finish = resolve }))
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/api/restaurant-orders/order-1/items/item-1' && init?.method === 'PUT') return write()
    if (url === '/api/restaurant-orders/order-1') return jsonResponse(order)
    if (url.includes('/api/items')) return jsonResponse({ data: MENU_ITEMS })
    if (url.includes('/api/cancellation-reasons')) return jsonResponse([{ reason: 'Customer request' }])
    return jsonResponse({})
  })

  async function requestWithdrawal() {
    await user.click(await screen.findByRole('button', { name: decrease }))
    await user.click(await screen.findByRole('button', { name: reason }))
    await user.click(screen.getByRole('button', { name: confirm }))
  }

  try {
    renderDrawer(locale)
    await requestWithdrawal()
    expect(write).toHaveBeenCalledTimes(1)
    expect(success).not.toHaveBeenCalled()
    await act(async () => finish(jsonResponse({}, 409)))
    expect(error).toHaveBeenCalled()
    expect(success).not.toHaveBeenCalled()

    await requestWithdrawal()
    expect(write).toHaveBeenCalledTimes(2)
    expect(success).not.toHaveBeenCalled()
    await act(async () => finish(jsonResponse(saved)))
    expect(success).toHaveBeenCalledTimes(1)
    expect(success).toHaveBeenCalledWith(message)
  } finally {
    success.mockRestore()
    error.mockRestore()
  }
})

it.each(['pending', 'resolved'] as const)('keeps the tip draft and saves with the line edit version when the bill refresh is %s', async refresh => {
  const user = userEvent.setup()
  const savedLineVersion = '2026-12-05T10:01:00.000Z'
  const savedLineOrder = {
    ...ORDER,
    updatedAt: savedLineVersion,
    items: [{ ...ORDER.items[0], quantity: 3 }],
  }
  const savedTipOrder = { ...savedLineOrder, updatedAt: '2026-12-05T10:02:00.000Z', tipAmount: '1.250' }
  const saved = jest.spyOn(toast, 'success').mockImplementation(() => undefined)
  let currentOrder = ORDER
  const tipWrite = jest.fn((body: { expectedUpdatedAt: string }) =>
    body.expectedUpdatedAt === savedLineVersion
      ? jsonResponse(savedTipOrder)
      : jsonResponse({ code: 'CONFLICT', error: 'Order has changed' }, 409),
  )
  let refreshAfterEdit = false
  let resolveRefresh!: (response: ReturnType<typeof jsonResponse>) => void
  const pendingRefresh = new Promise<ReturnType<typeof jsonResponse>>(resolve => { resolveRefresh = resolve })
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/api/restaurant-orders/order-1/items/item-1' && init?.method === 'PUT') {
      refreshAfterEdit = true
      return jsonResponse(savedLineOrder)
    }
    if (url === '/api/restaurant-orders/order-1') {
      if (init?.method === 'PUT') {
        const response = tipWrite(JSON.parse(String(init.body)))
        if (response.ok) currentOrder = savedTipOrder
        return response
      }
      if (refreshAfterEdit) {
        refreshAfterEdit = false
        return pendingRefresh
      }
      return jsonResponse(currentOrder)
    }
    return jsonResponse({ data: MENU_ITEMS })
  })

  try {
    renderDrawer('en')
    await user.click(await screen.findByRole('button', { name: 'Increase Shawarma Plate' }))
    await waitFor(() => expect(mockFetch.mock.calls.filter(([url, init]) =>
      url === '/api/restaurant-orders/order-1' && !init?.method,
    )).toHaveLength(2))
    const tip = screen.getByRole('spinbutton')
    fireEvent.change(tip, { target: { value: '1.250' } })
    if (refresh === 'resolved') {
      await act(async () => resolveRefresh(jsonResponse(savedLineOrder)))
      expect(tip).toHaveValue(1.25)
    }
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(tipWrite).toHaveBeenCalledWith({ tipAmount: '1.250', expectedUpdatedAt: savedLineVersion })
    await waitFor(() => expect(saved).toHaveBeenCalledWith('Tip saved'))
  } finally {
    await act(async () => resolveRefresh(jsonResponse(savedLineOrder)))
    saved.mockRestore()
  }
})

it('closes with the version returned by the tip save before the bill refresh resolves', async () => {
  const user = userEvent.setup()
  const savedOrder = { ...ORDER, updatedAt: '2026-12-05T10:01:00.000Z', tipAmount: '2.000' }
  const closedOrder = { ...savedOrder, updatedAt: '2026-12-05T10:02:00.000Z', status: 'closed' }
  let resolveRefresh!: (response: ReturnType<typeof jsonResponse>) => void
  const pendingRefresh = new Promise<ReturnType<typeof jsonResponse>>(resolve => { resolveRefresh = resolve })

  renderDrawer('en')
  const tip = await screen.findByRole('spinbutton')
  fireEvent.change(tip, { target: { value: '2' } })
  mockFetch
    .mockResolvedValueOnce(jsonResponse(savedOrder))
    .mockReturnValueOnce(pendingRefresh)
    .mockResolvedValueOnce(jsonResponse(closedOrder))
    .mockResolvedValueOnce(jsonResponse(closedOrder))

  try {
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('button', { name: 'Save' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Close Order' }))

    const writes = mockFetch.mock.calls.filter(([url, init]) =>
      url === '/api/restaurant-orders/order-1' && init?.method === 'PUT')
    expect(writes.map(([, init]) => JSON.parse(String(init.body)))).toEqual([
      { tipAmount: '2', expectedUpdatedAt: ORDER.updatedAt },
      { status: 'closed', expectedUpdatedAt: savedOrder.updatedAt },
    ])
  } finally {
    await act(async () => resolveRefresh(jsonResponse(savedOrder)))
  }
})

function jsonResponse(body: object, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

it.each([
  ['en', 'Save', 'This order was changed by another user. Refresh and try again.'],
  ['ar', 'حفظ', 'تم تعديل هذا الطلب من مستخدم آخر. حدّث الصفحة وحاول مرة أخرى.'],
] as const)('localizes a tip save HTTP 409 by code in %s', async (locale, saveLabel, conflictMessage) => {
  const user = userEvent.setup()
  const report = jest.spyOn(toast, 'error').mockImplementation(() => undefined)
  try {
    renderDrawer(locale)
    const tip = await screen.findByRole('spinbutton')
    fireEvent.change(tip, { target: { value: '1.250' } })
    mockFetch.mockResolvedValueOnce(jsonResponse(
      { code: 'CONFLICT', error: 'Server detail about the stale version' },
      409,
    ))
    await user.click(screen.getByRole('button', { name: saveLabel }))

    await waitFor(() => expect(report).toHaveBeenCalledWith(conflictMessage))
    expect(report).not.toHaveBeenCalledWith('Server detail about the stale version')
  } finally {
    report.mockRestore()
  }
})

it.each(['ar','en'] as const)('translates server refusals without displaying raw text in %s',async locale=>{
  const report=jest.spyOn(toast,'error').mockImplementation(()=>undefined)
  try {
    const user=userEvent.setup({delay:null})
    renderDrawer(locale)
    const button=await screen.findByRole('button',{name:locale==='ar'?'إغلاق الطلب':'Close Order'})
    mockFetch.mockResolvedValueOnce({ok:false,status:400,json:async()=>({error:'Internal SQL detail'})})
    await user.click(button)
    await waitFor(()=>expect(report).toHaveBeenCalledWith(locale==='ar'?'تعذّر إغلاق الطلب':'Failed to close order'))
    expect(report).not.toHaveBeenCalledWith('Internal SQL detail')
  } finally {report.mockRestore()}
})


describe.each(['ar','en'] as const)('table requirement in %s',locale=>{
  it.each(['close','settle'])('explains how to resolve TABLE_REQUIRED on %s',async action=>{
    const report=jest.spyOn(toast,'error').mockImplementation(()=>undefined)
    const user=userEvent.setup()
    const ar=locale==='ar'
    try {
      mockFetch.mockImplementation(async (url:string,init?:RequestInit)=>{
        if(init?.method==='PUT')return {ok:false,status:400,json:async()=>({code:'TABLE_REQUIRED',error:'Table required'})}
        return {ok:true,json:async()=>url.includes('/api/items')?{data:MENU_ITEMS}:
          {...ORDER,status:action==='close'?'open':'closed',table:null,tableId:null,orderType:'dine_in'}}
      })
      renderDrawer(locale)
      if(action==='close')await user.click(await screen.findByRole('button',{name:ar?'إغلاق الطلب':'Close Order'}))
      else {
        await user.click(await screen.findByRole('button',{name:ar?'إتمام الطلب':'Complete Order'}))
        await user.click(await screen.findByRole('button',{name:ar?'تأكيد الدفع':'Confirm payment'}))
      }
      await waitFor(()=>expect(report).toHaveBeenCalledWith(ar?'عيّن طاولة للطلب من نقطة البيع أولًا.':'Assign a table to this order in POS first.'))
    } finally {report.mockRestore()}
  })
})
