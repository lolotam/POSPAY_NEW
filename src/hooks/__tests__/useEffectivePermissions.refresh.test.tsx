import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { usePermission } from '@/hooks/usePermission'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'

// The permission helpers import next/server, which the jsdom runtime has no
// Request for.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

const mockSession = jest.fn()

jest.mock('next-auth/react', () => ({
  useSession: () => mockSession(),
}))

// The realtime connection of the tests: the events are given by the test.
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

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('the refresh of the effective permissions', () => {
  const originalFetch = global.fetch
  let fetchMock: jest.Mock

  beforeEach(() => {
    __resetSharedReadsForTests()
    mockDataChangeHandlers.clear()
    mockSession.mockReturnValue({
      data: { user: { id: 'user-1', tenantId: 'tenant-1', role: 'manager' } },
      status: 'authenticated',
    })
    fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ permissions: { managePOS: true, approveRequisitions: false } }),
    }) as Response)
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  function countFetch(url: string): number {
    return fetchMock.mock.calls.filter(([input]) => String(input) === url).length
  }

  /** The event of the server that changes the settings of the company. */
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

  it('lets the read that started later win when a poll joins a read that is older than the change', async () => {
    const first = deferred<{ permissions: Record<string, boolean> }>()
    const second = deferred<{ permissions: Record<string, boolean> }>()
    let call = 0
    fetchMock.mockImplementation(async () => {
      call += 1
      return {
        ok: true,
        status: 200,
        json: async () => (call === 1 ? first.promise : second.promise),
      } as Response
    })

    const { result } = renderHook(() => useEffectivePermissions())
    await waitFor(() => {
      expect(countFetch('/api/role-permissions/effective')).toBe(1)
    })

    // The permissions of the company change: the read that follows the
    // change is asked for.
    act(() => {
      result.current.refresh({ source: 'event', fresh: true, since: Date.now() })
    })
    // The poll of the fallback joins the read that is already on its way.
    act(() => {
      result.current.refresh({ source: 'poll', fresh: false })
    })

    // The old read answers with the grants of before the change.
    await act(async () => {
      first.resolve({ permissions: { managePOS: true, approveRequisitions: true } })
      await Promise.resolve()
    })
    // The read that follows the change answers with the new grants.
    await act(async () => {
      second.resolve({ permissions: { managePOS: true, approveRequisitions: false } })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(result.current.permissions?.approveRequisitions).toBe(false)
    })
    expect(result.current.permissions?.managePOS).toBe(true)
  })

  it('keeps the last known good map when a refresh fails', async () => {
    const { result } = renderHook(() => useEffectivePermissions())

    await waitFor(() => {
      expect(result.current.permissions?.approveRequisitions).toBe(false)
    })

    // The refresh of the map fails.
    fetchMock.mockImplementation(async () => ({
      ok: false,
      status: 503,
      json: async () => ({ error: 'unavailable' }),
    }) as Response)

    await act(async () => {
      result.current.refresh({ source: 'event', fresh: true, since: Date.now() })
      await Promise.resolve()
    })

    // The map that is on the screen stays: the permission that was taken
    // away does not come back through the defaults of the role.
    expect(result.current.permissions?.approveRequisitions).toBe(false)
    expect(result.current.loading).toBe(false)
  })

  it('does not show a revoked action again when the refresh of the permissions fails', async () => {
    function ApproveProbe() {
      const canApprove = usePermission('approveRequisitions')
      return <span data-testid="approve">{String(canApprove)}</span>
    }

    render(<ApproveProbe />)

    await waitFor(() => {
      expect(countFetch('/api/role-permissions/effective')).toBe(1)
    })
    await waitFor(() => {
      expect(screen.getByTestId('approve')).toHaveTextContent('false')
    })

    // The refresh of the map fails.
    fetchMock.mockImplementation(async () => ({
      ok: false,
      status: 503,
      json: async () => ({ error: 'unavailable' }),
    }) as Response)

    // The settings of the company change: the map is read again.
    act(() => {
      settingsChanged()
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400))
    })

    // The action that was revoked stays hidden: the defaults of the role may
    // not bring it back.
    expect(screen.getByTestId('approve')).toHaveTextContent('false')
  })

  it('follows the grant of the company for the collection of the money', async () => {
    // The owner grants createSales to the role: the screen may take the money.
    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ permissions: { createSales: true, takeRestaurantOrders: true } }),
    }) as Response)

    function CollectProbe() {
      const canCollect = usePermission('createSales')
      return <span data-testid="collect">{String(canCollect)}</span>
    }

    render(<CollectProbe />)

    await waitFor(() => {
      expect(screen.getByTestId('collect').textContent).toBe('true')
    })
  })

  it('hides the collection of the money when the owner took createSales from the role', async () => {
    // The map of the server carries the overrides of the company: the
    // permission of the collection is the grant of the owner and not the
    // default of the role of the person.
    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ permissions: { createSales: false, takeRestaurantOrders: true } }),
    }) as Response)

    function CollectProbe() {
      const canCollect = usePermission('createSales')
      return <span data-testid="collect">{String(canCollect)}</span>
    }

    render(<CollectProbe />)

    await waitFor(() => {
      expect(screen.getByTestId('collect').textContent).toBe('false')
    })
  })

  it('marks the map stale when the refresh that follows a change fails, and asks it once more', async () => {
    const { result } = renderHook(() => useEffectivePermissions())

    await waitFor(() => {
      expect(result.current.permissions?.approveRequisitions).toBe(false)
    })
    expect(result.current.stale).toBe(false)

    // The refresh that follows the change of the settings fails.
    fetchMock.mockImplementation(async () => ({
      ok: false,
      status: 500,
      json: async () => ({ error: 'server error' }),
    }) as Response)

    act(() => {
      settingsChanged()
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400))
    })

    // The map that is on the screen stays, and it is marked stale: it may
    // not be the map of the server any more.
    expect(result.current.permissions?.approveRequisitions).toBe(false)
    expect(result.current.stale).toBe(true)

    // The read is asked once more after a short delay.
    await waitFor(() => {
      expect(countFetch('/api/role-permissions/effective')).toBe(3)
    }, { timeout: 5000 })

    // One retry only: a server that keeps refusing does not get more
    // requests.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2000))
    })
    expect(countFetch('/api/role-permissions/effective')).toBe(3)
  }, 20000)

  it('ignores the answer of a previous identity that arrives after the new one', async () => {
    const slowUserOne = deferred<unknown>()
    fetchMock.mockImplementation(async () => {
      const userId = mockSession().data.user.id
      if (userId === 'user-1') return { ok: true, status: 200, json: async () => slowUserOne.promise } as Response
      return {
        ok: true,
        status: 200,
        json: async () => ({ permissions: { managePOS: false, viewReports: true } }),
      } as Response
    })

    const { result, rerender } = renderHook(() => useEffectivePermissions())
    await act(async () => { await Promise.resolve() })

    mockSession.mockReturnValue({
      data: { user: { id: 'user-2', tenantId: 'tenant-1', role: 'manager' } },
      status: 'authenticated',
    })
    rerender()
    await waitFor(() => expect(result.current.permissions).toEqual({ managePOS: false, viewReports: true }))

    // The read of the previous person finishes last: it may not replace the map.
    await act(async () => {
      slowUserOne.resolve({ permissions: { managePOS: true, viewReports: false } })
      await Promise.resolve()
    })
    expect(result.current.permissions).toEqual({ managePOS: false, viewReports: true })
  })
})
