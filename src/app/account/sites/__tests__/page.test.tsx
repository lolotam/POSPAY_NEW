import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import type { BadgeTone } from '@/components/pospay/Badge'
import SitesPage from '../page'

const mockUseRealtimeData = jest.fn()

// The page reads its sites through the realtime hook. The stand-in does the
// mount read only, like the real hook does without a WebSocket.
jest.mock('@/hooks', () => ({
  useRealtimeData: (fetchFn: () => void | Promise<void>) => mockUseRealtimeData(fetchFn),
}))

const mockToastError = jest.fn()
const mockToastSuccess = jest.fn()

jest.mock('@/components/ui/toast', () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    success: (...args: unknown[]) => mockToastSuccess(...args),
  },
}))

type SubscriptionStatus = 'active' | 'trial' | 'past_due' | 'locked' | 'expired' | 'cancelled' | 'weird_status'

interface SiteFixture {
  id: string
  name: string
  slug: string
  businessType: string
  logoUrl: string | null
  status: string
  planExpiresAt: string | null
  role: string
  isOwner: boolean
  createdAt: string
  subscription: { status: string; trialEndsAt: string | null; currentPeriodEnd: string | null } | null
}

function makeSite(id: string, subscriptionStatus: SubscriptionStatus | null, overrides: Partial<SiteFixture> = {}): SiteFixture {
  return {
    id,
    name: `Shop ${id}`,
    slug: id,
    businessType: 'retail',
    logoUrl: null,
    status: 'active',
    planExpiresAt: null,
    role: 'owner',
    isOwner: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    subscription:
      subscriptionStatus === null
        ? null
        : { status: subscriptionStatus, trialEndsAt: null, currentPeriodEnd: null },
    ...overrides,
  }
}

/** The background of each tone of the PosPay badge. */
const TONE_BACKGROUND: Record<BadgeTone, string> = {
  neutral: 'bg-pp-surface-2',
  accent: 'bg-pp-accent-soft',
  success: 'bg-pp-success-soft',
  warning: 'bg-pp-warning-soft',
  danger: 'bg-pp-danger-soft',
  info: 'bg-pp-info-soft',
}

const STATUS_TONE: Array<[SubscriptionStatus, BadgeTone]> = [
  ['active', 'success'],
  ['trial', 'success'],
  ['past_due', 'warning'],
  ['locked', 'danger'],
  ['expired', 'danger'],
  ['cancelled', 'neutral'],
  ['weird_status', 'neutral'],
]

const ALL_STATUSES: SubscriptionStatus[] = STATUS_TONE.map(([status]) => status)

const SUCCESS = TONE_BACKGROUND.success

function classesOf(element: Element): string[] {
  return (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
}

/** The badge backgrounds an element carries, out of the six tones. */
function badgeBackgroundsOf(element: Element): string[] {
  const tones = Object.values(TONE_BACKGROUND)
  return classesOf(element).filter((name) => tones.includes(name))
}

/** The caption the page gives the subscription badge of a status. */
function planCaptionOf(status: string): string {
  return status === 'trial' ? 'Free trial' : 'Standard plan'
}

describe('Account SitesPage', () => {
  const originalFetch = global.fetch

  beforeAll(() => {
    // The ui-sdk popups wait for the end of the animations, and read
    // `CSS.supports` before they freeze the page behind the dialog. jsdom
    // knows neither.
    Element.prototype.getAnimations = () => []
    global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
  })

  beforeEach(() => {
    mockToastError.mockReset()
    mockToastSuccess.mockReset()
    mockUseRealtimeData.mockReset()
    mockUseRealtimeData.mockImplementation((fetchFn: () => void | Promise<void>) => {
      useEffect(() => {
        void fetchFn()
      }, [fetchFn])
      return { refresh: jest.fn(), isRealtime: false, isConnected: false }
    })
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  function installFetchMock(sites: SiteFixture[]) {
    const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(async (input, init) => {
      const url = String(input)
      if (url === '/api/account/companies' && init?.method === 'DELETE') {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ success: true }),
        } as unknown as Response
      }
      if (url === '/api/account/companies') {
        return { ok: true, status: 200, json: async () => sites } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch
    return fetchMock
  }

  describe('the subscription badge', () => {
    it.each(STATUS_TONE)('gives the %s subscription a %s badge', async (status, tone) => {
      installFetchMock([makeSite('s1', status)])
      renderWithIntl(<SitesPage />)

      const badge = await screen.findByText(planCaptionOf(status))
      expect(badgeBackgroundsOf(badge)).toEqual([TONE_BACKGROUND[tone]])
      if (tone !== 'success') {
        expect(classesOf(badge)).not.toContain(SUCCESS)
      }
    })

    it('keeps only the paid and the trial sites out of the danger and the neutral tones', async () => {
      installFetchMock(ALL_STATUSES.map((status) => makeSite(status, status)))
      renderWithIntl(<SitesPage />)

      const badges = await screen.findAllByText(/^(Free trial|Standard plan)$/)
      expect(badges).toHaveLength(ALL_STATUSES.length)

      const backgroundOf = (id: string) =>
        badgeBackgroundsOf(within(screen.getByRole('heading', { name: `Shop ${id}` }).closest('div.p-5') as HTMLElement).getByText(planCaptionOf(id)))
      const backgrounds = Object.fromEntries(ALL_STATUSES.map((status) => [status, backgroundOf(status)[0]]))
      expect(backgrounds).toEqual({
        active: SUCCESS,
        trial: SUCCESS,
        past_due: TONE_BACKGROUND.warning,
        locked: TONE_BACKGROUND.danger,
        expired: TONE_BACKGROUND.danger,
        cancelled: TONE_BACKGROUND.neutral,
        weird_status: TONE_BACKGROUND.neutral,
      })
    })

    it('shows no plan badge for a site without a subscription row', async () => {
      installFetchMock([makeSite('s1', null)])
      renderWithIntl(<SitesPage />)

      await screen.findByRole('heading', { name: 'Shop s1' })
      expect(screen.queryByText('Standard plan')).not.toBeInTheDocument()
      expect(screen.queryByText('Free trial')).not.toBeInTheDocument()
    })
  })

  describe('the header and the search', () => {
    it('leaves room for the search icon inside the field', async () => {
      installFetchMock([makeSite('s1', 'active')])
      renderWithIntl(<SitesPage />)

      const search = await screen.findByLabelText('Search sites...')
      expect(search).toHaveClass('account-input', 'ps-10')
    })

    it('keeps the New Site link on one line', async () => {
      installFetchMock([makeSite('s1', 'active')])
      renderWithIntl(<SitesPage />)

      const link = await screen.findByRole('link', { name: 'New Site' })
      expect(link).toHaveAttribute('href', '/account/sites/new')
      expect(classesOf(link)).toContain('no-underline')
    })
  })

  describe('the delete dialog', () => {
    it('asks for the password in an accessible dialog before it deletes the site', async () => {
      const fetchMock = installFetchMock([makeSite('s1', 'active')])
      const user = userEvent.setup()
      renderWithIntl(<SitesPage />)
      await screen.findByRole('heading', { name: 'Shop s1' })

      await user.click(screen.getByRole('button', { name: 'More options' }))
      await user.click(await screen.findByRole('menuitem', { name: 'Delete Site' }))

      const dialog = await screen.findByRole('dialog')
      expect(dialog).toHaveAccessibleName('Delete Site')
      expect(dialog).toHaveTextContent('This action cannot be undone')

      const password = within(dialog).getByLabelText('Enter your password to confirm')
      expect(password).toHaveAttribute('type', 'password')
      const cancelButton = within(dialog).getByRole('button', { name: 'Cancel' })
      const deleteButton = within(dialog).getByRole('button', { name: 'Delete Site' })
      expect(cancelButton).toBeEnabled()
      expect(deleteButton).toBeDisabled()

      await user.type(password, 'correct horse')
      expect(deleteButton).toBeEnabled()
      await user.click(deleteButton)

      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          '/api/account/companies',
          expect.objectContaining({ method: 'DELETE' }),
        ),
      )
      const [, request] = fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE') ?? []
      expect(JSON.parse(String(request?.body))).toEqual({ tenantId: 's1', password: 'correct horse' })
      expect(mockToastSuccess).toHaveBeenCalledWith('Site deleted successfully')
    })

    it('closes the dialog without a request when it is cancelled', async () => {
      const fetchMock = installFetchMock([makeSite('s1', 'active')])
      const user = userEvent.setup()
      renderWithIntl(<SitesPage />)
      await screen.findByRole('heading', { name: 'Shop s1' })

      await user.click(screen.getByRole('button', { name: 'More options' }))
      await user.click(await screen.findByRole('menuitem', { name: 'Delete Site' }))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
      expect(mockToastSuccess).not.toHaveBeenCalled()
    })

    it('offers no delete action on a site the account does not own', async () => {
      installFetchMock([makeSite('s1', 'active', { isOwner: false, role: 'admin' })])
      const user = userEvent.setup()
      renderWithIntl(<SitesPage />)
      await screen.findByRole('heading', { name: 'Shop s1' })

      await user.click(screen.getByRole('button', { name: 'More options' }))

      expect(await screen.findByRole('menuitem', { name: 'Open Dashboard' })).toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Delete Site' })).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })
})
