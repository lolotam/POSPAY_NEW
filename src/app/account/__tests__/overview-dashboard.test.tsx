import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { createAgent } from '@ui-sdk/react/agent'
import { renderWithIntl } from '@/test-utils/intl'
import enAccount from '../../../../messages/en/account.json'
import { ActivityPanel } from '../_components/OverviewSummary'
import AccountOverview from '../page'

// Behavioral acceptance tests of the /account overview refresh. Roles and
// accessible names only — the English captions are the `en` message values the
// test provider pins on purpose. The accessibility tests fail on the
// pre-refresh baseline; the recovery and onboarding tests are regression
// guards that must stay green through the refresh.

const YOUR_COMPANIES = 'Your Companies'
const OPEN_DASHBOARD = 'Open Dashboard'
const COMPLETE_SETUP = 'Complete Setup'
const MANAGE_PLAN = 'Manage Plan'
const VIEW_USAGE = 'View Usage'
const DELETE_SITE = 'Delete Site'
const SETTLE_PAYMENT = 'Settle the payment to restore access'
const ACCESS_LOCKED = 'Company access is locked'
const PASSWORD_LABEL = 'Enter your password to confirm'
const TRY_AGAIN = 'Try Again'

/** The localized copy of a failed recent-activity read. */
function activityLoadErrorCopy(): string {
  const activity = (enAccount as { activity?: { loadError?: unknown } }).activity
  return typeof activity?.loadError === 'string' ? activity.loadError : ''
}

// The stand-in of the realtime hook does the mount read and keeps the latest
// read reachable, so a test can trigger the later reads of a live update. It
// is a named custom hook, so the react-hooks rule accepts its useEffect, and
// jest.fn defers the reference the hoisted jest.mock factory captures to call
// time.
let realtimeRead: (() => void | Promise<void>) | null = null

function useMountRead(fetchFn: () => void | Promise<void>) {
  useEffect(() => {
    realtimeRead = fetchFn
    void fetchFn()
  }, [fetchFn])
  return { refresh: jest.fn(), isRealtime: false, isConnected: false }
}

const mockUseRealtimeData = jest.fn(useMountRead)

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

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { name: 'Waleed Mohamed' } } }),
}))

const ALPHA_ID = 'co-alpha'
const GIB = 1024 * 1024 * 1024

interface CompanyFixture {
  id: string
  name: string
  slug: string
  businessType: string
  logoUrl: string | null
  status: string
  role: string
  isOwner: boolean
  createdAt: string
  setupCompletedAt: string | null
  subscription: { status: string; trialEndsAt: string | null; currentPeriodEnd: string | null } | null
  usage: { databaseBytes: number; fileStorageBytes: number; updatedAt: string | null } | null
  limits: { maxFileStorageBytes: number | null }
}

function makeCompany(overrides: Partial<CompanyFixture> = {}): CompanyFixture {
  return {
    id: ALPHA_ID,
    name: 'Alpha Market',
    slug: 'alpha-market',
    businessType: 'retail',
    logoUrl: null,
    status: 'active',
    role: 'owner',
    isOwner: true,
    createdAt: '2026-01-15T00:00:00.000Z',
    setupCompletedAt: '2026-01-16T00:00:00.000Z',
    subscription: { status: 'active', trialEndsAt: null, currentPeriodEnd: '2027-01-15T00:00:00.000Z' },
    usage: { databaseBytes: 48 * 1024 * 1024, fileStorageBytes: 2 * GIB, updatedAt: null },
    limits: { maxFileStorageBytes: 5 * GIB },
    ...overrides,
  }
}

const ALPHA = makeCompany()
const BETA = makeCompany({
  id: 'co-beta',
  name: 'Beta Salon',
  slug: 'beta-salon',
  businessType: 'salon',
  setupCompletedAt: null,
  subscription: { status: 'trial', trialEndsAt: null, currentPeriodEnd: null },
})
const GAMMA = makeCompany({
  id: 'co-gamma',
  name: 'Gamma Cafe',
  slug: 'gamma-cafe',
  businessType: 'restaurant',
})

type DeleteOutcome = { ok: true } | { ok: false; body: { error: string } }
type AuxiliaryOutcome = 'http-error' | 'network-error'

interface TeamMemberFixture {
  id: string
  accountId: string
  fullName: string
  email: string
  isOwner: boolean
  sites: { id: string; name: string; role: string }[]
  joinedAt: string | null
}

interface ActivityItemFixture {
  id: string
  type: string
  action: string
  description: string
  companyName: string | null
  createdAt: string
}

interface ActivityFixture {
  activities: ActivityItemFixture[]
  total?: number
  limit?: number
  offset?: number
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body,
  } as unknown as Response
}

/** Routes every read of the page to canned bodies; nothing reaches a network. */
function installFetch(options: {
  companies?: CompanyFixture[]
  wallet?: { balance: number; currency: string }
  plan?: { priceYearly: string; currency: string; fileStorageCapBytes: number }
  afterDelete?: CompanyFixture[]
  deleteOutcome?: DeleteOutcome
  deleteResponse?: Promise<Response>
  transferToken?: string | null
  team?: TeamMemberFixture[] | AuxiliaryOutcome
  activity?: ActivityFixture | AuxiliaryOutcome
} = {}) {
  let deleted = false
  const {
    companies,
    wallet = { balance: 125.5, currency: 'KWD' },
    plan,
    deleteOutcome,
    deleteResponse,
    transferToken,
    team = [],
    activity,
  } = options
  const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(
    async (input, init) => {
      const url = String(input)
      if (url === '/api/account/companies' && init?.method === 'DELETE') {
        if (deleteResponse) return deleteResponse
        if (deleteOutcome?.ok) {
          deleted = true
          return jsonResponse({ success: true })
        }
        return jsonResponse(deleteOutcome?.body ?? { error: 'Failed to delete site' }, false, 403)
      }
      if (url === '/api/account-auth/transfer' && init?.method === 'POST') {
        if (transferToken === null) return jsonResponse({}, false, 503)
        return jsonResponse({ transferToken: transferToken ?? 'unused' })
      }
      if (url === '/api/account/companies') {
        return companies === undefined
          ? jsonResponse({}, false, 500)
          : jsonResponse(deleted ? options.afterDelete ?? companies : companies)
      }
      if (url === '/api/account/wallet') return jsonResponse(wallet)
      if (url === '/api/account/team') {
        if (team === 'network-error') throw new Error('team unreachable')
        if (team === 'http-error') return jsonResponse({ error: 'Failed to fetch team' }, false, 500)
        return jsonResponse({ members: team })
      }
      if (url === '/api/account/activity?limit=5') {
        if (activity === 'network-error') throw new Error('activity unreachable')
        if (activity === 'http-error') return jsonResponse({ error: 'Failed to fetch activity' }, false, 500)
        const activities = activity?.activities ?? []
        return jsonResponse({
          activities,
          total: activity?.total ?? activities.length,
          limit: activity?.limit ?? 5,
          offset: activity?.offset ?? 0,
        })
      }
      if (url === '/api/plan') {
        return jsonResponse(plan ?? { priceYearly: '149.000', currency: 'KWD', fileStorageCapBytes: 5 * GIB })
      }
      // No realtime usage breakdown: the cards keep the cached usage figures.
      return jsonResponse({}, false, 404)
    },
  )
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Accessible-name matcher that pins one caption without pinning the whole
 * name: the refresh labels the triggers with the site name next to the caption.
 */
function nameRe(text: string): RegExp {
  return new RegExp(escapeRegExp(text))
}

/** The sites section: a list or a region carrying the Your Companies name. */
function namedSitesContainer(): HTMLElement | null {
  return (
    screen.queryByRole('region', { name: YOUR_COMPANIES }) ??
    screen.queryByRole('list', { name: YOUR_COMPANIES })
  )
}

/** The per-site menu trigger: a button named after the site that opens a menu. */
function siteMenuTrigger(companyName: string): HTMLElement {
  const trigger = screen
    .getAllByRole('button', { name: nameRe(companyName) })
    .find((button) => ['menu', 'true'].includes(button.getAttribute('aria-haspopup') ?? ''))
  if (!trigger) {
    throw new Error(
      `No menu trigger named after "${companyName}" found: the trigger must carry the site name and aria-haspopup.`,
    )
  }
  return trigger
}

/** Opens a site menu with the keyboard only and returns its content. */
async function openMenuFromKeyboard(user: ReturnType<typeof userEvent.setup>, companyName: string): Promise<HTMLElement> {
  const trigger = await waitFor(() => siteMenuTrigger(companyName))
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  trigger.focus()
  await user.keyboard('{ArrowDown}')
  const menu = await screen.findByRole('menu')
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  return menu
}

function deleteCallCount(fetchMock: ReturnType<typeof installFetch>): number {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE').length
}

function normalizedText(element: Element | null): string {
  return (element?.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function activityDescriptionMatcher(item: ActivityItemFixture) {
  const expected = item.companyName ? `${item.description} · ${item.companyName}` : item.description
  return (_content: string, element: Element | null) =>
    element?.tagName === 'P' && normalizedText(element) === expected
}

function staleDescriptionMatcher(description: string) {
  return (_content: string, element: Element | null) => {
    if (element?.tagName !== 'P') return false
    const text = normalizedText(element)
    return text === description || text.startsWith(`${description} · `)
  }
}

function expectActivityRow(container: HTMLElement, item: ActivityItemFixture) {
  const description = within(container).getByText(activityDescriptionMatcher(item))
  const row = description.closest('li')
  expect(row).not.toBeNull()
  if (!row) return
  expect(within(row).getByText(item.action, { exact: true })).toBeInTheDocument()
}

describe('Account overview dashboard', () => {
  const originalFetch = global.fetch
  const originalCSS = global.CSS
  const originalScrollIntoView = Element.prototype.scrollIntoView

  beforeAll(() => {
    // jsdom has no scrollIntoView for the ui-sdk menus that highlight an item,
    // and no CSS.supports for the dialogs that freeze the page behind them.
    Element.prototype.scrollIntoView = jest.fn()
    global.CSS = { ...(global.CSS ?? {}), supports: () => false } as typeof CSS
  })

  afterAll(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView
    global.CSS = originalCSS as typeof CSS
  })

  afterEach(() => {
    global.fetch = originalFetch
    realtimeRead = null
    jest.restoreAllMocks()
  })

  beforeEach(() => {
    mockToastError.mockReset()
    mockToastSuccess.mockReset()
  })

  describe('the named sites list', () => {
    it('lists every site inside the section the Your Companies heading names', async () => {
      installFetch({ companies: [ALPHA, BETA] })
      renderWithIntl(<AccountOverview />)

      expect(await screen.findByRole('heading', { name: YOUR_COMPANIES })).toBeInTheDocument()

      const container = namedSitesContainer()
      expect(container).not.toBeNull()
      if (container) {
        expect(within(container).getByText('Alpha Market')).toBeInTheDocument()
        expect(within(container).getByText('Beta Salon')).toBeInTheDocument()
      }
    })
  })

  describe('the site action triggers', () => {
    it('labels the open and the setup action with the site name', async () => {
      installFetch({ companies: [ALPHA, BETA] })
      renderWithIntl(<AccountOverview />)

      const open = await screen.findByRole('button', { name: nameRe(OPEN_DASHBOARD) })
      expect(open).toHaveAccessibleName(new RegExp(escapeRegExp('Alpha Market')))
      expect(open).toBeEnabled()

      const setup = screen.getByRole('button', { name: nameRe(COMPLETE_SETUP) })
      expect(setup).toHaveAccessibleName(new RegExp(escapeRegExp('Beta Salon')))
      expect(setup).toBeEnabled()
    })

    it('keeps the site action unusable while the site is suspended', async () => {
      installFetch({
        companies: [
          makeCompany({
            id: 'co-suspended',
            name: 'Frozen Shop',
            slug: 'frozen-shop',
            status: 'suspended',
            subscription: { status: 'suspended', trialEndsAt: null, currentPeriodEnd: null },
          }),
        ],
      })
      renderWithIntl(<AccountOverview />)

      const action = await screen.findByRole('button', {
        name: new RegExp(`${OPEN_DASHBOARD}|${COMPLETE_SETUP}`),
      })
      expect(action).toBeDisabled()
    })

    it('marks the locked site and links to its subscription to settle the payment', async () => {
      installFetch({
        companies: [
          makeCompany({
            status: 'locked',
            subscription: { status: 'locked', trialEndsAt: null, currentPeriodEnd: null },
          }),
        ],
      })
      renderWithIntl(<AccountOverview />)

      expect(await screen.findByText(ACCESS_LOCKED)).toBeInTheDocument()
      const settle = screen.getByRole('link', { name: `${SETTLE_PAYMENT} ${ALPHA.name}` })
      expect(settle).toHaveAttribute('href', `/account/subscription/${ALPHA_ID}`)
      expect(screen.getByRole('button', { name: nameRe(OPEN_DASHBOARD) })).toBeInTheDocument()
    })
  })

  describe('the keyboard site menu', () => {
    it('opens from the keyboard and reaches the usage and the subscription routes', async () => {
      const user = userEvent.setup()
      installFetch({ companies: [ALPHA] })
      renderWithIntl(<AccountOverview />)

      const menu = await openMenuFromKeyboard(user, 'Alpha Market')

      const usageLink = within(menu).getByRole('menuitem', { name: nameRe(VIEW_USAGE) }).closest('a')
      expect(usageLink).not.toBeNull()
      expect(usageLink).toHaveAttribute('href', `/account/usage/${ALPHA_ID}`)

      const planLink = within(menu).getByRole('menuitem', { name: nameRe(MANAGE_PLAN) }).closest('a')
      expect(planLink).not.toBeNull()
      expect(planLink).toHaveAttribute('href', `/account/subscription/${ALPHA_ID}`)

      // Observe the actual destination after React's click handlers, before jsdom navigates.
      const activate = jest.fn((event: MouseEvent) => {
        const target = event.target instanceof Element ? event.target.closest('a') : null
        const suppressed = event.defaultPrevented
        event.preventDefault()
        return { target, suppressed }
      })
      document.addEventListener('click', activate)
      try {
        await user.keyboard('{Enter}')
        expect(activate).toHaveBeenCalledTimes(1)
        expect(activate.mock.results[0].value.target).toBe(planLink)
        expect(activate.mock.results[0].value.suppressed).toBe(false)
      } finally {
        document.removeEventListener('click', activate)
      }
      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    })

    it('offers no delete action on a site the account does not own', async () => {
      const user = userEvent.setup()
      installFetch({ companies: [makeCompany({ isOwner: false, role: 'admin' })] })
      renderWithIntl(<AccountOverview />)

      await screen.findByRole('button', { name: nameRe(OPEN_DASHBOARD) })
      // While every menu is closed, no delete affordance is on the page.
      expect(screen.queryByRole('menuitem', { name: nameRe(DELETE_SITE) })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: nameRe(DELETE_SITE) })).not.toBeInTheDocument()

      const menu = await openMenuFromKeyboard(user, 'Alpha Market')
      expect(within(menu).getByRole('menuitem', { name: nameRe(VIEW_USAGE) })).toBeInTheDocument()
      expect(within(menu).queryByRole('menuitem', { name: nameRe(DELETE_SITE) })).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('walks the owner through password-confirmed deletion', async () => {
      const user = userEvent.setup()
      const fetchMock = installFetch({ companies: [ALPHA], deleteOutcome: { ok: true } })
      renderWithIntl(<AccountOverview />)

      const menu = await openMenuFromKeyboard(user, 'Alpha Market')
      await user.click(within(menu).getByRole('menuitem', { name: nameRe(DELETE_SITE) }))

      const dialog = await screen.findByRole('dialog')
      expect(dialog).toHaveAccessibleName(DELETE_SITE)
      expect(within(dialog).getByText('This action cannot be undone')).toBeInTheDocument()

      const password = within(dialog).getByLabelText(PASSWORD_LABEL)
      const confirm = within(dialog).getByRole('button', { name: nameRe(DELETE_SITE) })
      expect(confirm).toBeDisabled()

      await user.type(password, 'correct horse')
      expect(confirm).toBeEnabled()
      await user.click(confirm)

      await waitFor(() => expect(deleteCallCount(fetchMock)).toBe(1))
      const [, request] = fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE') ?? []
      expect(JSON.parse(String(request?.body))).toEqual({ tenantId: ALPHA_ID, password: 'correct horse' })
      await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Site deleted successfully'))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    })

    it('keeps the site and reports the API error when the password check fails', async () => {
      const user = userEvent.setup()
      const fetchMock = installFetch({
        companies: [ALPHA],
        deleteOutcome: { ok: false, body: { error: 'Incorrect password' } },
      })
      renderWithIntl(<AccountOverview />)

      const menu = await openMenuFromKeyboard(user, 'Alpha Market')
      await user.click(within(menu).getByRole('menuitem', { name: nameRe(DELETE_SITE) }))

      const dialog = await screen.findByRole('dialog')
      const password = within(dialog).getByLabelText(PASSWORD_LABEL)
      await user.type(password, 'wrong horse')
      await user.click(within(dialog).getByRole('button', { name: nameRe(DELETE_SITE) }))

      await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Incorrect password'))
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(mockToastSuccess).not.toHaveBeenCalled()
      expect(deleteCallCount(fetchMock)).toBe(1)
    })
  })

  describe('the delete dialog guardrails', () => {
    it('keeps the dialog open while the delete request is pending', async () => {
      const user = userEvent.setup()
      let resolveDelete!: (response: Response) => void
      const held = new Promise<Response>((resolve) => {
        resolveDelete = resolve
      })
      installFetch({ companies: [ALPHA], deleteResponse: held })
      renderWithIntl(<AccountOverview />)

      const menu = await openMenuFromKeyboard(user, 'Alpha Market')
      await user.click(within(menu).getByRole('menuitem', { name: nameRe(DELETE_SITE) }))
      const dialog = await screen.findByRole('dialog')
      await user.type(within(dialog).getByLabelText(PASSWORD_LABEL), 'correct horse')
      await user.click(within(dialog).getByRole('button', { name: nameRe(DELETE_SITE) }))

      // While the request is in flight no dismissal path may close the dialog.
      await user.keyboard('{Escape}')
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      await user.click(within(dialog).getByRole('button', { name: 'Close' }))
      expect(screen.getByRole('dialog')).toBeInTheDocument()

      resolveDelete(jsonResponse({ success: true }))
      await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Site deleted successfully'))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    })

    it('starts with the password field focused and stays open on an outside press', async () => {
      const user = userEvent.setup()
      installFetch({ companies: [ALPHA] })
      renderWithIntl(<AccountOverview />)

      const menu = await openMenuFromKeyboard(user, 'Alpha Market')
      await user.click(within(menu).getByRole('menuitem', { name: nameRe(DELETE_SITE) }))
      const dialog = await screen.findByRole('dialog')

      await waitFor(() => expect(within(dialog).getByLabelText(PASSWORD_LABEL)).toHaveFocus())

      await user.click(document.body)
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    it.each(['Escape', 'Cancel'])('returns focus to the site menu after %s while idle', async (action) => {
      const user = userEvent.setup()
      installFetch({ companies: [ALPHA] })
      renderWithIntl(<AccountOverview />)

      const menu = await openMenuFromKeyboard(user, 'Alpha Market')
      await user.click(within(menu).getByRole('menuitem', { name: nameRe(DELETE_SITE) }))
      const dialog = await screen.findByRole('dialog')
      if (action === 'Escape') await user.keyboard('{Escape}')
      else await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      await waitFor(() => expect(siteMenuTrigger('Alpha Market')).toHaveFocus())
    })

    it('keeps the site deletable again after a failed password check', async () => {
      const user = userEvent.setup()
      installFetch({ companies: [ALPHA], deleteOutcome: { ok: false, body: { error: 'Incorrect password' } } })
      renderWithIntl(<AccountOverview />)

      const menu = await openMenuFromKeyboard(user, 'Alpha Market')
      await user.click(within(menu).getByRole('menuitem', { name: nameRe(DELETE_SITE) }))
      const dialog = await screen.findByRole('dialog')
      await user.type(within(dialog).getByLabelText(PASSWORD_LABEL), 'wrong horse')
      await user.click(within(dialog).getByRole('button', { name: nameRe(DELETE_SITE) }))
      await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Incorrect password'))

      const retryMock = installFetch({ companies: [ALPHA], deleteOutcome: { ok: true } })
      const retry = within(screen.getByRole('dialog'))
      await user.clear(retry.getByLabelText(PASSWORD_LABEL))
      await user.type(retry.getByLabelText(PASSWORD_LABEL), 'correct horse')
      await user.click(retry.getByRole('button', { name: nameRe(DELETE_SITE) }))
      await waitFor(() => expect(deleteCallCount(retryMock)).toBe(1))
      await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Site deleted successfully'))
    })

    it('lands the focus on the stable account main after the last site is deleted', async () => {
      const user = userEvent.setup()
      installFetch({ companies: [ALPHA], deleteOutcome: { ok: true }, afterDelete: [] })
      renderWithIntl(
        <main id="account-main" tabIndex={-1}>
          <AccountOverview />
        </main>,
      )

      const menu = await openMenuFromKeyboard(user, 'Alpha Market')
      await user.click(within(menu).getByRole('menuitem', { name: nameRe(DELETE_SITE) }))
      const dialog = await screen.findByRole('dialog')
      await user.type(within(dialog).getByLabelText(PASSWORD_LABEL), 'correct horse')
      await user.click(within(dialog).getByRole('button', { name: nameRe(DELETE_SITE) }))

      // The refetch comes back empty, so the onboarding view replaces the list.
      expect(await screen.findByRole('heading', { name: 'Welcome, Waleed!' })).toBeInTheDocument()
      await waitFor(() => expect(screen.getByRole('main')).toHaveFocus())
    })
  })

  describe('the stale site dialog', () => {
    it.each([
      { change: 'last site removed', initial: [ALPHA], updated: [] },
      { change: 'site removed', initial: [ALPHA, GAMMA], updated: [GAMMA] },
      { change: 'ownership revoked', initial: [ALPHA], updated: [makeCompany({ isOwner: false, role: 'admin' })] },
    ])('clears a stale delete dialog on a realtime update: $change', async ({ initial, updated }) => {
      const user = userEvent.setup()
      const first = installFetch({ companies: initial })
      renderWithIntl(
        <main id="account-main" tabIndex={-1}>
          <AccountOverview />
        </main>,
      )

      const menu = await openMenuFromKeyboard(user, 'Alpha Market')
      await user.click(within(menu).getByRole('menuitem', { name: nameRe(DELETE_SITE) }))
      const dialog = await screen.findByRole('dialog')
      await user.type(within(dialog).getByLabelText(PASSWORD_LABEL), 'correct horse')

      const changed = installFetch({ companies: updated })
      await act(async () => { await realtimeRead?.() })
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      await waitFor(() => expect(document.getElementById('account-main')).toHaveFocus())

      // Even if the same site returns, it needs a fresh confirmation.
      const restored = installFetch({ companies: [ALPHA] })
      await act(async () => { await realtimeRead?.() })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      const nextMenu = await openMenuFromKeyboard(user, 'Alpha Market')
      await user.click(within(nextMenu).getByRole('menuitem', { name: nameRe(DELETE_SITE) }))
      expect(within(await screen.findByRole('dialog')).getByLabelText(PASSWORD_LABEL)).toHaveValue('')
      for (const fetchMock of [first, changed, restored]) expect(deleteCallCount(fetchMock)).toBe(0)
    })
  })

  describe('opening a site', () => {
    const TRANSFER_TOKEN = 'token-123'
    const originalDomain = process.env.NEXT_PUBLIC_BASE_DOMAIN

    beforeEach(() => {
      delete process.env.NEXT_PUBLIC_BASE_DOMAIN
    })

    afterEach(() => {
      if (originalDomain === undefined) delete process.env.NEXT_PUBLIC_BASE_DOMAIN
      else process.env.NEXT_PUBLIC_BASE_DOMAIN = originalDomain
    })

    function fakeTab(): { location: { href: string } } {
      return { location: { href: '' } }
    }

    it.each([
      [undefined, '/c/alpha-market/login'],
      ['localhost', '/c/alpha-market/login'],
      ['pospay.systems', 'https://alpha-market.pospay.systems/login'],
    ])('requests a transfer token and follows the company login for %s', async (domain, loginHref) => {
      if (domain) process.env.NEXT_PUBLIC_BASE_DOMAIN = domain
      const user = userEvent.setup()
      const fetchMock = installFetch({ companies: [ALPHA], transferToken: TRANSFER_TOKEN })
      const tab = fakeTab()
      jest.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
      renderWithIntl(<AccountOverview />)

      await user.click(await screen.findByRole('button', { name: nameRe(OPEN_DASHBOARD) }))

      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith('/api/account-auth/transfer', expect.objectContaining({ method: 'POST' })),
      )
      const [, request] = fetchMock.mock.calls.find(([url]) => String(url) === '/api/account-auth/transfer') ?? []
      expect(JSON.parse(String(request?.body))).toEqual({ tenantSlug: 'alpha-market' })
      await waitFor(() => expect(tab.location.href).toBe(`${loginHref}#transfer=${TRANSFER_TOKEN}`))
    })

    it.each([
      [undefined, '/c/alpha-market/dashboard'],
      ['localhost', '/c/alpha-market/dashboard'],
      ['pospay.systems', 'https://alpha-market.pospay.systems/dashboard'],
    ])('falls back to the company dashboard without a token for %s', async (domain, dashboardHref) => {
      if (domain) process.env.NEXT_PUBLIC_BASE_DOMAIN = domain
      const user = userEvent.setup()
      installFetch({ companies: [ALPHA], transferToken: null })
      const tab = fakeTab()
      jest.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
      renderWithIntl(<AccountOverview />)

      await user.click(await screen.findByRole('button', { name: nameRe(OPEN_DASHBOARD) }))

      await waitFor(() => expect(tab.location.href).toBe(dashboardHref))
      expect(mockToastSuccess).not.toHaveBeenCalled()
    })
  })

  describe('the FAQ accordion', () => {
    const PLAN_COST_QUESTION = 'What does the plan cost?'
    const PLAN_COST_ANSWER =
      'There is one yearly plan. Its price and your file storage limit are shown on the subscription page of each company.'

    it('expands an answer and collapses it again', async () => {
      const user = userEvent.setup()
      installFetch({ companies: [ALPHA] })
      renderWithIntl(<AccountOverview />)

      const trigger = await screen.findByRole('button', { name: PLAN_COST_QUESTION })
      expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await user.click(trigger)
      expect(screen.getByText(PLAN_COST_ANSWER)).toBeInTheDocument()
      expect(trigger).toHaveAttribute('aria-expanded', 'true')
      await user.click(trigger)
      expect(screen.queryByText(PLAN_COST_ANSWER)).not.toBeInTheDocument()
    })

    it('answers in Arabic when the locale is Arabic', async () => {
      const user = userEvent.setup()
      installFetch({ companies: [ALPHA] })
      renderWithIntl(<AccountOverview />, { locale: 'ar' })

      const trigger = await screen.findByRole('button', { name: 'كم تكلفة الخطة؟' })
      await user.click(trigger)
      expect(
        screen.getByText('توجد خطة سنوية واحدة. يظهر سعرها وحد مساحة تخزين الملفات في صفحة الاشتراك الخاصة بكل شركة.'),
      ).toBeInTheDocument()
    })
  })

  describe('the agent bridge', () => {
    it('shows the site controls to a ui-sdk agent and drives the site menu', async () => {
      installFetch({ companies: [ALPHA, BETA] })
      renderWithIntl(<AccountOverview />)
      await screen.findByRole('heading', { name: YOUR_COMPANIES })

      const agent = createAgent()
      const snapshot = agent.snapshot()
      const named = (name: string) =>
        snapshot.filter((component) => `${component.label ?? ''} ${component.row ?? ''}`.includes(name))

      expect(named('Alpha Market').length).toBeGreaterThan(0)
      expect(named('Beta Salon').length).toBeGreaterThan(0)
      expect(named('Alpha Market').some((component) => component.actions?.includes('press'))).toBe(true)

      const menuTrigger = named('Alpha Market').find(
        (component) =>
          component.actions?.includes('press') &&
          !/Open Dashboard|Complete Setup/.test(component.label ?? ''),
      )
      if (!menuTrigger) throw new Error('The agent bridge sees no menu trigger named after the site.')

      await act(async () => {
        const result = await agent.act({ steps: [{ ref: menuTrigger.ref, action: 'press' }] })
        expect(result.error).toBeUndefined()
      })
      expect(await screen.findByRole('menu')).toBeInTheDocument()
    })
  })

  describe('the recent activity and team summary', () => {
    const RECENT_ACTIVITY = 'Recent Activity'
    const TEAM_MEMBERS: TeamMemberFixture[] = [
      {
        id: 'tm-1',
        accountId: 'acc-test-1',
        fullName: 'Test Owner',
        email: 'owner@example.test',
        isOwner: true,
        sites: [{ id: ALPHA_ID, name: ALPHA.name, role: 'owner' }],
        joinedAt: '2026-01-15T00:00:00.000Z',
      },
      {
        id: 'tm-2',
        accountId: 'acc-test-2',
        fullName: 'Test Manager',
        email: 'manager@example.test',
        isOwner: false,
        sites: [{ id: ALPHA_ID, name: ALPHA.name, role: 'manager' }],
        joinedAt: '2026-02-01T00:00:00.000Z',
      },
    ]
    const RECENT_ACTIVITIES: ActivityItemFixture[] = [
      {
        id: 'act-1',
        type: 'sale',
        action: 'create',
        description: 'Recorded a test sale',
        companyName: ALPHA.name,
        createdAt: '2026-12-20T10:00:00.000Z',
      },
      {
        id: 'act-2',
        type: 'product',
        action: 'update',
        description: 'Updated a test product',
        companyName: ALPHA.name,
        createdAt: '2026-12-19T09:00:00.000Z',
      },
    ]

    it('shows the real recent activity from the activity route', async () => {
      const fetchMock = installFetch({
        companies: [ALPHA],
        team: TEAM_MEMBERS,
        activity: { activities: RECENT_ACTIVITIES, total: 2, limit: 5, offset: 0 },
      })
      renderWithIntl(<AccountOverview />)

      expect(await screen.findByText(activityDescriptionMatcher(RECENT_ACTIVITIES[0]))).toBeInTheDocument()
      expect(screen.getByText(activityDescriptionMatcher(RECENT_ACTIVITIES[1]))).toBeInTheDocument()
      expectActivityRow(document.body, RECENT_ACTIVITIES[0])
      expectActivityRow(document.body, RECENT_ACTIVITIES[1])
      expect(screen.getByText(RECENT_ACTIVITY)).toBeInTheDocument()

      const urls = fetchMock.mock.calls.map(([input]) => String(input))
      expect(urls).toContain('/api/account/team')
      expect(urls).toContain('/api/account/activity?limit=5')
    })

    it.each(['http-error', 'network-error'] as const)(
      'keeps company actions, storage and wallet when the auxiliary reads fail (%s)',
      async (failure) => {
        installFetch({ companies: [ALPHA], team: failure, activity: failure })
        renderWithIntl(<AccountOverview />)

        expect(await screen.findByRole('heading', { name: YOUR_COMPANIES })).toBeInTheDocument()
        const sites = namedSitesContainer()
        expect(sites).not.toBeNull()
        if (sites) {
          expect(within(sites).getByText('Alpha Market')).toBeInTheDocument()
          expect(within(sites).getByText('48 MB')).toBeInTheDocument()
          expect(within(sites).getByText(/2 GB/)).toBeInTheDocument()
          const open = within(sites).getByRole('button', { name: nameRe(OPEN_DASHBOARD) })
          expect(open).toBeEnabled()
          expect(open).toHaveAccessibleName(new RegExp(escapeRegExp('Alpha Market')))
        }
        expect(screen.getAllByText(/125\.500/).length).toBeGreaterThan(0)
        expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument()
      },
    )

    it.each(['network-error', 'http-error'] as const)(
      'ends the activity spinner with the localized error and retries into restored entries when the activity read fails (%s)',
      async (failure) => {
        const loadError = activityLoadErrorCopy()
        expect(loadError).toBe('Could not load recent activity')
        const user = userEvent.setup({ delay: null })
        installFetch({ companies: [ALPHA], team: [], activity: failure })
        renderWithIntl(<AccountOverview />)

        const heading = await screen.findByRole('heading', { name: RECENT_ACTIVITY })
        const link = screen.getByRole('link', { name: 'Activity Log' })
        expect(link).toHaveAttribute('href', '/account/activity')
        const panel = heading.closest('div')?.parentElement ?? heading.parentElement
        expect(panel).not.toBeNull()
        if (!panel) return

        await waitFor(() => expect(panel.querySelector('.animate-spin')).toBeNull())

        expect(within(panel).getByRole('heading', { name: RECENT_ACTIVITY })).toBeInTheDocument()
        expect(within(panel).getByRole('link', { name: 'Activity Log' })).toHaveAttribute(
          'href',
          '/account/activity',
        )
        const status = within(panel).getByRole('status')
        expect(status).toHaveTextContent(loadError)
        const retry = within(panel).getByRole('button', { name: TRY_AGAIN })
        expect(retry).toBeInTheDocument()

        installFetch({
          companies: [ALPHA],
          team: [],
          activity: { activities: RECENT_ACTIVITIES, total: 2, limit: 5, offset: 0 },
        })
        await user.click(retry)

        expect(
          await within(panel).findByText(activityDescriptionMatcher(RECENT_ACTIVITIES[0])),
        ).toBeInTheDocument()
        expectActivityRow(panel, RECENT_ACTIVITIES[0])
        expectActivityRow(panel, RECENT_ACTIVITIES[1])
        expect(within(panel).queryByRole('button', { name: TRY_AGAIN })).not.toBeInTheDocument()
        expect(within(panel).queryByRole('status')).not.toBeInTheDocument()
        expect(panel.querySelector('.animate-spin')).toBeNull()
      },
    )

    it('keeps the newer activity when a stale StrictMode request resolves last', async () => {
      const newerActivity: ActivityItemFixture = {
        id: 'act-new',
        type: 'sale',
        action: 'create',
        description: 'Newer activity after the rerun',
        companyName: ALPHA.name,
        createdAt: '2026-12-21T10:00:00.000Z',
      }
      const olderActivity: ActivityItemFixture = {
        id: 'act-old',
        type: 'sale',
        action: 'create',
        description: 'Stale activity from the first request',
        companyName: ALPHA.name,
        createdAt: '2026-12-18T10:00:00.000Z',
      }

      let resolveOlder!: (response: Response) => void
      const olderResponse = new Promise<Response>((resolve) => {
        resolveOlder = resolve
      })
      let calls = 0
      const fetchMock = jest.fn(async () => {
        calls += 1
        if (calls === 1) return olderResponse
        return jsonResponse({
          activities: [newerActivity],
          total: 1,
          limit: 5,
          offset: 0,
        })
      })
      global.fetch = fetchMock as unknown as typeof fetch

      renderWithIntl(<ActivityPanel />, { reactStrictMode: true })

      expect(await screen.findByText(activityDescriptionMatcher(newerActivity))).toBeInTheDocument()
      expectActivityRow(document.body, newerActivity)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(fetchMock).toHaveBeenCalledWith('/api/account/activity?limit=5')
      expect(screen.queryAllByText(staleDescriptionMatcher(olderActivity.description))).toHaveLength(0)

      await act(async () => {
        resolveOlder(
          jsonResponse({
            activities: [olderActivity],
            total: 1,
            limit: 5,
            offset: 0,
          }),
        )
        await olderResponse
        await new Promise((resolve) => setTimeout(resolve, 0))
      })

      expect(within(document.body).getByText(activityDescriptionMatcher(newerActivity))).toBeInTheDocument()
      expectActivityRow(document.body, newerActivity)
      expect(screen.queryAllByText(staleDescriptionMatcher(olderActivity.description))).toHaveLength(0)
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
  })

  describe('onboarding and recovery', () => {
    it('invites a first-time account to create a company', async () => {
      installFetch({ companies: [] })
      renderWithIntl(<AccountOverview />)

      expect(await screen.findByRole('heading', { name: 'Welcome, Waleed!' })).toBeInTheDocument()
      expect(
        screen.getByRole('heading', { name: 'What type of business are you running?' }),
      ).toBeInTheDocument()

      const salon = screen.getByRole('link', { name: /Salon/ })
      expect(salon).toHaveAttribute('href', '/account/companies/new?type=salon')
      const restaurant = screen.getByRole('link', { name: /Restaurant/ })
      expect(restaurant).toHaveAttribute('href', '/account/companies/new?type=restaurant')
    })

    it('keeps the create-company entry points reachable', async () => {
      installFetch({ companies: [ALPHA] })
      renderWithIntl(<AccountOverview />)

      const hero = await screen.findByRole('link', { name: 'New Company' })
      expect(hero).toHaveAttribute('href', '/account/companies/new')
      const addNew = screen.getByRole('link', { name: 'Add New' })
      expect(addNew).toHaveAttribute('href', '/account/companies/new')
    })

    it('retries loading after a failed request', async () => {
      const user = userEvent.setup()
      installFetch()
      renderWithIntl(<AccountOverview />)

      expect(await screen.findByText('Something went wrong')).toBeInTheDocument()
      expect(screen.getByText('Failed to load companies')).toBeInTheDocument()

      installFetch({ companies: [ALPHA] })
      await user.click(screen.getByRole('button', { name: TRY_AGAIN }))

      expect(await screen.findByText('Alpha Market')).toBeInTheDocument()
      expect(screen.queryByText('Failed to load companies')).not.toBeInTheDocument()
    })
  })
})
