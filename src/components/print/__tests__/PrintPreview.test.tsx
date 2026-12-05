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

    // At 500 ms, autosave runs GET + PUT with expectedUpdatedAt = u0
    await act(async () => {
      jest.advanceTimersByTime(1)
    })
    await flushMicrotasks()

    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(putCalls).toHaveLength(1)
    const sentBody = JSON.parse(putCalls[0][1]!.body as string)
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
        // 1st GET: dialog open; 2nd GET: inside saveSettings; 3rd GET: reload after 409
        if (getCount < 3) {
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
    expect(getCount).toBe(3)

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
})
