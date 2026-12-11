import { act, renderHook, waitFor } from '@testing-library/react'
import {
  __resetSharedReadsForTests,
  bumpSharedReadContext,
  invalidateSharedReads,
  sharedRead,
} from '@/lib/client/shared-read'
import {
  __resetRealtimeRefreshForTests,
  scheduleRealtimeRefresh,
} from '@/lib/client/realtime-refresh'
import { __resetMyScopeCacheForTests, invalidateMyScope, useMyScope } from '@/hooks/useMyScope'
import { broadcastAuthEvent } from '@/lib/auth/events'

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

describe('the shared read helper', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    __resetSharedReadsForTests()
    __resetRealtimeRefreshForTests()
    __resetMyScopeCacheForTests()
    jest.clearAllMocks()
  })

  afterEach(() => {
    global.fetch = originalFetch
    jest.useRealTimers()
  })

  it('serves one read to everybody who asks for the same thing at the same time', async () => {
    const body = deferred<unknown>()
    global.fetch = jest.fn(async () => jsonResponse(await body.promise)) as unknown as typeof fetch

    const first = sharedRead<{ value: number }>({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    const second = sharedRead<{ value: number }>({ userId: 'u1', tenantId: 't1' }, '/api/thing')

    body.resolve({ value: 7 })
    const [a, b] = await Promise.all([first, second])

    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(a.data).toEqual({ value: 7 })
    expect(b.data).toEqual({ value: 7 })
  })

  it('serves a young answer without asking the server again', async () => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    global.fetch = jest.fn(async () => jsonResponse({ value: 7 })) as unknown as typeof fetch

    await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    jest.advanceTimersByTime(2999)
    await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')

    expect(global.fetch).toHaveBeenCalledTimes(1)
  })

  it('asks again when the answer is older than three seconds', async () => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    global.fetch = jest.fn(async () => jsonResponse({ value: 7 })) as unknown as typeof fetch

    await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    jest.advanceTimersByTime(3001)
    await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')

    expect(global.fetch).toHaveBeenCalledTimes(2)
  })

  it('does not keep a failure: the next caller asks again', async () => {
    global.fetch = jest.fn(async () => jsonResponse({ error: 'boom' }, 500)) as unknown as typeof fetch

    const failed = await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    expect(failed.ok).toBe(false)

    global.fetch = jest.fn(async () => jsonResponse({ value: 7 })) as unknown as typeof fetch
    const retried = await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')

    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(retried.data).toEqual({ value: 7 })
  })

  it('runs one more read when a change arrives while a read is in flight', async () => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    let call = 0
    global.fetch = jest.fn(async () => {
      call += 1
      return jsonResponse(await (call === 1 ? first.promise : second.promise))
    }) as unknown as typeof fetch

    const inFlight = sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    await Promise.resolve()

    // The change arrives after the read started: the read in flight may not
    // carry it, so one more read follows it.
    jest.advanceTimersByTime(100)
    const changed = sharedRead(
      { userId: 'u1', tenantId: 't1' },
      '/api/thing',
      { fresh: true, since: Date.now() },
    )

    first.resolve({ value: 1 })
    second.resolve({ value: 2 })

    await inFlight
    const result = await changed

    expect(global.fetch).toHaveBeenCalledTimes(2)
    expect(result.data).toEqual({ value: 2 })
  })

  it('shares the read in flight when it started after the change', async () => {
    const body = deferred<unknown>()
    global.fetch = jest.fn(async () => jsonResponse(await body.promise)) as unknown as typeof fetch

    const inFlight = sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    await Promise.resolve()

    const changed = sharedRead(
      { userId: 'u1', tenantId: 't1' },
      '/api/thing',
      { fresh: true, since: Date.now() - 1000 },
    )

    body.resolve({ value: 1 })
    await Promise.all([inFlight, changed])

    expect(global.fetch).toHaveBeenCalledTimes(1)
  })

  it('forgets the answers when the session ends', async () => {
    global.fetch = jest.fn(async () => jsonResponse({ value: 7 })) as unknown as typeof fetch

    await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    expect(global.fetch).toHaveBeenCalledTimes(1)

    broadcastAuthEvent('logout', 'company')

    await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    expect(global.fetch).toHaveBeenCalledTimes(2)
  })

  it('forgets the answers when the company changes', async () => {
    global.fetch = jest.fn(async () => jsonResponse({ value: 7 })) as unknown as typeof fetch

    await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    await sharedRead({ userId: 'u1', tenantId: 't2' }, '/api/thing')

    expect(global.fetch).toHaveBeenCalledTimes(2)
  })

  it('forgets the answers when the context of the shell changes', async () => {
    global.fetch = jest.fn(async () => jsonResponse({ value: 7 })) as unknown as typeof fetch

    await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    expect(global.fetch).toHaveBeenCalledTimes(1)

    bumpSharedReadContext()

    await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    expect(global.fetch).toHaveBeenCalledTimes(2)
  })

  it('never serves the answer of one person to another', async () => {
    global.fetch = jest.fn(async (url: RequestInfo | URL) =>
      jsonResponse({ url: String(url) })) as unknown as typeof fetch

    const first = await sharedRead<{ url: string }>({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    const second = await sharedRead<{ url: string }>({ userId: 'u2', tenantId: 't1' }, '/api/thing')

    expect(global.fetch).toHaveBeenCalledTimes(2)
    expect(first.data).toEqual({ url: '/api/thing' })
    expect(second.data).toEqual({ url: '/api/thing' })
  })

  it('drops the cached data and the pending refreshes when the scope is narrowed', async () => {
    let scopeCalls = 0
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/my/scope') {
        scopeCalls += 1
        const body = scopeCalls === 1
          ? { mode: 'company' }
          : { mode: 'scoped', branchIds: ['branch-1'] }
        return { ok: true, status: 200, json: async () => body } as Response
      }
      return { ok: true, status: 200, json: async () => ({ value: 7 }) } as Response
    }) as unknown as typeof fetch

    const { result } = renderHook(() => useMyScope())
    await waitFor(() => {
      expect(result.current.scope?.mode).toBe('company')
    })

    await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    const readsBefore = (global.fetch as jest.Mock).mock.calls.length

    // A refresh that waits for its window.
    const refreshed = jest.fn()
    scheduleRealtimeRefresh('alerts', refreshed)

    await act(async () => {
      await invalidateMyScope()
    })
    await waitFor(() => {
      expect(result.current.scope?.mode).toBe('scoped')
    })

    // The answer read under the old scope is not served any more.
    await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    expect((global.fetch as jest.Mock).mock.calls.length).toBeGreaterThan(readsBefore)

    // The refresh that waited for its window is dropped.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400))
    })
    expect(refreshed).not.toHaveBeenCalled()
  })

  it('forgets every answer when the reads are invalidated', async () => {
    global.fetch = jest.fn(async () => jsonResponse({ value: 7 })) as unknown as typeof fetch

    await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    invalidateSharedReads()
    await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')

    expect(global.fetch).toHaveBeenCalledTimes(2)
  })
})
