import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import MessagesPage from '../messages/page'

// Behavioral tests of the conversations list: the rows navigate into the
// threads and the status filter refetches. English captions are the `en`
// message values the test provider pins on purpose.

interface ConversationFixture {
  id: string
  subject: string
  status: string
  priority: string
  category: string | null
  lastMessageAt: string | null
  lastMessagePreview: string | null
  unreadByAccount: boolean
  createdAt: string
}

function makeConversation(id: string, overrides: Partial<ConversationFixture> = {}): ConversationFixture {
  return {
    id,
    subject: `Topic ${id}`,
    status: 'open',
    priority: 'normal',
    category: 'billing',
    lastMessageAt: '2026-12-24T09:00:00.000Z',
    lastMessagePreview: 'Latest update',
    unreadByAccount: false,
    createdAt: '2026-12-20T09:00:00.000Z',
    ...overrides,
  }
}

function installFetch(conversations: ConversationFixture[]) {
  const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(async (input) => {
    const url = String(input)
    if (url.startsWith('/api/account/messages')) {
      const body = url.includes('status=closed')
        ? conversations.filter((c) => c.status === 'closed')
        : conversations
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({ data: body }),
      } as unknown as Response
    }
    return { ok: false, status: 404, headers: { get: () => 'application/json' }, json: async () => ({}) } as unknown as Response
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

describe('Account messages page', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('lists the conversations as links into their threads with the unread count', async () => {
    installFetch([
      makeConversation('c1', { unreadByAccount: true }),
      makeConversation('c2', { status: 'closed' }),
    ])
    renderWithIntl(<MessagesPage />)

    expect(await screen.findByText('1')).toBeInTheDocument()
    const hrefs = (await screen.findAllByRole('link')).map((link) => link.getAttribute('href'))
    expect(hrefs).toEqual(['/account/messages/c1', '/account/messages/c2'])
    expect(screen.getByText('Topic c1')).toBeInTheDocument()
  })

  it('refetches the list through the status filter', async () => {
    const user = userEvent.setup()
    const fetchMock = installFetch([
      makeConversation('c1'),
      makeConversation('c2', { status: 'closed' }),
    ])
    renderWithIntl(<MessagesPage />)

    await screen.findByText('Topic c1')
    await user.click(screen.getByRole('button', { name: 'Closed' }))

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/account/messages?pageSize=50&status=closed')).toBe(true),
    )
    expect(await screen.findByText('Topic c2')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Topic c1')).not.toBeInTheDocument())
  })
})
