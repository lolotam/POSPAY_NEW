import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useCustomerDisplayAccess } from '@/hooks/useCustomerDisplayAccess'
import {
  PERMISSION_UNAVAILABLE_RETRY_MS,
  useEffectivePermissions,
} from '@/hooks/useEffectivePermissions'
import {
  useAllowedOrderTypes,
  useCanDispatchDelivery,
  usePermission,
  usePermissionsPending,
  useResolvedPermission,
} from '@/hooks/usePermission'
import {
  REALTIME_REFRESH_WINDOW_MS,
  __resetRealtimeRefreshForTests,
} from '@/lib/client/realtime-refresh'
import {
  SHARED_READ_TTL_MS,
  __resetSharedReadsForTests,
} from '@/lib/client/shared-read'
import {
  RESTAURANT_ORDER_TYPES,
  type RestaurantOrderType,
} from '@/lib/pos/restaurant-order-type-policy'

// The permission helpers import next/server, which the jsdom runtime has no
// Request for.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

const mockSession = jest.fn()

jest.mock('next-auth/react', () => ({
  useSession: () => mockSession(),
}))

const mockDataChangeHandlers = new Set<(event: unknown) => void>()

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

const EFFECTIVE_PERMISSIONS_URL = '/api/role-permissions/effective'

type EffectivePermissionsPayload = {
  permissions: Record<string, boolean>
  allowedOrderTypes: readonly RestaurantOrderType[]
  canDispatchDelivery: boolean
  canRecordRestaurantPickup?: boolean
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

async function flushMicrotasks(turns = 8): Promise<void> {
  await act(async () => {
    for (let i = 0; i < turns; i += 1) {
      await Promise.resolve()
    }
  })
}

function setSession(user: {
  id: string
  tenantId: string
  role: string
  customRoleId?: string | null
}): void {
  mockSession.mockReturnValue({
    data: {
      user: {
        id: user.id,
        tenantId: user.tenantId,
        role: user.role,
        customRoleId: user.customRoleId ?? null,
      },
    },
    status: 'authenticated',
  })
}

function settingsChanged(tenantId: string): void {
  for (const handler of mockDataChangeHandlers) {
    handler({
      type: 'settings',
      action: 'updated',
      id: 'company-1',
      tenantId,
      data: {},
    })
  }
}

function formatOrderTypes(value: unknown): string {
  if (value === null) return 'null'
  return Array.isArray(value) ? value.join(',') : String(value)
}

function AccessProbe({
  name,
  orderType,
}: {
  name: string
  orderType?: RestaurantOrderType
}) {
  const effective = useEffectivePermissions()
  const pending = usePermissionsPending()
  const resolvedManage = useResolvedPermission('manageRestaurantOrders')
  const resolvedTake = useResolvedPermission('takeRestaurantOrders')
  const defaultFallbackTake = usePermission('takeRestaurantOrders')
  const allowedOrderTypes = useAllowedOrderTypes()
  const canDispatchDeliveryGate = useCanDispatchDelivery()
  const displayAccess = useCustomerDisplayAccess(orderType)

  return (
    <div>
      <span
        data-testid={name}
        data-loading={String(effective.loading)}
        data-stale={String(effective.stale)}
        data-pending={String(pending)}
        data-has-permissions={String(effective.permissions !== null)}
        data-raw-manage={String(effective.permissions?.manageRestaurantOrders)}
        data-raw-take={String(effective.permissions?.takeRestaurantOrders)}
        data-resolved-manage={String(resolvedManage)}
        data-resolved-take={String(resolvedTake)}
        data-fallback-take={String(defaultFallbackTake)}
        data-raw-allowed-types={formatOrderTypes(effective.allowedOrderTypes)}
        data-allowed-types={formatOrderTypes(allowedOrderTypes)}
        data-raw-dispatch={String(effective.canDispatchDelivery)}
        data-dispatch-gate={String(canDispatchDeliveryGate)}
        data-raw-pickup={String(effective.canRecordRestaurantPickup)}
        data-display-pending={String(displayAccess.pending)}
        data-display-manage={String(displayAccess.canManage)}
        data-display-pickup={String(displayAccess.canRecordPickup)}
        data-display-allowed-types={formatOrderTypes(displayAccess.allowedOrderTypes)}
      />
      <button
        type="button"
        onClick={() => {
          void effective.refresh({ source: 'manual', fresh: true, since: Date.now() })
        }}
      >
        {`refresh-${name}`}
      </button>
    </div>
  )
}

function expectClosedDisplay(probe: HTMLElement, expectedPending: boolean): void {
  expect(probe).toHaveAttribute('data-display-pending', String(expectedPending))
  expect(probe).toHaveAttribute('data-display-manage', 'false')
  expect(probe).toHaveAttribute('data-display-pickup', 'false')
  expect(probe).toHaveAttribute('data-display-allowed-types', '')
}

function expectClosedPickup(probe: HTMLElement): void {
  expect(['null', 'false']).toContain(probe.getAttribute('data-raw-pickup'))
  expect(probe).toHaveAttribute('data-display-pickup', 'false')
}

describe('customer display effective access regression (021 T022)', () => {
  const originalFetch = global.fetch
  let fetchMock: jest.Mock

  function countFetch(url: string): number {
    return fetchMock.mock.calls.filter(([input]) => String(input) === url).length
  }

  beforeEach(() => {
    jest.useFakeTimers()
    __resetRealtimeRefreshForTests()
    __resetSharedReadsForTests()
    mockDataChangeHandlers.clear()
    setSession({
      id: 'cashier-1',
      tenantId: 'tenant-1',
      role: 'cashier',
      customRoleId: 'custom-cashier-1',
    })
    fetchMock = jest.fn(async (input: RequestInfo | URL) =>
      jsonResponse({ error: `unexpected URL: ${String(input)}` }, 404),
    )
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    cleanup()
    __resetRealtimeRefreshForTests()
    __resetSharedReadsForTests()
    mockDataChangeHandlers.clear()
    jest.clearAllTimers()
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  it('shares one effective read for identical identity and binds server canRecordRestaurantPickup', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) === EFFECTIVE_PERMISSIONS_URL) {
        return jsonResponse({
          permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
          allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
          canDispatchDelivery: true,
          canRecordRestaurantPickup: true,
        } satisfies EffectivePermissionsPayload)
      }
      return jsonResponse({ error: String(input) }, 404)
    })

    render(
      <>
        <AccessProbe name="primary" orderType="takeaway" />
        <AccessProbe name="secondary" orderType="takeaway" />
      </>,
    )
    await flushMicrotasks()

    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
    for (const name of ['primary', 'secondary']) {
      const probe = screen.getByTestId(name)
      expect(probe).toHaveAttribute('data-loading', 'false')
      expect(probe).toHaveAttribute('data-stale', 'false')
      expect(probe).toHaveAttribute('data-pending', 'false')
      expect(probe).toHaveAttribute('data-resolved-manage', 'true')
      expect(probe).toHaveAttribute('data-resolved-take', 'true')
      expect(probe).toHaveAttribute('data-allowed-types', RESTAURANT_ORDER_TYPES.join(','))
      expect(probe).toHaveAttribute('data-dispatch-gate', 'true')
      expect(probe).toHaveAttribute('data-raw-pickup', 'true')
      expect(probe).toHaveAttribute('data-display-pending', 'false')
      expect(probe).toHaveAttribute('data-display-manage', 'true')
      expect(probe).toHaveAttribute('data-display-pickup', 'true')
      expect(probe).toHaveAttribute('data-display-allowed-types', RESTAURANT_ORDER_TYPES.join(','))
    }
  })

  it('updates canRecordRestaurantPickup to false after the same cashier loses takeRestaurantOrders while management stays allowed', async () => {
    let payload: EffectivePermissionsPayload = {
      permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
      allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
      canDispatchDelivery: true,
      canRecordRestaurantPickup: true,
    }
    fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
      String(input) === EFFECTIVE_PERMISSIONS_URL
        ? jsonResponse(payload)
        : jsonResponse({ error: String(input) }, 404),
    )

    render(<AccessProbe name="access" orderType="takeaway" />)
    await flushMicrotasks()

    const probe = screen.getByTestId('access')
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
    expect(probe).toHaveAttribute('data-loading', 'false')
    expect(probe).toHaveAttribute('data-stale', 'false')
    expect(probe).toHaveAttribute('data-resolved-manage', 'true')
    expect(probe).toHaveAttribute('data-resolved-take', 'true')
    expect(probe).toHaveAttribute('data-allowed-types', RESTAURANT_ORDER_TYPES.join(','))
    expect(probe).toHaveAttribute('data-dispatch-gate', 'true')
    expect(probe).toHaveAttribute('data-raw-pickup', 'true')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'true')
    expect(probe).toHaveAttribute('data-display-pickup', 'true')
    expect(probe).toHaveAttribute('data-display-allowed-types', RESTAURANT_ORDER_TYPES.join(','))

    payload = {
      permissions: { takeRestaurantOrders: false, manageRestaurantOrders: true },
      allowedOrderTypes: [],
      canDispatchDelivery: true,
      canRecordRestaurantPickup: false,
    }
    await act(async () => {
      jest.advanceTimersByTime(10)
      settingsChanged('tenant-1')
      jest.advanceTimersByTime(REALTIME_REFRESH_WINDOW_MS)
    })
    await flushMicrotasks()

    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(2)
    expect(probe).toHaveAttribute('data-loading', 'false')
    expect(probe).toHaveAttribute('data-stale', 'false')
    expect(probe).toHaveAttribute('data-resolved-take', 'false')
    expect(probe).toHaveAttribute('data-fallback-take', 'false')
    expect(probe).toHaveAttribute('data-resolved-manage', 'true')
    expect(probe).toHaveAttribute('data-allowed-types', '')
    expect(probe).toHaveAttribute('data-dispatch-gate', 'true')
    expect(probe).toHaveAttribute('data-raw-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'true')
    expect(probe).toHaveAttribute('data-display-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-allowed-types', '')
  })

  it('keeps canRecordRestaurantPickup false for a waiter who can manage and take restaurant orders', async () => {
    setSession({ id: 'waiter-1', tenantId: 'tenant-1', role: 'waiter', customRoleId: null })
    fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
      String(input) === EFFECTIVE_PERMISSIONS_URL
        ? jsonResponse({
            permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
            allowedOrderTypes: ['dine_in', 'drive_through'],
            canDispatchDelivery: false,
            canRecordRestaurantPickup: false,
          } satisfies EffectivePermissionsPayload)
        : jsonResponse({ error: String(input) }, 404),
    )

    render(<AccessProbe name="access" orderType="dine_in" />)
    await flushMicrotasks()

    const probe = screen.getByTestId('access')
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
    expect(probe).toHaveAttribute('data-resolved-manage', 'true')
    expect(probe).toHaveAttribute('data-resolved-take', 'true')
    expect(probe).toHaveAttribute('data-allowed-types', 'dine_in,drive_through')
    expect(probe).toHaveAttribute('data-dispatch-gate', 'false')
    expect(probe).toHaveAttribute('data-raw-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'true')
    expect(probe).toHaveAttribute('data-display-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-allowed-types', 'dine_in,drive_through')
  })

  it('ignores a late pickup grant from a previous user after switching users', async () => {
    const slowOldUser = deferred<EffectivePermissionsPayload>()
    setSession({ id: 'cashier-1', tenantId: 'tenant-1', role: 'cashier', customRoleId: null })
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) !== EFFECTIVE_PERMISSIONS_URL) {
        return jsonResponse({ error: String(input) }, 404)
      }
      if (mockSession().data.user.id === 'cashier-1') {
        return jsonResponse(await slowOldUser.promise)
      }
      return jsonResponse({
        permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
        allowedOrderTypes: ['dine_in', 'drive_through'],
        canDispatchDelivery: false,
        canRecordRestaurantPickup: false,
      } satisfies EffectivePermissionsPayload)
    })

    const { rerender } = render(<AccessProbe name="access" orderType="dine_in" />)
    await flushMicrotasks(2)
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)

    setSession({ id: 'waiter-1', tenantId: 'tenant-1', role: 'waiter', customRoleId: null })
    rerender(<AccessProbe name="access" orderType="dine_in" />)
    await flushMicrotasks()

    const probe = screen.getByTestId('access')
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(2)
    expect(probe).toHaveAttribute('data-resolved-manage', 'true')
    expect(probe).toHaveAttribute('data-resolved-take', 'true')
    expect(probe).toHaveAttribute('data-allowed-types', 'dine_in,drive_through')
    expect(probe).toHaveAttribute('data-dispatch-gate', 'false')
    expect(probe).toHaveAttribute('data-raw-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'true')
    expect(probe).toHaveAttribute('data-display-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-allowed-types', 'dine_in,drive_through')

    await act(async () => {
      slowOldUser.resolve({
        permissions: { takeRestaurantOrders: true, manageRestaurantOrders: false },
        allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
        canDispatchDelivery: true,
        canRecordRestaurantPickup: true,
      })
    })
    await flushMicrotasks()

    expect(probe).toHaveAttribute('data-resolved-manage', 'true')
    expect(probe).toHaveAttribute('data-allowed-types', 'dine_in,drive_through')
    expect(probe).toHaveAttribute('data-dispatch-gate', 'false')
    expect(probe).toHaveAttribute('data-raw-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'true')
    expect(probe).toHaveAttribute('data-display-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-allowed-types', 'dine_in,drive_through')
  })

  it('ignores a late response and does not share cache across tenant changes', async () => {
    const slowTenantA = deferred<EffectivePermissionsPayload>()
    setSession({ id: 'cashier-1', tenantId: 'tenant-a', role: 'cashier', customRoleId: null })
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) !== EFFECTIVE_PERMISSIONS_URL) {
        return jsonResponse({ error: String(input) }, 404)
      }
      if (mockSession().data.user.tenantId === 'tenant-a') {
        return jsonResponse(await slowTenantA.promise)
      }
      return jsonResponse({
        permissions: { takeRestaurantOrders: false, manageRestaurantOrders: true },
        allowedOrderTypes: [],
        canDispatchDelivery: true,
        canRecordRestaurantPickup: false,
      } satisfies EffectivePermissionsPayload)
    })

    const { rerender, unmount } = render(<AccessProbe name="access" orderType="takeaway" />)
    await flushMicrotasks(2)
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)

    setSession({ id: 'cashier-1', tenantId: 'tenant-b', role: 'cashier', customRoleId: null })
    rerender(<AccessProbe name="access" orderType="takeaway" />)
    await flushMicrotasks()

    const probe = screen.getByTestId('access')
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(2)
    expect(probe).toHaveAttribute('data-resolved-take', 'false')
    expect(probe).toHaveAttribute('data-resolved-manage', 'true')
    expect(probe).toHaveAttribute('data-allowed-types', '')
    expect(probe).toHaveAttribute('data-raw-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'true')
    expect(probe).toHaveAttribute('data-display-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-allowed-types', '')

    await act(async () => {
      slowTenantA.resolve({
        permissions: { takeRestaurantOrders: true, manageRestaurantOrders: false },
        allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
        canDispatchDelivery: true,
        canRecordRestaurantPickup: true,
      })
    })
    await flushMicrotasks()

    expect(probe).toHaveAttribute('data-resolved-take', 'false')
    expect(probe).toHaveAttribute('data-resolved-manage', 'true')
    expect(probe).toHaveAttribute('data-allowed-types', '')
    expect(probe).toHaveAttribute('data-raw-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'true')
    expect(probe).toHaveAttribute('data-display-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-allowed-types', '')

    // Returning to tenant-a inside the shared-read TTL must not reuse tenant-b's cache.
    await act(async () => {
      jest.advanceTimersByTime(100)
    })
    expect(100).toBeLessThan(SHARED_READ_TTL_MS)
    unmount()
    setSession({ id: 'cashier-1', tenantId: 'tenant-a', role: 'cashier', customRoleId: null })
    fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
      String(input) === EFFECTIVE_PERMISSIONS_URL
        ? jsonResponse({
            permissions: { takeRestaurantOrders: true, manageRestaurantOrders: false },
            allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
            canDispatchDelivery: true,
            canRecordRestaurantPickup: true,
          } satisfies EffectivePermissionsPayload)
        : jsonResponse({ error: String(input) }, 404),
    )

    render(<AccessProbe name="access-a" orderType="takeaway" />)
    await flushMicrotasks()

    const tenantAProbe = screen.getByTestId('access-a')
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(3)
    expect(tenantAProbe).toHaveAttribute('data-resolved-take', 'true')
    expect(tenantAProbe).toHaveAttribute('data-resolved-manage', 'false')
    expect(tenantAProbe).toHaveAttribute('data-allowed-types', RESTAURANT_ORDER_TYPES.join(','))
    expect(tenantAProbe).toHaveAttribute('data-raw-pickup', 'true')
    expect(tenantAProbe).toHaveAttribute('data-display-pending', 'false')
    expect(tenantAProbe).toHaveAttribute('data-display-manage', 'false')
    expect(tenantAProbe).toHaveAttribute('data-display-pickup', 'true')
    expect(tenantAProbe).toHaveAttribute('data-display-allowed-types', RESTAURANT_ORDER_TYPES.join(','))
  })

  it('does not share cached effective permissions when the same user changes customRoleId within TTL', async () => {
    let payload: EffectivePermissionsPayload = {
      permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
      allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
      canDispatchDelivery: true,
      canRecordRestaurantPickup: true,
    }
    setSession({
      id: 'user-1',
      tenantId: 'tenant-1',
      role: 'cashier',
      customRoleId: 'custom-pickup-yes',
    })
    fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
      String(input) === EFFECTIVE_PERMISSIONS_URL
        ? jsonResponse(payload)
        : jsonResponse({ error: String(input) }, 404),
    )

    const { unmount } = render(<AccessProbe name="role-yes" orderType="takeaway" />)
    await flushMicrotasks()

    const firstProbe = screen.getByTestId('role-yes')
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
    expect(firstProbe).toHaveAttribute('data-resolved-take', 'true')
    expect(firstProbe).toHaveAttribute('data-resolved-manage', 'true')
    expect(firstProbe).toHaveAttribute('data-raw-pickup', 'true')
    expect(firstProbe).toHaveAttribute('data-display-pending', 'false')
    expect(firstProbe).toHaveAttribute('data-display-manage', 'true')
    expect(firstProbe).toHaveAttribute('data-display-pickup', 'true')
    expect(firstProbe).toHaveAttribute('data-display-allowed-types', RESTAURANT_ORDER_TYPES.join(','))

    await act(async () => {
      jest.advanceTimersByTime(100)
    })
    expect(100).toBeLessThan(SHARED_READ_TTL_MS)
    unmount()

    payload = {
      permissions: { takeRestaurantOrders: false, manageRestaurantOrders: true },
      allowedOrderTypes: [],
      canDispatchDelivery: false,
      canRecordRestaurantPickup: false,
    }
    setSession({
      id: 'user-1',
      tenantId: 'tenant-1',
      role: 'cashier',
      customRoleId: 'custom-pickup-no',
    })

    render(<AccessProbe name="role-no" orderType="takeaway" />)
    await flushMicrotasks()

    const secondProbe = screen.getByTestId('role-no')
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(2)
    expect(secondProbe).toHaveAttribute('data-resolved-take', 'false')
    expect(secondProbe).toHaveAttribute('data-resolved-manage', 'true')
    expect(secondProbe).toHaveAttribute('data-allowed-types', '')
    expect(secondProbe).toHaveAttribute('data-dispatch-gate', 'false')
    expect(secondProbe).toHaveAttribute('data-raw-pickup', 'false')
    expect(secondProbe).toHaveAttribute('data-display-pending', 'false')
    expect(secondProbe).toHaveAttribute('data-display-manage', 'true')
    expect(secondProbe).toHaveAttribute('data-display-pickup', 'false')
    expect(secondProbe).toHaveAttribute('data-display-allowed-types', '')
  })

  it('resets state and ignores a late response when the same user clears customRoleId', async () => {
    const slowOldCustomRole = deferred<EffectivePermissionsPayload>()
    const nextBuiltInRole = deferred<EffectivePermissionsPayload>()
    setSession({
      id: 'user-1',
      tenantId: 'tenant-1',
      role: 'cashier',
      customRoleId: 'custom-pickup-yes',
    })
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) !== EFFECTIVE_PERMISSIONS_URL) {
        return jsonResponse({ error: String(input) }, 404)
      }
      if (mockSession().data.user.customRoleId === 'custom-pickup-yes') {
        return jsonResponse(await slowOldCustomRole.promise)
      }
      return jsonResponse(await nextBuiltInRole.promise)
    })

    const { rerender } = render(<AccessProbe name="access" orderType="takeaway" />)
    await flushMicrotasks(2)
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)

    setSession({
      id: 'user-1',
      tenantId: 'tenant-1',
      role: 'cashier',
      customRoleId: null,
    })
    rerender(<AccessProbe name="access" orderType="takeaway" />)
    await flushMicrotasks(2)

    const probe = screen.getByTestId('access')
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(2)
    expect(probe).toHaveAttribute('data-loading', 'true')
    expect(probe).toHaveAttribute('data-has-permissions', 'false')
    expect(probe).toHaveAttribute('data-raw-allowed-types', 'null')
    expect(probe).toHaveAttribute('data-raw-dispatch', 'null')
    expect(probe).toHaveAttribute('data-resolved-manage', 'false')
    expect(probe).toHaveAttribute('data-resolved-take', 'false')
    expectClosedPickup(probe)
    expectClosedDisplay(probe, true)

    await act(async () => {
      nextBuiltInRole.resolve({
        permissions: { takeRestaurantOrders: false, manageRestaurantOrders: true },
        allowedOrderTypes: [],
        canDispatchDelivery: false,
        canRecordRestaurantPickup: false,
      })
    })
    await flushMicrotasks()

    expect(probe).toHaveAttribute('data-loading', 'false')
    expect(probe).toHaveAttribute('data-resolved-take', 'false')
    expect(probe).toHaveAttribute('data-resolved-manage', 'true')
    expect(probe).toHaveAttribute('data-allowed-types', '')
    expect(probe).toHaveAttribute('data-dispatch-gate', 'false')
    expect(probe).toHaveAttribute('data-raw-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'true')
    expect(probe).toHaveAttribute('data-display-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-allowed-types', '')

    await act(async () => {
      slowOldCustomRole.resolve({
        permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
        allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
        canDispatchDelivery: true,
        canRecordRestaurantPickup: true,
      })
    })
    await flushMicrotasks()

    expect(probe).toHaveAttribute('data-resolved-take', 'false')
    expect(probe).toHaveAttribute('data-resolved-manage', 'true')
    expect(probe).toHaveAttribute('data-allowed-types', '')
    expect(probe).toHaveAttribute('data-dispatch-gate', 'false')
    expect(probe).toHaveAttribute('data-raw-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'true')
    expect(probe).toHaveAttribute('data-display-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-allowed-types', '')
  })

  it('grants nothing while loading or 503 unavailable without falling back to cashier defaults', async () => {
    const initial = deferred<Response>()
    setSession({ id: 'cashier-1', tenantId: 'tenant-1', role: 'cashier', customRoleId: null })
    let call = 0
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) !== EFFECTIVE_PERMISSIONS_URL) {
        return jsonResponse({ error: String(input) }, 404)
      }
      call += 1
      if (call === 1) return initial.promise
      return jsonResponse({
        permissions: { takeRestaurantOrders: true, manageRestaurantOrders: false },
        allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
        canDispatchDelivery: true,
        canRecordRestaurantPickup: true,
      } satisfies EffectivePermissionsPayload)
    })

    render(<AccessProbe name="access" orderType="takeaway" />)
    await flushMicrotasks(2)

    const probe = screen.getByTestId('access')
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
    expect(probe).toHaveAttribute('data-loading', 'true')
    expect(probe).toHaveAttribute('data-pending', 'true')
    expect(probe).toHaveAttribute('data-has-permissions', 'false')
    expect(probe).toHaveAttribute('data-raw-allowed-types', 'null')
    expect(probe).toHaveAttribute('data-raw-dispatch', 'null')
    expect(probe).toHaveAttribute('data-fallback-take', 'true')
    expect(probe).toHaveAttribute('data-resolved-take', 'false')
    expect(probe).toHaveAttribute('data-resolved-manage', 'false')
    expect(probe).toHaveAttribute('data-dispatch-gate', 'false')
    expectClosedPickup(probe)
    expectClosedDisplay(probe, true)

    await act(async () => {
      initial.resolve(jsonResponse({ error: 'Permissions are temporarily unavailable' }, 503))
    })
    await flushMicrotasks()

    expect(probe).toHaveAttribute('data-loading', 'false')
    expect(probe).toHaveAttribute('data-pending', 'true')
    expect(probe).toHaveAttribute('data-has-permissions', 'false')
    expect(probe).toHaveAttribute('data-raw-allowed-types', 'null')
    expect(probe).toHaveAttribute('data-raw-dispatch', 'null')
    expect(probe).toHaveAttribute('data-fallback-take', 'true')
    expect(probe).toHaveAttribute('data-resolved-take', 'false')
    expect(probe).toHaveAttribute('data-resolved-manage', 'false')
    expect(probe).toHaveAttribute('data-dispatch-gate', 'false')
    expectClosedPickup(probe)
    expectClosedDisplay(probe, true)

    await act(async () => {
      jest.advanceTimersByTime(PERMISSION_UNAVAILABLE_RETRY_MS)
    })
    await flushMicrotasks()

    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(2)
    expect(probe).toHaveAttribute('data-loading', 'false')
    expect(probe).toHaveAttribute('data-pending', 'false')
    expect(probe).toHaveAttribute('data-stale', 'false')
    expect(probe).toHaveAttribute('data-resolved-take', 'true')
    expect(probe).toHaveAttribute('data-resolved-manage', 'false')
    expect(probe).toHaveAttribute('data-dispatch-gate', 'true')
    expect(probe).toHaveAttribute('data-raw-pickup', 'true')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'false')
    expect(probe).toHaveAttribute('data-display-pickup', 'true')
    expect(probe).toHaveAttribute('data-display-allowed-types', RESTAURANT_ORDER_TYPES.join(','))

    await act(async () => {
      jest.advanceTimersByTime(PERMISSION_UNAVAILABLE_RETRY_MS * 2)
    })
    await flushMicrotasks()
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(2)
  })

  it('closes management, dispatch, and pickup while stale after a failed settings-change refresh', async () => {
    let answerMode: 'allow' | 'unavailable' | 'revoked' = 'allow'
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) !== EFFECTIVE_PERMISSIONS_URL) {
        return jsonResponse({ error: String(input) }, 404)
      }
      if (answerMode === 'unavailable') {
        return jsonResponse({ error: 'Permissions are temporarily unavailable' }, 503)
      }
      if (answerMode === 'revoked') {
        return jsonResponse({
          permissions: { takeRestaurantOrders: false, manageRestaurantOrders: true },
          allowedOrderTypes: [],
          canDispatchDelivery: true,
          canRecordRestaurantPickup: false,
        } satisfies EffectivePermissionsPayload)
      }
      return jsonResponse({
        permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
        allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
        canDispatchDelivery: true,
        canRecordRestaurantPickup: true,
      } satisfies EffectivePermissionsPayload)
    })

    render(<AccessProbe name="access" orderType="takeaway" />)
    await flushMicrotasks()

    const probe = screen.getByTestId('access')
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
    expect(probe).toHaveAttribute('data-stale', 'false')
    expect(probe).toHaveAttribute('data-resolved-manage', 'true')
    expect(probe).toHaveAttribute('data-dispatch-gate', 'true')
    expect(probe).toHaveAttribute('data-raw-pickup', 'true')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'true')
    expect(probe).toHaveAttribute('data-display-pickup', 'true')
    expect(probe).toHaveAttribute('data-display-allowed-types', RESTAURANT_ORDER_TYPES.join(','))

    answerMode = 'unavailable'
    await act(async () => {
      jest.advanceTimersByTime(10)
      settingsChanged('tenant-1')
      jest.advanceTimersByTime(REALTIME_REFRESH_WINDOW_MS)
    })
    await flushMicrotasks()

    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(2)
    expect(probe).toHaveAttribute('data-stale', 'true')
    expect(probe).toHaveAttribute('data-pending', 'true')
    expect(probe).toHaveAttribute('data-has-permissions', 'true')
    expect(probe).toHaveAttribute('data-resolved-manage', 'false')
    expect(probe).toHaveAttribute('data-resolved-take', 'false')
    expect(probe).toHaveAttribute('data-dispatch-gate', 'false')
    expectClosedDisplay(probe, true)

    answerMode = 'revoked'
    await act(async () => {
      jest.advanceTimersByTime(PERMISSION_UNAVAILABLE_RETRY_MS)
    })
    await flushMicrotasks()

    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(3)
    expect(probe).toHaveAttribute('data-stale', 'false')
    expect(probe).toHaveAttribute('data-pending', 'false')
    expect(probe).toHaveAttribute('data-resolved-manage', 'true')
    expect(probe).toHaveAttribute('data-resolved-take', 'false')
    expect(probe).toHaveAttribute('data-allowed-types', '')
    expect(probe).toHaveAttribute('data-raw-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'true')
    expect(probe).toHaveAttribute('data-display-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-allowed-types', '')
  })

  it('does not infer pickup from cashier defaults or takeRestaurantOrders when the server omits canRecordRestaurantPickup', async () => {
    setSession({ id: 'cashier-1', tenantId: 'tenant-1', role: 'cashier', customRoleId: null })
    fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
      String(input) === EFFECTIVE_PERMISSIONS_URL
        ? jsonResponse({
            permissions: { takeRestaurantOrders: true, manageRestaurantOrders: false },
            allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
            canDispatchDelivery: true,
          } satisfies EffectivePermissionsPayload)
        : jsonResponse({ error: String(input) }, 404),
    )

    render(<AccessProbe name="access" orderType="takeaway" />)
    await flushMicrotasks()

    const probe = screen.getByTestId('access')
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
    expect(probe).toHaveAttribute('data-loading', 'false')
    expect(probe).toHaveAttribute('data-stale', 'false')
    expect(probe).toHaveAttribute('data-pending', 'false')
    expect(probe).toHaveAttribute('data-resolved-take', 'true')
    expect(probe).toHaveAttribute('data-fallback-take', 'true')
    expect(probe).toHaveAttribute('data-resolved-manage', 'false')
    expect(probe).toHaveAttribute('data-dispatch-gate', 'true')
    expect(probe).toHaveAttribute('data-allowed-types', RESTAURANT_ORDER_TYPES.join(','))
    expectClosedPickup(probe)
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'false')
    expect(probe).toHaveAttribute('data-display-allowed-types', RESTAURANT_ORDER_TYPES.join(','))
  })

  it.each<{
    label: string
    role: string
    manage: boolean
    take: boolean
    allowedOrderTypes: readonly RestaurantOrderType[]
    pickup: boolean
    orderType: RestaurantOrderType | undefined
    expectedManage: boolean
    expectedPickup: boolean
  }>([
    {
      label: 'chef can manage without pickup authority',
      role: 'chef',
      manage: true,
      take: true,
      allowedOrderTypes: RESTAURANT_ORDER_TYPES,
      pickup: false,
      orderType: 'takeaway',
      expectedManage: true,
      expectedPickup: false,
    },
    {
      label: 'cashier can record pickup for allowed type without management',
      role: 'cashier',
      manage: false,
      take: true,
      allowedOrderTypes: ['takeaway'],
      pickup: true,
      orderType: 'takeaway',
      expectedManage: false,
      expectedPickup: true,
    },
    {
      label: 'omitted stored order type denies pickup while keeping management',
      role: 'cashier',
      manage: true,
      take: true,
      allowedOrderTypes: ['takeaway'],
      pickup: true,
      orderType: undefined,
      expectedManage: true,
      expectedPickup: false,
    },
    {
      label: 'disallowed stored order type denies pickup while keeping management',
      role: 'cashier',
      manage: true,
      take: true,
      allowedOrderTypes: ['dine_in', 'drive_through'],
      pickup: true,
      orderType: 'takeaway',
      expectedManage: true,
      expectedPickup: false,
    },
    {
      label: 'empty allowedOrderTypes denies pickup while keeping management',
      role: 'cashier',
      manage: true,
      take: true,
      allowedOrderTypes: [],
      pickup: true,
      orderType: 'takeaway',
      expectedManage: true,
      expectedPickup: false,
    },
    {
      label: 'matching stored delivery type permits pickup without management',
      role: 'cashier',
      manage: false,
      take: true,
      allowedOrderTypes: ['delivery'],
      pickup: true,
      orderType: 'delivery',
      expectedManage: false,
      expectedPickup: true,
    },
  ])(
    'keeps canManage independent and requires an allowed stored order type: $label',
    async ({
      role,
      manage,
      take,
      allowedOrderTypes,
      pickup,
      orderType,
      expectedManage,
      expectedPickup,
    }) => {
      setSession({ id: 'staff-1', tenantId: 'tenant-1', role, customRoleId: null })
      fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
        String(input) === EFFECTIVE_PERMISSIONS_URL
          ? jsonResponse({
              permissions: {
                takeRestaurantOrders: take,
                manageRestaurantOrders: manage,
              },
              allowedOrderTypes: [...allowedOrderTypes],
              canDispatchDelivery: false,
              canRecordRestaurantPickup: pickup,
            } satisfies EffectivePermissionsPayload)
          : jsonResponse({ error: String(input) }, 404),
      )

      render(<AccessProbe name="access" orderType={orderType} />)
      await flushMicrotasks()

      const probe = screen.getByTestId('access')
      expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
      expect(probe).toHaveAttribute('data-resolved-manage', String(manage))
      expect(probe).toHaveAttribute('data-raw-pickup', String(pickup))
      expect(probe).toHaveAttribute('data-display-pending', 'false')
      expect(probe).toHaveAttribute('data-display-manage', String(expectedManage))
      expect(probe).toHaveAttribute('data-display-pickup', String(expectedPickup))
      expect(probe).toHaveAttribute('data-display-allowed-types', allowedOrderTypes.join(','))
    },
  )

  it.each<{
    label: string
    session: { status: 'loading' | 'unauthenticated' | 'authenticated'; data: unknown }
    expectedFetches?: number
    expectedPending: boolean
    expectedFallbackTake?: boolean
    expectedResolvedManage?: boolean
  }>([
    {
      label: 'loading session',
      session: { status: 'loading', data: null },
      expectedFetches: 0,
      expectedPending: true,
      expectedFallbackTake: false,
      expectedResolvedManage: false,
    },
    {
      label: 'unauthenticated session',
      session: { status: 'unauthenticated', data: null },
      expectedFetches: 0,
      expectedPending: false,
      expectedFallbackTake: false,
      expectedResolvedManage: false,
    },
    {
      label: 'authenticated session without tenantId',
      session: {
        status: 'authenticated',
        data: { user: { id: 'cashier-1', role: 'cashier', customRoleId: null } },
      },
      expectedFetches: 0,
      expectedPending: false,
      expectedFallbackTake: true,
      expectedResolvedManage: false,
    },
    {
      label: 'authenticated session with unknown empty role',
      session: {
        status: 'authenticated',
        data: { user: { id: 'cashier-1', tenantId: 'tenant-1', role: '', customRoleId: null } },
      },
      expectedFetches: 1,
      expectedPending: false,
      expectedFallbackTake: false,
      expectedResolvedManage: false,
    },
    {
      label: 'authenticated session with empty user.id',
      session: {
        status: 'authenticated',
        data: { user: { id: '', tenantId: 'tenant-1', role: 'cashier', customRoleId: null } },
      },
      expectedPending: false,
    },
  ])(
    'denies display access for $label',
    async ({
      session,
      expectedFetches,
      expectedPending,
      expectedFallbackTake,
      expectedResolvedManage,
    }) => {
      mockSession.mockReturnValue(session)
      fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
        String(input) === EFFECTIVE_PERMISSIONS_URL
          ? jsonResponse({
              permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
              allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
              canDispatchDelivery: true,
              canRecordRestaurantPickup: true,
            } satisfies EffectivePermissionsPayload)
          : jsonResponse({ error: String(input) }, 404),
      )

      render(<AccessProbe name="access" orderType="takeaway" />)
      await flushMicrotasks()

      const probe = screen.getByTestId('access')
      if (expectedFetches !== undefined) {
        expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(expectedFetches)
      }
      if (expectedFallbackTake !== undefined) {
        expect(probe).toHaveAttribute('data-fallback-take', String(expectedFallbackTake))
      }
      if (expectedResolvedManage !== undefined) {
        expect(probe).toHaveAttribute('data-resolved-manage', String(expectedResolvedManage))
      }
      expectClosedDisplay(probe, expectedPending)
    },
  )

  it.each<{
    label: string
    body: Record<string, unknown>
    expectedRawPickup: string
    expectedRawAllowedTypes: readonly string[]
    expectedDisplayAllowedTypes: string
  }>([
    {
      label: 'string pickup capability',
      body: {
        permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
        allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
        canDispatchDelivery: true,
        canRecordRestaurantPickup: 'true',
      },
      expectedRawPickup: 'null',
      expectedRawAllowedTypes: [RESTAURANT_ORDER_TYPES.join(',')],
      expectedDisplayAllowedTypes: RESTAURANT_ORDER_TYPES.join(','),
    },
    {
      label: 'numeric pickup capability',
      body: {
        permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
        allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
        canDispatchDelivery: true,
        canRecordRestaurantPickup: 1,
      },
      expectedRawPickup: 'null',
      expectedRawAllowedTypes: [RESTAURANT_ORDER_TYPES.join(',')],
      expectedDisplayAllowedTypes: RESTAURANT_ORDER_TYPES.join(','),
    },
    {
      label: 'object pickup capability',
      body: {
        permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
        allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
        canDispatchDelivery: true,
        canRecordRestaurantPickup: { allowed: true },
      },
      expectedRawPickup: 'null',
      expectedRawAllowedTypes: [RESTAURANT_ORDER_TYPES.join(',')],
      expectedDisplayAllowedTypes: RESTAURANT_ORDER_TYPES.join(','),
    },
    {
      label: 'null pickup capability',
      body: {
        permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
        allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
        canDispatchDelivery: true,
        canRecordRestaurantPickup: null,
      },
      expectedRawPickup: 'null',
      expectedRawAllowedTypes: [RESTAURANT_ORDER_TYPES.join(',')],
      expectedDisplayAllowedTypes: RESTAURANT_ORDER_TYPES.join(','),
    },
    {
      label: 'absent allowedOrderTypes',
      body: {
        permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
        canDispatchDelivery: true,
        canRecordRestaurantPickup: true,
      },
      expectedRawPickup: 'true',
      expectedRawAllowedTypes: ['null'],
      expectedDisplayAllowedTypes: '',
    },
    {
      label: 'non-array allowedOrderTypes',
      body: {
        permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
        allowedOrderTypes: 'takeaway',
        canDispatchDelivery: true,
        canRecordRestaurantPickup: true,
      },
      expectedRawPickup: 'true',
      expectedRawAllowedTypes: ['null', 'takeaway'],
      expectedDisplayAllowedTypes: '',
    },
  ])(
    'fails pickup closed on malformed or absent payload field: $label',
    async ({ body, expectedRawPickup, expectedRawAllowedTypes, expectedDisplayAllowedTypes }) => {
      setSession({ id: 'cashier-1', tenantId: 'tenant-1', role: 'cashier', customRoleId: null })
      fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
        String(input) === EFFECTIVE_PERMISSIONS_URL
          ? jsonResponse(body)
          : jsonResponse({ error: String(input) }, 404),
      )

      render(<AccessProbe name="access" orderType="takeaway" />)
      await flushMicrotasks()

      const probe = screen.getByTestId('access')
      expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
      expect(probe).toHaveAttribute('data-resolved-manage', 'true')
      expect(probe).toHaveAttribute('data-raw-pickup', expectedRawPickup)
      expect(expectedRawAllowedTypes).toContain(probe.getAttribute('data-raw-allowed-types'))
      expect(probe).toHaveAttribute('data-display-pending', 'false')
      expect(probe).toHaveAttribute('data-display-manage', 'true')
      expect(probe).toHaveAttribute('data-display-pickup', 'false')
      expect(probe).toHaveAttribute('data-display-allowed-types', expectedDisplayAllowedTypes)
    },
  )

  it('closes display controls on an ordinary 503 fresh non-settings refresh while generic permissions may retain the prior map', async () => {
    let answerMode: 'allow' | 'unavailable' | 'revoked' = 'allow'
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) !== EFFECTIVE_PERMISSIONS_URL) {
        return jsonResponse({ error: String(input) }, 404)
      }
      if (answerMode === 'unavailable') {
        return jsonResponse({ error: 'Permissions are temporarily unavailable' }, 503)
      }
      if (answerMode === 'revoked') {
        return jsonResponse({
          permissions: { takeRestaurantOrders: false, manageRestaurantOrders: true },
          allowedOrderTypes: [],
          canDispatchDelivery: true,
          canRecordRestaurantPickup: false,
        } satisfies EffectivePermissionsPayload)
      }
      return jsonResponse({
        permissions: { takeRestaurantOrders: true, manageRestaurantOrders: true },
        allowedOrderTypes: [...RESTAURANT_ORDER_TYPES],
        canDispatchDelivery: true,
        canRecordRestaurantPickup: true,
      } satisfies EffectivePermissionsPayload)
    })

    render(<AccessProbe name="access" orderType="takeaway" />)
    await flushMicrotasks()

    const probe = screen.getByTestId('access')
    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(1)
    expect(probe).toHaveAttribute('data-has-permissions', 'true')
    expect(probe).toHaveAttribute('data-raw-manage', 'true')
    expect(probe).toHaveAttribute('data-raw-take', 'true')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'true')
    expect(probe).toHaveAttribute('data-display-pickup', 'true')
    expect(probe).toHaveAttribute('data-display-allowed-types', RESTAURANT_ORDER_TYPES.join(','))

    answerMode = 'unavailable'
    await act(async () => {
      jest.advanceTimersByTime(10)
      fireEvent.click(screen.getByRole('button', { name: 'refresh-access' }))
    })
    await flushMicrotasks()

    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(2)
    expect(probe).toHaveAttribute('data-has-permissions', 'true')
    expect(probe).toHaveAttribute('data-raw-manage', 'true')
    expect(probe).toHaveAttribute('data-raw-take', 'true')
    expectClosedDisplay(probe, true)

    answerMode = 'revoked'
    await act(async () => {
      jest.advanceTimersByTime(PERMISSION_UNAVAILABLE_RETRY_MS)
    })
    await flushMicrotasks()

    expect(countFetch(EFFECTIVE_PERMISSIONS_URL)).toBe(3)
    expect(probe).toHaveAttribute('data-raw-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-pending', 'false')
    expect(probe).toHaveAttribute('data-display-manage', 'true')
    expect(probe).toHaveAttribute('data-display-pickup', 'false')
    expect(probe).toHaveAttribute('data-display-allowed-types', '')
  })
})
