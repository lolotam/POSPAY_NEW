import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import ConversationPage from '../messages/[conversationId]/page'

// Behavioral tests of the conversation thread: Enter sends, Shift+Enter stays
// a new line, and a closed thread stops offering the composer. English
// captions are the `en` message values the test provider pins on purpose.

const mockRouter = { push: jest.fn() }

jest.mock('next/navigation', () => ({
  useParams: () => ({ conversationId: 'c-1' }),
  useRouter: () => mockRouter,
}))

// The realtime stand-in performs the mount read only, like the real hook
// without a WebSocket.
function useMountRead(fetchFn: () => void | Promise<void>) {
  useEffect(() => {
    void fetchFn()
  }, [fetchFn])
  return { refresh: jest.fn(), isRealtime: false, isConnected: false }
}

const mockUseRealtimeData = jest.fn(useMountRead)

jest.mock('@/hooks', () => ({
  useRealtimeData: (fetchFn: () => void | Promise<void>) => mockUseRealtimeData(fetchFn),
}))

interface MessageFixture {
  id: string
  senderType: string
  senderName: string | null
  content: string
  isSystemMessage: boolean
  createdAt: string
}

function makeMessage(id: string, content: string, senderType = 'admin'): MessageFixture {
  return { id, senderType, senderName: null, content, isSystemMessage: false, createdAt: '2026-12-24T09:00:00.000Z' }
}

function installFetch(conversation: { status: string }, messages: MessageFixture[]) {
  const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(async (input, init) => {
    const url = String(input)
    if (url === '/api/account/messages/c-1' && init?.method === 'POST') {
      const content = (JSON.parse(String(init?.body)) as { content: string }).content
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => makeMessage('m-new', content, 'account'),
      } as unknown as Response
    }
    if (url === '/api/account/messages/c-1') {
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          conversation: {
            id: 'c-1',
            subject: 'Refund question',
            status: conversation.status,
            priority: 'normal',
            category: 'billing',
            createdAt: '2026-12-20T09:00:00.000Z',
          },
          messages,
        }),
      } as unknown as Response
    }
    return { ok: false, status: 404, headers: { get: () => 'application/json' }, json: async () => ({}) } as unknown as Response
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

describe('Account conversation page', () => {
  const originalFetch = global.fetch
  const originalScrollIntoView = Element.prototype.scrollIntoView

  beforeAll(() => {
    // The thread scrolls its newest message into view; jsdom cannot scroll.
    Element.prototype.scrollIntoView = jest.fn()
  })

  afterAll(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('sends with Enter and keeps Shift+Enter for a new line', async () => {
    const user = userEvent.setup()
    const fetchMock = installFetch({ status: 'open' }, [makeMessage('m1', 'We refunded the order.')])
    renderWithIntl(<ConversationPage />)

    const input = await screen.findByRole('textbox', { name: 'Type your message...' })
    await user.type(input, 'Hello there')
    await user.keyboard('{Enter}')

    const post = await waitFor(() =>
      fetchMock.mock.calls.find(([url, init]) => String(url) === '/api/account/messages/c-1' && init?.method === 'POST'),
    )
    expect(post).toBeDefined()
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ content: 'Hello there' })
    expect(await screen.findByText('Hello there')).toBeInTheDocument()
    expect(input).toHaveValue('')

    // Shift+Enter stays typing: a new line, no request.
    await user.type(input, 'Second line')
    await user.keyboard('{Shift>}{Enter}{/Shift}')
    expect(input).toHaveValue('Second line\n')
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST'),
    ).toHaveLength(1)
  })

  it('stops offering the composer on a closed thread and offers the reopen action', async () => {
    installFetch({ status: 'closed' }, [makeMessage('m1', 'We refunded the order.')])
    renderWithIntl(<ConversationPage />)

    expect(await screen.findByText('This conversation is closed. Reopen to send a message.')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reopen' })).toBeEnabled()
  })
})
