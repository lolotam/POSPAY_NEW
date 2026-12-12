import { act, renderHook, waitFor } from '@testing-library/react'
import {
  __resetMyScopeCacheForTests,
  invalidateMyScope,
  useMyScope,
} from '@/hooks/useMyScope'
import {
  __resetRealtimeRefreshForTests,
  scheduleRealtimeRefresh,
} from '@/lib/client/realtime-refresh'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'

describe('the refreshes that wait for the new scope', () => {
  const originalFetch = global.fetch
  let fetchMock: jest.Mock
  /** The scope of the person, as the server answers it. */
  let scopeAnswer: { mode: string; branchIds?: string[] }

  beforeEach(() => {
    __resetSharedReadsForTests()
    __resetRealtimeRefreshForTests()
    __resetMyScopeCacheForTests()
    scopeAnswer = { mode: 'company' }
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/my/scope') {
        return { ok: true, status: 200, json: async () => scopeAnswer } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('does not ask a refresh once more when the scope is narrowed', async () => {
    const { result } = renderHook(() => useMyScope())
    await waitFor(() => {
      expect(result.current.scope?.mode).toBe('company')
    })

    // A refresh waits for its window of 300 ms.
    const refreshed = jest.fn()
    scheduleRealtimeRefresh('alerts', refreshed)

    // The scope is narrowed while the window is open.
    scopeAnswer = { mode: 'scoped', branchIds: ['branch-1'] }
    await act(async () => {
      await invalidateMyScope()
    })
    await waitFor(() => {
      expect(result.current.scope?.mode).toBe('scoped')
    })

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400))
    })

    // The surface may not read under the narrowed scope: the server would
    // refuse the request, so the refresh is not asked.
    expect(refreshed).not.toHaveBeenCalled()
  })

  it('asks a refresh once more when the scope is the company scope again', async () => {
    scopeAnswer = { mode: 'scoped', branchIds: ['branch-1'] }
    const { result } = renderHook(() => useMyScope())
    await waitFor(() => {
      expect(result.current.scope?.mode).toBe('scoped')
    })

    // A refresh waits for its window of 300 ms.
    const refreshed = jest.fn()
    scheduleRealtimeRefresh('alerts', refreshed)

    // The scope is the company scope again while the window is open.
    scopeAnswer = { mode: 'company' }
    await act(async () => {
      await invalidateMyScope()
    })
    await waitFor(() => {
      expect(result.current.scope?.mode).toBe('company')
    })

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400))
    })

    // The surface may read under the company scope: the refresh is asked
    // once more, so the change it carries is not lost.
    expect(refreshed).toHaveBeenCalledTimes(1)
  })
})
