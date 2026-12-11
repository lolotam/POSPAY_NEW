import { useEffect } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import { useStaffChat } from '@/hooks/useStaffChat'
import { useChatStore } from '@/lib/stores/chat-store'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import { __resetRealtimeRefreshForTests } from '@/lib/client/realtime-refresh'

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

const CONVERSATION = {
  id: 'conv-1',
  type: 'direct',
  name: 'Omar Hassan',
  lastMessageAt: '2026-12-05T11:30:00',
  lastMessagePreview: 'Stock arrived',
  lastMessageSenderName: 'Omar Hassan',
  unreadCount: 0,
  isMuted: false,
  createdAt: '2026-12-01T09:00:00',
  participants: [],
}

const MESSAGES_URL = '/api/chat/conversations/conv-1/messages?limit=50'

function ChatSurface() {
  const chat = useStaffChat()

  // The person reads one conversation.
  useEffect(() => {
    useChatStore.getState().setActiveConversation('conv-1')
  }, [])

  const conversation = chat.conversations.find((item) => item.id === 'conv-1')
  return (
    <div>
      <span data-testid="unread">{chat.totalUnreadCount}</span>
      <span data-testid="conversation-unread">{conversation?.unreadCount ?? -1}</span>
      <span data-testid="messages">{chat.messages.length}</span>
    </div>
  )
}

describe('the staff chat', () => {
  const originalFetch = global.fetch
  const originalWebSocket = global.WebSocket
  let fetchMock: jest.Mock

  beforeEach(() => {
    __resetSharedReadsForTests()
    __resetRealtimeRefreshForTests()
    FakeWebSocket.instances = []
    global.WebSocket = FakeWebSocket as unknown as typeof WebSocket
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

  it('coalesces staff-chat reads per conversation while retaining every unread increment', async () => {
    render(<ChatSurface />)

    await waitFor(() => {
      expect(countFetch('/api/chat/conversations')).toBe(1)
    })

    const socket = await connectedSocket()

    await act(async () => {
      for (let index = 0; index < 5; index += 1) {
        socket.serverMessage({
          type: 'staff-chat',
          action: 'created',
          id: `msg-${index}` ,
          tenantId: 'tenant-1',
          data: {
            conversationId: 'conv-1',
            senderId: 'user-2',
            senderName: 'Omar Hassan',
            preview: 'Stock arrived',
          },
        })
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    })

    // The five messages of the burst are read once.
    expect(countFetch(MESSAGES_URL)).toBe(1)
    // Every message counts, even when the reads are gathered.
    expect(screen.getByTestId('unread')).toHaveTextContent('5')
    expect(screen.getByTestId('conversation-unread')).toHaveTextContent('5')
    expect(screen.getByTestId('messages')).toHaveTextContent('1')
  })
})
