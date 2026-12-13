import { screen, waitFor, within } from '@testing-library/react'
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

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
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
