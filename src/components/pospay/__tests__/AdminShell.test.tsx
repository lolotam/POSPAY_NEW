import { screen, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { AdminShell, type AdminShellProps } from '@/components/pospay/AdminShell'

const mockUsePathname = jest.fn<string, []>()

jest.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
  useRouter: () => ({ refresh: jest.fn() }),
}))

jest.mock('@/components/admin/AdminSessionTimer', () => ({
  AdminSessionTimer: () => <span data-testid="session-timer" />,
}))

type ViewportState = { md: boolean; xl: boolean }

function createMatchMediaController(initial: ViewportState) {
  let state = { ...initial }
  const entries = new Map<
    string,
    {
      mql: MediaQueryList
      listeners: Set<(event: MediaQueryListEvent) => void>
    }
  >()

  const matchesForQuery = (query: string) => {
    if (query.includes('768px')) return state.md
    if (query.includes('1280px')) return state.xl
    return false
  }

  window.matchMedia = jest.fn((query: string) => {
    const existing = entries.get(query)
    if (existing) return existing.mql

    const listeners = new Set<(event: MediaQueryListEvent) => void>()
    const mql: MediaQueryList = {
      get matches() {
        return matchesForQuery(query)
      },
      media: query,
      onchange: null,
      addListener: (listener) => listeners.add(listener as (event: MediaQueryListEvent) => void),
      removeListener: (listener) => listeners.delete(listener as (event: MediaQueryListEvent) => void),
      addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
        listeners.add(listener as (event: MediaQueryListEvent) => void)
      },
      removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
        listeners.delete(listener as (event: MediaQueryListEvent) => void)
      },
      dispatchEvent: () => true,
    }
    entries.set(query, { mql, listeners })
    return mql
  })

  return {
    setViewport(next: ViewportState) {
      state = { ...next }
      entries.forEach(({ mql, listeners }, query) => {
        const event = { matches: matchesForQuery(query), media: query } as MediaQueryListEvent
        listeners.forEach((listener) => listener(event))
        mql.onchange?.(event)
      })
    },
  }
}

const ADMIN_EMAIL = 'superadmin@pospay.test'

function renderAdminShell(
  children: React.ReactNode = <div data-testid="admin-page-content">Admin Body</div>,
  overrides: Partial<AdminShellProps> = {},
) {
  return renderWithIntl(
    <AdminShell adminEmail={ADMIN_EMAIL} {...overrides}>
      {children}
    </AdminShell>,
  )
}

describe('AdminShell', () => {
  const originalGetEntriesByType = performance.getEntriesByType
  const originalMatchMedia = window.matchMedia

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

  afterAll(() => {
    window.matchMedia = originalMatchMedia
    if (originalGetEntriesByType) {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: originalGetEntriesByType,
      })
    } else {
      delete (performance as unknown as Record<string, unknown>).getEntriesByType
    }
  })

  beforeEach(() => {
    window.localStorage.clear()
    createMatchMediaController({ md: true, xl: true })
    mockUsePathname.mockReturnValue('/sys-control/settings')
  })

  it('renders children, breadcrumb, timer, System sidebar items, and admin email on desktop', () => {
    renderAdminShell()

    expect(screen.getByTestId('admin-page-content')).toBeInTheDocument()

    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(within(breadcrumb).getByText('Admin')).toBeInTheDocument()
    expect(within(breadcrumb).getByText('System')).toBeInTheDocument()
    expect(within(breadcrumb).getByText('Settings')).toBeInTheDocument()

    expect(screen.getAllByTestId('session-timer')).toHaveLength(1)

    const sidebar = screen.getByRole('complementary')
    expect(within(sidebar).getByRole('link', { name: 'Settings' })).toBeInTheDocument()
    expect(within(sidebar).getByRole('link', { name: 'Audit Logs' })).toBeInTheDocument()
    expect(within(sidebar).getByRole('link', { name: 'Error Logs' })).toBeInTheDocument()
    expect(within(sidebar).queryByRole('link', { name: 'Payments' })).toBeNull()

    expect(screen.getByText(ADMIN_EMAIL)).toBeInTheDocument()
  })

  it('renders a POST logout form targeting /api/sys-control/auth/logout with a Logout submit button', () => {
    const { container } = renderAdminShell()

    const logoutButton = screen.getByRole('button', { name: 'Logout' })
    expect(logoutButton).toHaveAttribute('type', 'submit')

    const form = logoutButton.closest('form')
    expect(form).not.toBeNull()
    expect(container.contains(form)).toBe(true)
    expect(form?.action.endsWith('/api/sys-control/auth/logout')).toBe(true)
    expect(form?.method).toMatch(/^post$/i)
  })

  it('renders no search box anywhere in the shell', () => {
    renderAdminShell()

    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByPlaceholderText(/search/i)).toBeNull()
  })

  // The rail and the top-bar logout are hidden on a phone with CSS (`hidden md:block`), so the
  // server and the first client render match. jsdom applies no CSS, so this test checks the
  // drawer, which is what a phone user navigates with.
  it('keeps the phone drawer closed until the menu button is pressed', () => {
    createMatchMediaController({ md: false, xl: false })
    renderAdminShell()

    expect(screen.getByRole('button', { name: 'Open navigation' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Admin navigation' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Payments' })).toBeNull()
  })

  it('opens the phone drawer with links from every group, admin email, logout form, and single timer when menu button is pressed', async () => {
    const user = userEvent.setup()
    createMatchMediaController({ md: false, xl: false })
    renderAdminShell()

    await user.click(screen.getByRole('button', { name: 'Open navigation' }))

    const drawer = await screen.findByRole('dialog', { name: 'Admin navigation' })
    expect(within(drawer).getByRole('link', { name: 'Dashboard' })).toBeInTheDocument()
    expect(within(drawer).getByRole('link', { name: 'Companies' })).toBeInTheDocument()
    expect(within(drawer).getByRole('link', { name: 'Users' })).toBeInTheDocument()
    expect(within(drawer).getByRole('link', { name: 'Payments' })).toBeInTheDocument()
    expect(within(drawer).getByText(ADMIN_EMAIL)).toBeInTheDocument()

    const drawerLogoutButton = within(drawer).getByRole('button', { name: 'Logout' })
    expect(drawerLogoutButton).toHaveAttribute('type', 'submit')
    const drawerForm = drawerLogoutButton.closest('form')
    expect(drawerForm).not.toBeNull()
    expect(drawerForm?.action.endsWith('/api/sys-control/auth/logout')).toBe(true)
    expect(drawerForm?.method).toMatch(/^post$/i)

    expect(screen.getAllByTestId('session-timer')).toHaveLength(1)
  })

  it('marks the Support rail entry as active when pathname is /sys-control/messages/abc', () => {
    mockUsePathname.mockReturnValue('/sys-control/messages/abc')
    const { container } = renderAdminShell()

    const railLinks = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href]')).filter(
      (anchor) => !anchor.closest('aside') && !anchor.closest('header') && anchor.getAttribute('aria-label') !== 'Dashboard',
    )

    const supportLink = railLinks.find((anchor) => anchor.getAttribute('href') === '/sys-control/messages')
    expect(supportLink).toBeDefined()
    expect(supportLink).toHaveAttribute('aria-current', 'page')

    const otherActiveRailLinks = railLinks.filter(
      (anchor) => anchor !== supportLink && anchor.getAttribute('aria-current') === 'page',
    )
    expect(otherActiveRailLinks).toHaveLength(0)
  })
})
