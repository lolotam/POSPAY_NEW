import { act, fireEvent, render, screen } from '@testing-library/react'
import { PrintPreview } from '@/components/print/PrintPreview'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'
import { toast } from '@/components/ui/toast'

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
    info: jest.fn(),
  },
}))

const mockToastError = toast.error as jest.Mock

const CONFLICT_MESSAGE =
  'Print settings were changed by someone else. Reload to see the latest settings.'

function mockJsonResponse(
  body: unknown,
  init?: { status?: number; updatedAt?: string | null }
): Response {
  const status = init?.status ?? 200
  const updatedAt = init?.updatedAt ?? null
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'x-settings-updated-at' ? updatedAt : null,
    } as unknown as Headers,
    json: async () => body,
  } as Response
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('PrintPreview optimistic concurrency', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers({ doNotFake: ['performance'] })
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  it('loads settings on open and autosaves after 500 ms with expectedUpdatedAt from load', async () => {
    const u0 = '2026-12-05T01:00:00.000Z'
    const u1 = '2026-12-05T01:05:00.000Z'

    const fetchMock = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        return mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u0 })
      }
      return mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u1 })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(
      <PrintPreview
        isOpen={true}
        onClose={jest.fn()}
        documentType="receipt"
        title="Test Receipt"
      >
        <div>Preview Content</div>
      </PrintPreview>
    )

    await flushMicrotasks()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/print-settings')

    fireEvent.click(screen.getByLabelText('Toggle print settings'))
    fireEvent.click(screen.getByLabelText('Increase copies'))

    // Before 500 ms, PUT has not fired yet
    await act(async () => {
      jest.advanceTimersByTime(499)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // At 500 ms, autosave sends PUT directly (no extra GET) with only receipt and expectedUpdatedAt = u0
    await act(async () => {
      jest.advanceTimersByTime(1)
    })
    await flushMicrotasks()

    const getCalls = fetchMock.mock.calls.filter(([, init]) => !init?.method || init.method === 'GET')
    expect(getCalls).toHaveLength(1)

    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(putCalls).toHaveLength(1)
    const sentBody = JSON.parse(putCalls[0][1]!.body as string)
    expect(Object.keys(sentBody).sort()).toEqual(['expectedUpdatedAt', 'receipt'])
    expect(sentBody.expectedUpdatedAt).toBe(u0)
    expect(sentBody.receipt.copies).toBe(2)
  })

  it('shows conflict toast and reloads settings on 409 without retrying PUT', async () => {
    const u0 = '2026-12-05T01:00:00.000Z'
    const u1 = '2026-12-05T01:05:00.000Z'
    const reloadedSettings = {
      ...DEFAULT_PRINT_SETTINGS,
      receipt: {
        ...DEFAULT_PRINT_SETTINGS.receipt,
        copies: 4,
      },
    }

    let getCount = 0
    const fetchMock = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        getCount += 1
        // 1st GET: dialog open; 2nd GET: reload after 409
        if (getCount === 1) {
          return mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u0 })
        }
        return mockJsonResponse(reloadedSettings, { status: 200, updatedAt: u1 })
      }
      return mockJsonResponse(
        { error: CONFLICT_MESSAGE, updatedAt: u1 },
        { status: 409 }
      )
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(
      <PrintPreview
        isOpen={true}
        onClose={jest.fn()}
        documentType="receipt"
        title="Test Receipt"
      >
        <div>Preview Content</div>
      </PrintPreview>
    )

    await flushMicrotasks()

    fireEvent.click(screen.getByLabelText('Toggle print settings'))
    fireEvent.click(screen.getByLabelText('Increase copies'))

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    expect(mockToastError).toHaveBeenCalledWith(CONFLICT_MESSAGE)

    // Reload GET ran after the 409 PUT, and no retry PUT was sent
    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(putCalls).toHaveLength(1)
    expect(getCount).toBe(2)

    // Dialog now reflects reloaded copies = 4
    expect(screen.getByLabelText('Copies')).toHaveValue(4)

    // Advance timers further to confirm no automatic retry PUT happens
    await act(async () => {
      jest.advanceTimersByTime(2000)
    })
    await flushMicrotasks()
    const putCallsAfter = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(putCallsAfter).toHaveLength(1)
  })

  it('sends the updatedAt returned by a 200 save on the next autosave', async () => {
    const u0 = '2026-12-05T01:00:00.000Z'
    const u1 = '2026-12-05T01:05:00.000Z'
    const u2 = '2026-12-05T01:10:00.000Z'

    let putCount = 0
    const fetchMock = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        return mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u0 })
      }
      putCount += 1
      return mockJsonResponse(DEFAULT_PRINT_SETTINGS, {
        status: 200,
        updatedAt: putCount === 1 ? u1 : u2,
      })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(
      <PrintPreview
        isOpen={true}
        onClose={jest.fn()}
        documentType="receipt"
        title="Test Receipt"
      >
        <div>Preview Content</div>
      </PrintPreview>
    )

    await flushMicrotasks()

    fireEvent.click(screen.getByLabelText('Toggle print settings'))
    fireEvent.click(screen.getByLabelText('Increase copies'))

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    // Trigger a second edit and wait 500 ms
    fireEvent.click(screen.getByLabelText('Increase copies'))
    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(putCalls).toHaveLength(2)
    expect(JSON.parse(putCalls[0][1]!.body as string).expectedUpdatedAt).toBe(u0)
    expect(JSON.parse(putCalls[1][1]!.body as string).expectedUpdatedAt).toBe(u1)
  })

  it('queues edits made while a PUT is in flight and sends the latest after it resolves with its returned token (T5)', async () => {
    const u0 = '2026-12-05T01:00:00.000Z'
    const u1 = '2026-12-05T01:05:00.000Z'
    const u2 = '2026-12-05T01:10:00.000Z'

    let resolveFirstPut: ((res: Response) => void) | null = null
    let putCount = 0
    const fetchMock = jest.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        return Promise.resolve(mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u0 }))
      }
      putCount += 1
      if (putCount === 1) {
        return new Promise<Response>((resolve) => {
          resolveFirstPut = resolve
        })
      }
      return Promise.resolve(mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u2 }))
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(
      <PrintPreview
        isOpen={true}
        onClose={jest.fn()}
        documentType="receipt"
        title="Test Receipt"
      >
        <div>Preview Content</div>
      </PrintPreview>
    )

    await flushMicrotasks()

    fireEvent.click(screen.getByLabelText('Toggle print settings'))
    fireEvent.click(screen.getByLabelText('Increase copies')) // copies = 2

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    // First PUT is in flight
    expect(putCount).toBe(1)

    // Two quick edits while the first PUT is in flight
    fireEvent.click(screen.getByLabelText('Increase copies')) // copies = 3
    fireEvent.click(screen.getByLabelText('Increase copies')) // copies = 4

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    // Second PUT must wait until the first resolves
    expect(putCount).toBe(1)

    // Resolve first PUT with u1 -> queued edit (copies = 4) sends immediately with u1
    await act(async () => {
      resolveFirstPut!(mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u1 }))
      await Promise.resolve()
    })
    await flushMicrotasks()

    expect(putCount).toBe(2)
    const getCalls = fetchMock.mock.calls.filter(([, init]) => !init?.method || init.method === 'GET')
    expect(getCalls).toHaveLength(1)

    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    const firstBody = JSON.parse(putCalls[0][1]!.body as string)
    const secondBody = JSON.parse(putCalls[1][1]!.body as string)
    expect(Object.keys(firstBody).sort()).toEqual(['expectedUpdatedAt', 'receipt'])
    expect(firstBody.receipt.copies).toBe(2)
    expect(firstBody.expectedUpdatedAt).toBe(u0)
    expect(Object.keys(secondBody).sort()).toEqual(['expectedUpdatedAt', 'receipt'])
    expect(secondBody.receipt.copies).toBe(4)
    expect(secondBody.expectedUpdatedAt).toBe(u1)
  })

  it('drops any queued edit when the in-flight PUT returns 409, shows conflict toast, and reloads (T5)', async () => {
    const u0 = '2026-12-05T01:00:00.000Z'
    const u1 = '2026-12-05T01:05:00.000Z'
    const reloadedSettings = {
      ...DEFAULT_PRINT_SETTINGS,
      receipt: {
        ...DEFAULT_PRINT_SETTINGS.receipt,
        copies: 6,
      },
    }

    let resolveFirstPut: ((res: Response) => void) | null = null
    let getCount = 0
    let putCount = 0
    const fetchMock = jest.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        getCount += 1
        if (getCount === 1) {
          return Promise.resolve(mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u0 }))
        }
        return Promise.resolve(mockJsonResponse(reloadedSettings, { status: 200, updatedAt: u1 }))
      }
      putCount += 1
      return new Promise<Response>((resolve) => {
        resolveFirstPut = resolve
      })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(
      <PrintPreview
        isOpen={true}
        onClose={jest.fn()}
        documentType="receipt"
        title="Test Receipt"
      >
        <div>Preview Content</div>
      </PrintPreview>
    )

    await flushMicrotasks()

    fireEvent.click(screen.getByLabelText('Toggle print settings'))
    fireEvent.click(screen.getByLabelText('Increase copies')) // copies = 2

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()
    expect(putCount).toBe(1)

    // Queue another edit while first PUT is in flight
    fireEvent.click(screen.getByLabelText('Increase copies')) // copies = 3
    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    // First PUT rejects with 409
    await act(async () => {
      resolveFirstPut!(mockJsonResponse({ error: CONFLICT_MESSAGE, updatedAt: u1 }, { status: 409 }))
      await Promise.resolve()
    })
    await flushMicrotasks()

    expect(mockToastError).toHaveBeenCalledWith(CONFLICT_MESSAGE)
    expect(getCount).toBe(2)
    expect(screen.getByLabelText('Copies')).toHaveValue(6)

    // Advance timers to verify the queued edit is never sent
    await act(async () => {
      jest.advanceTimersByTime(2000)
    })
    await flushMicrotasks()
    expect(putCount).toBe(1)
  })

  it('shows reload failure toast and preserves the stale token when reload after 409 fails', async () => {
    const u0 = 'none'
    const u1 = '2026-12-05T01:05:00.000Z'

    let getCount = 0
    const fetchMock = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        getCount += 1
        if (getCount === 1) {
          return mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u0 })
        }
        return mockJsonResponse({ error: 'Server error' }, { status: 500 })
      }
      return mockJsonResponse({ error: CONFLICT_MESSAGE, updatedAt: u1 }, { status: 409 })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(
      <PrintPreview
        isOpen={true}
        onClose={jest.fn()}
        documentType="receipt"
        title="Test Receipt"
      >
        <div>Preview Content</div>
      </PrintPreview>
    )

    await flushMicrotasks()

    fireEvent.click(screen.getByLabelText('Toggle print settings'))
    fireEvent.click(screen.getByLabelText('Increase copies'))

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    expect(mockToastError).toHaveBeenCalledWith(CONFLICT_MESSAGE)
    expect(mockToastError).toHaveBeenCalledWith('Could not reload print settings')

    // Next edit still sends the old 'none' token rather than overwriting
    fireEvent.click(screen.getByLabelText('Increase copies'))
    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(putCalls).toHaveLength(2)
    expect(JSON.parse(putCalls[0][1]!.body as string).expectedUpdatedAt).toBe('none')
    expect(JSON.parse(putCalls[1][1]!.body as string).expectedUpdatedAt).toBe('none')
  })
})
