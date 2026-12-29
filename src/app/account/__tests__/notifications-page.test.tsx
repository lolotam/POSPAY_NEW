import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import NotificationsPage from '../notifications/page'

// Behavioral tests of the notifications screen: the unread filter, the mark
// actions and the delete action. English captions are the `en` message values
// the test provider pins on purpose.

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

interface NotificationFixture {
  id: string
  type: 'info' | 'billing' | 'security' | 'salon_leave_decision'
  link?: string
  title: string
  message: string
  isRead: boolean
  readAt: string | null
  createdAt: string
}

function makeNotification(id: string, isRead: boolean, overrides: Partial<NotificationFixture> = {}): NotificationFixture {
  return {
    id,
    type: 'info',
    title: `Notice ${id}`,
    message: `Body of ${id}`,
    isRead,
    readAt: isRead ? '2026-12-20T00:00:00.000Z' : null,
    createdAt: '2026-12-25T10:00:00.000Z',
    ...overrides,
  }
}

function installFetch(notifications: NotificationFixture[]) {
  const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(async (input, init) => {
    const url = String(input)
    if (url === '/api/account/notifications' && init?.method === 'PUT') {
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}) } as unknown as Response
    }
    if (url.startsWith('/api/account/notifications?id=') && init?.method === 'DELETE') {
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}) } as unknown as Response
    }
    if (url === '/api/account/notifications') {
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ notifications }) } as unknown as Response
    }
    return { ok: false, status: 404, headers: { get: () => 'application/json' }, json: async () => ({}) } as unknown as Response
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

describe('Account notifications page', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it.each(['en', 'ar'] as const)('keeps all inbox pointer targets at least 44px in %s', async (locale) => {
    const href = '/c/salon-a/leave'
    installFetch([
      makeNotification('n1', false, { type: 'salon_leave_decision', link: href }),
      makeNotification('n2', true),
    ])
    renderWithIntl(<NotificationsPage />, { locale })

    const link = await screen.findByRole('link', { name: 'Notice n1' })
    expect(link).toHaveAttribute('href', href)
    const buttons = screen.getAllByRole('button')
    expect(buttons).toHaveLength(7)

    const minimumSize = ['min-h-[44px]', 'min-w-[44px]']
    const minimumSizeUtility = /(?:^|:)!?(?:min-[hw]-|\[min-(?:height|width|block-size|inline-size):)/
    const overrides = new Set<string>()
    for (const control of [...buttons, link]) {
      expect(control).toHaveClass(...minimumSize)
      for (const token of control.classList) {
        if (minimumSizeUtility.test(token) && !minimumSize.includes(token)) overrides.add(token)
      }
    }
    expect([...overrides]).toEqual([])
  })

  it('narrows the list to the unread ones and marks one read through its action', async () => {
    const user = userEvent.setup()
    const fetchMock = installFetch([makeNotification('n1', false), makeNotification('n2', false), makeNotification('n3', true)])
    renderWithIntl(<NotificationsPage />)

    await user.click(await screen.findByRole('button', { name: 'Unread (2)' }))

    expect(screen.getByText('Notice n1')).toBeInTheDocument()
    expect(screen.queryByText('Notice n3')).not.toBeInTheDocument()

    await user.click(screen.getAllByRole('button', { name: 'Mark as read' })[0])
    const putCall = await waitFor(() =>
      fetchMock.mock.calls.find(([url, init]) => String(url) === '/api/account/notifications' && init?.method === 'PUT'),
    )
    expect(putCall).toBeDefined()
    expect(JSON.parse(String(putCall?.[1]?.body))).toEqual({ notificationIds: ['n1'] })
    await waitFor(() => expect(screen.queryByText('Notice n1')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Unread (1)' })).toBeInTheDocument()
  })

  it('deletes a notification and removes its row', async () => {
    const user = userEvent.setup()
    const fetchMock = installFetch([makeNotification('n1', false), makeNotification('n2', true)])
    renderWithIntl(<NotificationsPage />)

    await user.click((await screen.findAllByRole('button', { name: 'Delete' }))[0])

    const deleteCall = await waitFor(() =>
      fetchMock.mock.calls.find(([url, init]) => String(url) === '/api/account/notifications?id=n1' && init?.method === 'DELETE'),
    )
    expect(deleteCall).toBeDefined()
    await waitFor(() => expect(screen.queryByText('Notice n1')).not.toBeInTheDocument())
    expect(screen.getByText('Notice n2')).toBeInTheDocument()
  })

  it('marks everything read through the bulk action', async () => {
    const user = userEvent.setup()
    const fetchMock = installFetch([makeNotification('n1', false), makeNotification('n2', false)])
    renderWithIntl(<NotificationsPage />)

    await user.click(await screen.findByRole('button', { name: 'Mark all as read' }))
    const putCall = await waitFor(() =>
      fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT'),
    )
    expect(putCall).toBeDefined()
    expect(JSON.parse(String(putCall?.[1]?.body))).toEqual({ markAllRead: true })
    expect(await screen.findByText('All caught up!')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).not.toBeInTheDocument()
  })
})
