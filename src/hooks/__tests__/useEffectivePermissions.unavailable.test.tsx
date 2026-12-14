import { act, renderHook, waitFor } from '@testing-library/react'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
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



/**
 * SEC-PERM-2: while the server answers 503 (the overrides of the company are
 * unknown), the read is retried until a map arrives, so the screen picks the
 * permissions up again as soon as the server recovers.
 */
describe('the effective permissions while the server answers 503', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.useFakeTimers()
    __resetSharedReadsForTests()
    mockSession.mockReturnValue({
      data: { user: { id: 'user-1', tenantId: 'tenant-1', role: 'manager' } },
      status: 'authenticated',
    })
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  it('keeps reading every few seconds and applies the map once the server answers', async () => {
    let answers503 = 2
    const fetchMock = jest.fn(async () =>
      answers503-- > 0
        ? ({ ok: false, status: 503, json: async () => ({ error: 'Permissions are temporarily unavailable' }) } as Response)
        : ({ ok: true, status: 200, json: async () => ({ permissions: { viewReports: false } }) } as Response)
    )
    global.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderHook(() => useEffectivePermissions())
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(result.current.permissions).toBeNull()

    await act(async () => { jest.advanceTimersByTime(5000) })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await act(async () => { jest.advanceTimersByTime(5000) })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))

    await waitFor(() => expect(result.current.permissions).toEqual({ viewReports: false }))
    await act(async () => { jest.advanceTimersByTime(20000) })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})
