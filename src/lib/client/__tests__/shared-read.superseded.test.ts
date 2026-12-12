import {
  __resetSharedReadsForTests,
  invalidateSharedRead,
  invalidateSharedReads,
  sharedRead,
} from '@/lib/client/shared-read'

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

describe('a read that was superseded', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    __resetSharedReadsForTests()
    jest.clearAllMocks()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('does not give the answer of an invalidated read to its caller', async () => {
    const body = deferred<unknown>()
    global.fetch = jest.fn(async () => jsonResponse(await body.promise)) as unknown as typeof fetch

    const old = sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    await Promise.resolve()

    // A write changed what the URL answers: the read that is on its way
    // belongs to a context that does not exist any more.
    invalidateSharedRead('/api/thing')

    body.resolve({ value: 1 })
    const result = await old

    // The caller may not write the answer of the old read: the list of the
    // screen may not go back to what it was before the write.
    expect(result.ok).toBe(false)
    expect(result.data).toBeNull()
  })

  it('tells the caller that the read was superseded by the context of the shell', async () => {
    const body = deferred<unknown>()
    global.fetch = jest.fn(async () => jsonResponse(await body.promise)) as unknown as typeof fetch

    const old = sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    await Promise.resolve()

    // The context of the shell changed: the answer belongs to a context that
    // does not exist any more.
    invalidateSharedReads()
    body.resolve({ value: 1 })
    const result = await old

    expect(result.ok).toBe(false)
    expect(result.superseded).toBe('invalidated')
  })

  it('drops the answer when the context changes while the body is being read', async () => {
    const body = deferred<unknown>()
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      // The headers have arrived, the body has not.
      json: async () => body.promise,
    }) as Response) as unknown as typeof fetch

    const old = sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    // Let the headers arrive and the body read begin.
    for (let i = 0; i < 10; i++) await Promise.resolve()

    invalidateSharedReads()
    body.resolve({ value: 'old' })
    const result = await old

    // The caller may not write it, and the next reader asks the server again.
    expect(result.ok).toBe(false)
    expect(result.data).toBeNull()
    const fetchAgain = global.fetch as jest.Mock
    fetchAgain.mockImplementation(async () => jsonResponse({ value: 'new' }))
    const next = await sharedRead({ userId: 'u1', tenantId: 't1' }, '/api/thing')
    expect(next.data).toEqual({ value: 'new' })
  })
})
