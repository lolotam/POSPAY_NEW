import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import KitchenDisplayPage from '@/app/c/[slug]/restaurant/kitchen/page'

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

const FIXED_NOW = new Date('2026-12-05T10:05:00.000Z')

const KITCHEN_ORDER = {
  id: 'kitchen-order-1',
  status: 'pending',
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  restaurantOrderId: 'order-1',
  orderNo: 'ORD-1001',
  orderType: 'dine_in',
  tableName: 'Table 7',
  tableArea: 'Terrace',
  items: [
    {
      id: 'kitchen-item-1',
      status: 'pending',
      restaurantOrderItemId: 'item-1',
      itemName: 'Grilled Salmon',
      quantity: 1,
      modifiers: [],
      notes: 'Well done',
    },
    {
      id: 'kitchen-item-2',
      status: 'ready',
      restaurantOrderItemId: 'item-2',
      itemName: 'Mint Lemonade',
      quantity: 1,
      modifiers: [],
      notes: null,
    },
  ],
  totalItems: 2,
  pendingItems: 1,
  preparingItems: 0,
  readyItems: 1,
  servedItems: 0,
}

const mockFetch = jest.fn()

beforeEach(() => {
  jest.useFakeTimers()
  jest.setSystemTime(FIXED_NOW)
  mockFetch.mockReset()
  mockFetch.mockImplementation(async (url: string) => {
    if (url.includes('/api/kitchen-orders')) {
      return { ok: true, json: async () => [KITCHEN_ORDER] }
    }
    return { ok: true, json: async () => ({}) }
  })
  global.fetch = mockFetch as unknown as typeof fetch
})

afterEach(() => {
  jest.useRealTimers()
})

function renderKitchen(locale: 'en' | 'ar') {
  return renderWithIntl(<KitchenDisplayPage />, { locale })
}

describe('restaurant namespace — kitchen display', () => {
  it('translates the kitchen status captions and actions in Arabic', async () => {
    renderKitchen('ar')

    expect(await screen.findByText('Kitchen Display'.replace('Kitchen Display', 'شاشة المطبخ'))).toBeInTheDocument()
    expect(screen.getAllByText('قيد الانتظار').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'الكل جاهز' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تقديم الأصناف' })).toBeInTheDocument()
    // Known order type caption is translated (pos.orderType.dineIn).
    expect(screen.getByText('محلي')).toBeInTheDocument()
  })

  it('keeps the English kitchen contract unchanged', async () => {
    renderKitchen('en')

    expect(await screen.findByText('Kitchen Display')).toBeInTheDocument()
    expect(screen.getAllByText('Pending').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'All Ready' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark Served' })).toBeInTheDocument()
    expect(screen.getByText('Dine In')).toBeInTheDocument()
  })

  it('keeps tenant table names, item names and notes untouched', async () => {
    renderKitchen('ar')

    expect(await screen.findByText('Table 7')).toBeInTheDocument()
    expect((await screen.findAllByText(/Grilled Salmon/)).length).toBeGreaterThan(0)
    expect(screen.getByText('Well done')).toBeInTheDocument()
    expect(screen.getByText('(Terrace)')).toBeInTheDocument()
  })

  it('sends the raw kitchen item status payload', async () => {
    const user = userEvent.setup({ delay: null })
    renderKitchen('ar')

    await user.click((await screen.findAllByText(/Grilled Salmon/))[0])

    await waitFor(() => {
      const call = mockFetch.mock.calls.find(
        ([url, init]) => String(url).includes('/api/kitchen-orders/kitchen-order-1/items/kitchen-item-1') && init?.method === 'PUT',
      )
      expect(call).toBeDefined()
      expect(JSON.parse(String((call as [string, RequestInit])[1].body)).status).toBe('preparing')
    })
  })

  it('shows the same elapsed time value in English and Arabic', async () => {
    const { unmount } = renderKitchen('en')
    expect(await screen.findByText('5m ago')).toBeInTheDocument()
    unmount()

    renderKitchen('ar')
    expect(await screen.findByText('منذ 5 دقائق')).toBeInTheDocument()
  })

  it('sends raw ready and served status payloads for All Ready and Mark Served in Arabic', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    renderKitchen('ar')

    await user.click(await screen.findByRole('button', { name: 'الكل جاهز' }))
    await waitFor(() => {
      const readyCall = mockFetch.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/kitchen-orders/kitchen-order-1/items/kitchen-item-1') &&
          init?.method === 'PUT',
      )
      expect(readyCall).toBeDefined()
      expect(JSON.parse(String((readyCall as [string, RequestInit])[1].body)).status).toBe('ready')
    })

    const serveButton = screen.getByRole('button', { name: 'تقديم الأصناف' })
    await waitFor(() => expect(serveButton).toBeEnabled())
    await user.click(serveButton)
    await waitFor(() => {
      const servedCall = mockFetch.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/kitchen-orders/kitchen-order-1/items/kitchen-item-2') &&
          init?.method === 'PUT',
      )
      expect(servedCall).toBeDefined()
      expect(JSON.parse(String((servedCall as [string, RequestInit])[1].body)).status).toBe('served')
    })
  })

  it.each([
    [0, 'الآن'],
    [1, 'منذ دقيقة'],
    [2, 'منذ دقيقتين'],
    [3, 'منذ 3 دقائق'],
    [11, 'منذ 11 دقيقة'],
    [100, 'منذ ساعة و40 دقيقة'],
  ])('renders Arabic elapsed time plural for %i minutes in restaurant namespace', async (minutes, expected) => {
    const createdAt = new Date(FIXED_NOW.getTime() - minutes * 60 * 1000).toISOString()
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/api/kitchen-orders')) {
        return { ok: true, json: async () => [{ ...KITCHEN_ORDER, createdAt }] }
      }
      return { ok: true, json: async () => ({}) }
    })

    renderKitchen('ar')
    expect(await screen.findByText(expected)).toBeInTheDocument()
  })
})
