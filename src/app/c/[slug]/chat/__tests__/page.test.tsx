import { act, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

let currentPathname = '/c/acme/chat'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => currentPathname,
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        name: 'Amina Saleh',
        tenantSlug: 'acme',
        businessType: 'retail',
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('@/hooks/useWebSocket', () => ({
  useWebSocket: () => ({ status: 'connected' }),
  useDataChange: jest.fn(),
}))

import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import ChatPage from '@/app/c/[slug]/chat/page'
import { ChatHub } from '@/components/chat/ChatHub'
import { useChatStore, type ChatConversation, type ChatMessage } from '@/lib/stores/chat-store'

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver and element visibility, which the ui-sdk Modal uses.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (!globalThis.crypto?.randomUUID) {
    Object.defineProperty(globalThis, 'crypto', {
      value: {
        ...(globalThis.crypto || {}),
        randomUUID: () => 'uuid-test-1',
      },
    })
  }
})

const CONVERSATIONS: ChatConversation[] = [
  {
    id: 'conv-1',
    type: 'direct',
    name: 'Omar Hassan',
    lastMessageAt: '2026-12-05T11:30:00',
    lastMessagePreview: 'Stock arrived',
    lastMessageSenderName: 'Omar Hassan',
    unreadCount: 2,
    isMuted: false,
    createdAt: '2026-12-01T09:00:00',
    participants: [
      { userId: 'user-1', name: 'Amina Saleh', email: 'amina@acme.test', role: 'owner', chatRole: 'member' },
      { userId: 'user-2', name: 'Omar Hassan', email: 'omar@acme.test', role: 'manager', chatRole: 'member' },
    ],
  },
  {
    id: 'conv-2',
    type: 'group',
    name: 'Cashier Team',
    lastMessageAt: '2026-12-05T10:00:00',
    lastMessagePreview: 'Shift handover ready',
    lastMessageSenderName: 'Laila',
    unreadCount: 0,
    isMuted: false,
    createdAt: '2026-12-01T09:00:00',
    participants: [
      { userId: 'user-1', name: 'Amina Saleh', email: 'amina@acme.test', role: 'owner', chatRole: 'admin' },
      { userId: 'user-3', name: 'Laila Noor', email: 'laila@acme.test', role: 'cashier', chatRole: 'member' },
    ],
  },
]

const CONV_1_MESSAGES: ChatMessage[] = [
  {
    id: 'msg-1',
    conversationId: 'conv-1',
    senderId: 'user-2',
    senderName: 'Omar Hassan',
    content: 'Stock arrived at warehouse',
    messageType: 'text',
    isDeleted: false,
    isEdited: false,
    createdAt: '2026-12-05T11:30:00',
  },
]

// Set when a test creates a conversation; the next list fetch then includes it.
let createdConversation: ChatConversation | null = null
const NEW_CONVERSATION: ChatConversation = {
  ...CONVERSATIONS[0],
  id: 'conv-new',
  name: 'Omar Hassan (new thread)',
  lastMessagePreview: null,
  lastMessageSenderName: null,
  unreadCount: 0,
}

function createFetchMock() {
  return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/chat/conversations' && (!init?.method || init.method === 'GET')) {
      return { ok: true, status: 200, json: async () => ({ data: createdConversation ? [...CONVERSATIONS, createdConversation] : CONVERSATIONS }) } as Response
    }
    if (url === '/api/chat/unread') {
      return { ok: true, status: 200, json: async () => ({ unreadCount: 2 }) } as Response
    }
    if (url === '/api/ai/status') {
      return { ok: true, status: 200, json: async () => ({ enabled: true }) } as Response
    }
    if (url === '/api/chat/conversations/conv-1/messages?limit=50') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ messages: CONV_1_MESSAGES, hasMore: false }),
      } as Response
    }
    if (url === '/api/chat/conversations/conv-new/messages?limit=50') {
      return { ok: true, status: 200, json: async () => ({ messages: [], hasMore: false }) } as Response
    }
    if (url === '/api/chat/conversations/conv-new/read' && init?.method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
    }
    if (url === '/api/chat/conversations/conv-1/read' && init?.method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
    }
    if (url === '/api/chat/conversations/conv-1/messages' && init?.method === 'POST') {
      const body = JSON.parse(init.body as string) as { content: string }
      return {
        ok: true,
        status: 201,
        json: async () => ({
          id: 'msg-2',
          conversationId: 'conv-1',
          senderId: 'user-1',
          senderName: 'Amina Saleh',
          content: body.content,
          messageType: 'text',
          isDeleted: false,
          isEdited: false,
          createdAt: '2026-12-05T11:55:00',
        }),
      } as Response
    }
    if (url === '/api/chat/conversations' && init?.method === 'POST') {
      createdConversation = NEW_CONVERSATION
      return { ok: true, status: 200, json: async () => ({ conversationId: 'conv-new' }) } as Response
    }
    if (url === '/api/users/directory') {
      return {
        ok: true,
        status: 200,
        json: async () => [
          { id: 'user-1', name: 'Amina Saleh', role: 'owner' },
          { id: 'user-2', name: 'Omar Hassan', role: 'manager' },
        ],
      } as Response
    }
    if (url === '/api/ai/chat' && init?.method === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ response: 'Today sales are **120 KWD**.' }),
      } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}



describe('ChatPage and ChatHub', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date('2026-12-05T12:00:00'),
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    })
    // The ui-sdk Modal reads performance entries; jsdom and the fake clock do not provide them.
    if (typeof performance.getEntriesByType !== 'function') {
      Object.defineProperty(performance, 'getEntriesByType', { configurable: true, writable: true, value: () => [] })
    }
    jest.clearAllMocks()
    __resetSharedReadsForTests()
    currentPathname = '/c/acme/chat'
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
    createdConversation = null
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  it('renders conversation list on ChatPage and loads messages and marks read when selecting a conversation', async () => {
    const user = userEvent.setup({ delay: null })
    render(<ChatPage />)

    expect(screen.getByRole('heading', { level: 1, name: 'Chat' })).toBeInTheDocument()
    expect(await screen.findByText('Omar Hassan')).toBeInTheDocument()
    expect(screen.getByText('Cashier Team')).toBeInTheDocument()
    expect(screen.getByText('Select a conversation')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Omar Hassan/ }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/chat/conversations/conv-1/messages?limit=50')
      expect(global.fetch).toHaveBeenCalledWith('/api/chat/conversations/conv-1/read', { method: 'POST' })
    })

    expect(await screen.findByText('Stock arrived at warehouse')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Omar Hassan' })).toBeInTheDocument()
  })

  it('sends a message on ChatPage with POST /api/chat/conversations/[id]/messages and JSON payload', async () => {
    const user = userEvent.setup({ delay: null })
    render(<ChatPage />)

    await user.click(await screen.findByRole('button', { name: /Omar Hassan/ }))
    await screen.findByText('Stock arrived at warehouse')

    const input = screen.getByPlaceholderText('Type a message...')
    await user.type(input, 'Received, thank you!{Enter}')

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/chat/conversations/conv-1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'Received, thank you!' }),
      })
    })

    expect(await screen.findByText('Received, thank you!')).toBeInTheDocument()
  })

  it('opens NewChatModal from ChatPage and fetches staff users', async () => {
    const user = userEvent.setup({ delay: null })
    render(<ChatPage />)

    await screen.findByText('Omar Hassan')
    await user.click(screen.getByRole('button', { name: 'New Chat' }))

    expect(await screen.findByRole('heading', { name: 'New Chat' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Direct Message' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Group Chat' })).toBeInTheDocument()

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/users/directory')
    })
  })

  it.each([
    '/c/acme/pos',
    '/c/acme/pos/daily-summary',
    '/c/acme/restaurant/orders',
    '/c/acme/restaurant/orders/123',
    '/pos',
    '/pos/',
    '/restaurant/orders',
    '/restaurant/orders/123',
  ])('keeps the chat button off %s so it never covers Pay Bill', (path) => {
    currentPathname = path
    render(<ChatHub />)
    expect(screen.queryByRole('button', { name: 'Open chat' })).not.toBeInTheDocument()
  })

  it.each([
    '/c/acme/dashboard',
    '/c/acme/restaurant/kitchen',
    '/c/acme/restaurant/floor-plan',
    '/c/acme/restaurant/tables',
    '/c/acme/posts',
    '/posts',
    '/restaurant/kitchen',
  ])(
    'still shows the chat button on %s',
    async (path) => {
      currentPathname = path
      render(<ChatHub />)
      expect(await screen.findByRole('button', { name: 'Open chat' })).toBeInTheDocument()
    },
  )

  it('hides ChatHub on /chat route and lets user open staff chat, load messages, send a message, and open NewChatModal', async () => {
    const { unmount } = render(<ChatHub />)
    expect(screen.queryByRole('button', { name: 'Open chat' })).not.toBeInTheDocument()
    unmount()

    currentPathname = '/c/acme/dashboard'
    const user = userEvent.setup({ delay: null })
    render(<ChatHub />)

    const fab = await screen.findByRole('button', { name: 'Open chat' })
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/ai/status')
    })
    await user.click(fab)

    await user.click(await screen.findByRole('button', { name: /Team Chat/ }))
    expect(await screen.findByText('Omar Hassan')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Omar Hassan/ }))
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/chat/conversations/conv-1/messages?limit=50')
    })
    expect(await screen.findByText('Stock arrived at warehouse')).toBeInTheDocument()

    const input = screen.getByPlaceholderText('Type a message...')
    await user.type(input, 'On it{Enter}')
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/chat/conversations/conv-1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'On it' }),
      })
    })
  })

  it.each([
    ['en', 'Open chat', 'Team Chat', 'No conversations yet', 'Close chat', 'Switch to AI Assistant'],
    ['ar', 'فتح المحادثة', 'محادثة الفريق', 'لا توجد محادثات بعد', 'إغلاق المحادثة', 'التبديل إلى مساعد الذكاء الاصطناعي'],
  ] as const)('localizes the staff chat panel in %s', async (locale, open, title, empty, close, ai) => {
    currentPathname = '/c/acme/dashboard'
    const user = userEvent.setup({ delay: null })
    const fetchMock = jest.mocked(global.fetch)
    const fallback = fetchMock.getMockImplementation()
    fetchMock.mockImplementation(async (input, init) => {
      if (input === '/api/chat/conversations') {
        return { ok: true, json: async () => ({ data: [] }) } as Response
      }
      return fallback!(input, init)
    })

    await act(async () => { render(<ChatHub />, { locale }) })
    await user.click(await screen.findByRole('button', { name: open }))
    await user.click(await screen.findByRole('button', { name: new RegExp(title) }))
    expect(await screen.findByText(empty)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: close })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: ai })).toBeInTheDocument()
  })

  it('opens NewChatModal from ChatHub staff list header', async () => {
    const user = userEvent.setup({ delay: null })
    expect(within(await openHubNewChat(user)).getByRole('heading', { name: 'New Chat' })).toBeInTheDocument()
  })

  async function openHubNewChat(user: ReturnType<typeof userEvent.setup>) {
    currentPathname = '/c/acme/dashboard'
    render(<ChatHub />)
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/ai/status'))
    await user.click(await screen.findByRole('button', { name: 'Open chat' }))
    await user.click(await screen.findByRole('button', { name: /Team Chat/ }))
    await user.click(await screen.findByRole('button', { name: 'New chat' }))
    return screen.findByRole('dialog')
  }

  it('creates a direct chat from ChatHub NewChatModal, opens it and keeps the hub open', async () => {
    const user = userEvent.setup({ delay: null })
    const dialog = await openHubNewChat(user)
    await user.click(await within(dialog).findByRole('button', { name: /Omar Hassan/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Start Conversation' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/chat/conversations', expect.objectContaining({ method: 'POST' }))
    })
    const post = (global.fetch as jest.Mock).mock.calls.find(([u, i]) => u === '/api/chat/conversations' && i?.method === 'POST')
    expect(JSON.parse(post[1].body)).toEqual(expect.objectContaining({ type: 'direct', participantIds: ['user-2'] }))
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/chat/conversations/conv-new/messages?limit=50')
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByText('Omar Hassan (new thread)')).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/Type a message/i)).toBeInTheDocument()
  })

  it('first Escape closes only NewChatModal, the next Escape closes ChatHub', async () => {
    const user = userEvent.setup({ delay: null })
    await openHubNewChat(user)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'New chat' })).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'New chat' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Open chat' })).toBeInTheDocument()
  })

  it('sends AI prompt to POST /api/ai/chat from ChatHub AI Assistant panel', async () => {
    currentPathname = '/c/acme/dashboard'
    const user = userEvent.setup({ delay: null })
    render(<ChatHub />)

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/ai/status')
    })

    await user.click(screen.getByRole('button', { name: 'Open chat' }))
    await user.click(await screen.findByRole('button', { name: /AI Assistant/ }))

    const aiInput = await screen.findByPlaceholderText('Ask anything...')
    await user.type(aiInput, 'Total sales today?{Enter}')

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: 'Total sales today?',
          context: { page: '/c/acme/dashboard' },
        }),
      })
    })

    expect(await screen.findByText('120 KWD')).toBeInTheDocument()
  })
})

describe('ChatHub floating action button (T012)', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    currentPathname = '/c/acme/dashboard'
    global.fetch = createFetchMock()
    // The state of the hub is shared: every test starts with it closed.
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
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('names the closed FAB in Arabic', async () => {
    const user = userEvent.setup({ delay: null })
    render(<ChatHub />, { locale: 'ar' })

    const fab = await screen.findByRole('button', { name: 'فتح المحادثة' })
    // The button opens the menu only when the screen knows the AI is there.
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/ai/status')
    })
    await act(async () => {
      await Promise.resolve()
    })
    await user.click(fab)

    expect(await screen.findByRole('button', { name: 'إغلاق قائمة المحادثة' })).toBeInTheDocument()
  })

  it('names the closed FAB in English', async () => {
    const user = userEvent.setup({ delay: null })
    render(<ChatHub />, { locale: 'en' })

    const fab = await screen.findByRole('button', { name: 'Open chat' })
    // The button opens the menu only when the screen knows the AI is there.
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/ai/status')
    })
    await act(async () => {
      await Promise.resolve()
    })
    await user.click(fab)

    expect(await screen.findByRole('button', { name: 'Close chat menu' })).toBeInTheDocument()
  })
})
