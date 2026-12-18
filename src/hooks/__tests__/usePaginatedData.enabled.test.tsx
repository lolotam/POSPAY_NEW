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

    // `refresh` returns the promise of the read again, as it did before the
    // option existed, so the call is awaited like any other read.
    await act(async () => { await result.current.refresh() })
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

  it('is not loading when it is off from its very first render', async () => {
    const { result } = renderHook(() =>
      usePaginatedData({ endpoint: '/api/sales', entityType: 'sale', enabled: false }),
    )

    await act(async () => {})
    expect(fetchMock).not.toHaveBeenCalled()
    // A query that is off never loads anything, so a screen that reads
    // `loading` of a query it switched off must not wait for a read that is
    // never sent (fix round 2, P2-3).
    expect(result.current.loading).toBe(false)
  })
})

describe('a query of usePaginatedData that names no enabled at all', () => {
  it('fetches on mount and on a refresh by hand, exactly as it did before the option existed', async () => {
    const { result } = renderHook(() =>
      usePaginatedData({ endpoint: '/api/sales', entityType: 'sale' }),
    )

    await act(async () => {})
    // The option defaults to true: a caller that says nothing about it reads on
    // mount and subscribes to the realtime events, the way it always did.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(realtimeOptions.at(-1)?.enabled).toBe(true)
    expect(result.current.loading).toBe(false)

    await act(async () => { await result.current.refresh() })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('returns the promise of the read, so a caller that awaits it waits for the list', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    fetchMock.mockImplementation(async () => {
      await gate
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [{ id: 'row' }],
          pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
        }),
      }
    })

    const { result } = renderHook(() =>
      usePaginatedData<{ id: string }>({ endpoint: '/api/sales', entityType: 'sale' }),
    )
    await act(async () => {})
    expect(result.current.data).toHaveLength(0)

    let settled = false
    let refreshing: Promise<void> = Promise.resolve()
    await act(async () => {
      refreshing = result.current.refresh().then(() => { settled = true })
      await Promise.resolve()
    })

    // `refresh` was the read itself before the option existed, so a caller that
    // awaited it waited for the list: a collection dialog closes when the list
    // behind it is new, and a seeding button frees its lock once the names it
    // already has are read. The wrapper used to return `undefined` at once
    // (fix round 2, P2-3).
    expect(settled).toBe(false)

    await act(async () => { release(); await refreshing })
    expect(settled).toBe(true)
    expect(result.current.data).toHaveLength(1)
  })
})
