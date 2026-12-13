import * as React from 'react'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { IntlTestProvider, renderWithIntl } from '@/test-utils/intl'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
import userEvent from '@testing-library/user-event'

jest.mock('next-auth/react', () => ({ useSession: jest.fn() }))
jest.mock('@/components/ui/toast', () => ({
  toast: { error: jest.fn(), success: jest.fn() },
}))
jest.mock('@/hooks', () => ({ useRealtimeData: jest.fn() }))

import { useSession } from 'next-auth/react'
import { toast } from '@/components/ui/toast'
import { useRealtimeData } from '@/hooks'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

const mockedUseSession = useSession as unknown as jest.Mock
const mockedRealtime = useRealtimeData as unknown as jest.Mock
const toastError = (toast as unknown as { error: jest.Mock }).error

const COMMENTS_URL = '/api/comments?documentType=work_order&documentId=wo-1'
const ACTIVITY_URL = '/api/document-activity?entityType=work_order&entityId=wo-1'

const commentRows = [
  {
    id: 'c1',
    content: 'First note',
    createdAt: '2026-01-01T10:00:00.000Z',
    userId: 'u1',
    user: { fullName: 'Ada Owner' },
  },
  {
    id: 'c2',
    content: 'Second note',
    createdAt: '2026-01-02T10:00:00.000Z',
    userId: 'u2',
    user: { fullName: 'Bob Other' },
  },
]

const activityRows = [
  {
    id: 'a1',
    action: 'create',
    description: null,
    metadata: null,
    createdAt: '2026-01-01T09:00:00.000Z',
    user: null,
  },
  {
    id: 'a2',
    action: 'weird_action',
    description: 'Custom description',
    metadata: null,
    createdAt: '2026-01-02T09:00:00.000Z',
    user: { fullName: 'Ada Owner' },
  },
]

interface Res {
  ok: boolean
  json: () => Promise<unknown>
}

const ok = (data: unknown): Promise<Res> => Promise.resolve({ ok: true, json: async () => data })
const fail = (data: unknown = { error: 'boom' }): Promise<Res> =>
  Promise.resolve({ ok: false, json: async () => data })

const routes: {
  comments: () => Promise<Res>
  activity: () => Promise<Res>
  post: () => Promise<Res>
  del: (id: string) => Promise<Res>
} = {
  comments: () => ok(commentRows),
  activity: () => ok(activityRows),
  post: () => ok({ id: 'c9' }),
  del: () => ok({}),
}

function fetchMock() {
  return global.fetch as unknown as jest.Mock
}

function renderComments() {
  return renderWithIntl(
    <DocumentCommentsAndActivity
      documentType="work_order"
      documentId="wo-1"
      entityType="work-order"
    />,
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  mockedUseSession.mockReturnValue({ data: { user: { id: 'u1' } }, status: 'authenticated' })
  mockedRealtime.mockImplementation(() => undefined)
  routes.comments = () => ok(commentRows)
  routes.activity = () => ok(activityRows)
  routes.post = () => ok({ id: 'c9' })
  routes.del = () => ok({})
  global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === COMMENTS_URL) return routes.comments()
    if (url === ACTIVITY_URL) return routes.activity()
    if (url === '/api/comments' && init?.method === 'POST') return routes.post()
    if (url.startsWith('/api/comments/') && init?.method === 'DELETE') {
      return routes.del(url.replace('/api/comments/', ''))
    }
    throw new Error('unexpected fetch: ' + url)
  }) as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
})

describe('DocumentCommentsAndActivity', () => {
  it('fetches both lists on mount and subscribes to realtime without a mount refresh', async () => {
    renderComments()
    await screen.findByText('First note')

    expect(fetchMock().mock.calls.map((call) => call[0])).toEqual([COMMENTS_URL, ACTIVITY_URL])
    expect(mockedRealtime).toHaveBeenCalled()
    for (const call of mockedRealtime.mock.calls) {
      expect(call[1]).toEqual({ entityType: 'work-order', refreshOnMount: false })
    }
    const refresh = mockedRealtime.mock.calls[mockedRealtime.mock.calls.length - 1][0]

    await act(async () => {
      await refresh()
    })
    await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(4))
    expect(fetchMock().mock.calls.map((call) => call[0])).toEqual([
      COMMENTS_URL,
      ACTIVITY_URL,
      COMMENTS_URL,
      ACTIVITY_URL,
    ])
  })

  it('shows independent counts and panels and keeps the draft across tabs', async () => {
    const user = userEvent.setup({ delay: null })
    routes.activity = () => ok([activityRows[0]])
    renderComments()
    await screen.findByText('First note')

    const commentsTab = screen.getByRole('button', { name: /Comments/ })
    const activityTab = screen.getByRole('button', { name: /Activity/ })
    expect(within(commentsTab).getByText('2')).toBeInTheDocument()
    expect(within(activityTab).getByText('1')).toBeInTheDocument()

    await user.type(screen.getByRole('textbox'), 'draft text')
    await user.click(activityTab)
    expect(await screen.findByText('create')).toBeInTheDocument()
    expect(screen.queryByText('First note')).not.toBeInTheDocument()

    await user.click(commentsTab)
    expect(await screen.findByText('First note')).toBeInTheDocument()
    expect(screen.getByRole('textbox')).toHaveValue('draft text')
  })

  it('maps activity records and falls back to the raw action and to no user', async () => {
    const user = userEvent.setup({ delay: null })
    renderComments()
    await screen.findByText('First note')

    await user.click(screen.getByRole('button', { name: /Activity/ }))
    expect(await screen.findByText('create')).toBeInTheDocument()
    expect(screen.getByText('Custom description')).toBeInTheDocument()
    expect(screen.getByText(/Ada Owner/)).toBeInTheDocument()
  })

  it('deletes only the signed-in user comment and drops it locally', async () => {
    const user = userEvent.setup({ delay: null })
    renderComments()
    await screen.findByText('First note')

    const deleteButtons = screen.getAllByRole('button', { name: 'Delete comment' })
    expect(deleteButtons).toHaveLength(1)

    await user.click(deleteButtons[0])
    await waitFor(() => expect(screen.queryByText('First note')).not.toBeInTheDocument())
    expect(fetchMock()).toHaveBeenCalledWith('/api/comments/c1', { method: 'DELETE' })
    expect(screen.getByText('Second note')).toBeInTheDocument()
    expect(toastError).not.toHaveBeenCalled()
  })

  it('keeps the comment and reports a toast when the delete fails', async () => {
    const user = userEvent.setup({ delay: null })
    routes.del = () => fail()
    renderComments()
    await screen.findByText('First note')

    await user.click(screen.getByRole('button', { name: 'Delete comment' }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Failed to delete comment'))
    expect(screen.getByText('First note')).toBeInTheDocument()
  })

  it('posts the trimmed draft on Enter, clears it and refetches the comments', async () => {
    const user = userEvent.setup({ delay: null })
    renderComments()
    await screen.findByText('First note')

    await user.type(screen.getByRole('textbox'), '  hello  ')
    await user.keyboard('{Enter}')

    await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue(''))
    const post = fetchMock().mock.calls.find(
      (call) => call[0] === '/api/comments' && call[1]?.method === 'POST',
    )
    expect(post).toBeDefined()
    expect(post[1].headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(post[1].body)).toEqual({
      documentType: 'work_order',
      documentId: 'wo-1',
      content: 'hello',
    })
    await waitFor(() =>
      expect(fetchMock().mock.calls.filter((call) => call[0] === COMMENTS_URL)).toHaveLength(2),
    )
  })

  it('does not post on Shift+Enter', async () => {
    const user = userEvent.setup({ delay: null })
    renderComments()
    await screen.findByText('First note')

    await user.type(screen.getByRole('textbox'), 'x')
    await user.keyboard('{Shift>}{Enter}{/Shift}')

    expect(
      fetchMock().mock.calls.some((call) => call[1]?.method === 'POST'),
    ).toBe(false)
    expect(screen.getByRole('textbox')).toHaveValue('x')
  })

  it('keeps the draft and shows the API error when posting fails', async () => {
    const user = userEvent.setup({ delay: null })
    routes.post = () => fail({ error: 'Nope' })
    renderComments()
    await screen.findByText('First note')

    await user.type(screen.getByRole('textbox'), 'keep me')
    await user.click(screen.getByRole('button', { name: 'Send comment' }))

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Nope'))
    expect(screen.getByRole('textbox')).toHaveValue('keep me')
  })

  it('disables send on a blank draft and disables the input while posting', async () => {
    const user = userEvent.setup({ delay: null })
    let release!: (value: Res) => void
    routes.post = () =>
      new Promise<Res>((resolve) => {
        release = resolve
      })
    renderComments()
    await screen.findByText('First note')

    const send = screen.getByRole('button', { name: 'Send comment' })
    expect(send).toBeDisabled()
    await user.type(screen.getByRole('textbox'), 'hi')
    expect(send).toBeEnabled()

    await user.click(send)
    await waitFor(() => expect(screen.getByRole('textbox')).toBeDisabled())
    expect(screen.getByRole('button', { name: 'Send comment' })).toBeDisabled()

    await act(async () => {
      release({ ok: true, json: async () => ({ id: 'c9' }) })
    })
    await waitFor(() => expect(screen.getByRole('textbox')).toBeEnabled())
  })

  it('keeps the two tabs as sequential Tab stops that activate with Enter and Space', async () => {
    const user = userEvent.setup({ delay: null })
    renderComments()
    await screen.findByText('First note')

    const commentsTab = screen.getByRole('button', { name: /Comments/ })
    const activityTab = screen.getByRole('button', { name: /Activity/ })

    await user.tab()
    expect(commentsTab).toHaveFocus()
    await user.tab()
    expect(activityTab).toHaveFocus()

    await user.keyboard('{Enter}')
    expect(await screen.findByText('Custom description')).toBeInTheDocument()

    await user.tab({ shift: true })
    expect(commentsTab).toHaveFocus()
    await user.keyboard(' ')
    expect(await screen.findByText('First note')).toBeInTheDocument()
  })
})

/**
 * Station 2.7 (2.7c, T029) — the relative time of the comments.
 *
 * The wording of the language of the screen and one reference for the whole
 * list: a list never shows two different "three minutes ago".
 */
describe('the relative time of the comments', () => {
  const CLOCK = new Date('2026-01-02T09:00:00Z')

  const recentComments = [
    {
      id: 'c1',
      content: 'First note',
      createdAt: '2026-01-02T08:57:00.000Z',
      userId: 'u1',
      user: { fullName: 'Ada Owner' },
    },
  ]

  function renderCommentsWithClock(locale: 'ar' | 'en' = 'en') {
    return render(
      <IntlTestProvider locale={locale}>
        <FormattingClockProvider referenceTime={CLOCK}>
          <DocumentCommentsAndActivity
            documentType="work_order"
            documentId="wo-1"
            entityType="work-order"
          />
        </FormattingClockProvider>
      </IntlTestProvider>,
    )
  }

  it('writes the relative time in the language of the screen', async () => {
    jest.useFakeTimers()
    try {
      jest.setSystemTime(CLOCK)
      routes.comments = () => ok(recentComments)
      renderCommentsWithClock('ar')

      expect(await screen.findByText('قبل 3 دقائق')).toBeInTheDocument()
      expect(screen.queryByText('3 minutes ago')).not.toBeInTheDocument()
    } finally {
      jest.useRealTimers()
    }
  })

  it('refreshes the reference for all comments after posting an hour later', async () => {
    jest.useFakeTimers()
    try {
      jest.setSystemTime(CLOCK)
      routes.comments = () => ok(recentComments)
      renderCommentsWithClock()

      expect(await screen.findByText('3 minutes ago')).toBeInTheDocument()

      jest.setSystemTime(new Date('2026-01-02T10:00:00Z'))
      routes.post = () => {
        routes.comments = () => ok([...recentComments, {
          ...recentComments[0],
          id: 'c2',
          content: 'New note',
          createdAt: new Date().toISOString(),
        }])
        return ok({ id: 'c2' })
      }
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      await user.type(screen.getByRole('textbox'), 'New note{Enter}')

      expect(await screen.findByText('New note')).toBeInTheDocument()
      expect(screen.getByText('now')).toBeInTheDocument()
      expect(screen.getByText('1 hour ago')).toBeInTheDocument()
    } finally {
      jest.useRealTimers()
    }
  })

  it('keeps the activity refresh time when its tab opens after the refresh', async () => {
    jest.useFakeTimers()
    try {
      jest.setSystemTime(CLOCK)
      routes.comments = () => ok(recentComments)
      renderCommentsWithClock()
      await screen.findByText('First note')

      jest.setSystemTime(new Date('2026-01-02T10:00:00Z'))
      routes.activity = () => ok([{
        ...activityRows[0],
        description: 'Just updated',
        createdAt: new Date().toISOString(),
      }])
      const refresh = mockedRealtime.mock.lastCall?.[0]
      await act(async () => { await refresh() })

      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      await user.click(screen.getByRole('button', { name: /Activity/ }))

      expect(screen.getByText('Just updated')).toBeInTheDocument()
      expect(screen.getByText('now')).toBeInTheDocument()
    } finally {
      jest.useRealTimers()
    }
  })
})
