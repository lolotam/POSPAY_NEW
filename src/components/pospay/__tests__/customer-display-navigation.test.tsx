import { act, cleanup } from '@testing-library/react'
import { useEffect } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { ModuleSidebar } from '@/components/layout/ModuleSidebar'
import { TenantShell } from '@/components/pospay/TenantShell'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import type { RealtimeRefreshContext } from '@/hooks/useRealtimeData'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'
import {
  REALTIME_REFRESH_WINDOW_MS,
  __resetRealtimeRefreshForTests,
} from '@/lib/client/realtime-refresh'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'

const mockUsePathname = jest.fn<string, []>()
const mockUseSession = jest.fn()
const mockDataChangeHandlers = new Set<(event: unknown) => void>()

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    refresh: jest.fn(),
  }),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => mockUseSession(),
  signOut: jest.fn(() => Promise.resolve()),
}))

jest.mock('@/hooks/useWebSocket', () => ({
  useWebSocket: () => ({ status: 'connected', isConnected: true }),
  useDataChange: jest.fn(),
  wsClient: {
    onDataChange: (_type: string, handler: (event: unknown) => void) => {
      mockDataChangeHandlers.add(handler)
      return () => {
        mockDataChangeHandlers.delete(handler)
      }
    },
  },
}))

jest.mock('@/components/providers/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'light', setTheme: jest.fn(), resolvedTheme: 'light' }),
}))

jest.mock('@/components/layout/Sidebar', () => ({
  useSidebar: () => ({ mobileOpen: false, setMobileOpen: jest.fn() }),
}))
jest.mock('@/components/layout/AlertBell', () => ({
  AlertBell: () => null,
}))
jest.mock('@/components/layout/CompanySwitcher', () => ({
  CompanySwitcher: () => null,
}))
jest.mock('@/components/layout/BranchSwitcher', () => ({
  BranchSwitcher: () => null,
}))
jest.mock('@/components/layout/GlobalSearch', () => ({
  GlobalSearch: () => null,
}))
jest.mock('@/components/layout/SystemAnnouncement', () => ({
  SystemAnnouncement: () => null,
}))
jest.mock('@/components/layout/TrialBanner', () => ({
  TrialBanner: () => null,
}))
jest.mock('@/components/layout/StorageBanner', () => ({
  StorageBanner: () => null,
}))
jest.mock('@/components/modals/BugReportModal', () => ({
  BugReportModal: () => null,
}))
jest.mock('@/components/ui/connection-status', () => ({
  ConnectionDot: () => null,
}))
jest.mock('@/components/ui/theme-toggle', () => ({
  ThemeToggle: () => null,
}))

const COMPANY_SLUG = 'acme'
const RESTAURANT_ORDERS_HREF = `/c/${COMPANY_SLUG}/restaurant/orders`
const KITCHEN_HREF = `/c/${COMPANY_SLUG}/restaurant/kitchen`
const CUSTOMER_DISPLAY_HREF = `/c/${COMPANY_SLUG}/restaurant/customer-display`
const RECIPES_HREF = `/c/${COMPANY_SLUG}/restaurant/recipes`
const TABLES_HREF = `/c/${COMPANY_SLUG}/restaurant/tables`
const EFFECTIVE_PERMISSIONS_URL = '/api/role-permissions/effective'

const COMPANY: CompanyContext = {
  userId: 'manager-1',
  tenantId: 'tenant-1',
  tenantSlug: COMPANY_SLUG,
  tenantName: 'Acme Restaurant',
  businessType: 'restaurant',
  role: 'manager',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const GRANT_PAYLOAD = {
  permissions: {
    manageRestaurantOrders: true,
    manageItems: true,
    manageTables: true,
  },
  allowedOrderTypes: ['takeaway'],
  canDispatchDelivery: false,
  canRecordRestaurantPickup: false,
}

const DENY_PAYLOAD = {
  permissions: {
    manageRestaurantOrders: false,
    manageItems: true,
    manageTables: true,
  },
  allowedOrderTypes: [],
  canDispatchDelivery: false,
  canRecordRestaurantPickup: false,
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

function normalizeHref(raw: string | null): string | null {
  if (!raw) return null
  const url = new URL(raw, 'http://localhost')
  if (url.origin !== 'http://localhost') return null
  const pathname = url.pathname.replace(/\/+$/, '') || '/'
  return `${pathname}${url.search}`
}

function hasNormalizedHref(container: HTMLElement, target: string): boolean {
  const normalizedTarget = normalizeHref(target)
  return Array.from(container.querySelectorAll('a[href]')).some(
    (anchor) => normalizeHref(anchor.getAttribute('href')) === normalizedTarget,
  )
}

function expectUnrelatedRestaurantItems(container: HTMLElement): void {
  expect(hasNormalizedHref(container, RESTAURANT_ORDERS_HREF)).toBe(true)
  expect(hasNormalizedHref(container, KITCHEN_HREF)).toBe(true)
  expect(hasNormalizedHref(container, RECIPES_HREF)).toBe(true)
  expect(hasNormalizedHref(container, TABLES_HREF)).toBe(true)
}

async function settle(): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    await act(async () => {
      for (let i = 0; i < 8; i += 1) {
        await Promise.resolve()
      }
    })
  }
}

function emitSettingsChanged(): void {
  for (const handler of mockDataChangeHandlers) {
    handler({
      type: 'settings',
      action: 'updated',
      id: 'company-1',
      tenantId: 'tenant-1',
      data: {},
    })
  }
}

type RefreshFn = (context?: RealtimeRefreshContext) => Promise<void>

function RefreshProbe({ onReady }: { onReady: (refresh: RefreshFn) => void }) {
  const { refresh } = useEffectivePermissions()
  useEffect(() => {
    onReady(refresh)
  }, [onReady, refresh])
  return null
}

function renderConsumer(
  consumer: 'ModuleSidebar' | 'TenantShell',
  onRefreshReady?: (refresh: RefreshFn) => void,
) {
  return renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      {consumer === 'ModuleSidebar' ? (
        <ModuleSidebar companySlug={COMPANY_SLUG} />
      ) : (
        <TenantShell
          tenantName={COMPANY.tenantName}
          userEmail="manager@acme.test"
          companySlug={COMPANY_SLUG}
        >
          <div>Orders page</div>
        </TenantShell>
      )}
      {onRefreshReady ? <RefreshProbe onReady={onRefreshReady} /> : null}
    </CompanyContextProvider>,
  )
}

function restoreProperty(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor)
  } else {
    Reflect.deleteProperty(target, key)
  }
}

describe('customer display staff sidebar navigation (021 AC-081 / FR-072)', () => {
  const originalFetch = global.fetch
  let originalGetAnimations: PropertyDescriptor | undefined
  let originalCss: PropertyDescriptor | undefined
  let originalResizeObserver: PropertyDescriptor | undefined
  let originalGetEntriesByType: PropertyDescriptor | undefined
  const originalMatchMedia = window.matchMedia
  let fetchMock: jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>
  let effectiveHandler: () => Promise<Response>

  function countFetch(url: string): number {
    return fetchMock.mock.calls.filter(([input]) => String(input) === url).length
  }

  beforeAll(() => {
    originalGetAnimations = Object.getOwnPropertyDescriptor(
      Element.prototype,
      'getAnimations',
    )
    originalCss = Object.getOwnPropertyDescriptor(global, 'CSS')
    originalResizeObserver = Object.getOwnPropertyDescriptor(
      global,
      'ResizeObserver',
    )
    originalGetEntriesByType = Object.getOwnPropertyDescriptor(
      performance,
      'getEntriesByType',
    )

    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      writable: true,
      value: () => [],
    })
    Object.defineProperty(global, 'CSS', {
      configurable: true,
      writable: true,
      value: { ...(global.CSS || {}), supports: () => false } as typeof CSS,
    })
    if (typeof global.ResizeObserver === 'undefined') {
      Object.defineProperty(global, 'ResizeObserver', {
        configurable: true,
        writable: true,
        value: class ResizeObserver {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      })
    }
    if (typeof performance.getEntriesByType !== 'function') {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: () => [],
      })
    }
    window.matchMedia = jest.fn(
      (query: string): MediaQueryList => ({
        matches:
          query.includes('768px') ||
          query.includes('1280px') ||
          query.includes('pointer: fine'),
        media: query,
        onchange: null,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        dispatchEvent: () => true,
      }),
    )
  })

  afterAll(() => {
    restoreProperty(Element.prototype, 'getAnimations', originalGetAnimations)
    restoreProperty(global, 'CSS', originalCss)
    restoreProperty(global, 'ResizeObserver', originalResizeObserver)
    restoreProperty(performance, 'getEntriesByType', originalGetEntriesByType)
    window.matchMedia = originalMatchMedia
  })

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    window.localStorage.clear()
    __resetMyScopeCacheForTests()
    __resetRealtimeRefreshForTests()
    __resetSharedReadsForTests()
    mockDataChangeHandlers.clear()
    mockUsePathname.mockReturnValue(RESTAURANT_ORDERS_HREF)
    mockUseSession.mockReturnValue({
      data: {
        user: {
          id: COMPANY.userId,
          tenantId: COMPANY.tenantId,
          tenantSlug: COMPANY_SLUG,
          name: 'Cafe Manager',
          role: 'manager',
          businessType: 'restaurant',
          customRoleId: null,
        },
      },
      status: 'authenticated',
    })
    effectiveHandler = async () => jsonResponse(GRANT_PAYLOAD)
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/my/scope') {
        return jsonResponse({ mode: 'company' })
      }
      if (url === '/api/module-access') {
        return jsonResponse([])
      }
      if (url === EFFECTIVE_PERMISSIONS_URL) {
        return effectiveHandler()
      }
      return jsonResponse({ error: url }, 404)
    })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    cleanup()
    __resetMyScopeCacheForTests()
    __resetRealtimeRefreshForTests()
    __resetSharedReadsForTests()
    mockDataChangeHandlers.clear()
    jest.clearAllTimers()
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  describe.each(['ModuleSidebar', 'TenantShell'] as const)('%s', (consumer) => {
    it('shows the customer display link and unrelated restaurant items for a fresh effective grant', async () => {
      const { container } = renderConsumer(consumer)
      await settle()

      expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
      expect(hasNormalizedHref(container, CUSTOMER_DISPLAY_HREF)).toBe(true)
      expectUnrelatedRestaurantItems(container)
    })

    it('hides the customer display link while effective permissions are loading without hiding unrelated items', async () => {
      effectiveHandler = () => new Promise<Response>(() => {})

      const { container } = renderConsumer(consumer)
      await settle()

      expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
      expect(hasNormalizedHref(container, CUSTOMER_DISPLAY_HREF)).toBe(false)
      expectUnrelatedRestaurantItems(container)
    })

    it.each([
      ['missing permission map', async () => jsonResponse({})],
      [
        'unavailable 503 response',
        async () =>
          jsonResponse({ error: 'Permissions are temporarily unavailable' }, 503),
      ],
    ] as const)(
      'hides the customer display link on %s without hiding unrelated items',
      async (_caseLabel, handler) => {
        effectiveHandler = handler

        const { container } = renderConsumer(consumer)
        await settle()

        expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
        expect(hasNormalizedHref(container, CUSTOMER_DISPLAY_HREF)).toBe(false)
        expectUnrelatedRestaurantItems(container)
      },
    )

    it('hides the customer display link when a previously granted map becomes stale after a failed refresh', async () => {
      const { container } = renderConsumer(consumer)
      await settle()

      expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
      expect(hasNormalizedHref(container, CUSTOMER_DISPLAY_HREF)).toBe(true)
      expectUnrelatedRestaurantItems(container)

      effectiveHandler = async () =>
        jsonResponse({ error: 'Permissions are temporarily unavailable' }, 503)
      await act(async () => {
        jest.advanceTimersByTime(10)
        emitSettingsChanged()
        jest.advanceTimersByTime(REALTIME_REFRESH_WINDOW_MS)
      })
      await settle()

      expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(2)
      expect(hasNormalizedHref(container, CUSTOMER_DISPLAY_HREF)).toBe(false)
      expectUnrelatedRestaurantItems(container)
    })

    it('hides the customer display link on a fresh effective deny while keeping unrelated permitted items', async () => {
      effectiveHandler = async () => jsonResponse(DENY_PAYLOAD)

      const { container } = renderConsumer(consumer)
      await settle()

      expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
      expect(hasNormalizedHref(container, CUSTOMER_DISPLAY_HREF)).toBe(false)
      expect(hasNormalizedHref(container, RECIPES_HREF)).toBe(true)
      expect(hasNormalizedHref(container, TABLES_HREF)).toBe(true)
    })

    it('hides the customer display link after a failed manual refresh (500) and restores it after recovery without hiding unrelated items', async () => {
      const refreshRef: { current: RefreshFn | null } = { current: null }
      const { container } = renderConsumer(consumer, (refresh) => {
        refreshRef.current = refresh
      })
      await settle()

      expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
      expect(hasNormalizedHref(container, CUSTOMER_DISPLAY_HREF)).toBe(true)
      expectUnrelatedRestaurantItems(container)

      effectiveHandler = async () => jsonResponse({ error: 'Internal Server Error' }, 500)
      jest.advanceTimersByTime(10)
      const refreshAfterFailure = refreshRef.current
      if (!refreshAfterFailure) throw new Error('refresh is not mounted')
      await act(async () => {
        await refreshAfterFailure({ source: 'manual', fresh: true })
      })
      await settle()

      expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(2)
      expect(hasNormalizedHref(container, CUSTOMER_DISPLAY_HREF)).toBe(false)
      expectUnrelatedRestaurantItems(container)

      effectiveHandler = async () => jsonResponse(GRANT_PAYLOAD)
      jest.advanceTimersByTime(10)
      await act(async () => {
        await refreshAfterFailure({ source: 'manual', fresh: true })
      })
      await settle()

      expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(3)
      expect(hasNormalizedHref(container, CUSTOMER_DISPLAY_HREF)).toBe(true)
      expectUnrelatedRestaurantItems(container)
    })
  })
})
