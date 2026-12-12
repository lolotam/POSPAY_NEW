import { act, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { AlertBell } from '@/components/layout/AlertBell'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import { wsClient } from '@/hooks/useWebSocket'
import { __resetRealtimeRefreshForTests } from '@/lib/client/realtime-refresh'

// The navigation config reads the permission helpers, which import next/server.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { id: 'user-1', tenantId: 'tenant-1', role: 'owner' } },
    status: 'authenticated',
  }),
  signOut: jest.fn(() => Promise.resolve()),
}))

/** A socket the test drives: the client never talks to a real server. */
class FakeWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static instances: FakeWebSocket[] = []

  readyState = FakeWebSocket.CONNECTING
  onopen: (() => void) | null = null
  onclose: ((event: { code: number; reason: string }) => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  sent: string[] = []

  constructor(public url: string) {
    FakeWebSocket.instances.push(this)
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(code = 1000, reason = ''): void {
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.({ code, reason })
  }

  open(): void {
    this.readyState = FakeWebSocket.OPEN
    this.onopen?.()
  }

  /** A frame of the server. */
  serverMessage(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) })
  }
}

/** An event stream the test drives. */
class FakeEventSource {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSED = 2
  static instances: FakeEventSource[] = []

  readyState = FakeEventSource.CONNECTING
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null

  constructor(public url: string) {
    FakeEventSource.instances.push(this)
  }

  close(): void {
    this.readyState = FakeEventSource.CLOSED
  }

  open(): void {
    this.readyState = FakeEventSource.OPEN
    this.onopen?.()
  }

  /** A frame of the server. */
  serverMessage(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) })
  }
}

const COMPANY: CompanyContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  tenantName: 'Acme Retail',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const ALERTS_URL = '/api/ai/alerts?all=true&unread=false'

describe('the alerts of the shell', () => {
  const originalFetch = global.fetch
  const originalWebSocket = global.WebSocket
  const originalEventSource = global.EventSource
  let fetchMock: jest.Mock

  beforeAll(() => {
    Element.prototype.getAnimations = () => []
    global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
    if (typeof global.ResizeObserver === 'undefined') {
      global.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    }
    if (typeof performance.getEntriesByType !== 'function') {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: () => [],
      })
    }
  })

  beforeEach(() => {
    __resetSharedReadsForTests()
    __resetRealtimeRefreshForTests()
    FakeWebSocket.instances = []
    FakeEventSource.instances = []
    global.WebSocket = FakeWebSocket as unknown as typeof WebSocket
    global.EventSource = FakeEventSource as unknown as typeof EventSource
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/auth/ws-token') {
        return { ok: true, status: 200, json: async () => ({ token: 'token-1' }) } as Response
      }
      if (url === ALERTS_URL) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: 'alert-1',
                type: 'insight',
                severity: 'low',
                title: 'Slow sales on Tuesday',
                message: '',
                entityType: null,
                entityId: null,
                metadata: null,
                readAt: null,
                dismissedAt: null,
                createdAt: new Date().toISOString(),
              },
            ],
            unreadCount: 1,
          }),
        } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
    global.WebSocket = originalWebSocket
    global.EventSource = originalEventSource
  })

  function countAlerts(): number {
    return fetchMock.mock.calls.filter(([input]) => String(input) === ALERTS_URL).length
  }

  /** The socket of the client, once it is connected and authenticated. */
  async function connectedSocket(): Promise<FakeWebSocket> {
    await waitFor(() => {
      expect(FakeWebSocket.instances.length).toBeGreaterThan(0)
    })
    const socket = FakeWebSocket.instances[FakeWebSocket.instances.length - 1]
    await act(async () => {
      socket.open()
      socket.serverMessage({ type: 'authenticated', userId: 'user-1', mode: 'tenant' })
      // The hook learns that the connection is back on its own poll, and
      // subscribes to the events when it does.
      await new Promise((resolve) => setTimeout(resolve, 350))
    })
    return socket
  }

  it('coalesces ten WS alerts across two bells into one fresh GET within 300ms', async () => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <AlertBell />
        <AlertBell />
      </CompanyContextProvider>,
    )

    // The two bells read the same alerts: one request answers both.
    await waitFor(() => {
      expect(countAlerts()).toBe(1)
    })

    const socket = await connectedSocket()

    await act(async () => {
      for (let index = 0; index < 10; index += 1) {
        socket.serverMessage({
          type: 'ai-alert',
          action: 'updated',
          id: `alert-${index}` ,
          tenantId: 'tenant-1',
        })
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    })

    expect(countAlerts()).toBe(2)
    expect(screen.getAllByRole('button', { name: 'AI Alerts' }).length).toBe(2)
  })

  it('coalesces ten SSE alerts across two bells into one fresh GET within 300ms', async () => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <AlertBell />
        <AlertBell />
      </CompanyContextProvider>
    )

    await waitFor(() => {
      expect(countAlerts()).toBe(1)
    })

    // The client reads over the stream when the socket cannot be used.
    await waitFor(() => {
      expect(wsClient).not.toBeNull()
    })
    act(() => {
      wsClient?.connectSSE()
    })
    await waitFor(() => {
      expect(FakeEventSource.instances.length).toBeGreaterThan(0)
    })
    const source = FakeEventSource.instances[FakeEventSource.instances.length - 1]
    await act(async () => {
      source.open()
      await new Promise((resolve) => setTimeout(resolve, 350))
    })

    await act(async () => {
      for (let index = 0; index < 10; index += 1) {
        source.serverMessage({
          type: 'ai-alert',
          action: 'updated',
          id: 'alert-' + index,
          tenantId: 'tenant-1',
        })
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    })

    expect(countAlerts()).toBe(2)
  })
})
