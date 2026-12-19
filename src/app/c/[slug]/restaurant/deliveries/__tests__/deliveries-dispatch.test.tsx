import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import { ROLE_PERMISSIONS } from '@/lib/auth/roles'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/test-shop/restaurant/deliveries',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

const mockSession = { role: 'chef', orderStatus: 'open' }

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        role: mockSession.role,
        tenantId: 'tenant-1',
        tenantSlug: 'test-shop',
        customRoleId: null,
        businessType: 'restaurant',
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('@/hooks/usePaginatedData', () => ({
  usePaginatedData: () => ({
    data: [{
      id: 'd1',
      orderNo: 'D-1',
      deliveryAddress: 'Block 2',
      deliveryPhone: null,
      deliveryNotes: null,
      driverName: null,
      driverPhone: null,
      estimatedDeliveryTime: null,
      actualDeliveryTime: null,
      updatedAt: '2026-04-11T10:30:00Z',
      deliveryStatus: 'pending',
      deliveryFee: '0.000',
      total: '5.000',
      status: mockSession.orderStatus,
      customer: null,
      createdAt: '2026-04-11T10:30:00Z',
    }],
    pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    loading: false,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    refresh: jest.fn(),
    setAdditionalParams: jest.fn(),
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

import DeliveriesPage from '../page'

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'restaurant',
  role: 'chef',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** The server answer of /api/role-permissions/effective for each scenario. */
function effectiveFor(role: string) {
  const permissions: Record<string, boolean> = {}
  for (const [permission, roles] of Object.entries(ROLE_PERMISSIONS)) {
    permissions[permission] = role === 'owner' || (roles as readonly string[]).includes(role)
  }
  let allowedOrderTypes: string[]
  let canDispatchDelivery: boolean
  if (role === 'chef') {
    // The company granted the station management and took the order taking.
    permissions.manageRestaurantOrders = true
    permissions.takeRestaurantOrders = false
    allowedOrderTypes = []
    canDispatchDelivery = true
  } else if (role === 'waiter') {
    allowedOrderTypes = ['dine_in', 'drive_through']
    canDispatchDelivery = false
  } else if (role === 'sales_manager') {
    permissions.manageRestaurantOrders = true
    permissions.takeRestaurantOrders = true
    allowedOrderTypes = []
    canDispatchDelivery = false
  } else {
    allowedOrderTypes = ['dine_in', 'takeaway', 'delivery', 'drive_through']
    canDispatchDelivery = ['owner', 'manager', 'cashier', 'chef'].includes(role)
  }
  return { permissions, allowedOrderTypes, canDispatchDelivery }
}

describe('the dispatch buttons of the deliveries screen', () => {
  const originalFetch = global.fetch
  let jsonRead = false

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
  })

  beforeEach(() => {
    mockSession.orderStatus = 'open'
    jsonRead = false
    __resetSharedReadsForTests()
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/role-permissions/effective') {
        const body = effectiveFor(mockSession.role)
        return {
          ok: true,
          status: 200,
          json: async () => {
            jsonRead = true
            return body
          },
        } as Response
      }
      return { ok: true, status: 200, json: async () => [] } as Response
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  function renderPage(role: string) {
    mockSession.role = role
    return renderWithIntl(
      <CompanyContextProvider value={{ ...COMPANY, role }}>
        <DeliveriesPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )
  }

  it('shows the dispatch of a delivery to the chef without takeRestaurantOrders', async () => {
    renderPage('chef')

    expect(await screen.findByText('Block 2')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Dispatch' })).toBeInTheDocument()
  })

  it('T05 removes Dispatch when a pending order is cancelled', async () => {
    const { rerender } = renderPage('chef')
    expect(await screen.findByRole('button', { name: 'Dispatch' })).toBeEnabled()
    mockSession.orderStatus = 'cancelled'
    rerender(<CompanyContextProvider value={COMPANY}><DeliveriesPage /></CompanyContextProvider>)
    expect(screen.getByText('Block 2')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dispatch' })).toBeNull()
  })

  it('GR-006 keeps dispatch closed when the order becomes eligible again', async () => {
    const { rerender } = renderPage('chef')
    fireEvent.click(await screen.findByRole('button', { name: 'Dispatch' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    mockSession.orderStatus = 'cancelled'
    rerender(<CompanyContextProvider value={COMPANY}><DeliveriesPage /></CompanyContextProvider>)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    mockSession.orderStatus = 'open'
    rerender(<CompanyContextProvider value={COMPANY}><DeliveriesPage /></CompanyContextProvider>)
    expect(await screen.findByRole('button', { name: 'Dispatch' })).toBeEnabled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each(['waiter', 'sales_manager'] as const)('hides the dispatch of a delivery from a %s', async (role) => {
    renderPage(role)

    expect(await screen.findByText('Block 2')).toBeInTheDocument()
    await waitFor(() => expect(jsonRead).toBe(true))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(screen.queryByRole('button', { name: 'Dispatch' })).toBeNull()
  })
})
