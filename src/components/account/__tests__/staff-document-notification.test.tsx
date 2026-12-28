/**
 * Station 4.13, T050: the reminder of the staff file in the inbox of the
 * account.
 *
 * The inbox shows the words of the reminder and opens ONE approved
 * destination: the protected entry of the file of the company. A record that
 * carries another destination opens nothing.
 *
 * Station 010, T056 and T077: the bell is a panel like any other. It reports
 * its open state, closes with Escape and on a press outside, and restores the
 * focus when it closes. Marking one reminder read sends exactly its id once,
 * marking all sends one request, a request that failed does not break the
 * next open, and a record that was tampered with never navigates.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NotificationDropdown } from '../NotificationDropdown'

// jsdom has no ResizeObserver and no CSS.supports surface; the ui-sdk popup
// asks for them (same stubs as ui-sdk-panels.test.tsx).
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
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

const push = jest.fn()

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: (...args: unknown[]) => push(...args) }),
}))

jest.mock('@/hooks', () => ({
  useRealtimeData: () => {},
}))

jest.mock('@/hooks/useListReferenceTime', () => ({
  useListReferenceTime: () => new Date('2026-12-13T08:00:00.000Z'),
}))

jest.mock('../relative-time', () => ({
  useRelativeTime: () => () => 'now',
}))

const COMPANY = '11111111-1111-4111-8111-111111114630'
const SLUG = 'salon-a-4630'
const APPROVED_LINK = `/c/${SLUG}/login?destination=staff-documents&company=${COMPANY}`
const STAFF_TITLE = 'The certificate of the staff file expires soon'

/** A reminder of the staff file, as the inbox endpoint answers it. */
function staffNotification(overrides: Record<string, unknown> = {}) {
  return {
    id: 'notification-1',
    type: 'staff_document_expiry',
    title: STAFF_TITLE,
    message: 'The certificate of the staff file expires inside a window of 7 days.',
    link: APPROVED_LINK,
    isRead: false,
    createdAt: '2026-12-13T08:00:00.000Z',
    ...overrides,
  }
}

/** A notification of another kind, as the inbox endpoint answers it. */
function otherNotification(overrides: Record<string, unknown> = {}) {
  return {
    id: 'notification-2',
    type: 'info',
    title: 'The balance of the company was topped up',
    message: 'The payment was received.',
    link: '/account/billing',
    isRead: false,
    createdAt: '2026-12-13T08:00:00.000Z',
    ...overrides,
  }
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

/** The answer of the list endpoint, until the test changes it. */
type ListAnswer = 'fail' | Record<string, unknown>

/**
 * A small stand-in for the inbox endpoint. Every read of the list answers
 * with the CURRENT answer, so the tests do not depend on how many times the
 * panel asks; a write answers OK.
 */
function installInboxServer(initialAnswer: ListAnswer) {
  let listAnswer: ListAnswer = initialAnswer
  const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('/api/account/notifications/count')) {
      return jsonResponse({ unreadCount: 0 })
    }
    if (url.startsWith('/api/account/notifications')) {
      if (init?.method === 'PUT') return jsonResponse({ success: true })
      const answer = listAnswer
      if (answer === 'fail') return jsonResponse({}, 500)
      return jsonResponse(answer)
    }
    return jsonResponse({ success: true })
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return {
    fetchMock,
    /** Changes the answer of the NEXT reads of the list. */
    setListAnswer(next: ListAnswer) {
      listAnswer = next
    },
    /** The reads of the list endpoint, without the count and the writes. */
    listCalls: () => fetchMock.mock.calls.filter(([input]) => {
      const url = String(input)
      return url.startsWith('/api/account/notifications')
        && !url.startsWith('/api/account/notifications/count')
    }).length,
  }
}

/** The bodies of the write requests that mark records read. */
function readRequests(fetchMock: jest.Mock): Array<Record<string, unknown>> {
  return fetchMock.mock.calls
    .filter(([input, init]) => {
      const url = String(input)
      return url.startsWith('/api/account/notifications')
        && !url.startsWith('/api/account/notifications/count')
        && (init as RequestInit | undefined)?.method === 'PUT'
    })
    .map(([, init]) => JSON.parse((init as RequestInit).body as string) as Record<string, unknown>)
}

/** Renders the inbox and opens it, with the given list answer. */
function openInbox(listAnswer: Record<string, unknown>) {
  const server = installInboxServer(listAnswer)
  render(<NotificationDropdown />)
  fireEvent.click(screen.getByRole('button', { name: 'notifications.title' }))
  return server
}

describe('the reminder of the staff file in the inbox (station 4.13, T050)', () => {
  let fetchMock: jest.Mock

  function openDropdown(notifications: Array<Record<string, unknown>>) {
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/account/notifications/count')) {
        return jsonResponse({ unreadCount: notifications.length })
      }
      if (url.startsWith('/api/account/notifications')) {
        return jsonResponse({ notifications, unreadCount: notifications.length })
      }
      return jsonResponse({ success: true })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(<NotificationDropdown />)
    fireEvent.click(screen.getByLabelText('notifications.title'))
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('opens the approved destination of a reminder of the staff file', async () => {
    openDropdown([
      {
        id: 'notification-1',
        type: 'staff_document_expiry',
        title: 'A document of the staff file is about to expire',
        message: 'A document of the staff file expires inside a window of 7 days.',
        link: APPROVED_LINK,
        isRead: false,
        createdAt: '2026-12-13T08:00:00.000Z',
      },
    ])

    const item = await screen.findByText('A document of the staff file is about to expire')
    fireEvent.click(item)

    await waitFor(() => expect(push).toHaveBeenCalledWith(APPROVED_LINK))
  })

  it('refuses a destination that is not the approved one', async () => {
    openDropdown([
      {
        id: 'notification-2',
        type: 'staff_document_expiry',
        title: 'A document of the staff file is about to expire',
        message: 'A document of the staff file expires inside a window of 7 days.',
        link: '/c/salon-a-4630/hr/staff-documents?documentId=doc-1',
        isRead: false,
        createdAt: '2026-12-13T08:00:00.000Z',
      },
    ])

    const item = await screen.findByText('A document of the staff file is about to expire')
    fireEvent.click(item)

    await waitFor(() => expect(push).not.toHaveBeenCalled())
  })

  it('leaves the notifications of the other types as they are', async () => {
    openDropdown([
      {
        id: 'notification-3',
        type: 'billing',
        title: 'A payment of the company',
        message: 'The payment was received.',
        link: '/account/billing',
        isRead: false,
        createdAt: '2026-12-13T08:00:00.000Z',
      },
    ])

    const item = await screen.findByText('A payment of the company')
    fireEvent.click(item)

    await waitFor(() => expect(push).toHaveBeenCalledWith('/account/billing'))
  })
})

describe('the panel of the inbox (station 010, T056 and T077)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('reports the open state of the inbox on the bell', () => {
    installInboxServer({ notifications: [staffNotification()], unreadCount: 1 })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: 'notifications.title' })

    expect(bell).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(bell)
    expect(bell).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(bell)
    expect(bell).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes the inbox with Escape from inside and restores the focus to the bell', async () => {
    const user = userEvent.setup({ delay: null })
    openInbox({ notifications: [staffNotification()], unreadCount: 1 })
    const bell = screen.getByRole('button', { name: 'notifications.title' })
    const item = await screen.findByText(STAFF_TITLE)

    item.focus()
    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(screen.queryByText(STAFF_TITLE)).not.toBeInTheDocument()
    })
    expect(document.activeElement).toBe(bell)
  })

  it('closes the inbox on a press outside', async () => {
    const user = userEvent.setup({ delay: null })
    installInboxServer({ notifications: [staffNotification()], unreadCount: 1 })
    render(
      <div>
        <div data-testid="outside">Outside</div>
        <NotificationDropdown />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'notifications.title' }))
    await screen.findByText(STAFF_TITLE)

    await user.click(screen.getByTestId('outside'))

    await waitFor(() => {
      expect(screen.queryByText(STAFF_TITLE)).not.toBeInTheDocument()
    })
  })

  it('announces the loading of the list while it is in flight', async () => {
    let resolveList: ((response: unknown) => void) | undefined
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/account/notifications/count')) {
        return jsonResponse({ unreadCount: 1 })
      }
      if (url.startsWith('/api/account/notifications')) {
        return new Promise((resolve) => {
          resolveList = resolve
        })
      }
      return jsonResponse({ success: true })
    })
    global.fetch = fetchMock as unknown as typeof fetch
    render(<NotificationDropdown />)
    fireEvent.click(screen.getByRole('button', { name: 'notifications.title' }))

    // The list is still in flight: the spinner is on, and the state is one a
    // screen reader can hear.
    expect(document.querySelector('.animate-spin')).not.toBeNull()
    expect(screen.getByRole('status')).toBeInTheDocument()

    resolveList?.(jsonResponse({ notifications: [staffNotification()], unreadCount: 1 }))
    expect(await screen.findByText(STAFF_TITLE)).toBeInTheDocument()
  })
})

describe('marking the reminders read (station 010, T056)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('marks one reminder read once with its id alone and decrements the badge', async () => {
    const server = openInbox({
      notifications: [staffNotification(), otherNotification()],
      unreadCount: 2,
    })
    const item = await screen.findByText(STAFF_TITLE)
    expect(screen.getByText('2')).toBeInTheDocument()

    fireEvent.click(item)

    await waitFor(() => expect(push).toHaveBeenCalledWith(APPROVED_LINK))
    expect(readRequests(server.fetchMock)).toEqual([{ notificationIds: ['notification-1'] }])
    expect(push).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByText('2')).not.toBeInTheDocument())
    expect(screen.getByText('1')).toBeInTheDocument()
  })

  it('does not send a read request for a reminder that is already read', async () => {
    const server = openInbox({ notifications: [staffNotification({ isRead: true })], unreadCount: 0 })
    const item = await screen.findByText(STAFF_TITLE)

    fireEvent.click(item)

    await waitFor(() => expect(push).toHaveBeenCalledWith(APPROVED_LINK))
    expect(readRequests(server.fetchMock)).toEqual([])
  })

  it('marks all the reminders read with one request and clears the badge', async () => {
    const server = openInbox({
      notifications: [staffNotification(), otherNotification()],
      unreadCount: 2,
    })
    const markAll = await screen.findByText('notifications.markAllRead')

    fireEvent.click(markAll)

    expect(readRequests(server.fetchMock)).toEqual([{ markAllRead: true }])
    expect(push).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByText('2')).not.toBeInTheDocument())
    expect(screen.queryByText('notifications.markAllRead')).not.toBeInTheDocument()
  })
})

describe('the list of the inbox across opens (station 010, T056)', () => {
  function renderInbox(): HTMLElement {
    render(<NotificationDropdown />)
    return screen.getByRole('button', { name: 'notifications.title' })
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('fetches the list once per open and again on reopen', async () => {
    const server = installInboxServer({ notifications: [], unreadCount: 0 })
    const bell = renderInbox()

    fireEvent.click(bell)
    expect(await screen.findByText('notifications.empty')).toBeInTheDocument()
    expect(server.listCalls()).toBe(1)

    fireEvent.click(bell)
    server.setListAnswer({ notifications: [staffNotification()], unreadCount: 1 })
    fireEvent.click(bell)

    expect(await screen.findByText(STAFF_TITLE)).toBeInTheDocument()
    expect(server.listCalls()).toBe(2)
  })

  it('recovers from a failed list request on reopen', async () => {
    const server = installInboxServer('fail')
    const bell = renderInbox()

    fireEvent.click(bell)
    // The failure is announced, and the panel offers a retry in place.
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('errorCaptureProvider.unexpected')
    expect(screen.getByRole('button', { name: 'errorCaptureProvider.retry' })).toBeInTheDocument()

    fireEvent.click(bell)
    server.setListAnswer({ notifications: [staffNotification()], unreadCount: 1 })
    fireEvent.click(bell)

    expect(await screen.findByText(STAFF_TITLE)).toBeInTheDocument()
    expect(server.listCalls()).toBe(2)
    expect(push).not.toHaveBeenCalled()
  })
})

describe('the destinations of the reminders (station 010, T056)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('refuses a tampered reminder that carries extra parameters', async () => {
    openInbox({
      notifications: [staffNotification({ link: `${APPROVED_LINK}&extra=1` })],
      unreadCount: 1,
    })
    const item = await screen.findByText(STAFF_TITLE)

    fireEvent.click(item)
    fireEvent.click(item)

    await waitFor(() => expect(push).not.toHaveBeenCalled())
  })

  it('refuses a reminder that points outside the product', async () => {
    openInbox({
      notifications: [
        staffNotification({
          link: `https://evil.example.com/c/${SLUG}/login?destination=staff-documents&company=${COMPANY}`,
        }),
      ],
      unreadCount: 1,
    })
    const item = await screen.findByText(STAFF_TITLE)

    fireEvent.click(item)

    await waitFor(() => expect(push).not.toHaveBeenCalled())
  })

  it('navigates once when the row is activated twice', async () => {
    openInbox({ notifications: [staffNotification()], unreadCount: 1 })
    const item = await screen.findByText(STAFF_TITLE)

    fireEvent.click(item)
    fireEvent.click(item)

    await waitFor(() => expect(push).toHaveBeenCalledTimes(1))
  })
})
