import { act, renderHook, waitFor } from '@testing-library/react'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import {
  useCanConfigureDelivery,
  useCanDispatchDelivery,
  useCanOverrideDelivery,
  usePermissionsPending,
  useResolvedPermission,
} from '@/hooks/usePermission'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'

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

const FULL_ACCESS = {
  permissions: {
    manageRestaurantOrders: true,
    overrideDeliveryRules: true,
    takeRestaurantOrders: true,
  },
  allowedOrderTypes: ['delivery', 'takeaway', 'dine_in', 'drive_through'],
  canDispatchDelivery: true,
  canConfigureDelivery: true,
  canOverrideDelivery: true,
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

function session(userId = 'user-1', role: string | undefined = 'manager') {
  return {
    data: {
      user: {
        id: userId,
        tenantId: 'tenant-1',
        ...(role === undefined ? {} : { role }),
      },
    },
    status: 'authenticated',
  }
}

function settingsChanged(): void {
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

function renderGates() {
  return renderHook(() => ({
    map: useEffectivePermissions(),
    configure: useCanConfigureDelivery(),
    override: useCanOverrideDelivery(),
    dispatch: useCanDispatchDelivery(),
    resolvedOverride: useResolvedPermission('overrideDeliveryRules'),
    resolvedManage: useResolvedPermission('manageRestaurantOrders'),
    pending: usePermissionsPending(),
  }))
}

describe('delivery permission hooks fail closed', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    __resetSharedReadsForTests()
    mockDataChangeHandlers.clear()
    mockSession.mockReturnValue(session())
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  it('returns false for null and loading maps', async () => {
    const fetchMock = jest.fn(() => new Promise<Response>(() => {}))
    global.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderGates()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())

    expect(result.current.map.permissions).toBeNull()
    expect(result.current.map.loading).toBe(true)
    expect(result.current.pending).toBe(true)
    expect(result.current.configure).toBe(false)
    expect(result.current.override).toBe(false)
    expect(result.current.dispatch).toBe(false)
    expect(result.current.resolvedOverride).toBe(false)
    expect(result.current.resolvedManage).toBe(false)
  })

  it('retries an initial HTTP 503 and stays closed until the server answers', async () => {
    jest.useFakeTimers()
    let calls = 0
    const fetchMock = jest.fn(async () => {
      calls += 1
      return calls === 1 ? jsonResponse({ error: 'unavailable' }, 503) : jsonResponse(FULL_ACCESS)
    })
    global.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderHook(() => useCanConfigureDelivery())
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(result.current).toBe(false)

    await act(async () => {
      jest.advanceTimersByTime(5000)
    })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current).toBe(true))
  })

  it('keeps the legacy map but marks it stale and failed after a failed settings refresh', async () => {
    const fetchMock = jest.fn(async () => jsonResponse(FULL_ACCESS))
    global.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderGates()
    await waitFor(() => expect(result.current.configure).toBe(true))
    expect(result.current.override).toBe(true)
    expect(result.current.dispatch).toBe(true)
    expect(result.current.resolvedOverride).toBe(true)
    expect(result.current.pending).toBe(false)

    fetchMock.mockImplementation(async () => jsonResponse({ error: 'unavailable' }, 503))
    act(() => { settingsChanged() })

    await waitFor(() => expect(result.current.map.stale).toBe(true), { timeout: 3000 })
    await waitFor(() => expect(result.current.configure).toBe(false))
    expect(result.current.map.failed).toBe(true)
    expect(result.current.map.permissions?.manageRestaurantOrders).toBe(true)
    expect(result.current.override).toBe(false)
    expect(result.current.dispatch).toBe(false)
    expect(result.current.resolvedOverride).toBe(false)
    expect(result.current.pending).toBe(true)
  })

  it('marks a failed manual refresh as failed without marking it stale and retains the last good map', async () => {
    const fetchMock = jest.fn(async () => jsonResponse(FULL_ACCESS))
    global.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderHook(() => useEffectivePermissions())
    await waitFor(() => expect(result.current.permissions?.manageRestaurantOrders).toBe(true))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.current.failed).toBe(false)
    expect(result.current.stale).toBe(false)

    fetchMock.mockImplementation(async () => jsonResponse({ error: 'failed' }, 500))
    await act(async () => {
      await result.current.refresh({ source: 'manual', fresh: true, since: Date.now() })
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(result.current.failed).toBe(true))
    expect(result.current.stale).toBe(false)
    expect(result.current.permissions?.manageRestaurantOrders).toBe(true)
    expect(result.current.loading).toBe(false)
    expect(result.current.canConfigureDelivery).toBe(true)
  })

  it('blocks a gate after a failed refresh and lets it recover after a successful one', async () => {
    const fetchMock = jest.fn(async () => jsonResponse(FULL_ACCESS))
    global.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderHook(() => useCanOverrideDelivery())
    await waitFor(() => expect(result.current).toBe(true))

    fetchMock.mockImplementation(async () => jsonResponse({ error: 'unavailable' }, 503))
    act(() => { settingsChanged() })
    await waitFor(() => expect(result.current).toBe(false), { timeout: 3000 })

    fetchMock.mockImplementation(async () => jsonResponse(FULL_ACCESS))
    act(() => { settingsChanged() })
    await waitFor(() => expect(result.current).toBe(true), { timeout: 3000 })
  })

  it('fails closed while an identity change is pending and drops the late answer of the previous identity', async () => {
    const calls: Array<{ userId: string; resolve: (body: unknown) => void }> = []
    const fetchMock = jest.fn((input: string) => new Promise<Response>((resolve) => {
      calls.push({
        userId: mockSession().data.user.id,
        resolve: (body) => resolve(jsonResponse(body)),
      })
      void input
    }))
    global.fetch = fetchMock as unknown as typeof fetch

    const { result, rerender } = renderGates()
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].userId).toBe('user-1')
    expect(result.current.configure).toBe(false)
    expect(result.current.override).toBe(false)
    expect(result.current.pending).toBe(true)

    mockSession.mockReturnValue(session('user-2'))
    rerender()
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1].userId).toBe('user-2')
    expect(result.current.map.loading).toBe(true)
    expect(result.current.configure).toBe(false)
    expect(result.current.override).toBe(false)
    expect(result.current.pending).toBe(true)

    await act(async () => {
      calls[1].resolve({
        permissions: {
          manageRestaurantOrders: true,
          overrideDeliveryRules: false,
          takeRestaurantOrders: true,
        },
        allowedOrderTypes: ['delivery'],
        canDispatchDelivery: true,
        canConfigureDelivery: true,
        canOverrideDelivery: false,
      })
      await Promise.resolve()
    })
    await waitFor(() => expect(result.current.configure).toBe(true))
    expect(result.current.override).toBe(false)
    expect(result.current.dispatch).toBe(true)
    expect(result.current.resolvedManage).toBe(true)
    expect(result.current.resolvedOverride).toBe(false)

    await act(async () => {
      calls[0].resolve(FULL_ACCESS)
      await Promise.resolve()
    })
    expect(result.current.override).toBe(false)
    expect(result.current.configure).toBe(true)
  })

  it('fails closed when the server omits the delivery capabilities', async () => {
    global.fetch = jest.fn(async () => jsonResponse({
      permissions: FULL_ACCESS.permissions,
      allowedOrderTypes: FULL_ACCESS.allowedOrderTypes,
    })) as unknown as typeof fetch

    const { result } = renderGates()
    await waitFor(() => expect(result.current.resolvedOverride).toBe(true))

    expect(result.current.map.permissions?.manageRestaurantOrders).toBe(true)
    expect(result.current.configure).toBe(false)
    expect(result.current.override).toBe(false)
    expect(result.current.dispatch).toBe(false)
  })

  it('requires the resolved map grant as well as the server capability', async () => {
    global.fetch = jest.fn(async () => jsonResponse({
      ...FULL_ACCESS,
      permissions: {
        manageRestaurantOrders: true,
        overrideDeliveryRules: false,
        takeRestaurantOrders: true,
      },
    })) as unknown as typeof fetch

    const { result } = renderGates()
    await waitFor(() => expect(result.current.configure).toBe(true))

    expect(result.current.override).toBe(false)
    expect(result.current.resolvedOverride).toBe(false)
    expect(result.current.dispatch).toBe(true)
  })

  it('refuses the override when delivery is not an allowed order type even with grants and capability', async () => {
    global.fetch = jest.fn(async () => jsonResponse({
      ...FULL_ACCESS,
      allowedOrderTypes: ['dine_in'],
    })) as unknown as typeof fetch

    const { result } = renderGates()
    await waitFor(() => expect(result.current.configure).toBe(true))

    expect(result.current.override).toBe(false)
    expect(result.current.resolvedOverride).toBe(true)
  })

  it('returns false for an unavailable role or missing company identity', async () => {
    const fetchMock = jest.fn(async () => jsonResponse(FULL_ACCESS))
    global.fetch = fetchMock as unknown as typeof fetch
    mockSession.mockReturnValue({
      data: { user: { id: 'user-1', tenantId: 'tenant-1' } },
      status: 'authenticated',
    })

    const { result } = renderHook(() => ({
      configure: useCanConfigureDelivery(),
      override: useCanOverrideDelivery(),
      dispatch: useCanDispatchDelivery(),
      resolved: useResolvedPermission('manageRestaurantOrders'),
      map: useEffectivePermissions(),
    }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(result.current.map.loading).toBe(false))
    expect(result.current.map.permissions).not.toBeNull()
    expect(result.current.map.canDispatchDelivery).toBe(true)

    expect(result.current.configure).toBe(false)
    expect(result.current.override).toBe(false)
    expect(result.current.dispatch).toBe(false)
    expect(result.current.resolved).toBe(false)

    mockSession.mockReturnValue({ data: { user: { id: 'user-1', role: 'owner' } }, status: 'authenticated' })
    const { result: withoutTenant } = renderHook(() => ({
      configure: useCanConfigureDelivery(),
      override: useCanOverrideDelivery(),
      resolved: useResolvedPermission('manageRestaurantOrders'),
    }))
    expect(withoutTenant.current.configure).toBe(false)
    expect(withoutTenant.current.override).toBe(false)
    expect(withoutTenant.current.resolved).toBe(false)
  })

  it('returns true only with a valid map, matching grants, delivery eligibility and server capabilities', async () => {
    global.fetch = jest.fn(async () => jsonResponse(FULL_ACCESS)) as unknown as typeof fetch

    const { result } = renderGates()
    await waitFor(() => expect(result.current.configure).toBe(true))

    expect(result.current.override).toBe(true)
    expect(result.current.dispatch).toBe(true)
    expect(result.current.resolvedOverride).toBe(true)
    expect(result.current.resolvedManage).toBe(true)
    expect(result.current.pending).toBe(false)
  })
})
