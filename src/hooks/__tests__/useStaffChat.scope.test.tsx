import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useStaffChat } from '@/hooks/useStaffChat'
import { useChatStore } from '@/lib/stores/chat-store'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import { __resetRealtimeRefreshForTests } from '@/lib/client/realtime-refresh'
import { __resetMyScopeCacheForTests, invalidateMyScope } from '@/hooks/useMyScope'

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { id: 'user-1', tenantId: 'tenant-1', name: 'Amina Saleh' } },
    status: 'authenticated',
  }),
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

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const CONVERSATION = {
  id: 'conv-1',
  type: 'direct',
  name: 'Omar Hassan',
  lastMessageAt: '2026-12-05T11:30:00',
  lastMessagePreview: 'Stock arrived',
  lastMessageSenderName: 'Omar Hassan',
  unreadCount: 3,
  isMuted: false,
  createdAt: '2026-12-01T09:00:00',
  participants: [],
}

function ChatSurface() {
  const chat = useStaffChat()

  return (
    <div>
      <span data-testid="conversation-count">{chat.conversations.length}</span>
      <button type="button" data-testid="refresh-list" onClick={() => { void chat.fetchConversations() }}>
        refresh
      </button>
    </div>
  )
}

describe('the refreshes of the staff chat when the scope changes', () => {
  const originalFetch = global.fetch
  const originalWebSocket = global.WebSocket
  let fetchMock: jest.Mock
  /** The scope of the person, as the server answers it. */
  let scopeAnswer: { mode: string; branchIds?: string[] }

  beforeEach(() => {
    __resetSharedReadsForTests()
    __resetRealtimeRefreshForTests()
    __resetMyScopeCacheForTests()
    global.WebSocket = FakeWebSocket as unknown as typeof WebSocket
    scopeAnswer = { mode: 'company' }
    useChatStore.setState({
      conversations: [],
      activeConversationId: null,
      messages: [],
      totalUnreadCount: 0,
      widgetOpen: false,
      widgetView: 'list',
      loading: false,
      messagesLoading: false,
    })
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/my/scope') {
        return { ok: true, status: 200, json: async () => scopeAnswer } as Response
      }
      if (url === '/api/chat/conversations') {
        return { ok: true, status: 200, json: async () => ({ data: [CONVERSATION] }) } as Response
      }
      if (url === '/api/chat/unread') {
        return { ok: true, status: 200, json: async () => ({ unreadCount: 0 }) } as Response
      }
      if (url === '/api/auth/ws-token') {
        return { ok: true, status: 200, json: async () => ({ token: 'token-1' }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
    global.WebSocket = originalWebSocket
  })

  function countFetch(url: string): number {
    return fetchMock.mock.calls.filter(([input]) => String(input) === url).length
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

  /** A conversation of the person changed: the list is read again. */
  function conversationUpdatedEvent(): unknown {
    return {
      type: 'staff-chat',
      action: 'updated',
      id: 'conv-1',
      tenantId: 'tenant-1',
      data: { conversationId: 'conv-1' },
    }
  }

  it('asks the refresh of the list once more when the scope is narrowed', async () => {
    render(<ChatSurface />)

    await waitFor(() => {
      expect(countFetch('/api/chat/conversations')).toBe(1)
    })

    const socket = await connectedSocket()

    // A conversation changed: the list is read again, and the read waits for
    // its window of 300 ms.
    await act(async () => {
      socket.serverMessage(conversationUpdatedEvent())
    })
    expect(countFetch('/api/chat/conversations')).toBe(1)

    // The scope is narrowed while the window of the refresh is open.
    scopeAnswer = { mode: 'scoped', branchIds: ['branch-1'] }
    await act(async () => {
      void invalidateMyScope()
    })
    await waitFor(() => {
      expect(countFetch('/api/my/scope')).toBe(2)
    })

    // The conversations of the person stay readable under a narrowed scope,
    // so the refresh is asked once more and not dropped.
    await waitFor(() => {
      expect(countFetch('/api/chat/conversations')).toBe(2)
    }, { timeout: 3000 })
  }, 20000)

  it('does not read the list again after the surface is gone', async () => {
    const pending = deferred<{ data: typeof CONVERSATION[] }>()
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/chat/conversations') {
        const calls = fetchMock.mock.calls.filter(([call]) => String(call) === url).length
        if (calls === 1) {
          // The read of the mount is on its way.
          return { ok: true, status: 200, json: async () => pending.promise } as Response
        }
        return { ok: true, status: 200, json: async () => ({ data: [CONVERSATION] }) } as Response
      }
      if (url === '/api/my/scope') {
        return { ok: true, status: 200, json: async () => scopeAnswer } as Response
      }
      if (url === '/api/chat/unread') {
        return { ok: true, status: 200, json: async () => ({ unreadCount: 0 }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })

    const { unmount } = render(<ChatSurface />)

    await waitFor(() => {
      expect(countFetch('/api/chat/conversations')).toBe(1)
    })

    // A refresh of the list is asked for: it waits for the read that is on
    // its way.
    await act(async () => {
      fireEvent.click(screen.getByTestId('refresh-list'))
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(countFetch('/api/chat/conversations')).toBe(1)

    // The scope is narrowed while the read is on its way: the refresh that
    // follows the change waits for the new scope.
    scopeAnswer = { mode: 'scoped', branchIds: ['branch-1'] }
    await act(async () => {
      void invalidateMyScope()
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    // The surface is gone.
    unmount()

    // The read that was on its way answers: the change of the scope
    // cancelled the refresh that was waiting for it.
    await act(async () => {
      pending.resolve({ data: [CONVERSATION] })
      await new Promise((resolve) => setTimeout(resolve, 200))
    })

    // The read that follows the change of the scope does not start: the
    // surface is gone.
    expect(countFetch('/api/chat/conversations')).toBe(1)
  }, 20000)
})
