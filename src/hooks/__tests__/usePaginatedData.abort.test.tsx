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
import type { RealtimeRefreshFn } from '../useRealtimeData'
import { STALE_REQUEST_RECOVERY_MS, usePaginatedData } from '../usePaginatedData'

const fetchMock = jest.fn()
let mockRealtimeRefresh: RealtimeRefreshFn | null = null

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (callback: RealtimeRefreshFn) => {
    mockRealtimeRefresh = callback
    return { isRealtime: false }
  },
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
    mockRealtimeRefresh = null
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
    errorSpy.mockRestore()
  })

  it('aborts the superseded read, ignores its late answer and stays silent', async () => {
    const signals: Array<AbortSignal | null | undefined> = []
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

  it('keeps loading while the aborted older read rejects and the newer one is pending', async () => {
    const signals: Array<AbortSignal | null | undefined> = []
    let releaseFresh!: () => void
    const freshGate = new Promise<void>((resolve) => { releaseFresh = resolve })

    fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal)
      if (fetchMock.mock.calls.length === 1) {
        return new Promise<Response>((_resolve, reject) => {
          signals[0]?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          })
        })
      }
      return freshGate.then(() => pageOf([{ id: 'FRESH' }]) as Response)
    })

    const { result } = renderHook(() =>
      usePaginatedData<{ id: string }>({ endpoint: '/api/customers', entityType: 'customer' }),
    )
    await act(async () => {})
    expect(signals[0]).toBeDefined()
    expect(result.current.loading).toBe(true)

    await act(async () => { result.current.setPage(2) })
    // The older read is cancelled and its AbortError is swallowed while the
    // newer read is still gated.
    await act(async () => {})
    expect(signals[0]?.aborted).toBe(true)
    // The screen must not drop into its empty state while the newer read is
    // in flight.
    expect(result.current.loading).toBe(true)
    expect(result.current.data).toEqual([])

    await act(async () => { releaseFresh() })
    await act(async () => {})

    expect(result.current.loading).toBe(false)
    expect(result.current.data.map((row) => row.id)).toEqual(['FRESH'])
    expect(result.current.error).toBeNull()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('aborts the in-flight read on unmount and stays silent without an error state', async () => {
    let captured: AbortSignal | null | undefined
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

  it('never writes the late answer of a read whose query was switched off', async () => {
    const signals: Array<AbortSignal | null | undefined> = []
    let releaseJson!: () => void
    const jsonGate = new Promise<void>((resolve) => { releaseJson = resolve })

    fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal)
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => jsonGate.then(() => ({
          data: [{ id: 'LATE' }],
          pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
        })),
      } as Response)
    })

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        usePaginatedData<{ id: string }>({ endpoint: '/api/customers', entityType: 'customer', enabled }),
      { initialProps: { enabled: true } },
    )
    await act(async () => {})
    expect(signals[0]).toBeDefined()

    rerender({ enabled: false })
    await act(async () => {})
    // Switching off cancels the in-flight read and drops the loading state.
    expect(signals[0]?.aborted).toBe(true)
    expect(result.current.loading).toBe(false)

    // The body answer arrives late: it must never reach the screen, neither
    // its rows nor its pagination, and the cancellation stays silent.
    await act(async () => { releaseJson() })
    await act(async () => {})
    await act(async () => {})

    expect(result.current.data).toEqual([])
    expect(result.current.pagination.total).toBe(0)
    expect(result.current.error).toBeNull()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('keeps a superseded refresh waiting until the replacement chain finishes', async () => {
    const signals: Array<AbortSignal | null | undefined> = []
    let releaseB!: () => void
    const gateB = new Promise<void>((resolve) => { releaseB = resolve })

    fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal)
      const call = fetchMock.mock.calls.length
      if (call === 1) return Promise.resolve(pageOf([]) as Response)
      if (call === 2) {
        // Fetch A: pending until the supersede aborts it.
        return new Promise<Response>((_resolve, reject) => {
          signals[1]?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          })
        })
      }
      // Fetch B: pending until the test releases it with fresher rows.
      return gateB.then(() => pageOf([{ id: 'FRESH_AFTER_SUPERSEDE' }]) as Response)
    })

    const { result } = renderHook(() =>
      usePaginatedData<{ id: string }>({ endpoint: '/api/customers', entityType: 'customer' }),
    )
    await act(async () => {})
    expect(result.current.data).toEqual([])

    let aSettled = false
    let bSettled = false
    let p1: Promise<void> = Promise.resolve()
    await act(async () => {
      p1 = result.current.refresh().then(() => { aSettled = true })
    })
    expect(signals[1]).toBeDefined()

    await act(async () => {
      void result.current.refresh().then(() => { bSettled = true })
    })
    await act(async () => {})
    await act(async () => {})

    // Fetch A was cancelled and the replacement is still pending: the first
    // caller must keep waiting for the chain that replaces it, so a dialog
    // awaiting its refresh never closes before the list updates.
    expect(signals[1]?.aborted).toBe(true)
    expect(aSettled).toBe(false)
    expect(bSettled).toBe(false)

    await act(async () => { releaseB() })
    await act(async () => {})
    await act(async () => {})

    expect(bSettled).toBe(true)
    await act(async () => { await p1 })
    expect(aSettled).toBe(true)
    expect(result.current.data.map((row) => row.id)).toEqual(['FRESH_AFTER_SUPERSEDE'])
    expect(result.current.loading).toBe(false)
    expect(result.current.error).toBeNull()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('resolves a pending refresh promptly when the query is switched off', async () => {
    const signals: Array<AbortSignal | null | undefined> = []

    fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal)
      if (fetchMock.mock.calls.length === 1) return Promise.resolve(pageOf([]) as Response)
      // The network never answers this read: like a real fetch, only the
      // abort ends it, rejecting the request with AbortError.
      return new Promise<Response>((_resolve, reject) => {
        signals[1]?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      })
    })

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        usePaginatedData<{ id: string }>({ endpoint: '/api/customers', entityType: 'customer', enabled }),
      { initialProps: { enabled: true } },
    )
    await act(async () => {})

    let settled = false
    await act(async () => {
      void result.current.refresh().then(() => { settled = true })
    })
    expect(signals[1]).toBeDefined()

    rerender({ enabled: false })
    await act(async () => {})
    await act(async () => {})

    // The cancellation must resolve the waiting caller, never hang it.
    expect(signals[1]?.aborted).toBe(true)
    expect(settled).toBe(true)
    expect(result.current.loading).toBe(false)
    expect(result.current.error).toBeNull()
    expect(errorSpy).not.toHaveBeenCalled()
    // Nothing else ever answers: the list stays empty.
    expect(result.current.data).toEqual([])
  })

  it('resolves a pending refresh promptly when the screen unmounts', async () => {
    const signals: Array<AbortSignal | null | undefined> = []

    fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal)
      if (fetchMock.mock.calls.length === 1) return Promise.resolve(pageOf([]) as Response)
      // The network never answers this read: like a real fetch, only the
      // abort ends it, rejecting the request with AbortError.
      return new Promise<Response>((_resolve, reject) => {
        signals[1]?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      })
    })

    const { result, unmount } = renderHook(() =>
      usePaginatedData<{ id: string }>({ endpoint: '/api/customers', entityType: 'customer' }),
    )
    await act(async () => {})

    let settled = false
    await act(async () => {
      void result.current.refresh().then(() => { settled = true })
    })
    expect(signals[1]).toBeDefined()

    unmount()
    await act(async () => {})
    await act(async () => {})

    expect(signals[1]?.aborted).toBe(true)
    expect(settled).toBe(true)
    expect(result.current.error).toBeNull()
    expect(errorSpy).not.toHaveBeenCalled()
    // Nothing else ever answers: the list stays empty.
    expect(result.current.data).toEqual([])
  })

  it('coalesces realtime bursts during a refresh without aborting it', async () => {
    const signals: Array<AbortSignal | null | undefined> = []
    let releaseRefresh!: () => void
    let releaseRealtime!: () => void
    const gateRefresh = new Promise<void>((resolve) => { releaseRefresh = resolve })
    const gateRealtime = new Promise<void>((resolve) => { releaseRealtime = resolve })

    fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal)
      const call = fetchMock.mock.calls.length
      if (call === 1) return Promise.resolve(pageOf([]) as Response)
      if (call === 2) return gateRefresh.then(() => pageOf([{ id: 'ROW_FROM_REFRESH' }]) as Response)
      return gateRealtime.then(() => pageOf([{ id: 'ROW_FROM_REALTIME' }]) as Response)
    })

    const { result } = renderHook(() =>
      usePaginatedData<{ id: string }>({ endpoint: '/api/customers', entityType: 'customer' }),
    )
    await act(async () => {})
    expect(result.current.data).toEqual([])

    let settled = false
    await act(async () => {
      void result.current.refresh().then(() => { settled = true })
    })
    expect(signals[1]).toBeDefined()

    // Two rapid WebSocket bursts while the read of the caller is in flight.
    await act(async () => {
      mockRealtimeRefresh?.()
      mockRealtimeRefresh?.()
    })
    await act(async () => {})

    // The bursts coalesce behind the in-flight read: it is not aborted, and
    // no follow-up starts while the foreground read is still running.
    expect(signals[1]?.aborted).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(settled).toBe(false)

    await act(async () => { releaseRefresh() })
    await act(async () => {})
    await act(async () => {})

    // The caller resolves as soon as its own read settles — while exactly one
    // coalesced follow-up read is still running.
    expect(settled).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(signals[2]?.aborted).toBe(false)
    expect(result.current.data.map((row) => row.id)).toEqual(['ROW_FROM_REFRESH'])

    await act(async () => { releaseRealtime() })
    await act(async () => {})
    await act(async () => {})

    expect(result.current.data.map((row) => row.id)).toEqual(['ROW_FROM_REALTIME'])
    expect(result.current.loading).toBe(false)
    expect(result.current.error).toBeNull()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('resolves a pending refresh promptly on switch-off even when json() ignores the abort', async () => {
    const signals: Array<AbortSignal | null | undefined> = []
    let releaseJson!: () => void
    const gateJson = new Promise<void>((resolve) => { releaseJson = resolve })

    fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal)
      const call = fetchMock.mock.calls.length
      if (call === 1) return Promise.resolve(pageOf([]) as Response)
      // The body of this answer ignores the abort signal: json() stays
      // pending until the test releases it, the way a wedged body reader
      // would.
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => gateJson.then(() => ({
          data: [{ id: 'LATE_IGNORED' }],
          pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
        })),
      } as Response)
    })

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        usePaginatedData<{ id: string }>({ endpoint: '/api/customers', entityType: 'customer', enabled }),
      { initialProps: { enabled: true } },
    )
    await act(async () => {})
    expect(result.current.data).toEqual([])

    let settled = false
    await act(async () => {
      void result.current.refresh().then(() => { settled = true })
    })
    expect(signals[1]).toBeDefined()

    rerender({ enabled: false })
    await act(async () => {})
    await act(async () => {})

    // The caller must not wait for the wedged body: the abort race settles it.
    expect(signals[1]?.aborted).toBe(true)
    expect(settled).toBe(true)
    expect(result.current.loading).toBe(false)
    expect(result.current.error).toBeNull()
    expect(errorSpy).not.toHaveBeenCalled()

    await act(async () => { releaseJson() })
    await act(async () => {})
    await act(async () => {})

    // The late rows of the cancelled read stay unseen.
    expect(result.current.data).toEqual([])
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('recovers from a wedged request once STALE_REQUEST_RECOVERY_MS elapses while the hung fetch never settles', async () => {
    const signals: Array<AbortSignal | null | undefined> = []
    let now = 1_000_000
    const nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      // Fetch 1 (mount) settles; Fetch 2 (the refresh) wedges forever and
      // ignores its abort signal, the way a hung proxy would.
      fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
        signals.push(init?.signal)
        const call = fetchMock.mock.calls.length
        if (call === 1) return Promise.resolve(pageOf([]) as Response)
        if (call === 2) return new Promise<Response>(() => {})
        return Promise.resolve(pageOf([{ id: 'RECOVERED' }]) as Response)
      })

      const { result } = renderHook(() =>
        usePaginatedData<{ id: string }>({ endpoint: '/api/customers', entityType: 'customer' }),
      )
      await act(async () => {})
      expect(result.current.data).toEqual([])

      // The wedged request starts at `t = now`.
      await act(async () => {
        void result.current.refresh()
      })
      expect(signals[1]).toBeDefined()
      expect(fetchMock).toHaveBeenCalledTimes(2)

      // One tick below the threshold the burst still only coalesces.
      now += STALE_REQUEST_RECOVERY_MS - 1
      await act(async () => { mockRealtimeRefresh?.() })
      await act(async () => {})

      expect(signals[1]?.aborted).toBe(false)
      expect(fetchMock).toHaveBeenCalledTimes(2)

      // At the threshold the next tick aborts the wedged read and replaces it.
      now += 1
      await act(async () => { mockRealtimeRefresh?.() })
      await act(async () => {})
      await act(async () => {})

      expect(signals[1]?.aborted).toBe(true)
      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(signals[2]?.aborted).toBe(false)
      expect(result.current.data.map((row) => row.id)).toEqual(['RECOVERED'])
      expect(result.current.loading).toBe(false)
      expect(result.current.error).toBeNull()
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('keeps an awaited refresh pending until its stale replacement resolves', async () => {
    const signals: Array<AbortSignal | null | undefined> = []
    let now = 2_000_000
    const nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      let releaseReplacement!: () => void
      const gateReplacement = new Promise<void>((resolve) => { releaseReplacement = resolve })

      fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
        signals.push(init?.signal)
        const call = fetchMock.mock.calls.length
        if (call === 1) return Promise.resolve(pageOf([]) as Response)
        if (call === 2) return new Promise<Response>(() => {})
        return gateReplacement.then(() => pageOf([{ id: 'RECOVERED_ROWS' }]) as Response)
      })

      const { result } = renderHook(() =>
        usePaginatedData<{ id: string }>({ endpoint: '/api/customers', entityType: 'customer' }),
      )
      await act(async () => {})
      expect(result.current.data).toEqual([])

      let settled = false
      await act(async () => {
        void result.current.refresh().then(() => { settled = true })
      })
      expect(signals[1]).toBeDefined()

      // Past the threshold the next realtime tick replaces the wedged read.
      now += STALE_REQUEST_RECOVERY_MS
      await act(async () => { mockRealtimeRefresh?.() })
      await act(async () => {})
      await act(async () => {})

      expect(signals[1]?.aborted).toBe(true)
      expect(fetchMock).toHaveBeenCalledTimes(3)
      // THE CONTRACT: a caller that awaited the wedged refresh must not see it
      // complete while the replacement that recovers its read is still pending
      // — a payment dialog must close on the recovered rows, not on the abort.
      expect(settled).toBe(false)

      await act(async () => { releaseReplacement() })
      await act(async () => {})
      await act(async () => {})

      expect(settled).toBe(true)
      expect(result.current.data.map((row) => row.id)).toEqual(['RECOVERED_ROWS'])
      expect(result.current.loading).toBe(false)
      expect(result.current.error).toBeNull()
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('completes an awaited refresh from a successful slow read under continuous disconnected polling', async () => {
    const pollMs = 15_000
    const responseMs = 20_000
    const signals: Array<AbortSignal | null | undefined> = []
    const payloadsRead: string[] = []
    const refreshCompletions: Array<string | undefined> = []
    const onPoll = jest.fn(() => mockRealtimeRefresh?.({ source: 'poll', fresh: false }))

    jest.useFakeTimers()
    let polling: ReturnType<typeof setInterval> | undefined
    try {
      fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
        signals.push(init?.signal)
        const attempt = signals.length - 1
        if (attempt === 0) return Promise.resolve(pageOf([{ id: 'BEFORE_REFRESH' }]))

        const id = 'GET_' + attempt
        const response = pageOf([{ id }])
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            resolve({
              ...response,
              json: async () => {
                payloadsRead.push(id)
                return response.json()
              },
            })
          }, responseMs)

          // The first two cancelled responses can still arrive from a buffered
          // read. Subsequent GETs reject on abort like a live transport.
          if (attempt > 2) {
            init?.signal?.addEventListener('abort', () => {
              clearTimeout(timer)
              reject(new DOMException('The operation was aborted.', 'AbortError'))
            }, { once: true })
          }
        })
      })

      const { result } = renderHook(() =>
        usePaginatedData<{ id: string }>({ endpoint: '/api/sales', entityType: 'sale' }),
      )
      const advance = async (ms: number) => {
        await act(async () => { await jest.advanceTimersByTimeAsync(ms) })
      }
      await act(async () => {})
      expect(result.current.data).toEqual([{ id: 'BEFORE_REFRESH' }])

      await act(async () => {
        void result.current.refresh().then(() => {
          refreshCompletions.push(payloadsRead.at(-1))
        })
      })
      expect(signals).toHaveLength(2)
      polling = setInterval(onPoll, pollMs)

      await advance(pollMs - 1)
      expect(signals[1]?.aborted).toBe(false)
      await advance(1)
      expect(signals[1]?.aborted).toBe(true)
      expect(signals).toHaveLength(3)
      expect(refreshCompletions).toEqual([])

      await advance(pollMs)
      expect(signals[2]?.aborted).toBe(true)
      expect(signals).toHaveLength(4)
      expect(refreshCompletions).toEqual([])

      // At 35s both cancelled responses have arrived. The next GET is still
      // in flight, and neither stale payload can update the list or the caller.
      await advance(responseMs - pollMs)
      expect(result.current.data).toEqual([{ id: 'BEFORE_REFRESH' }])
      expect(refreshCompletions).toEqual([])

      // Advance through four uninterrupted polls. Each replacement has its
      // own 20s response clock, so perpetual 15s aborts cannot pass this bound.
      await advance(4 * pollMs - (pollMs + responseMs))
      expect(onPoll).toHaveBeenCalledTimes(4)
      expect(refreshCompletions).toEqual([expect.stringMatching(/^GET_[3-9]\d*$/)])
      expect(result.current.data).toEqual([{ id: refreshCompletions[0] }])
      expect(result.current.error).toBeNull()
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      clearInterval(polling)
      jest.useRealTimers()
    }
  })

  it('reports a bounded failure for repeated unending reads and permits a successful retry', async () => {
    const pollMs = 15_000
    const signals: Array<AbortSignal | null | undefined> = []
    const refreshCompleted = jest.fn()
    let canRead = false

    jest.useFakeTimers()
    let polling: ReturnType<typeof setInterval> | undefined
    try {
      fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
        signals.push(init?.signal)
        if (signals.length === 1) return Promise.resolve(pageOf([]))
        if (canRead) return Promise.resolve(pageOf([{ id: 'AFTER_RETRY' }]))
        return new Promise<Response>(() => {})
      })

      const { result } = renderHook(() =>
        usePaginatedData<{ id: string }>({ endpoint: '/api/sales', entityType: 'sale' }),
      )
      const advancePoll = async () => {
        await act(async () => { await jest.advanceTimersByTimeAsync(pollMs) })
      }
      await act(async () => {})
      await act(async () => {
        void result.current.refresh().then(refreshCompleted, refreshCompleted)
      })
      expect(signals).toHaveLength(2)
      polling = setInterval(() => mockRealtimeRefresh?.({ source: 'poll', fresh: false }), pollMs)

      await advancePoll()
      expect(signals[1]?.aborted).toBe(true)
      expect(signals).toHaveLength(3)
      expect(refreshCompleted).not.toHaveBeenCalled()

      await advancePoll()
      expect(signals[2]?.aborted).toBe(true)
      expect(signals).toHaveLength(4)
      expect(refreshCompleted).not.toHaveBeenCalled()
      expect(result.current.error).toBeNull()

      // Every transport remains stalled, including after its cancellation. The
      // caller must get an observable failure within six polls of its refresh.
      for (let tick = 2; tick < 6 && refreshCompleted.mock.calls.length === 0; tick += 1) {
        await advancePoll()
      }
      expect(refreshCompleted).toHaveBeenCalledTimes(1)
      expect(result.current.error).toEqual(expect.stringMatching(/\S/))
      expect(result.current.data).toEqual([])

      canRead = true
      const retryCompleted = jest.fn()
      await act(async () => {
        void result.current.refresh().then(retryCompleted, retryCompleted)
      })
      expect(retryCompleted).toHaveBeenCalledWith(undefined)
      expect(result.current.data).toEqual([{ id: 'AFTER_RETRY' }])
      expect(result.current.error).toBeNull()
      expect(result.current.loading).toBe(false)
    } finally {
      clearInterval(polling)
      jest.useRealTimers()
    }
  })

  it('does not extend a settled refresh when ordinary websocket events arrive after success', async () => {
    const signals: Array<AbortSignal | null | undefined> = []
    let releaseFollowUp!: () => void
    const gateFollowUp = new Promise<void>((resolve) => { releaseFollowUp = resolve })

    fetchMock.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal)
      const call = fetchMock.mock.calls.length
      if (call === 1) return Promise.resolve(pageOf([]) as Response)
      if (call === 2) return Promise.resolve(pageOf([{ id: 'ROW_FROM_REFRESH' }]) as Response)
      return gateFollowUp.then(() => pageOf([{ id: 'ROW_FROM_WS' }]) as Response)
    })

    const { result } = renderHook(() =>
      usePaginatedData<{ id: string }>({ endpoint: '/api/customers', entityType: 'customer' }),
    )
    await act(async () => {})

    let settled = false
    await act(async () => {
      void result.current.refresh().then(() => { settled = true })
    })
    await act(async () => {})
    await act(async () => {})

    // The read of the caller succeeded: its await has already completed.
    expect(settled).toBe(true)
    expect(result.current.data.map((row) => row.id)).toEqual(['ROW_FROM_REFRESH'])

    // Ordinary websocket events after success gather into one follow-up read,
    // but they must not extend the await that already completed.
    await act(async () => {
      mockRealtimeRefresh?.()
      mockRealtimeRefresh?.()
    })
    await act(async () => {})
    await act(async () => {})

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(settled).toBe(true)
    expect(result.current.error).toBeNull()
    expect(errorSpy).not.toHaveBeenCalled()

    await act(async () => { releaseFollowUp() })
    await act(async () => {})
    await act(async () => {})

    expect(result.current.data.map((row) => row.id)).toEqual(['ROW_FROM_WS'])
    expect(result.current.loading).toBe(false)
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
