import { useEffect } from 'react'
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

const MESSAGES_URL = '/api/chat/conversations/conv-1/messages?limit=50'
const MESSAGES_URL_2 = '/api/chat/conversations/conv-2/messages?limit=50'

function ChatSurface() {
  const chat = useStaffChat()
  const { fetchMessages } = chat

  // The person reads one conversation.
  useEffect(() => {
    useChatStore.getState().setActiveConversation('conv-1')
    void fetchMessages('conv-1')
  }, [fetchMessages])

  const conversation = chat.conversations.find((item) => item.id === 'conv-1')
  return (
    <div>
      <span data-testid="conversation-unread">{conversation?.unreadCount ?? -1}</span>
      <span data-testid="messages-loading">{String(chat.messagesLoading)}</span>
      <span data-testid="message-id">{chat.messages[0]?.id ?? ''}</span>
      <button type="button" data-testid="refresh-list" onClick={() => { void chat.fetchConversations() }}>
        refresh
      </button>
      <button
        type="button"
        data-testid="open-conv-2"
        onClick={() => {
          useChatStore.getState().setActiveConversation('conv-2')
          void chat.fetchMessages('conv-2')
        }}
      >
        open
      </button>
    </div>
  )
}

describe('the refreshes of the staff chat', () => {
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
      if (url === MESSAGES_URL) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ messages: [{ id: 'msg-1', conversationId: 'conv-1' }], hasMore: false }),
        } as Response
      }
      if (url === MESSAGES_URL_2) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ messages: [{ id: 'msg-conv-2', conversationId: 'conv-2' }], hasMore: false }),
        } as Response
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

  /** A message of the server for the conversation on the screen. */
  function messageEvent(id: string, conversationId = 'conv-1'): unknown {
    return {
      type: 'staff-chat',
      action: 'created',
      id,
      tenantId: 'tenant-1',
      data: {
        conversationId,
        senderId: 'user-2',
        senderName: 'Omar Hassan',
        preview: 'Stock arrived',
      },
    }
  }

  it('takes the count of the server when the read is newer than the raise', async () => {
    render(<ChatSurface />)

    await waitFor(() => {
      expect(countFetch('/api/chat/conversations')).toBe(1)
    })
    await waitFor(() => {
      expect(screen.getByTestId('conversation-unread')).toHaveTextContent('3')
    })

    // The person read the conversation in another tab: the server knows it.
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/chat/conversations') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ ...CONVERSATION, unreadCount: 0 }] }),
        } as Response
      }
      if (url === '/api/my/scope') {
        return { ok: true, status: 200, json: async () => scopeAnswer } as Response
      }
      if (url === '/api/chat/unread') {
        return { ok: true, status: 200, json: async () => ({ unreadCount: 0 }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })

    await act(async () => {
      fireEvent.click(screen.getByTestId('refresh-list'))
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    // The count of the server wins: the count of the screen may not stay
    // higher than it for ever.
    expect(countFetch('/api/chat/conversations')).toBe(2)
    expect(screen.getByTestId('conversation-unread')).toHaveTextContent('0')
  })

  it('does not leave the loading of the messages on when a refresh of another conversation is skipped', async () => {
    render(<ChatSurface />)

    await waitFor(() => {
      expect(countFetch(MESSAGES_URL)).toBe(1)
    })

    const socket = await connectedSocket()

    // A message arrives for the conversation on the screen: the read waits
    // for its window of 300 ms.
    await act(async () => {
      socket.serverMessage(messageEvent('msg-2'))
    })

    // The person opens another conversation, and its read is over.
    await act(async () => {
      fireEvent.click(screen.getByTestId('open-conv-2'))
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    await waitFor(() => {
      expect(screen.getByTestId('messages-loading')).toHaveTextContent('false')
    })

    // The window of the first conversation closes now: its read is started
    // and answered, but its answer belongs to a conversation that is not on
    // the screen any more.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500))
    })

    expect(countFetch(MESSAGES_URL)).toBe(2)
    // The loading of the store follows the conversation on the screen.
    expect(screen.getByTestId('messages-loading')).toHaveTextContent('false')
  })

  it('reads the list again once the new scope is known after the scope changed', async () => {
    const pending = deferred<{ data: typeof CONVERSATION[] }>()
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/chat/conversations') {
        const calls = fetchMock.mock.calls.filter(([call]) => String(call) === url).length
        if (calls === 1) {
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

    render(<ChatSurface />)

    await waitFor(() => {
      expect(countFetch('/api/chat/conversations')).toBe(1)
    })
    await waitFor(() => {
      expect(countFetch('/api/my/scope')).toBe(1)
    })

    // The scope of the person is narrowed while the read of the list is on
    // its way.
    scopeAnswer = { mode: 'scoped', branchIds: ['branch-1'] }
    await act(async () => {
      void invalidateMyScope()
    })

    // A refresh of the list is asked for: it waits for the read that is on
    // its way.
    await act(async () => {
      fireEvent.click(screen.getByTestId('refresh-list'))
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    // The read that is on its way answers: the change of the scope
    // cancelled the refresh that was waiting for it.
    await act(async () => {
      pending.resolve({ data: [CONVERSATION] })
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    // The list is read again under the new scope.
    await waitFor(() => {
      expect(countFetch('/api/chat/conversations')).toBe(2)
    })
  })

  it('does not read the messages after the surface is gone', async () => {
    const pending = deferred<{ messages: unknown[]; hasMore: boolean }>()
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === MESSAGES_URL) {
        const calls = fetchMock.mock.calls.filter(([call]) => String(call) === url).length
        if (calls === 2) {
          // The read of the event stays on its way.
          return { ok: true, status: 200, json: async () => pending.promise } as Response
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ messages: [{ id: 'msg-1', conversationId: 'conv-1' }], hasMore: false }),
        } as Response
      }
      if (url === '/api/my/scope') {
        return { ok: true, status: 200, json: async () => scopeAnswer } as Response
      }
      if (url === '/api/chat/conversations') {
        return { ok: true, status: 200, json: async () => ({ data: [CONVERSATION] }) } as Response
      }
      if (url === '/api/chat/unread') {
        return { ok: true, status: 200, json: async () => ({ unreadCount: 0 }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })

    const { unmount } = render(<ChatSurface />)

    await waitFor(() => {
      expect(countFetch(MESSAGES_URL)).toBe(1)
    })

    const socket = await connectedSocket()

    // The first event asks for a read of the messages.
    await act(async () => {
      socket.serverMessage(messageEvent('msg-2'))
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400))
    })
    expect(countFetch(MESSAGES_URL)).toBe(2)

    // A second event asks for another read while the first one is on its
    // way.
    await act(async () => {
      socket.serverMessage(messageEvent('msg-3'))
    })
    await act(async () => {
      pending.resolve({ messages: [{ id: 'msg-1', conversationId: 'conv-1' }], hasMore: false })
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    // The surface is gone: the window of the second event may not read
    // anything any more.
    unmount()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500))
    })

    expect(countFetch(MESSAGES_URL)).toBe(2)
  })
})
