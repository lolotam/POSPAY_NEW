/**
 * Fix round 1 (P2-2): a query that is off sends nothing.
 *
 * The list of the sales reads the count of the pending filter from the very
 * query it already runs when that filter is on, so the second query is off
 * then. A query that is off must not fetch on mount, must not fetch on a
 * refresh by hand and must not subscribe to the realtime events: a request
 * for rows the screen throws away is a round trip and a full read of the
 * relations of a page nobody reads.
 */
import { act, renderHook } from '@testing-library/react'
import { usePaginatedData } from '../usePaginatedData'

const fetchMock = jest.fn()
const realtimeOptions: { enabled?: boolean }[] = []

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (_refresh: () => void, options: { enabled?: boolean }) => {
    realtimeOptions.push(options)
    return { isRealtime: false }
  },
}))

beforeEach(() => {
  fetchMock.mockReset()
  realtimeOptions.length = 0
  localStorage.clear()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockImplementation(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ data: [], pagination: { page: 1, pageSize: 25, total: 0, totalPages: 0 } }),
  }))
})

describe('a query of usePaginatedData that is off', () => {
  it('sends no request on mount, on a refresh by hand and on a realtime event', async () => {
    const { result } = renderHook(() =>
      usePaginatedData({ endpoint: '/api/sales', entityType: 'sale', enabled: false }),
    )

    await act(async () => {})
    expect(fetchMock).not.toHaveBeenCalled()
    // The subscription of the realtime events is off as well.
    expect(realtimeOptions.at(-1)?.enabled).toBe(false)

    act(() => result.current.refresh())
    await act(async () => {})
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends its request once it is on, and sends none again when it is off', async () => {
    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        usePaginatedData({ endpoint: '/api/sales', entityType: 'sale', enabled }),
      { initialProps: { enabled: false } },
    )

    await act(async () => {})
    expect(fetchMock).not.toHaveBeenCalled()

    rerender({ enabled: true })
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(realtimeOptions.at(-1)?.enabled).toBe(true)

    fetchMock.mockClear()
    rerender({ enabled: false })
    await act(async () => {})
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
