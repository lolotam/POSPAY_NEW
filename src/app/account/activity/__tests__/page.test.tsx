import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import ActivityPage from '../page'

interface ActivityFixture {
  id: string
  type: string
  action: string
  description: string
  companyName: string | null
  createdAt: string
  metadata?: Record<string, unknown>
}

/** A long Arabic action and description: the kind of text that used to be cut off. */
const LONG_ACTION = 'تحديث إعدادات الشركة والمخزون'
const LONG_DESCRIPTION = 'تم تحديث بيانات الفواتير والضرائب والفرع الرئيسي بالكامل بنجاح في النظام'

const LONG_ENTRY: ActivityFixture = {
  id: 'act-1',
  type: 'site_updated',
  action: LONG_ACTION,
  description: LONG_DESCRIPTION,
  companyName: 'Shop Kuwait',
  createdAt: '2026-12-20T08:00:00.000Z',
}

/** The id the API filters by and the caption of its chip, in the order of the page. */
const FILTERS: Array<[id: string, caption: string]> = [
  ['all', 'All Activity'],
  ['login', 'Logins'],
  ['site_created', 'Sites'],
  ['payment', 'Payments'],
  ['wallet', 'Wallet'],
  ['security', 'Security'],
  ['site_updated', 'Settings'],
]

const PAGE_SIZE = 20

function activityRequestPath(type?: string, page = 0): string {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) })
  if (type) params.set('type', type)
  return `/api/account/activity?${params}`
}

describe('Account ActivityPage', () => {
  const originalFetch = global.fetch

  let fetchMock: jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

  beforeEach(() => {
    fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(async (input) => {
      const url = String(input)
      if (url.startsWith('/api/account/activity?')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ activities: [LONG_ENTRY], total: 1 }),
        } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  /** The addresses the page read the log from. */
  function activityRequests(): string[] {
    return fetchMock.mock.calls.map(([input]) => String(input)).filter((url) => url.startsWith('/api/account/activity?'))
  }

  function filterButtons(): HTMLButtonElement[] {
    return within(screen.getByRole('group', { name: 'Activity filters' })).getAllByRole('button')
  }

  describe('a long entry', () => {
    it('shows the whole action and description and lets both wrap', async () => {
      renderWithIntl(<ActivityPage />)

      const action = await screen.findByText(LONG_ACTION)
      const description = screen.getByText(LONG_DESCRIPTION)
      expect(action.tagName).toBe('P')
      expect(description.tagName).toBe('P')

      for (const text of [action, description]) {
        expect(text.className).not.toMatch(/\btruncate\b/)
        expect(text).toHaveClass('break-words')
        // The wrapping needs a parent that may shrink.
        expect(text.parentElement).toHaveClass('min-w-0')
      }
    })
  })

  describe('the filters', () => {
    it('marks the active filter as pressed and the others as not pressed', async () => {
      renderWithIntl(<ActivityPage />)
      await screen.findByText(LONG_ACTION)

      const buttons = filterButtons()
      expect(buttons.map((button) => button.textContent)).toEqual(FILTERS.map(([, caption]) => caption))
      expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual(
        FILTERS.map(([id]) => (id === 'all' ? 'true' : 'false')),
      )
      expect(activityRequests()).toEqual([activityRequestPath()])
    })

    it('moves the pressed state to the chosen filter and reads that type', async () => {
      renderWithIntl(<ActivityPage />)
      await screen.findByText(LONG_ACTION)

      fireEvent.click(screen.getByRole('button', { name: 'Logins' }))

      await waitFor(() => expect(activityRequests()).toContain(activityRequestPath('login')))
      expect(screen.getByRole('button', { name: 'Logins' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByRole('button', { name: 'All Activity' })).toHaveAttribute('aria-pressed', 'false')
      expect(screen.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-pressed', 'false')
      expect(activityRequests()).toEqual([activityRequestPath(), activityRequestPath('login')])
    })

    it.each(FILTERS.slice(2))('reads type=%s when its filter is chosen', async (id, caption) => {
      renderWithIntl(<ActivityPage />)
      await screen.findByText(LONG_ACTION)

      fireEvent.click(screen.getByRole('button', { name: caption }))

      await waitFor(() => expect(activityRequests()).toContain(activityRequestPath(id)))
      expect(screen.getByRole('button', { name: caption })).toHaveAttribute('aria-pressed', 'true')
      expect(filterButtons().filter((button) => button.getAttribute('aria-pressed') === 'true')).toHaveLength(1)
      expect(activityRequests()).toEqual([activityRequestPath(), activityRequestPath(id)])
    })

    it('drops the type when the choice returns to all activity', async () => {
      renderWithIntl(<ActivityPage />)
      await screen.findByText(LONG_ACTION)

      fireEvent.click(screen.getByRole('button', { name: 'Payments' }))
      await waitFor(() => expect(activityRequests()).toContain(activityRequestPath('payment')))
      fireEvent.click(screen.getByRole('button', { name: 'All Activity' }))

      await waitFor(() =>
        expect(activityRequests()).toEqual([activityRequestPath(), activityRequestPath('payment'), activityRequestPath()]),
      )
      expect(screen.getByRole('button', { name: 'All Activity' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByRole('button', { name: 'Payments' })).toHaveAttribute('aria-pressed', 'false')
    })
  })
})
