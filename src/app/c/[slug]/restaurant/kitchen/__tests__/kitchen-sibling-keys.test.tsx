import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import KitchenDisplayPage from '@/app/c/[slug]/restaurant/kitchen/page'

// jsdom lacks Web Animations API, CSS.supports and ResizeObserver.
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
  // The chef drives the station of the kitchen: the actions of the station
  // are shown to the roles that hold manageRestaurantOrders.
  useSession: () => ({
    data: { user: { id: 'user-1', role: 'chef', tenantId: 'tenant-1' } },
    status: 'authenticated',
  }),
  signOut: jest.fn(),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

jest.mock('@/lib/print/browser-document', () => ({ printPrepared: jest.fn(async () => true) }))

const SCOPE = 'a'.repeat(64)
const NEXT_SCOPE = 'b'.repeat(64)
let currentScope = SCOPE

const KITCHEN_ORDER = {
  branchId: 'main',
  id: 'kitchen-order-1',
  status: 'pending',
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  restaurantOrderId: 'order-1',
  orderNo: 'ORD-1001',
  batchNo: 2,
  serverName: 'Noor',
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
      notes: null,
    },
  ],
  totalItems: 1,
  pendingItems: 1,
  preparingItems: 0,
  readyItems: 0,
  servedItems: 0,
}

function headers(values: Record<string, string>) {
  const map = Object.fromEntries(Object.entries(values).map(([key, value]) => [key.toLowerCase(), value]))
  return { get: (key: string) => map[key.toLowerCase()] ?? null }
}

beforeEach(() => {
  currentScope = SCOPE
  global.fetch = (async (url: string) => {
    const target = String(url)
    if (target.includes('view=outputs')) {
      return {
        ok: true,
        headers: headers({}),
        json: async () => ({ branches: [{ id: 'main', name: 'Main', outputMode: { kitchen: 'kds', receipt: 'browser' } }] }),
      }
    }
    if (target.includes('activeOnly=true')) {
      return {
        ok: true,
        headers: headers({
          'X-Kitchen-Scope': currentScope,
          'X-Kitchen-Offline-Delivery': '1',
        }),
        json: async () => [KITCHEN_ORDER],
      }
    }
    if (target.includes('offlineDeliveryRequired=true')) {
      return { ok: true, headers: headers({ 'X-Kitchen-Scope': currentScope }), json: async () => [] }
    }
    if (target.includes('retractions')) {
      return { ok: true, headers: headers({}), json: async () => [] }
    }
    if (target.includes('/api/role-permissions/effective')) {
      // The grants of the real cook: the chef drives the station of the
      // kitchen and takes the orders of the restaurant.
      return {
        ok: true,
        headers: headers({}),
        json: async () => ({
          permissions: { manageRestaurantOrders: true, takeRestaurantOrders: true },
          allowedOrderTypes: ['dine_in', 'takeaway', 'delivery', 'drive_through'],
        }),
      }
    }
    return { ok: true, headers: headers({}), json: async () => ({}) }
  }) as unknown as typeof fetch
})

afterEach(() => {
  jest.restoreAllMocks()
})

test('mounts the retractions drawer and the offline delivery panel without a duplicate sibling key', async () => {
  const original = console.error
  const errors: unknown[][] = []
  const spy = jest.spyOn(console, 'error').mockImplementation((...args: Parameters<typeof console.error>) => {
    if (/same key|unique .?key/i.test(args.map(String).join(' '))) errors.push(args)
    else original.apply(console, args)
  })

  try {
    renderWithIntl(<KitchenDisplayPage />, { locale: 'en' })

    // Both components are siblings of the same parent, so both must mount.
    await screen.findByRole('region', { name: 'Withdraw kitchen items' })
    await screen.findByTestId('offline-delivery')
    expect(errors).toEqual([])

    // Let the scope header land, so the nodes below are the settled keyed ones.
    await act(async () => {})
    const region = screen.getByRole('region', { name: 'Withdraw kitchen items' })
    const delivery = screen.getByTestId('offline-delivery')

    // A new scope must remount both keyed siblings, dropping their old state.
    currentScope = NEXT_SCOPE
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Withdraw kitchen items' })).not.toBe(region)
    })
    await waitFor(() => {
      expect(screen.getByTestId('offline-delivery')).not.toBe(delivery)
    })

    expect(errors).toEqual([])
  } finally {
    spy.mockRestore()
  }
})
