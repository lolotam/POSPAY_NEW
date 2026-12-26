import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { AccountShell } from '../AccountShell'

const mockUsePathname = jest.fn<string, []>()

jest.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
  useRouter: () => ({ refresh: jest.fn() }),
}))
jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { name: 'Sara', email: 'sara@example.com' } } }),
  signOut: jest.fn(),
}))
jest.mock('@/components/account/MessageDropdown', () => ({ MessageDropdown: () => <span /> }))
jest.mock('@/components/account/NotificationDropdown', () => ({ NotificationDropdown: () => <span /> }))
jest.mock('@/components/ui/theme-toggle', () => ({ ThemeToggle: () => <span /> }))
jest.mock('@/components/i18n/LanguageSwitch', () => ({ LanguageSwitch: () => <span /> }))

/** The width of each size the shell is checked at: a phone, a tablet (portrait iPad) and a desktop. */
const VIEWPORT_WIDTH = { mobile: 390, tablet: 820, desktop: 1440 } as const
type Viewport = keyof typeof VIEWPORT_WIDTH

/**
 * Answers `window.matchMedia` the way a browser of that width would, so the
 * shell sees exactly the breakpoints of the size.
 */
function setViewport(viewport: Viewport) {
  const width = VIEWPORT_WIDTH[viewport]
  window.matchMedia = jest.fn((query: string) => {
    const minWidth = /\(\s*min-width:\s*(\d+(?:\.\d+)?)px\s*\)/.exec(query)
    const maxWidth = /\(\s*max-width:\s*(\d+(?:\.\d+)?)px\s*\)/.exec(query)
    let matches = true
    if (minWidth) matches = matches && width >= Number(minWidth[1])
    if (maxWidth) matches = matches && width <= Number(maxWidth[1])
    return {
      matches,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: () => true,
    }
  }) as unknown as typeof window.matchMedia
}

/** The key that remembers the collapsed sidebar on the desktop. */
const SIDEBAR_COLLAPSED_KEY = 'pospay.account.sidebar.collapsed'

/** The pages of the active group, laid out horizontally under the top bar. */
const ACCOUNT_HREFS = [
  '/account',
  '/account/sites',
  '/account/billing',
  '/account/payments',
  '/account/wallet',
  '/account/team',
  '/account/activity',
  '/account/settings',
]

/**
 * Every link to the page that says it is the current page, hidden or not.
 * The rail keeps its own mark for the active group, so it is left out.
 */
function currentPageLinksTo(href: string): HTMLAnchorElement[] {
  return Array.from(document.querySelectorAll<HTMLAnchorElement>(`a[aria-current="page"][href="${href}"]`))
}

const BILLING = '/account/billing'

/** The name of the breadcrumb navigation the top bar always shows. */
const BREADCRUMB_LABEL = 'Breadcrumb'

/** What the wallet link shows once the mocked balance read of `beforeEach` has landed. */
const WALLET_BALANCE_TEXT = 'KWD 12.000'

function getTopNav(): HTMLElement | null {
  return document.querySelector<HTMLElement>('nav.account-executive-topnav')
}

function classesOf(element: Element): string[] {
  return (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
}

/**
 * Waits until the shell has asked the viewport for its width. The breakpoints
 * start at the desktop guess and follow the answer in an effect, so every
 * assertion on a phone or a tablet comes after this.
 */
async function viewportSettled() {
  await waitFor(() => expect(window.matchMedia).toHaveBeenCalledWith('(min-width: 1280px)'))
}

/**
 * Waits for the wallet balance the shell reads on mount to reach its links.
 * A test that ends before then leaves the read in flight, and React reports
 * the update it makes after the test as not wrapped in `act(...)`.
 */
async function walletBalanceSettled() {
  await waitFor(() => {
    for (const link of screen.getAllByRole('link', { name: /wallet balance/i })) {
      expect(link).toHaveTextContent(WALLET_BALANCE_TEXT)
    }
  })
}

describe('AccountShell', () => {
  beforeAll(() => {
    // The ui-sdk drawer waits for the end of the animations and reads the
    // size of its panel. jsdom knows neither.
    Element.prototype.getAnimations = () => []
    global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
    if (typeof global.ResizeObserver === 'undefined') {
      global.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    }
  })
  beforeEach(() => {
    setViewport('desktop')
    window.localStorage.clear()
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ balance: 12, currency: 'KWD' }) })) as unknown as typeof fetch
  })

  it('shows the rows of the account group on the shared sidebar and marks the active one', async () => {
    mockUsePathname.mockReturnValue('/account/billing')
    renderWithIntl(<AccountShell><div data-testid="page" /></AccountShell>)
    const sidebar = screen.getAllByRole('link', { name: 'Billing' })[0]
    expect(sidebar).toBeInTheDocument()
    expect(sidebar).toHaveAttribute('aria-current', 'page')
    expect(screen.getAllByRole('link', { name: 'Sites' }).length).toBeGreaterThan(0)
    expect(screen.queryByRole('link', { name: 'Messages' })).not.toBeInTheDocument()
    await walletBalanceSettled()
  })

  it('switches to the support rows on a support page', async () => {
    mockUsePathname.mockReturnValue('/account/messages')
    renderWithIntl(<AccountShell><div /></AccountShell>)
    expect(screen.getAllByRole('link', { name: 'Messages' }).length).toBeGreaterThan(0)
    expect(screen.queryByRole('link', { name: 'Billing' })).not.toBeInTheDocument()
    await walletBalanceSettled()
  })

  it('lets the page use the full width (no centred max-width wrapper)', async () => {
    mockUsePathname.mockReturnValue('/account')
    renderWithIntl(<AccountShell><div data-testid="page" /></AccountShell>)
    const page = screen.getByTestId('page')
    const ancestors: string[] = []
    for (let node = page.parentElement; node; node = node.parentElement) ancestors.push(node.className)
    expect(ancestors.join(' ')).not.toMatch(/max-w-6xl|mx-auto/)
    await walletBalanceSettled()
  })

  it('keeps the wallet balance one click from the top bar', async () => {
    mockUsePathname.mockReturnValue('/account')
    renderWithIntl(<AccountShell><div /></AccountShell>)
    const bar = screen.getByRole('banner')
    expect(await within(bar).findByRole('link', { name: /wallet balance/i })).toHaveAttribute('href', '/account/wallet')
  })

  describe('the navigation of each size', () => {
    it('keeps one current page on the desktop while the sidebar is expanded', async () => {
      mockUsePathname.mockReturnValue('/account/billing')
      renderWithIntl(<AccountShell><div>Page</div></AccountShell>)

      const sidebar = document.getElementById('account-sidebar')
      expect(sidebar).toBeInTheDocument()
      expect(within(sidebar as HTMLElement).getByRole('link', { name: 'Billing' })).toHaveAttribute(
        'aria-current',
        'page',
      )
      // The horizontal navigation is the collapsed sidebar's stand-in, so it
      // never renders next to the expanded one.
      expect(getTopNav()).not.toBeInTheDocument()
      expect(document.querySelectorAll(`a[href="${BILLING}"]`)).toHaveLength(1)
      expect(currentPageLinksTo(BILLING)).toHaveLength(1)
      expect(screen.getAllByRole('link', { name: 'Billing' })).toHaveLength(1)
      expect(screen.getByRole('button', { name: 'Toggle sidebar' })).toHaveAttribute('aria-expanded', 'true')
      await walletBalanceSettled()
    })

    it.each(['Toggle sidebar', 'Collapse sidebar'])(
      'moves the current page to the horizontal navigation when "%s" collapses the sidebar',
      async (control) => {
        mockUsePathname.mockReturnValue('/account/billing')
        renderWithIntl(<AccountShell><div>Page</div></AccountShell>)

        fireEvent.click(screen.getByRole('button', { name: control }))

        const topNav = getTopNav()
        expect(topNav).toBeInTheDocument()
        const tab = within(topNav as HTMLElement).getByRole('link', { name: 'Billing' })
        expect(tab).toHaveAttribute('href', '/account/billing')
        expect(tab).toHaveAttribute('aria-current', 'page')
        expect(within(topNav as HTMLElement).getAllByRole('link')).toHaveLength(ACCOUNT_HREFS.length)
        // The collapsed sidebar stays mounted, so it must not keep a second
        // current page for the screen readers.
        expect(document.getElementById('account-sidebar')).toBeInTheDocument()
        const sidebar = document.getElementById('account-sidebar')
        expect(sidebar).toHaveAttribute('inert')
        expect(sidebar?.parentElement).toHaveAttribute('aria-hidden', 'true')
        expect(sidebar?.querySelectorAll('a[aria-current]')).toHaveLength(0)
        expect(currentPageLinksTo(BILLING)).toHaveLength(1)
        // Its own navigation is hidden from the accessibility tree as well:
        // next to the breadcrumb, the horizontal navigation is the only one
        // a screen reader can reach.
        const navigations = screen
          .getAllByRole('navigation')
          .filter((landmark) => landmark.getAttribute('aria-label') !== BREADCRUMB_LABEL)
        expect(navigations).toHaveLength(1)
        expect(navigations[0]).toBe(topNav)
        expect(screen.getAllByRole('link', { name: 'Billing' })).toHaveLength(1)
        expect(screen.getByRole('button', { name: 'Toggle sidebar' })).toHaveAttribute('aria-expanded', 'false')
        expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY)).toBe('true')
        await walletBalanceSettled()
      },
    )

    it('restores the collapsed sidebar and its horizontal navigation from the storage', async () => {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, 'true')
      mockUsePathname.mockReturnValue('/account/billing')
      renderWithIntl(<AccountShell><div>Page</div></AccountShell>)

      await waitFor(() => expect(getTopNav()).toBeInTheDocument())
      const tab = within(getTopNav() as HTMLElement).getByRole('link', { name: 'Billing' })
      expect(tab).toHaveAttribute('aria-current', 'page')
      expect(currentPageLinksTo(BILLING)).toHaveLength(1)
    })

    it('lays the pages out horizontally on a tablet, where there is no sidebar', async () => {
      setViewport('tablet')
      mockUsePathname.mockReturnValue('/account/billing')
      renderWithIntl(<AccountShell><div>Page</div></AccountShell>)
      await viewportSettled()

      expect(document.getElementById('account-sidebar')).not.toBeInTheDocument()
      const topNav = getTopNav()
      expect(topNav).toBeInTheDocument()
      expect(topNav).toHaveAccessibleName('Account')

      const links = within(topNav as HTMLElement).getAllByRole('link')
      expect(links.map((link) => link.getAttribute('href'))).toEqual(ACCOUNT_HREFS)
      for (const link of links) {
        expect(classesOf(link)).toEqual(expect.arrayContaining(['min-h-[44px]', 'no-underline']))
      }

      const active = within(topNav as HTMLElement).getByRole('link', { name: 'Billing' })
      expect(active).toHaveAttribute('aria-current', 'page')
      expect(currentPageLinksTo(BILLING)).toHaveLength(1)
    })

    it('keeps one current page on a tablet while the section overlay is open', async () => {
      setViewport('tablet')
      mockUsePathname.mockReturnValue('/account/billing')
      renderWithIntl(<AccountShell><div>Page</div></AccountShell>)
      await viewportSettled()

      fireEvent.click(screen.getByRole('button', { name: 'Toggle navigation' }))

      const overlay = screen.getByRole('dialog', { name: 'Account' })
      expect(within(overlay).getByRole('link', { name: 'Billing' })).toHaveAttribute('aria-current', 'page')
      // The page behind the overlay is inert, so its tab steps aside.
      expect(getTopNav()?.querySelector('a[aria-current="page"]')).not.toBeInTheDocument()
      expect(currentPageLinksTo(BILLING)).toHaveLength(1)

      fireEvent.keyDown(document, { key: 'Escape' })

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(getTopNav()?.querySelector('a[aria-current="page"]')).toHaveAttribute('href', '/account/billing')
      expect(currentPageLinksTo(BILLING)).toHaveLength(1)
    })

    it('renders neither the sidebar nor the horizontal navigation on a phone while the drawer is closed', async () => {
      setViewport('mobile')
      mockUsePathname.mockReturnValue('/account/billing')
      renderWithIntl(<AccountShell><div>Page</div></AccountShell>)
      await viewportSettled()

      expect(document.getElementById('account-sidebar')).not.toBeInTheDocument()
      expect(getTopNav()).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(currentPageLinksTo(BILLING)).toHaveLength(0)
    })

    it('shows the pages of the active group in the phone drawer once it opens', async () => {
      setViewport('mobile')
      mockUsePathname.mockReturnValue('/account/billing')
      renderWithIntl(<AccountShell><div>Page</div></AccountShell>)
      await viewportSettled()

      fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))

      const drawer = await screen.findByRole('dialog', { name: 'Account' })
      expect(within(drawer).getByRole('link', { name: 'Billing' })).toHaveAttribute('aria-current', 'page')
      expect(within(drawer).getByRole('link', { name: 'Messages' })).toBeInTheDocument()
      expect(currentPageLinksTo(BILLING)).toHaveLength(1)
    })
  })
})
