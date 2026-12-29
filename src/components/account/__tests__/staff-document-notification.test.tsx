/**
 * Station 4.13, T050: the reminder of the staff file in the inbox of the
 * account.
 *
 * The inbox shows the words of the reminder and opens ONE approved
 * destination: the protected entry of the file of the company. A record that
 * carries another destination opens nothing.
 *
 * Station 010, T056 and T077, R1 findings: the bell is a panel like any
 * other. It reports its open state, closes with Escape and on a press
 * outside, and restores the focus when it closes. Marking one reminder read
 * sends exactly its id once, marking all sends one request, a request that
 * failed does not break the next open, and a record that was tampered with
 * never navigates. A close through any path drops a navigation that is still
 * waiting on a write, the bulk read is disabled and unusable while one write
 * is in flight, the retry keeps the focus inside the popup through loading,
 * success and failure, and the popup carries ONE localized title.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import accountEn from '../../../../messages/en/account.json'
import accountAr from '../../../../messages/ar/account.json'
import commonEn from '../../../../messages/en/common.json'
import commonAr from '../../../../messages/ar/common.json'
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

/** The callback the WebSocket hook registers, for the tests to fire. */
const mockRealtimeCallback = { current: undefined as (() => void) | undefined }

/** The language the tests render the inbox in; every render reads it. */
const mockLocale = { current: 'en' as 'en' | 'ar' }

const mockMessages = {
  en: { account: accountEn, common: commonEn },
  ar: { account: accountAr, common: commonAr },
}

jest.mock('next-intl', () => ({
  // A translator over the real catalogs of the product, so a test asserts the
  // words a person reads, in the language they chose.
  useTranslations: (namespace: string) => {
    const locale = mockLocale.current
    const catalog = (mockMessages[locale] as Record<string, Record<string, unknown>>)[namespace]
    const translate = (key: string) => {
      const value = key
        .split('.')
        .reduce<unknown>(
          (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
          catalog,
        )
      return typeof value === 'string' ? value : key
    }
    return Object.assign(translate, { has: (key: string) => translate(key) !== key })
  },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: (...args: unknown[]) => push(...args) }),
}))

jest.mock('@/hooks', () => ({
  // The tests fire the registered callback themselves, like a WebSocket push.
  useRealtimeData: (callback: () => void) => {
    mockRealtimeCallback.current = callback
  },
}))

jest.mock('@/hooks/useListReferenceTime', () => ({
  useListReferenceTime: () => new Date('2026-12-13T08:00:00.000Z'),
}))

jest.mock('../relative-time', () => ({
  useRelativeTime: () => () => 'now',
}))

const COMPANY = '11111111-1111-4111-8111-111111114630'
const COMPANY_B = '22222222-2222-4222-8222-222222224630'
const SLUG = 'salon-a-4630'
const APPROVED_LINK = `/c/${SLUG}/login?destination=staff-documents&company=${COMPANY}`
const APPROVED_LINK_B = `/c/${SLUG}/login?destination=staff-documents&company=${COMPANY_B}`
const STAFF_TITLE = 'The certificate of the staff file expires soon'
const STAFF_TITLE_B = 'The license of the staff file expires soon'
const STAFF_TITLE_C = 'The health certificate of the staff file expires soon'

// The words of the inbox, exactly as the catalogs of the product carry them.
const BELL_EN = 'Notifications'
const BELL_AR = 'الإشعارات'
const EMPTY_EN = 'No notifications yet'
const EMPTY_AR = 'لا توجد إشعارات بعد'
const MARK_ALL_EN = 'Mark all read'
const MARK_ALL_AR = 'تعليم الكل كمقروء'
const UNEXPECTED_EN = 'An unexpected error occurred'
const UNEXPECTED_AR = 'حدث خطأ غير متوقع'
const RETRY_EN = 'Try Again'
const RETRY_AR = 'إعادة المحاولة'
const LOADING_EN = 'Loading...'
const HIDDEN_ALL_TITLE_EN = 'All Notifications'
const HIDDEN_ALL_TITLE_AR = 'كل الإشعارات'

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

/**
 * A stand-in whose writes stay pending until the test releases them, in
 * order, so a test decides what completes first.
 */
function installGatedInbox(listAnswer: Record<string, unknown>) {
  let answer = listAnswer
  const resolvers: Array<(response: unknown) => void> = []
  const bodies: string[] = []
  const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('/api/account/notifications/count')) {
      return jsonResponse({ unreadCount: 0 })
    }
    if (url.startsWith('/api/account/notifications')) {
      if (init?.method === 'PUT') {
        bodies.push(String(init.body))
        return new Promise((resolve) => {
          resolvers.push(resolve)
        })
      }
      return jsonResponse(answer)
    }
    return jsonResponse({ success: true })
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return {
    fetchMock,
    setListAnswer(next: Record<string, unknown>) {
      answer = next
    },
    putCount: () => bodies.length,
    putBody: (index: number) => JSON.parse(bodies[index]) as Record<string, unknown>,
    /** Releases the oldest pending write with an OK answer. */
    releasePut() {
      resolvers.shift()!(jsonResponse({ success: true }))
    },
  }
}

/**
 * A stand-in whose list reads answer at once the FIRST time and stay pending
 * afterwards, so a retry is observed while it loads.
 */
function installRetryInbox(firstAnswer: ListAnswer) {
  let answer = firstAnswer
  let firstRead = true
  const resolvers: Array<(response: unknown) => void> = []
  const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('/api/account/notifications/count')) {
      return jsonResponse({ unreadCount: 0 })
    }
    if (url.startsWith('/api/account/notifications')) {
      if (init?.method === 'PUT') return jsonResponse({ success: true })
      if (firstRead) {
        firstRead = false
        return answer === 'fail' ? jsonResponse({}, 500) : jsonResponse(answer)
      }
      return new Promise((resolve) => {
        resolvers.push(resolve)
      })
    }
    return jsonResponse({ success: true })
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return {
    setAnswer(next: ListAnswer) {
      answer = next
    },
    /** Releases the oldest pending read with the current answer. */
    releaseList() {
      resolvers.shift()!(answer === 'fail' ? jsonResponse({}, 500) : jsonResponse(answer))
    },
  }
}

/**
 * A stand-in whose writes and count reads stay pending until the test
 * releases them, so a test decides when the server commits and answers.
 */
function installRaceInbox(listAnswer: Record<string, unknown>) {
  let answer = listAnswer
  const putResolvers: Array<(response: unknown) => void> = []
  const putBodies: string[] = []
  const countResolvers: Array<(response: unknown) => void> = []
  const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('/api/account/notifications/count')) {
      return new Promise((resolve) => {
        countResolvers.push(resolve)
      })
    }
    if (url.startsWith('/api/account/notifications')) {
      if (init?.method === 'PUT') {
        putBodies.push(String(init.body))
        return new Promise((resolve) => {
          putResolvers.push(resolve)
        })
      }
      return jsonResponse(answer)
    }
    return jsonResponse({ success: true })
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return {
    fetchMock,
    setListAnswer(next: Record<string, unknown>) {
      answer = next
    },
    putCount: () => putBodies.length,
    putBody: (index: number) => JSON.parse(putBodies[index]) as Record<string, unknown>,
    /** Releases the oldest pending write with an OK answer. */
    releasePut() {
      putResolvers.shift()!(jsonResponse({ success: true }))
    },
    /** Releases the oldest pending count read with the given value. */
    releaseCount(unreadCount: number) {
      countResolvers.shift()!(jsonResponse({ unreadCount }))
    },
    /** Releases the NEWEST pending count read with the given value. */
    releaseLatestCount(unreadCount: number) {
      countResolvers.pop()!(jsonResponse({ unreadCount }))
    },
    /** How many count reads are still waiting for their answer. */
    pendingCounts: () => countResolvers.length,
  }
}

/**
 * A stand-in whose list reads, writes and count reads all stay pending until
 * the test releases them, so a test stages what the server commits and when
 * each answer arrives.
 */
function installBulkInbox(firstList: ListAnswer) {
  let answer = firstList
  let listReadCount = 0
  let countReadCount = 0
  let countSeq = 0
  const listResolvers: Array<(response: unknown) => void> = []
  const putResolvers: Array<(response: unknown) => void> = []
  const putBodies: string[] = []
  const countResolvers = new Map<number, (response: unknown) => void>()
  const countStaged = new Map<number, number>()
  const countJournal: Array<{ id: number; stage: 'created' | 'delivered'; unreadCount: number | null }> = []
  const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('/api/account/notifications/count')) {
      countReadCount += 1
      const id = ++countSeq
      countJournal.push({ id, stage: 'created', unreadCount: null })
      return new Promise((resolve) => {
        countResolvers.set(id, resolve)
      })
    }
    if (url.startsWith('/api/account/notifications')) {
      if (init?.method === 'PUT') {
        putBodies.push(String(init.body))
        return new Promise((resolve) => {
          putResolvers.push(resolve)
        })
      }
      listReadCount += 1
      return new Promise((resolve) => {
        listResolvers.push(resolve)
      })
    }
    return jsonResponse({ success: true })
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return {
    fetchMock,
    setListAnswer(next: ListAnswer) {
      answer = next
    },
    /** How many list reads the stand-in has received. */
    listCalls: () => listReadCount,
    /** How many count reads the stand-in has received. */
    countCalls: () => countReadCount,
    /** Releases the oldest pending list read with the current answer. */
    releaseList() {
      listResolvers.shift()!(answer === 'fail' ? jsonResponse({}, 500) : jsonResponse(answer))
    },
    /** Releases the NEWEST pending list read with the current answer. */
    releaseLatestList() {
      listResolvers.pop()!(answer === 'fail' ? jsonResponse({}, 500) : jsonResponse(answer))
    },
    /** How many list reads are still waiting for their answer. */
    pendingLists: () => listResolvers.length,
    putCount: () => putBodies.length,
    putBody: (index: number) => JSON.parse(putBodies[index]) as Record<string, unknown>,
    /** Releases the oldest pending write with an OK answer. */
    releasePut() {
      putResolvers.shift()!(jsonResponse({ success: true }))
    },
    /** Releases the NEWEST pending write with the given outcome. */
    releaseLatestPut(ok: boolean) {
      const resolve = putResolvers.pop()!
      resolve(ok ? jsonResponse({ success: true }) : jsonResponse({}, 500))
    },
    /** Releases the oldest pending write with a failure answer. */
    failPut() {
      putResolvers.shift()!(jsonResponse({}, 500))
    },
    /** Stages the simulated snapshot or commit value of one count read. */
    stageCount(id: number, unreadCount: number) {
      countStaged.set(id, unreadCount)
    },
    /** Delivers one count read by explicit id, with its staged value. */
    deliverCount(id: number) {
      const resolve = countResolvers.get(id)
      if (!resolve) throw new Error(`fixture: unknown count read id ${id}`)
      const value = countStaged.get(id)
      if (value === undefined) throw new Error(`fixture: count read ${id} has no staged snapshot`)
      countResolvers.delete(id)
      countStaged.delete(id)
      countJournal.push({ id, stage: 'delivered', unreadCount: value })
      resolve(jsonResponse({ unreadCount: value }))
    },
    /** Delivers a count response with no usable snapshot by explicit id. */
    deliverCountWithoutValue(id: number, status: number) {
      const resolve = countResolvers.get(id)
      if (!resolve) throw new Error(`fixture: unknown count read id ${id}`)
      countResolvers.delete(id)
      countStaged.delete(id)
      countJournal.push({ id, stage: 'delivered', unreadCount: null })
      resolve(jsonResponse({}, status))
    },
    /** The ids of the count reads still waiting for their delivery. */
    pendingCountIds: () => [...countResolvers.keys()].sort((a, b) => a - b),
    /** The journal of created and delivered count reads. */
    countJournal: () => [...countJournal],
    /** Releases the oldest pending count read with the given value. */
    releaseCount(unreadCount: number) {
      const id = [...countResolvers.keys()].sort((a, b) => a - b)[0]
      if (id === undefined) throw new Error('fixture: releaseCount with no pending count read')
      const resolve = countResolvers.get(id)!
      countResolvers.delete(id)
      countJournal.push({ id, stage: 'delivered', unreadCount })
      resolve(jsonResponse({ unreadCount }))
    },
    /** How many count reads are still waiting for their answer. */
    pendingCounts: () => countResolvers.size,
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
  fireEvent.click(screen.getByRole('button', { name: mockLocale.current === 'ar' ? BELL_AR : BELL_EN }))
  return server
}

/** The clickable row of one notification, reached through its title. */
function notificationRow(title: string): HTMLElement {
  return screen.getByText(title).closest('button')!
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
    fireEvent.click(screen.getByRole('button', { name: BELL_EN }))
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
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
    mockLocale.current = 'en'
  })

  it('reports the open state of the inbox on the bell', () => {
    installInboxServer({ notifications: [staffNotification()], unreadCount: 1 })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })

    expect(bell).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(bell)
    expect(bell).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(bell)
    expect(bell).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes the inbox with Escape from a focused row and restores the focus to the bell', async () => {
    const user = userEvent.setup({ delay: null })
    openInbox({ notifications: [staffNotification()], unreadCount: 1 })
    const bell = screen.getByRole('button', { name: BELL_EN })
    // A row is a real focusable control; the focus moves into it by keyboard.
    await screen.findByText(STAFF_TITLE)
    notificationRow(STAFF_TITLE).focus()
    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(screen.queryByText(STAFF_TITLE)).not.toBeInTheDocument()
    })
    expect(document.activeElement).toBe(bell)
  })

  it('closes the inbox on a press outside and leaves the outside field focused', async () => {
    const user = userEvent.setup({ delay: null })
    installInboxServer({ notifications: [staffNotification()], unreadCount: 1 })
    render(
      <div>
        <input aria-label="External field" data-testid="outside" />
        <NotificationDropdown />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: BELL_EN }))
    await screen.findByText(STAFF_TITLE)

    await user.click(screen.getByLabelText('External field'))

    await waitFor(() => {
      expect(screen.queryByText(STAFF_TITLE)).not.toBeInTheDocument()
    })
    expect(document.activeElement).toBe(screen.getByLabelText('External field'))
  })

  it('announces the loading of the list in the language of the user', async () => {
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
    fireEvent.click(screen.getByRole('button', { name: BELL_EN }))

    // The list is still in flight: the state is one a screen reader can hear,
    // with the words of the product.
    const status = await screen.findByRole('status')
    expect(document.querySelector('.animate-spin')).not.toBeNull()
    expect(status).toHaveTextContent(LOADING_EN)

    resolveList?.(jsonResponse({ notifications: [staffNotification()], unreadCount: 1 }))
    expect(await screen.findByText(STAFF_TITLE)).toBeInTheDocument()
  })
})

describe('the single title of the inbox (station 010 R1, finding 10)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  it('carries one visible localized title and no hidden second heading', async () => {
    openInbox({ notifications: [staffNotification()], unreadCount: 1 })
    const dialog = await screen.findByRole('dialog')

    expect(within(dialog).getAllByRole('heading')).toHaveLength(1)
    expect(dialog).toHaveAccessibleName(BELL_EN)
    expect(within(dialog).queryByText(HIDDEN_ALL_TITLE_EN)).toBeNull()
  })

  it('carries one visible localized title in Arabic', async () => {
    mockLocale.current = 'ar'
    openInbox({ notifications: [staffNotification()], unreadCount: 1 })
    const dialog = await screen.findByRole('dialog')

    expect(within(dialog).getAllByRole('heading')).toHaveLength(1)
    expect(dialog).toHaveAccessibleName(BELL_AR)
    expect(within(dialog).queryByText(HIDDEN_ALL_TITLE_AR)).toBeNull()
  })
})

describe('the words of the inbox in both languages (station 010 R1, finding 8)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  it('reads the labels of the product in English', async () => {
    const server = installInboxServer('fail')
    render(<NotificationDropdown />)
    fireEvent.click(screen.getByRole('button', { name: BELL_EN }))

    // The failure copy is the words of the product, not a key.
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(UNEXPECTED_EN)
    expect(screen.getByRole('button', { name: RETRY_EN })).toBeInTheDocument()

    server.setListAnswer({ notifications: [], unreadCount: 0 })
    fireEvent.click(screen.getByRole('button', { name: BELL_EN }))
    fireEvent.click(screen.getByRole('button', { name: BELL_EN }))
    expect(await screen.findByText(EMPTY_EN)).toBeInTheDocument()

    server.setListAnswer({ notifications: [staffNotification()], unreadCount: 1 })
    fireEvent.click(screen.getByRole('button', { name: BELL_EN }))
    fireEvent.click(screen.getByRole('button', { name: BELL_EN }))
    expect(await screen.findByText(STAFF_TITLE)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: MARK_ALL_EN })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'View all notifications' })).toBeInTheDocument()
  })

  it('reads the labels of the product in Arabic', async () => {
    mockLocale.current = 'ar'
    const server = installInboxServer('fail')
    render(<NotificationDropdown />)
    fireEvent.click(screen.getByRole('button', { name: BELL_AR }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(UNEXPECTED_AR)
    expect(screen.getByRole('button', { name: RETRY_AR })).toBeInTheDocument()

    server.setListAnswer({ notifications: [staffNotification(), otherNotification()], unreadCount: 2 })
    fireEvent.click(screen.getByRole('button', { name: BELL_AR }))
    fireEvent.click(screen.getByRole('button', { name: BELL_AR }))
    expect(await screen.findByText(STAFF_TITLE)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: MARK_ALL_AR })).toBeInTheDocument()
    expect(screen.queryByText(EMPTY_AR)).not.toBeInTheDocument()
  })
})

describe('marking the reminders read (station 010, T056)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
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
    const markAll = await screen.findByText(MARK_ALL_EN)

    fireEvent.click(markAll)

    expect(readRequests(server.fetchMock)).toEqual([{ markAllRead: true }])
    expect(push).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByText('2')).not.toBeInTheDocument())
    expect(screen.queryByText(MARK_ALL_EN)).not.toBeInTheDocument()
  })
})

describe('the list of the inbox across opens (station 010, T056)', () => {
  function renderInbox(): HTMLElement {
    render(<NotificationDropdown />)
    return screen.getByRole('button', { name: BELL_EN })
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  it('fetches the list once per open and again on reopen', async () => {
    const server = installInboxServer({ notifications: [], unreadCount: 0 })
    const bell = renderInbox()

    fireEvent.click(bell)
    expect(await screen.findByText(EMPTY_EN)).toBeInTheDocument()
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
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(UNEXPECTED_EN)
    expect(screen.getByRole('button', { name: RETRY_EN })).toBeInTheDocument()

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
    mockLocale.current = 'en'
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

describe('a navigation that waits on a write (station 010 R1, finding 2)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  it('navigates only to the row chosen after a close during a pending read', async () => {
    const user = userEvent.setup({ delay: null })
    const server = installGatedInbox({
      notifications: [
        staffNotification({ id: 'notification-a', link: APPROVED_LINK }),
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: APPROVED_LINK_B }),
      ],
      unreadCount: 2,
    })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })

    // The person chooses A; the write that marks it read is still in flight.
    fireEvent.click(bell)
    await screen.findByText(STAFF_TITLE)
    fireEvent.click(notificationRow(STAFF_TITLE))
    await waitFor(() => expect(server.putCount()).toBe(1))
    expect(server.putBody(0)).toEqual({ notificationIds: ['notification-a'] })

    // The person closes the inbox and reopens it, then chooses B.
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(bell)
    await screen.findByText(STAFF_TITLE_B)
    fireEvent.click(notificationRow(STAFF_TITLE_B))
    await waitFor(() => expect(server.putCount()).toBe(2))

    // The write of A completes first: it must not close the inbox, and it
    // must not navigate to A.
    await act(async () => {
      server.releasePut()
    })
    expect(push).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByText(STAFF_TITLE_B)).toBeInTheDocument()

    // The write of B completes: exactly one navigation, to B.
    await act(async () => {
      server.releasePut()
    })
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1))
    expect(push).toHaveBeenCalledWith(APPROVED_LINK_B)
    expect(push).not.toHaveBeenCalledWith(APPROVED_LINK)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('drops the pending navigation when the inbox closes without another choice', async () => {
    const user = userEvent.setup({ delay: null })
    const server = installGatedInbox({
      notifications: [staffNotification({ id: 'notification-a' })],
      unreadCount: 1,
    })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })

    fireEvent.click(bell)
    await screen.findByText(STAFF_TITLE)
    fireEvent.click(notificationRow(STAFF_TITLE))
    await waitFor(() => expect(server.putCount()).toBe(1))

    await user.click(bell)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    fireEvent.click(bell)
    await screen.findByText(STAFF_TITLE)
    await act(async () => {
      server.releasePut()
    })

    expect(push).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByText(STAFF_TITLE)).toBeInTheDocument()
  })
})

describe('the bulk read while one write is in flight (station 010 R1, finding 3)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  it('disables the bulk read during a pending single read and keeps it usable after', async () => {
    const server = installGatedInbox({
      notifications: [
        staffNotification({ id: 'notification-a', link: undefined }),
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: APPROVED_LINK_B }),
      ],
      unreadCount: 2,
    })
    render(<NotificationDropdown />)
    fireEvent.click(screen.getByRole('button', { name: BELL_EN }))
    await screen.findByText(STAFF_TITLE)
    expect(screen.getByText('2')).toBeInTheDocument()
    const markAll = screen.getByRole('button', { name: MARK_ALL_EN })

    // One write of a linkless row is in flight.
    fireEvent.click(notificationRow(STAFF_TITLE))
    await waitFor(() => expect(server.putCount()).toBe(1))
    expect(server.putBody(0)).toEqual({ notificationIds: ['notification-a'] })

    // The bulk read announces itself disabled and fires no second write.
    expect(markAll).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(markAll)
    expect(server.putCount()).toBe(1)

    // The write completes: the bulk read comes back and works.
    await act(async () => {
      server.releasePut()
    })
    expect(markAll).not.toHaveAttribute('aria-disabled')
    fireEvent.click(markAll)
    await waitFor(() => expect(server.putCount()).toBe(2))
    expect(server.putBody(1)).toEqual({ markAllRead: true })
    await act(async () => {
      server.releasePut()
    })
    await waitFor(() => expect(screen.queryByText('1')).not.toBeInTheDocument())
  })
})

describe('the retry through its states (station 010 R1, finding 4)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  it('keeps the focus inside the popup through a keyboard retry until Escape', async () => {
    const user = userEvent.setup({ delay: null })
    const server = installRetryInbox('fail')
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    fireEvent.click(bell)
    await screen.findByRole('alert')

    // A keyboard retry whose read is watched while it loads, landing on
    // failure again.
    screen.getByRole('button', { name: RETRY_EN }).focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('status')
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
    server.releaseList()
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)

    // The next keyboard retry lands on the list.
    server.setAnswer({ notifications: [staffNotification()], unreadCount: 1 })
    screen.getByRole('button', { name: RETRY_EN }).focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('status')
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
    server.releaseList()
    await screen.findByText(STAFF_TITLE)
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(document.activeElement).toBe(bell)
  })
})

describe('two writes settling against one fresh count (station 010 R3, case 1)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  it('never empties the badge between the fresh count and the settling writes', async () => {
    const server = installBulkInbox({
      notifications: [
        staffNotification({ id: 'notification-a', link: undefined }),
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined }),
        staffNotification({ id: 'notification-c', title: STAFF_TITLE_C, link: undefined }),
      ],
      unreadCount: 3,
    })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    fireEvent.click(bell)
    server.releaseList()
    await screen.findByText(STAFF_TITLE)
    expect(bell.textContent).toBe('3')

    // Two writes of linkless rows are in flight.
    fireEvent.click(notificationRow(STAFF_TITLE))
    await waitFor(() => expect(server.putCount()).toBe(1))
    fireEvent.click(notificationRow(STAFF_TITLE_B))
    await waitFor(() => expect(server.putCount()).toBe(2))

    // A real-time refresh reflects both writes on the server before either
    // response returns. Its answer reaches the badge first; the product may
    // defer it while the writes are ambiguous, so the test pins no
    // intermediate value before the writes settle.
    await act(async () => {
      mockRealtimeCallback.current?.()
    })
    await act(async () => {
      server.releaseCount(1)
    })

    // The first write settles: the badge still counts the untouched rows.
    await act(async () => {
      server.releasePut()
    })
    expect(bell.textContent).toMatch(/[12]/)

    // The second settles before the scheduled refresh is answered: the badge
    // still counts the untouched row.
    await act(async () => {
      server.releasePut()
    })
    expect(bell.textContent).toBe('1')
    expect(screen.getByRole('button', { name: MARK_ALL_EN })).toBeInTheDocument()

    // The authoritative refresh the writes scheduled is answered 1.
    if (server.pendingCounts() > 0) {
      await act(async () => {
        server.releaseCount(1)
      })
    }
    expect(bell.textContent).toBe('1')
    expect(server.putCount()).toBe(2)
  })
})

describe('a fresh list against a late bulk write (station 010 R3, case 2)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  /** Opens the inbox, starts the bulk read, and reopens with a fresh list staged. */
  async function startBulkReadAndReopen(server: ReturnType<typeof installBulkInbox>) {
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    fireEvent.click(bell)
    server.releaseList()
    await screen.findByText(STAFF_TITLE)
    expect(screen.getByText('2')).toBeInTheDocument()

    // The bulk read is in flight, and the person closes and reopens.
    fireEvent.click(screen.getByRole('button', { name: MARK_ALL_EN }))
    await waitFor(() => expect(server.putCount()).toBe(1))
    expect(server.putBody(0)).toEqual({ markAllRead: true })
    const user = userEvent.setup({ delay: null })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // The server committed the bulk read, and a new row arrives unread.
    fireEvent.click(bell)
    server.setListAnswer({
      notifications: [
        staffNotification({ id: 'notification-a', link: undefined, isRead: true }),
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined, isRead: true }),
        staffNotification({ id: 'notification-c', title: STAFF_TITLE_C, link: undefined }),
      ],
      unreadCount: 1,
    })
  }

  /** Answers every list read still pending with the authoritative rows. */
  async function settleLists(server: ReturnType<typeof installBulkInbox>) {
    while (server.pendingLists() > 0) {
      await act(async () => {
        server.releaseList()
      })
    }
  }

  it.each([
    ['the fresh list answers before the write response', 'list-first'],
    ['the write response answers before the fresh list', 'put-first'],
  ] as const)('keeps the row that arrived unread and marks only it once settled when %s', async (_name, order) => {
    const server = installBulkInbox({
      notifications: [
        staffNotification({ id: 'notification-a', link: undefined }),
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined }),
      ],
      unreadCount: 2,
    })
    await startBulkReadAndReopen(server)

    // The late bulk response and the fresh list settle in either order.
    if (order === 'put-first') {
      await act(async () => {
        server.releasePut()
      })
    }
    await settleLists(server)
    if (order === 'list-first') {
      await act(async () => {
        server.releasePut()
      })
    }
    await settleLists(server)
    if (server.pendingCounts() > 0) {
      await act(async () => {
        server.releaseCount(1)
      })
    }

    // Settled: the new row is still unread, and marking it sends its id alone.
    fireEvent.click(notificationRow(STAFF_TITLE_C))
    await waitFor(() => expect(server.putCount()).toBe(2))
    expect(server.putBody(1)).toEqual({ notificationIds: ['notification-c'] })
    await act(async () => {
      server.releasePut()
    })
    await waitFor(() => expect(screen.queryByText('1')).not.toBeInTheDocument())
  })
})

describe('a bulk write crossing a stale list read (station 010 R4, Sol P2)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  /** Renders the bell and lets the real-time count of 1 land before any open. */
  async function renderWithRealtimeCount(server: ReturnType<typeof installBulkInbox>) {
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    await act(async () => {
      mockRealtimeCallback.current?.()
    })
    await act(async () => {
      server.releaseCount(1)
    })
    await waitFor(() => expect(bell.textContent).toBe('1'))
    return bell
  }

  /** Invokes the bulk while a stale list read is pending, and lets the write
   * succeed before that stale list answers. */
  async function bulkOverPendingStaleList(server: ReturnType<typeof installBulkInbox>) {
    fireEvent.click(screen.getByRole('button', { name: MARK_ALL_EN }))
    await waitFor(() => expect(server.putCount()).toBe(1))
    expect(server.putBody(0)).toEqual({ markAllRead: true })
    await act(async () => {
      server.releasePut()
    })
    server.releaseList()
  }

  it('loads a fresh list including read B after the bulk succeeds over the pending stale read', async () => {
    const server = installBulkInbox({
      notifications: [staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined })],
      unreadCount: 1,
    })
    const bell = await renderWithRealtimeCount(server)

    // The panel opens, and its first list read is the stale snapshot.
    fireEvent.click(bell)
    await bulkOverPendingStaleList(server)

    // A fresh list including the committed read must be loaded.
    await waitFor(() => expect(server.listCalls()).toBe(2))
    server.setListAnswer({
      notifications: [
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined, isRead: true }),
      ],
      unreadCount: 0,
    })
    if (server.pendingLists() > 0) {
      await act(async () => {
        server.releaseList()
      })
    }

    // Settled: the committed row is not written again.
    fireEvent.click(notificationRow(STAFF_TITLE_B))
    expect(server.putCount()).toBe(1)
    expect(screen.queryByRole('button', { name: MARK_ALL_EN })).not.toBeInTheDocument()
  })

  it('covers a stale GET of a reopened panel crossing the bulk write', async () => {
    const server = installBulkInbox({
      notifications: [staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined })],
      unreadCount: 1,
    })
    const bell = await renderWithRealtimeCount(server)

    // The first open answers at once.
    fireEvent.click(bell)
    server.releaseList()
    await screen.findByText(STAFF_TITLE_B)

    // Close, then reopen: the reopened GET is the stale one that crosses the
    // bulk write (the read of the first open was discarded by the close).
    const user = userEvent.setup({ delay: null })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(bell)
    await bulkOverPendingStaleList(server)

    await waitFor(() => expect(server.listCalls()).toBe(3))
    server.setListAnswer({
      notifications: [
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined, isRead: true }),
      ],
      unreadCount: 0,
    })
    if (server.pendingLists() > 0) {
      await act(async () => {
        server.releaseList()
      })
    }

    // Settled: the committed row is not written again.
    fireEvent.click(notificationRow(STAFF_TITLE_B))
    expect(server.putCount()).toBe(1)
    expect(screen.queryByRole('button', { name: MARK_ALL_EN })).not.toBeInTheDocument()
  })
})

describe('the count against the delayed lists (station 010 R5, Sol P2)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  /** Stages the state the R4 contract leaves behind: the real-time count 1
   * landed before opening, the bulk write succeeded over the stale first
   * list, and the fresh list read of that contract is in flight, delayed. */
  async function stageBulkOverStaleList(server: ReturnType<typeof installBulkInbox>) {
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    await act(async () => {
      mockRealtimeCallback.current?.()
    })
    await act(async () => {
      server.releaseCount(1)
    })
    await waitFor(() => expect(bell.textContent).toBe('1'))
    fireEvent.click(bell)
    fireEvent.click(screen.getByRole('button', { name: MARK_ALL_EN }))
    await waitFor(() => expect(server.putCount()).toBe(1))
    await act(async () => {
      server.releasePut()
    })
    // The fresh list read of the R4 contract is in flight, delayed.
    await waitFor(() => expect(server.pendingLists()).toBeGreaterThanOrEqual(2))
    return bell
  }

  it('does not let the delayed stale list clear a newer real-time count', async () => {
    const server = installBulkInbox({
      notifications: [staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined })],
      unreadCount: 1,
    })
    const bell = await stageBulkOverStaleList(server)

    // The row C arrives on the server, and the newer real-time count of 1
    // commits.
    await act(async () => {
      mockRealtimeCallback.current?.()
    })
    await act(async () => {
      server.releaseCount(1)
    })
    await waitFor(() => expect(bell.textContent).toBe('1'))

    // The delayed list snapshot predates C: its count must not clear the
    // badge, while its rows are still supplied.
    server.setListAnswer({
      notifications: [
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined, isRead: true }),
      ],
      unreadCount: 0,
    })
    await act(async () => {
      server.releaseLatestList()
    })

    expect(bell.textContent).toBe('1')
    expect(screen.getByText(STAFF_TITLE_B)).toBeInTheDocument()
  })

  it('does not let an older count response replace a newer list count', async () => {
    const server = installBulkInbox({
      notifications: [staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined })],
      unreadCount: 1,
    })
    const bell = await stageBulkOverStaleList(server)

    // A count read is issued before the new row arrives: its snapshot is 0.
    await act(async () => {
      mockRealtimeCallback.current?.()
    })

    // The row C arrives, and the reopened panel loads the authoritative list
    // with it.
    const user = userEvent.setup({ delay: null })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(bell)
    server.setListAnswer({
      notifications: [
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined, isRead: true }),
        staffNotification({ id: 'notification-c', title: STAFF_TITLE_C, link: undefined }),
      ],
      unreadCount: 1,
    })
    await act(async () => {
      server.releaseLatestList()
    })
    await waitFor(() => expect(bell.textContent).toBe('1'))
    expect(screen.getByText(STAFF_TITLE_C)).toBeInTheDocument()

    // The older count response arrives afterwards: it must not replace the
    // newer list count, and the list keeps supplying its rows.
    await act(async () => {
      server.releaseCount(0)
    })

    expect(bell.textContent).toBe('1')
    expect(screen.getByText(STAFF_TITLE_C)).toBeInTheDocument()
  })
})

describe('a newer count surviving the writes (station 010 R6, Sol P2)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  it('does not subtract the accepted count again when the write completes', async () => {
    const server = installBulkInbox({
      notifications: [staffNotification({ id: 'notification-a', link: undefined })],
      unreadCount: 1,
    })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    fireEvent.click(bell)
    server.releaseList()
    await screen.findByText(STAFF_TITLE)
    expect(bell.textContent).toBe('1')

    // The write of the linkless row is in flight. The server commits it, and
    // two new unread rows arrive: the real-time count of 2 is the truth now.
    fireEvent.click(notificationRow(STAFF_TITLE))
    await waitFor(() => expect(server.putCount()).toBe(1))
    await act(async () => {
      mockRealtimeCallback.current?.()
    })
    await act(async () => {
      server.releaseCount(2)
    })
    expect(bell.textContent).toBe('2')

    // The write completes: the accepted count must not be subtracted again.
    await act(async () => {
      server.releasePut()
    })
    expect(bell.textContent).toBe('2')
    expect(screen.getByRole('button', { name: MARK_ALL_EN })).toBeInTheDocument()

    // Exactly one authoritative refresh reconciles the changed count.
    expect(server.pendingCounts()).toBe(1)
    await act(async () => {
      server.releaseCount(2)
    })
    expect(bell.textContent).toBe('2')
    expect(server.putCount()).toBe(1)
  })

  it('does not zero the badge when the bulk completes after a newer count', async () => {
    const server = installBulkInbox({
      notifications: [staffNotification({ id: 'notification-a', link: undefined })],
      unreadCount: 1,
    })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    fireEvent.click(bell)
    server.releaseList()
    await screen.findByText(STAFF_TITLE)
    expect(bell.textContent).toBe('1')

    // The bulk read is in flight. The server commits it, and two new unread
    // rows arrive: the real-time count of 2 is the truth now.
    fireEvent.click(screen.getByRole('button', { name: MARK_ALL_EN }))
    await waitFor(() => expect(server.putCount()).toBe(1))
    await act(async () => {
      mockRealtimeCallback.current?.()
    })
    await act(async () => {
      server.releaseCount(2)
    })
    expect(bell.textContent).toBe('2')

    // The bulk completes: the accepted count must survive it, and the bulk
    // control remains.
    await act(async () => {
      server.releasePut()
    })
    expect(bell.textContent).toBe('2')
    expect(screen.getByRole('button', { name: MARK_ALL_EN })).toBeInTheDocument()

    // Exactly one authoritative refresh reconciles the changed count.
    expect(server.pendingCounts()).toBe(1)
    await act(async () => {
      server.releaseCount(2)
    })
    expect(bell.textContent).toBe('2')
    expect(server.putCount()).toBe(1)
  })

  it('hands the focus to the popup when the overlapping refresh starts and keeps it inside', async () => {
    const server = installBulkInbox({
      notifications: [staffNotification({ id: 'notification-a', link: undefined })],
      unreadCount: 1,
    })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    fireEvent.click(bell)
    server.releaseList()
    await screen.findByText(STAFF_TITLE)

    // The bulk read is in flight, and the person closes and reopens while it
    // is outstanding.
    fireEvent.click(screen.getByRole('button', { name: MARK_ALL_EN }))
    await waitFor(() => expect(server.putCount()).toBe(1))
    const user = userEvent.setup({ delay: null })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(bell)

    // The reopened list carries the committed rows, and the person holds one
    // focused while the write is still outstanding.
    server.setListAnswer({
      notifications: [
        staffNotification({ id: 'notification-a', link: undefined, isRead: true }),
      ],
      unreadCount: 0,
    })
    server.releaseList()
    await screen.findByText(STAFF_TITLE)
    const rowButton = notificationRow(STAFF_TITLE)
    rowButton.focus()
    expect(rowButton).toHaveFocus()

    // The write completes: the overlapping refresh hands the focus to the
    // popup before its rows are replaced.
    await act(async () => {
      server.releasePut()
    })
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('dialog')))

    // The refreshed rows keep the focus inside the popup.
    await act(async () => {
      server.releaseLatestList()
    })
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
  })

  it('keeps the keyboard focus inside the dialog when the bulk control goes away without a local write', async () => {
    const server = installBulkInbox({
      notifications: [staffNotification({ id: 'notification-a', link: undefined })],
      unreadCount: 1,
    })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    fireEvent.click(bell)
    server.releaseList()
    await screen.findByText(STAFF_TITLE)
    expect(bell.textContent).toBe('1')

    // The person holds the bulk control focused while the popup is open.
    const markAll = screen.getByRole('button', { name: MARK_ALL_EN })
    markAll.focus()
    expect(markAll).toHaveFocus()

    // Another device reads everything: the real-time count of 0 lands
    // without any local click.
    await act(async () => {
      mockRealtimeCallback.current?.()
    })
    await act(async () => {
      server.releaseCount(0)
    })
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: MARK_ALL_EN })).not.toBeInTheDocument()
    })

    // The keyboard focus must stay inside the dialog, and nothing was sent.
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
    expect(server.putCount()).toBe(0)
  })

  it('stops the count machinery once the component is gone with a bulk write outstanding', async () => {
    const server = installBulkInbox({
      notifications: [staffNotification({ id: 'notification-a', link: undefined })],
      unreadCount: 1,
    })
    const view = render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    fireEvent.click(bell)
    server.releaseList()
    await screen.findByText(STAFF_TITLE)
    expect(server.listCalls()).toBe(1)

    // The bulk write is in flight, and a count read is triggered during it.
    fireEvent.click(screen.getByRole('button', { name: MARK_ALL_EN }))
    await waitFor(() => expect(server.putCount()).toBe(1))
    await act(async () => {
      mockRealtimeCallback.current?.()
    })
    expect(server.countCalls()).toBe(1)

    // The count answer lands, and the component is actually gone before the
    // write response is allowed through.
    await act(async () => {
      server.releaseCount(0)
    })
    view.unmount()
    await act(async () => {
      server.releasePut()
    })

    // Nothing may run after the unmount: no further count, no list refresh,
    // and no duplicate write.
    expect(server.countCalls()).toBe(1)
    expect(server.listCalls()).toBe(1)
    expect(server.putCount()).toBe(1)
  })
})

describe('the same row chosen again after a close (station 010 R2, finding 1)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  it('sends the write once and navigates once to the row when it completes', async () => {
    const user = userEvent.setup({ delay: null })
    const server = installGatedInbox({
      notifications: [staffNotification({ id: 'notification-a' })],
      unreadCount: 1,
    })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })

    fireEvent.click(bell)
    await screen.findByText(STAFF_TITLE)
    fireEvent.click(notificationRow(STAFF_TITLE))
    await waitFor(() => expect(server.putCount()).toBe(1))
    expect(server.putBody(0)).toEqual({ notificationIds: ['notification-a'] })

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // The person chooses the SAME row again while its write is in flight.
    fireEvent.click(bell)
    await screen.findByText(STAFF_TITLE)
    fireEvent.click(notificationRow(STAFF_TITLE))
    expect(server.putCount()).toBe(1)

    // The write completes: exactly one navigation, to the row chosen again.
    await act(async () => {
      server.releasePut()
    })
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1))
    expect(push).toHaveBeenCalledWith(APPROVED_LINK)
    expect(push).not.toHaveBeenCalledWith(APPROVED_LINK_B)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})

describe('the unread count against the writes (station 010 R2, finding 2)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  it('keeps the fresh count when the write of a linkless row completes', async () => {
    const server = installRaceInbox({
      notifications: [
        staffNotification({ id: 'notification-a', link: undefined }),
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: APPROVED_LINK_B }),
      ],
      unreadCount: 2,
    })
    render(<NotificationDropdown />)
    fireEvent.click(screen.getByRole('button', { name: BELL_EN }))
    await screen.findByText(STAFF_TITLE)
    expect(screen.getByText('2')).toBeInTheDocument()

    // One write of a linkless row is in flight.
    fireEvent.click(notificationRow(STAFF_TITLE))
    await waitFor(() => expect(server.putCount()).toBe(1))

    // The real-time refresh answers the count after the commit on the server.
    mockRealtimeCallback.current?.()
    server.releaseCount(1)
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument())

    // The write returns: the fresh count must survive it.
    await act(async () => {
      server.releasePut()
    })

    expect(screen.getByText('1')).toBeInTheDocument()
    expect(screen.queryByText('0')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: MARK_ALL_EN })).toBeInTheDocument()
    expect(server.putCount()).toBe(1)
  })

  it('lets a stale count answer lose against the success of the write', async () => {
    const server = installRaceInbox({
      notifications: [
        staffNotification({ id: 'notification-a', link: undefined }),
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: APPROVED_LINK_B }),
      ],
      unreadCount: 2,
    })
    render(<NotificationDropdown />)
    fireEvent.click(screen.getByRole('button', { name: BELL_EN }))
    await screen.findByText(STAFF_TITLE)

    // A count read issued before the write commits.
    mockRealtimeCallback.current?.()

    // The write completes first.
    fireEvent.click(notificationRow(STAFF_TITLE))
    await waitFor(() => expect(server.putCount()).toBe(1))
    await act(async () => {
      server.releasePut()
    })
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument())

    // The stale pre-commit answer arrives afterwards.
    await act(async () => {
      server.releaseCount(2)
    })

    // It must not overwrite the success of the write.
    expect(screen.getByText('1')).toBeInTheDocument()
    expect(screen.queryByText('2')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: MARK_ALL_EN })).toBeInTheDocument()
  })

  it('does not let a count snapshot taken during a pending read win after it completes', async () => {
    const server = installRaceInbox({
      notifications: [
        staffNotification({ id: 'notification-a', link: undefined }),
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: APPROVED_LINK_B }),
      ],
      unreadCount: 2,
    })
    render(<NotificationDropdown />)
    fireEvent.click(screen.getByRole('button', { name: BELL_EN }))
    await screen.findByText(STAFF_TITLE)
    expect(screen.getByText('2')).toBeInTheDocument()

    // The read of the count starts while the write is in flight, and its
    // snapshot is pre-commit.
    fireEvent.click(notificationRow(STAFF_TITLE))
    await waitFor(() => expect(server.putCount()).toBe(1))
    mockRealtimeCallback.current?.()

    // The write completes.
    await act(async () => {
      server.releasePut()
    })
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument())

    // One authoritative refresh after the write is allowed, answered 1.
    mockRealtimeCallback.current?.()
    await act(async () => {
      server.releaseLatestCount(1)
    })
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument())

    // The stale pre-commit snapshot replies afterwards.
    if (server.pendingCounts() > 0) {
      await act(async () => {
        server.releaseCount(2)
      })
    }

    // It must not leave 2 instead of 1.
    expect(screen.getByText('1')).toBeInTheDocument()
    expect(screen.queryByText('2')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: MARK_ALL_EN })).toBeInTheDocument()
    expect(server.putCount()).toBe(1)
  })
})

describe('the bulk read focus (station 010 R2, finding 3)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  it('keeps the keyboard focus inside the popup when the bulk read unmounts its control', async () => {
    const user = userEvent.setup({ delay: null })
    const server = installGatedInbox({
      notifications: [staffNotification(), otherNotification()],
      unreadCount: 2,
    })
    render(<NotificationDropdown />)
    fireEvent.click(screen.getByRole('button', { name: BELL_EN }))
    await screen.findByText(STAFF_TITLE)
    const bell = screen.getByRole('button', { name: BELL_EN })
    const markAll = screen.getByRole('button', { name: MARK_ALL_EN })

    markAll.focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(server.putCount()).toBe(1))
    expect(markAll).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)

    await act(async () => {
      server.releasePut()
    })
    await waitFor(() => expect(screen.queryByText('2')).not.toBeInTheDocument())

    // The control is gone; the focus must stay inside the open popup.
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(document.activeElement).toBe(bell)
  })
})

describe('the accepted fresher count across overlapping writes (station 010 R7, Sol P2)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  it('keeps the accepted fresher count across two overlapping writes and reconciles once', async () => {
    const server = installBulkInbox({
      notifications: [
        staffNotification({ id: 'notification-a', link: undefined }),
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined }),
      ],
      unreadCount: 2,
    })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    fireEvent.click(bell)
    server.releaseList()
    await screen.findByText(STAFF_TITLE)
    expect(bell.textContent).toBe('2')

    // Both writes are issued, and the fresher count of 1 (both committed,
    // one new unread row on the server) is accepted while both are still
    // pending.
    fireEvent.click(notificationRow(STAFF_TITLE))
    await waitFor(() => expect(server.putCount()).toBe(1))
    fireEvent.click(notificationRow(STAFF_TITLE_B))
    await waitFor(() => expect(server.putCount()).toBe(2))
    await act(async () => {
      mockRealtimeCallback.current?.()
    })
    await act(async () => {
      server.releaseCount(1)
    })
    await waitFor(() => expect(bell.textContent).toBe('1'))

    // Both writes settle before the corrective GET finishes: the badge stays
    // 1 and the bulk control remains.
    await act(async () => {
      server.releasePut()
    })
    expect(bell.textContent).toBe('1')
    await act(async () => {
      server.releasePut()
    })
    expect(bell.textContent).toBe('1')
    expect(screen.getByRole('button', { name: MARK_ALL_EN })).toBeInTheDocument()

    // Exactly one corrective GET reconciles the same value.
    expect(server.pendingCounts()).toBe(1)
    await act(async () => {
      server.releaseCount(1)
    })
    expect(bell.textContent).toBe('1')
    expect(server.putCount()).toBe(2)
    expect(server.countCalls()).toBe(2)
  })

  it('never decrements an accepted fresher observation across equal, decreasing and increasing counts', async () => {
    const server = installBulkInbox({
      notifications: [
        staffNotification({ id: 'notification-a', link: undefined }),
        staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined }),
      ],
      unreadCount: 2,
    })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    fireEvent.click(bell)
    server.releaseList()
    await screen.findByText(STAFF_TITLE)
    expect(bell.textContent).toBe('2')

    // Equal: the fresher count matches the badge while a write is pending.
    fireEvent.click(notificationRow(STAFF_TITLE))
    await waitFor(() => expect(server.putCount()).toBe(1))
    await act(async () => {
      mockRealtimeCallback.current?.()
    })
    await act(async () => {
      server.releaseCount(2)
    })
    await waitFor(() => expect(bell.textContent).toBe('2'))

    // The write settles: the corrective GET of the equal count answers with
    // the post-commit truth, and no subtraction happens.
    await act(async () => {
      server.releasePut()
    })
    expect(server.pendingCounts()).toBe(1)
    await act(async () => {
      server.releaseCount(1)
    })
    await waitFor(() => expect(bell.textContent).toBe('1'))

    // Decreasing: the server has only row B left unread now, and the write
    // of B is issued over that fresh count.
    fireEvent.click(notificationRow(STAFF_TITLE_B))
    await waitFor(() => expect(server.putCount()).toBe(2))
    await act(async () => {
      mockRealtimeCallback.current?.()
    })
    await act(async () => {
      server.releaseCount(1)
    })
    await waitFor(() => expect(bell.textContent).toBe('1'))

    // Failure: the write of B fails. Its corrective GET answers with the
    // unchanged truth, and the badge keeps the accepted value.
    await act(async () => {
      server.failPut()
    })
    expect(server.pendingCounts()).toBe(1)
    await act(async () => {
      server.releaseCount(1)
    })
    await waitFor(() => expect(bell.textContent).toBe('1'))

    // Increasing: the retry of B is issued, the server commits it and new
    // rows arrive: the fresher count of 3.
    fireEvent.click(notificationRow(STAFF_TITLE_B))
    await waitFor(() => expect(server.putCount()).toBe(3))
    await act(async () => {
      mockRealtimeCallback.current?.()
    })
    await act(async () => {
      server.releaseCount(3)
    })
    await waitFor(() => expect(bell.textContent).toBe('3'))

    // The retry settles: its corrective GET reconciles the post-commit truth
    // with the different final count, and no subtraction happens.
    await act(async () => {
      server.releasePut()
    })
    expect(server.pendingCounts()).toBe(1)
    await act(async () => {
      server.releaseCount(2)
    })
    await waitFor(() => expect(bell.textContent).toBe('2'))
    expect(screen.getByRole('button', { name: MARK_ALL_EN })).toBeInTheDocument()

    // Every count read was answered in order, and no write was duplicated.
    expect(server.countCalls()).toBe(6)
    expect(server.putCount()).toBe(3)
  })
})

describe('the count reconciliation matrix (station 010 R7, Sol P2 + GLM 5.4)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  it.each([
    ['two overlapping writes with an increasing pre-commit count settled in order',
      { writes: 2, realtime: 3, reopen: false, reversed: false, failRetry: false, stale: false, accepted: 3, final: 1, puts: 2, counts: 2, pendingAfterWrites: 1 }],
    ['two overlapping writes with a decreasing post-commit count settled in reverse',
      { writes: 2, realtime: 1, reopen: false, reversed: true, failRetry: false, stale: false, accepted: 1, final: 1, puts: 2, counts: 2, pendingAfterWrites: 1 }],
    ['two overlapping writes with an equal count, a failure, then a retry',
      { writes: 2, realtime: 2, reopen: false, reversed: false, failRetry: true, stale: false, accepted: 0, final: 0, puts: 3, counts: 2, pendingAfterWrites: 0 }],
    ['a stale pre-commit snapshot delivered after the write boundary',
      { writes: 1, realtime: 1, reopen: false, reversed: false, failRetry: false, stale: true, accepted: 1, final: 0, puts: 1, counts: 3, pendingAfterWrites: 1 }],
    ['an opened-again list showing the committed row and a new unread while the write is pending',
      { writes: 1, realtime: 0, reopen: true, reversed: false, failRetry: false, stale: false, accepted: 1, final: 1, puts: 1, counts: 1, pendingAfterWrites: 1 }],
  ])('reconciles %s', async (_name, row) => {
    const server = installBulkInbox({
      notifications: [
        staffNotification({ id: 'notification-a', link: undefined }),
        ...(row.writes === 2
          ? [staffNotification({ id: 'notification-b', title: STAFF_TITLE_B, link: undefined })]
          : []),
      ],
      unreadCount: row.writes,
    })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    fireEvent.click(bell)
    server.releaseList()
    await screen.findByText(STAFF_TITLE)
    expect(bell.textContent).toBe(String(row.writes))

    // The writes are issued.
    fireEvent.click(notificationRow(STAFF_TITLE))
    await waitFor(() => expect(server.putCount()).toBe(1))
    if (row.writes === 2) {
      fireEvent.click(notificationRow(STAFF_TITLE_B))
      await waitFor(() => expect(server.putCount()).toBe(2))
    }

    // The fresher observation lands while the writes are pending: a
    // real-time count, or the opened-again list that already includes the
    // committed row.
    if (row.reopen) {
      const user = userEvent.setup({ delay: null })
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      fireEvent.click(bell)
      server.setListAnswer({
        notifications: [
          staffNotification({ id: 'notification-a', title: STAFF_TITLE, link: undefined, isRead: true }),
          staffNotification({ id: 'notification-c', title: STAFF_TITLE_C, link: undefined }),
        ],
        unreadCount: row.final,
      })
      server.releaseList()
      await screen.findByText(STAFF_TITLE_C)
    } else {
      await act(async () => {
        mockRealtimeCallback.current?.()
      })
      const realtimeId = server.pendingCountIds()[0]
      await act(async () => {
        server.stageCount(realtimeId, row.realtime)
      })
      await act(async () => {
        server.deliverCount(realtimeId)
      })
    }
    await waitFor(() => expect(bell.textContent).toBe(String(row.reopen ? row.final : row.realtime)))

    // A stale snapshot read is created across the write boundary when the
    // row asks for it; its id is pinned when created and its distinguishable
    // stale value is staged before the write completes.
    let staleId = 0
    if (row.stale) {
      await act(async () => {
        mockRealtimeCallback.current?.()
      })
      staleId = server.pendingCountIds()[0]
      await act(async () => {
        server.stageCount(staleId, 7)
      })
    }

    // The writes complete in the row's order; a failed write is retried.
    if (row.reversed) {
      await act(async () => {
        server.releaseLatestPut(true)
      })
      await act(async () => {
        server.releasePut()
      })
    } else if (row.failRetry) {
      await act(async () => {
        server.failPut()
      })
      await act(async () => {
        server.releasePut()
      })
      // Both settled: the corrective GET answers with A still unread, before
      // the retry.
      expect(server.pendingCounts()).toBe(1)
      await act(async () => {
        server.releaseCount(1)
      })
      await waitFor(() => expect(bell.textContent).toBe('1'))
      expect(screen.getByRole('button', { name: MARK_ALL_EN })).toBeInTheDocument()

      // The retry with no overlapping count: the successful local projection
      // means zero.
      fireEvent.click(notificationRow(STAFF_TITLE))
      await waitFor(() => expect(server.putCount()).toBe(row.puts))
      await act(async () => {
        server.releasePut()
      })
    } else {
      await act(async () => {
        server.releasePut()
      })
      expect(bell.textContent).toBe(String(row.accepted))
      if (row.writes === 2) {
        await act(async () => {
          server.releasePut()
        })
        expect(bell.textContent).toBe(String(row.accepted))
      }
    }

    // The accepted fresher observation survives every completion: the
    // delivered real-time count for these rows, the reopened list's count,
    // or the projected commits when the observation predates them. A zero
    // count renders as an empty bell, never the literal text.
    expect(bell.textContent).toBe(row.accepted === 0 ? '' : String(row.accepted))
    if (row.accepted === 0) {
      expect(screen.queryByRole('button', { name: MARK_ALL_EN })).not.toBeInTheDocument()
    } else {
      expect(screen.getByRole('button', { name: MARK_ALL_EN })).toBeInTheDocument()
    }

    // The stale snapshot read is delivered by its pinned id after the writes
    // complete: its boundary-crossing answer must be rejected.
    if (row.stale) {
      expect(server.pendingCountIds()).toContain(staleId)
      await act(async () => {
        server.deliverCount(staleId)
      })
      expect(bell.textContent).toBe(row.accepted === 0 ? '' : String(row.accepted))
    }

    // The authoritative reconciliation: exactly the corrective reads the
    // flow leaves behind, each answered with the final value.
    expect(server.pendingCounts()).toBe(row.pendingAfterWrites)
    for (const correctiveId of server.pendingCountIds()) {
      await act(async () => {
        server.stageCount(correctiveId, row.final)
        server.deliverCount(correctiveId)
      })
    }
    if (row.final === 0) {
      await waitFor(() => expect(bell.textContent).toBe(''))
      expect(screen.queryByRole('button', { name: MARK_ALL_EN })).not.toBeInTheDocument()
    } else {
      await waitFor(() => expect(bell.textContent).toBe(String(row.final)))
      expect(screen.getByRole('button', { name: MARK_ALL_EN })).toBeInTheDocument()
    }
    expect(server.putCount()).toBe(row.puts)
    expect(server.countCalls()).toBe(row.counts)
  })
})

describe('the post-write count (station 010 R8, AC-T077-04/07/08)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLocale.current = 'en'
  })

  async function startSingleRead(reopen = false) {
    const a = staffNotification({ id: 'notification-a', link: undefined })
    const server = installBulkInbox({ notifications: [a], unreadCount: 1 })
    render(<NotificationDropdown />)
    const bell = screen.getByRole('button', { name: BELL_EN })
    fireEvent.click(bell)
    expect(server.listCalls()).toBe(1)
    expect(server.pendingLists()).toBe(1)
    await act(async () => server.releaseList())
    fireEvent.click(notificationRow(STAFF_TITLE))
    expect(bell.textContent).toBe('1')
    expect(readRequests(server.fetchMock)).toEqual([{ notificationIds: ['notification-a'] }])

    if (reopen) {
      await userEvent.setup({ delay: null }).keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      fireEvent.click(bell)
      expect(server.listCalls()).toBe(2)
      expect(server.pendingLists()).toBe(1)
      // Capture the reopened list before the commit. Use a distinguishable
      // aggregate to detect any stale badge update, even while correcting.
      server.setListAnswer({ notifications: [a], unreadCount: 7 })
    }

    expect(mockRealtimeCallback.current).toBeDefined()
    // A has committed on the server. Deliver its count before the PUT answers.
    await act(async () => {
      mockRealtimeCallback.current!()
    })
    expect(server.pendingCountIds()).toEqual([1])
    server.stageCount(1, 0)
    await act(async () => server.deliverCount(1))
    expect(bell.textContent).toBe('')
    expect(screen.queryByRole('button', { name: MARK_ALL_EN })).not.toBeInTheDocument()
    expect(server.pendingCountIds()).toEqual([])

    // C arrives after request 1 captured zero. The PUT settles, and the
    // corrective request captures the new total before another GET starts.
    await act(async () => server.releasePut())
    expect(server.pendingCountIds()).toEqual([2])
    server.stageCount(2, 1)
    return { bell, server }
  }

  function badgeAndBulk(bell: HTMLElement) {
    const bulk = screen.queryByRole<HTMLButtonElement>('button', { name: MARK_ALL_EN })
    return { badge: bell.textContent, bulkAvailable: bulk !== null && !bulk.disabled }
  }

  it.each([
    ['HTTP 503 arrives before the correction', 'newer-first', 503, 1],
    ['HTTP 503 arrives after the correction', 'correction-first', 503, 1],
    ['a newer response is missing the count', 'newer-first', 200, 1],
    ['a newer valid count supersedes the correction', 'newer-first', null, 2],
  ] as const)('keeps the latest valid observation when %s', async (_name, order, status, expectedCount) => {
    const { bell, server } = await startSingleRead()
    await act(async () => {
      mockRealtimeCallback.current!()
    })
    expect(server.pendingCountIds()).toEqual([2, 3])
    if (status === null) server.stageCount(3, expectedCount)
    const deliverCorrection = () => act(async () => server.deliverCount(2))
    const deliverNewer = () => act(async () => {
      if (status === null) server.deliverCount(3)
      else server.deliverCountWithoutValue(3, status)
    })

    let beforeNewerReply: ReturnType<typeof badgeAndBulk> | undefined
    if (order === 'correction-first') {
      await deliverCorrection()
      expect(server.pendingCountIds()).toEqual([3])
      beforeNewerReply = badgeAndBulk(bell)
      await deliverNewer()
    } else {
      await deliverNewer()
      expect(server.pendingCountIds()).toEqual([2])
      await deliverCorrection()
    }

    expect(server.pendingCountIds()).toEqual([])
    expect(server.countCalls()).toBe(3)
    expect(server.listCalls()).toBe(1)
    expect(server.putCount()).toBe(1)
    expect(badgeAndBulk(bell)).toEqual({ badge: String(expectedCount), bulkAvailable: true })
    if (order === 'correction-first') {
      expect(beforeNewerReply).toEqual({ badge: '1', bulkAvailable: true })
    }
  })

  it.each([
    ['the stale list arrives after a successful correction', 'list-after'],
    ['the stale list arrives while the correction is pending', 'list-during'],
    ['the stale list arrives after a failed correction', 'failed-correction'],
  ] as const)('reconciles a reopened inbox when %s', async (_name, order) => {
    const { bell, server } = await startSingleRead(true)
    const deliverStaleList = () => act(async () => server.releaseList())

    if (order === 'list-during') {
      await deliverStaleList()
      expect(server.pendingCountIds()).toEqual([2])
      expect(bell.textContent).toBe('')
    }
    if (order === 'failed-correction') {
      await act(async () => server.deliverCountWithoutValue(2, 503))
      expect(server.pendingCountIds()).toEqual([])
      expect(bell.textContent).toBe('')
    } else {
      await act(async () => server.deliverCount(2))
    }
    if (order !== 'list-during') await deliverStaleList()

    // A's stale unread payload must neither restore the unread styling nor
    // make a second click send another write.
    expect(screen.getByText(STAFF_TITLE)).toHaveClass('font-medium')
    fireEvent.click(notificationRow(STAFF_TITLE))
    expect(readRequests(server.fetchMock)).toEqual([{ notificationIds: ['notification-a'] }])
    expect(push).not.toHaveBeenCalled()
    expect(server.listCalls()).toBe(2)
    expect(server.pendingLists()).toBe(0)

    const pendingAfterList = server.pendingCountIds()
    if (order === 'failed-correction') {
      expect(pendingAfterList).toEqual([3])
      expect(bell.textContent).toBe('')
    } else {
      expect(badgeAndBulk(bell)).toEqual({ badge: '1', bulkAvailable: true })
    }

    // Settle the recovery read in the control and the extra read on the red
    // baseline so an unanswered request cannot mask the result.
    if (pendingAfterList.includes(3)) {
      server.stageCount(3, 1)
      await act(async () => server.deliverCount(3))
    }
    expect(server.pendingCountIds()).toEqual([])
    expect(badgeAndBulk(bell)).toEqual({ badge: '1', bulkAvailable: true })
    expect(server.countCalls()).toBe(order === 'failed-correction' ? 3 : 2)
  })
})
