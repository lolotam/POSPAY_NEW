/**
 * Station 1.9c, part C: what the realtime client tells the screens about the
 * scope when a connection is lost and when it comes back.
 *
 * - An SSE stream that is lost drops the cached scope at once, in every state
 *   of the EventSource: it reconnects by itself (CONNECTING) before it gives
 *   up (CLOSED), and an answer read while the stream was up must not stay on
 *   screen while the stream is down. The next open reads it again.
 * - A reconnect that cannot get a token goes to polling the same way every
 *   other lost connection does, and the scope is asked for again when the
 *   network returns.
 */

import {
  WebSocketClient,
  SCOPE_DISCONNECTED_EVENT,
  SCOPE_RECONNECTED_EVENT,
} from '@/lib/websocket/client'

const createdEventSources: FakeEventSource[] = []
const createdSockets: FakeWebSocket[] = []

class FakeEventSource {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2

  readyState: number = FakeEventSource.CONNECTING
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null

  constructor(readonly url: string) {
    createdEventSources.push(this)
  }

  close(): void {
    this.readyState = FakeEventSource.CLOSED
  }
}

class FakeWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3

  readyState: number = FakeWebSocket.CONNECTING
  onopen: (() => void) | null = null
  onclose: ((event: { code: number; reason: string }) => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  readonly sent: string[] = []

  constructor(readonly url: string) {
    createdSockets.push(this)
  }

  send(payload: string): void {
    this.sent.push(payload)
  }

  close(): void {
    this.readyState = FakeWebSocket.CLOSED
  }
}

describe('Station 1.9c part C: the realtime client and the scope', () => {
  const originalEventSource = globalThis.EventSource
  const originalWebSocket = globalThis.WebSocket
  let events: string[] = []

  const record = (event: Event): void => {
    events.push(event.type)
  }

  beforeAll(() => {
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket
  })

  afterAll(() => {
    globalThis.EventSource = originalEventSource
    globalThis.WebSocket = originalWebSocket
  })

  beforeEach(() => {
    events = []
    createdEventSources.length = 0
    createdSockets.length = 0
    window.addEventListener(SCOPE_DISCONNECTED_EVENT, record)
    window.addEventListener(SCOPE_RECONNECTED_EVENT, record)
  })

  afterEach(() => {
    window.removeEventListener(SCOPE_DISCONNECTED_EVENT, record)
    window.removeEventListener(SCOPE_RECONNECTED_EVENT, record)
    jest.useRealTimers()
  })

  it('drops the scope when an open SSE stream is lost while EventSource reconnects, and reads it again when it opens', () => {
    const client = new WebSocketClient({ token: 'token-1' })
    client.connectSSE()

    const source = createdEventSources[0]
    source.readyState = FakeEventSource.OPEN
    source.onopen?.()
    // Nothing was lost yet: a first connection has nothing to revalidate.
    expect(events).toEqual([])

    // The stream is gone and EventSource is reconnecting on its own.
    source.readyState = FakeEventSource.CONNECTING
    source.onerror?.()
    expect(events).toEqual([SCOPE_DISCONNECTED_EVENT])

    // The stream is back: the scope is read again, the automatic
    // reconnection included.
    source.readyState = FakeEventSource.OPEN
    source.onopen?.()
    expect(events).toEqual([SCOPE_DISCONNECTED_EVENT, SCOPE_RECONNECTED_EVENT])
  })

  it('drops the scope and goes to polling when an SSE stream gives up for good', () => {
    const client = new WebSocketClient({ token: 'token-1' })
    client.connectSSE()

    const source = createdEventSources[0]
    source.readyState = FakeEventSource.OPEN
    source.onopen?.()

    source.readyState = FakeEventSource.CLOSED
    source.onerror?.()

    expect(events).toEqual([SCOPE_DISCONNECTED_EVENT, SCOPE_RECONNECTED_EVENT])
    expect(client.getTransport()).toBe('polling')
    expect(client.getStatus()).toBe('disconnected')
  })

  it('goes to polling and asks for the scope again when a reconnect cannot get a token', async () => {
    jest.useFakeTimers()
    const client = new WebSocketClient({
      token: 'token-1',
      reconnectInterval: 10,
      // The refresh fails because the network is down.
      tokenRefresher: async () => null,
    })

    client.connect()
    const socket = createdSockets[0]
    socket.onclose?.({ code: 1006, reason: 'network lost' })
    expect(events).toEqual([SCOPE_DISCONNECTED_EVENT])

    await jest.advanceTimersByTimeAsync(2000)

    // Polling takes over the way it does for every other lost connection, so
    // the protected page is never left empty.
    expect(client.getTransport()).toBe('polling')
    expect(client.getStatus()).toBe('disconnected')
    expect(events).toEqual([SCOPE_DISCONNECTED_EVENT, SCOPE_RECONNECTED_EVENT])

    // The network returns: the scope read that failed while it was down is
    // asked for again.
    window.dispatchEvent(new Event('online'))
    expect(events).toEqual([
      SCOPE_DISCONNECTED_EVENT,
      SCOPE_RECONNECTED_EVENT,
      SCOPE_RECONNECTED_EVENT,
    ])
  })

  it('does not ask for the scope on its own after the client disconnected', async () => {
    jest.useFakeTimers()
    const client = new WebSocketClient({
      token: 'token-1',
      reconnectInterval: 10,
      tokenRefresher: async () => null,
    })

    client.connect()
    const socket = createdSockets[0]
    socket.onclose?.({ code: 1006, reason: 'network lost' })
    await jest.advanceTimersByTimeAsync(2000)

    client.disconnect()
    const before = events.length

    window.dispatchEvent(new Event('online'))
    expect(events.length).toBe(before)
  })
})
