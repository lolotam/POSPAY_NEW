/**
 * Abort hygiene for the paginated reader (SAL-P02-CAT).
 *
 * A newer read or an unmounted screen cancels the in-flight one: the reader
 * cancels its own request, swallows the AbortError without touching the
 * console or the error state, and never lets the late answer of a cancelled
 * read overwrite fresher rows. A genuine network failure is not an abort and
 * keeps failing loudly.
 */
import { act, renderHook } from '@testing-library/react'
import { usePaginatedData } from '../usePaginatedData'

const fetchMock = jest.fn()

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ isRealtime: false }),
}))

const pageOf = (rows: Array<{ id: string }>) => ({
  ok: true,
  status: 200,
  json: async () => ({
    data: rows,
    pagination: { page: 1, pageSize: 25, total: rows.length, totalPages: 1 },
  }),
})

describe('usePaginatedData abort hygiene', () => {
  const originalFetch = global.fetch
  let errorSpy: jest.SpyInstance

  beforeEach(() => {
    fetchMock.mockReset()
    localStorage.clear()
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
    errorSpy.mockRestore()
  })

  it('aborts the superseded read, ignores its late answer and stays silent', async () => {
    const signals: Array<AbortSignal | undefined> = []
    let releaseStale!: () => void
    const staleGate = new Promise<void>((resolve) => { releaseStale = resolve })
    const staleResponse = staleGate.then(() => pageOf([{ id: 'STALE' }]) as Response)

    fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal)
      return fetchMock.mock.calls.length === 1
        ? staleResponse
        : Promise.resolve(pageOf([{ id: 'FRESH' }]) as Response)
    })

    const { result } = renderHook(() =>
      usePaginatedData<{ id: string }>({ endpoint: '/api/customers', entityType: 'customer' }),
    )
    await act(async () => {})
    expect(signals[0]).toBeDefined()

    await act(async () => { result.current.setPage(2) })
    await act(async () => {})

    expect(fetchMock).toHaveBeenCalledTimes(2)
    // The newer read cancelled the older one instead of leaving it in flight.
    expect(signals[0]?.aborted).toBe(true)
    expect(signals[1]?.aborted).toBe(false)
    expect(result.current.data.map((row) => row.id)).toEqual(['FRESH'])

    // The cancelled read answers late: its rows must not overwrite the fresh
    // ones, and the cancellation must not reach the console or the error.
    await act(async () => { releaseStale() })
    await act(async () => {})

    expect(result.current.data.map((row) => row.id)).toEqual(['FRESH'])
    expect(result.current.error).toBeNull()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('aborts the in-flight read on unmount and stays silent without an error state', async () => {
    let captured: AbortSignal | undefined
    fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      captured = init?.signal
      return new Promise<Response>((_resolve, reject) => {
        captured?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      })
    })

    const { result, unmount } = renderHook(() =>
      usePaginatedData<{ id: string }>({ endpoint: '/api/customers', entityType: 'customer' }),
    )
    await act(async () => {})
    expect(captured).toBeDefined()

    unmount()
    await act(async () => {})
    await act(async () => {})

    expect(captured?.aborted).toBe(true)
    expect(errorSpy).not.toHaveBeenCalled()
    expect(result.current.error).toBeNull()
  })

  it('keeps a genuine network failure loud and sets the error state', async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError('Network down')
    })

    const { result } = renderHook(() =>
      usePaginatedData<{ id: string }>({ endpoint: '/api/customers', entityType: 'customer' }),
    )
    await act(async () => {})
    await act(async () => {})

    expect(result.current.error).toBe('Network down')
    // A real failure is not an abort: the console keeps telling the truth.
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(result.current.loading).toBe(false)
  })
})
