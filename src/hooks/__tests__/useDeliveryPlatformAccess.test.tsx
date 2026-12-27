import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { useDeliveryPlatformAccess, usePermission } from '@/hooks/usePermission'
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

const ALL_PERMISSIONS = {
  manageSettings: true,
  takeRestaurantOrders: true,
  createSales: true,
  manageRestaurantOrders: true,
  processReturns: true,
  voidSales: true,
  viewReports: true,
}

const FULL_ACCESS = {
  configure: true,
  takeOrders: true,
  settle: true,
  prepare: true,
  cancelSubmitted: true,
  refund: true,
  void: true,
  viewCommercialReports: true,
}

const DENIED = {
  configure: false,
  takeOrders: false,
  settle: false,
  prepare: false,
  cancelSubmitted: false,
  refund: false,
  void: false,
  viewCommercialReports: false,
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

function responseBody(access: Record<string, boolean>, overrides: Record<string, unknown> = {}) {
  return {
    permissions: ALL_PERMISSIONS,
    allowedOrderTypes: ['delivery', 'dine_in', 'takeaway'],
    canDispatchDelivery: true,
    deliveryPlatformAccess: access,
    ...overrides,
  }
}

function session(
  userId: string | null = 'user-1',
  tenantId: string | null = 'tenant-1',
  role: string | null = 'owner',
) {
  const user: Record<string, unknown> = {}
  if (userId !== null) user.id = userId
  if (tenantId !== null) user.tenantId = tenantId
  if (role !== null) user.role = role
  return {
    data: { user },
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

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('useDeliveryPlatformAccess fail-closed behavior (T016)', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    __resetSharedReadsForTests()
    mockDataChangeHandlers.clear()
    mockSession.mockReturnValue(session())
  })

  afterEach(() => {
    cleanup()
    jest.useRealTimers()
    global.fetch = originalFetch
    __resetSharedReadsForTests()
  })

  it('returns false during loading and only exposes the eight server capabilities after resolution', async () => {
    const pending = deferred<Response>()
    const fetchMock = jest.fn(() => pending.promise)
    global.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderHook(() => ({
      platform: useDeliveryPlatformAccess(),
      genericManageSettings: usePermission('manageSettings'),
    }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(result.current.platform).toEqual(DENIED)
    expect(result.current.genericManageSettings).toBe(true)

    await act(async () => {
      pending.resolve(jsonResponse(responseBody(FULL_ACCESS)))
      await Promise.resolve()
    })
    await waitFor(() => expect(result.current.platform).toEqual(FULL_ACCESS))
    expect(Object.keys(result.current.platform).sort()).toEqual(Object.keys(DENIED).sort())
    expect(JSON.stringify(result.current.platform)).not.toMatch(
      /commission|bps|rate|catalog|branch|price/i,
    )
  })

  it('fails closed when identity is missing or the capability object is omitted', async () => {
    const fetchMock = jest.fn(async () => jsonResponse(responseBody(FULL_ACCESS)))
    global.fetch = fetchMock as unknown as typeof fetch

    mockSession.mockReturnValue(session(null, 'tenant-1', 'owner'))
    const noUserId = renderHook(() => ({
      platform: useDeliveryPlatformAccess(),
      effective: useEffectivePermissions(),
    }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await act(async () => { await Promise.resolve() })
    expect(noUserId.result.current.platform).toEqual(DENIED)
    cleanup()

    __resetSharedReadsForTests()
    fetchMock.mockClear()
    mockSession.mockReturnValue(session('user-1', null, 'owner'))
    const noTenant = renderHook(() => useDeliveryPlatformAccess())
    await act(async () => { await Promise.resolve() })
    expect(noTenant.result.current).toEqual(DENIED)
    cleanup()

    __resetSharedReadsForTests()
    mockSession.mockReturnValue(session('user-1', 'tenant-1', 'owner'))
    fetchMock.mockImplementation(async () => jsonResponse({
      permissions: ALL_PERMISSIONS,
      allowedOrderTypes: ['delivery', 'dine_in'],
      canDispatchDelivery: true,
    }))
    const omitted = renderHook(() => ({
      platform: useDeliveryPlatformAccess(),
      genericManageSettings: usePermission('manageSettings'),
      effective: useEffectivePermissions(),
    }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await waitFor(() => expect(omitted.result.current.effective.loading).toBe(false))
    expect(omitted.result.current.effective.permissions).toEqual(ALL_PERMISSIONS)
    expect(omitted.result.current.genericManageSettings).toBe(true)
    expect(omitted.result.current.platform).toEqual(DENIED)
  })

  it('intersects entry and settlement with allowed order types and resolved grants', async () => {
    async function readPlatform(
      body: Record<string, unknown>,
    ) {
      __resetSharedReadsForTests()
      global.fetch = jest.fn(async () => jsonResponse(body)) as unknown as typeof fetch
      const hook = renderHook(() => useDeliveryPlatformAccess())
      await waitFor(() => expect(hook.result.current.configure).toBe(true))
      const value = hook.result.current
      hook.unmount()
      return value
    }

    const takeRevoked = await readPlatform(responseBody(FULL_ACCESS, {
      permissions: { ...ALL_PERMISSIONS, takeRestaurantOrders: false },
    }))
    expect(takeRevoked.takeOrders).toBe(false)
    expect(takeRevoked.settle).toBe(false)

    const createSalesRevoked = await readPlatform(responseBody(FULL_ACCESS, {
      permissions: { ...ALL_PERMISSIONS, createSales: false },
    }))
    expect(createSalesRevoked.takeOrders).toBe(true)
    expect(createSalesRevoked.settle).toBe(false)

    const deliveryNotAllowed = await readPlatform(responseBody(FULL_ACCESS, {
      allowedOrderTypes: ['dine_in', 'takeaway'],
    }))
    expect(deliveryNotAllowed.takeOrders).toBe(false)
    expect(deliveryNotAllowed.settle).toBe(false)

    const missingGrant = await readPlatform(responseBody(FULL_ACCESS, {
      permissions: { takeRestaurantOrders: true },
    }))
    expect(missingGrant.takeOrders).toBe(true)
    expect(missingGrant.settle).toBe(false)
  })

  it('fails closed on HTTP 503 and recovers on the existing retry cadence', async () => {
    jest.useFakeTimers()
    let calls = 0
    const fetchMock = jest.fn(async () => {
      calls += 1
      return calls === 1
        ? jsonResponse({ error: 'Permissions are temporarily unavailable' }, 503)
        : jsonResponse(responseBody(FULL_ACCESS))
    })
    global.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderHook(() => useDeliveryPlatformAccess())
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(result.current).toEqual(DENIED)

    await act(async () => {
      jest.advanceTimersByTime(5000)
    })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current).toEqual(FULL_ACCESS))
  })

  it('fails closed after a failed settings refresh and removes protected commercial display', async () => {
    const fetchMock = jest.fn(async () => jsonResponse(responseBody(FULL_ACCESS)))
    global.fetch = fetchMock as unknown as typeof fetch

    const hook = renderHook(() => useDeliveryPlatformAccess())
    await waitFor(() => expect(hook.result.current).toEqual(FULL_ACCESS))

    fetchMock.mockImplementation(async () => jsonResponse({ error: 'unavailable' }, 503))
    act(() => settingsChanged())
    await waitFor(() => expect(hook.result.current).toEqual(DENIED), { timeout: 3000 })
    hook.unmount()
    cleanup()

    __resetSharedReadsForTests()
    fetchMock.mockImplementation(async () => jsonResponse(responseBody(FULL_ACCESS)))
    function RestrictedDisplayProbe() {
      const access = useDeliveryPlatformAccess()
      return (
        <span data-testid="restricted-value">
          {access.configure && access.viewCommercialReports ? '22.50%' : 'hidden'}
        </span>
      )
    }
    render(<RestrictedDisplayProbe />)
    await waitFor(() => expect(screen.getByTestId('restricted-value')).toHaveTextContent('22.50%'))

    fetchMock.mockImplementation(async () => jsonResponse({ error: 'unavailable' }, 503))
    act(() => settingsChanged())
    await waitFor(
      () => expect(screen.getByTestId('restricted-value')).toHaveTextContent('hidden'),
      { timeout: 3000 },
    )
  })

  it('fails closed on identity changes and ignores late responses from a previous user or tenant', async () => {
    const calls: Array<{
      userId: string | undefined
      tenantId: string | undefined
      resolve: (body: unknown) => void
    }> = []
    const fetchMock = jest.fn(async () => new Promise<Response>((resolve) => {
      const current = mockSession().data.user as Record<string, unknown>
      calls.push({
        userId: current.id as string | undefined,
        tenantId: current.tenantId as string | undefined,
        resolve: (body) => resolve(jsonResponse(body)),
      })
    }))
    global.fetch = fetchMock as unknown as typeof fetch

    const { result, rerender } = renderHook(() => useDeliveryPlatformAccess())
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ userId: 'user-1', tenantId: 'tenant-1' })
    expect(result.current).toEqual(DENIED)

    mockSession.mockReturnValue(session('user-2', 'tenant-1', 'cashier'))
    rerender()
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1]).toMatchObject({ userId: 'user-2', tenantId: 'tenant-1' })
    expect(result.current).toEqual(DENIED)

    const cashierAccess = {
      ...DENIED,
      takeOrders: true,
      settle: true,
    }
    await act(async () => {
      calls[1].resolve(responseBody(cashierAccess))
      await Promise.resolve()
    })
    await waitFor(() => expect(result.current).toEqual(cashierAccess))

    await act(async () => {
      calls[0].resolve(responseBody(FULL_ACCESS))
      await Promise.resolve()
    })
    expect(result.current).toEqual(cashierAccess)

    mockSession.mockReturnValue(session('user-2', 'tenant-2', 'owner'))
    rerender()
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[2]).toMatchObject({ userId: 'user-2', tenantId: 'tenant-2' })
    expect(result.current).toEqual(DENIED)

    await act(async () => {
      calls[2].resolve(responseBody(FULL_ACCESS))
      await Promise.resolve()
    })
    await waitFor(() => expect(result.current).toEqual(FULL_ACCESS))
  })

  it('revokes all delivery-platform hints while a settings refresh is pending without changing other consumers', async () => {
    const pending = deferred<Response>()
    let calls = 0
    let hold = false
    const fetchMock = jest.fn(async () => {
      calls += 1
      return hold ? pending.promise : jsonResponse(responseBody(FULL_ACCESS))
    })
    global.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderHook(() => ({
      platform: useDeliveryPlatformAccess(),
      genericManageSettings: usePermission('manageSettings'),
    }))
    await waitFor(() => expect(result.current.platform).toEqual(FULL_ACCESS))
    expect(result.current.genericManageSettings).toBe(true)

    hold = true
    const callsBeforeRefresh = calls
    act(() => settingsChanged())
    await waitFor(() => expect(calls).toBeGreaterThan(callsBeforeRefresh), { timeout: 3000 })
    await waitFor(() => expect(result.current.platform).toEqual(DENIED), { timeout: 3000 })
    expect(result.current.genericManageSettings).toBe(true)

    const refreshed = {
      ...FULL_ACCESS,
      viewCommercialReports: false,
    }
    await act(async () => {
      pending.resolve(jsonResponse(responseBody(refreshed)))
      await Promise.resolve()
    })
    await waitFor(() => expect(result.current.platform).toEqual(refreshed))
    expect(result.current.genericManageSettings).toBe(true)
  })

  it('intersects settlement with server settle and cancellation with entry and management authority', async () => {
    async function readPlatform(body: Record<string, unknown>) {
      __resetSharedReadsForTests()
      global.fetch = jest.fn(async () => jsonResponse(body)) as unknown as typeof fetch
      const hook = renderHook(() => useDeliveryPlatformAccess())
      await waitFor(() => expect(hook.result.current.configure).toBe(true))
      const value = hook.result.current
      hook.unmount()
      return value
    }

    const serverSettleDenied = await readPlatform(responseBody({
      ...FULL_ACCESS,
      settle: false,
    }))
    expect(serverSettleDenied.takeOrders).toBe(true)
    expect(serverSettleDenied.settle).toBe(false)

    const deliveryNotAllowed = await readPlatform(responseBody(FULL_ACCESS, {
      allowedOrderTypes: ['dine_in', 'takeaway'],
    }))
    expect(deliveryNotAllowed.takeOrders).toBe(false)
    expect(deliveryNotAllowed.settle).toBe(false)
    expect(deliveryNotAllowed.cancelSubmitted).toBe(false)

    const takeGrantRevoked = await readPlatform(responseBody(FULL_ACCESS, {
      permissions: { ...ALL_PERMISSIONS, takeRestaurantOrders: false },
    }))
    expect(takeGrantRevoked.takeOrders).toBe(false)
    expect(takeGrantRevoked.cancelSubmitted).toBe(false)

    const manageGrantRevoked = await readPlatform(responseBody(FULL_ACCESS, {
      permissions: { ...ALL_PERMISSIONS, manageRestaurantOrders: false },
    }))
    expect(manageGrantRevoked.takeOrders).toBe(true)
    expect(manageGrantRevoked.cancelSubmitted).toBe(false)
  })

  it('removes configure and commercial capabilities when a settings refresh returns revoked access', async () => {
    const fetchMock = jest.fn(async () => jsonResponse(responseBody(FULL_ACCESS)))
    global.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderHook(() => useDeliveryPlatformAccess())
    await waitFor(() => expect(result.current).toEqual(FULL_ACCESS))

    const revoked = {
      ...FULL_ACCESS,
      configure: false,
      viewCommercialReports: false,
    }
    fetchMock.mockImplementation(async () => jsonResponse(responseBody(revoked)))
    act(() => settingsChanged())

    await waitFor(() => expect(result.current.configure).toBe(false), { timeout: 3000 })
    expect(result.current.viewCommercialReports).toBe(false)
  })
})
