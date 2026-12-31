import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { TenantShell, type TenantShellProps } from '@/components/pospay/TenantShell'
import { getModuleSidebar } from '@/lib/navigation/module-sidebar'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import * as effectivePermissions from '@/hooks/useEffectivePermissions'
import type { UseMyScopeResult } from '@/hooks/useMyScope'

const mockUsePathname = jest.fn<string, []>()
const mockUseSearchParams = jest.fn<URLSearchParams, []>()
const mockUseSession = jest.fn()
const mockUseModuleAccess = jest.fn()
const mockUseMyScope = jest.fn()
const mockPush = jest.fn()

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
  useSearchParams: () => mockUseSearchParams(),
  useRouter: () => ({ push: mockPush }),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => mockUseSession(),
  signOut: jest.fn(() => Promise.resolve()),
}))

jest.mock('@/hooks/useModuleAccess', () => ({
  useModuleAccess: () => mockUseModuleAccess(),
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => mockUseMyScope(),
}))

jest.mock('@/components/providers/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'light', setTheme: jest.fn(), resolvedTheme: 'light' }),
}))

jest.mock('@/components/layout/CompanySwitcher', () => ({
  CompanySwitcher: () => <div data-testid="company-switcher" />,
}))

jest.mock('@/components/layout/AlertBell', () => ({
  AlertBell: () => <div data-testid="alert-bell" />,
}))

jest.mock('@/components/ui/connection-status', () => ({
  ConnectionDot: () => <span data-testid="connection-dot" />,
}))

jest.mock('@/components/ui/theme-toggle', () => ({
  ThemeToggle: () => <button type="button" data-testid="theme-toggle" />,
}))

jest.mock('@/components/modals/BugReportModal', () => ({
  BugReportModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div role="dialog" data-testid="bug-report-modal" /> : null,
}))

jest.mock('@/components/layout/SystemAnnouncement', () => ({
  SystemAnnouncement: () => null,
}))

jest.mock('@/components/layout/TrialBanner', () => ({
  TrialBanner: () => null,
}))

jest.mock('@/components/layout/StorageBanner', () => ({
  StorageBanner: () => null,
}))

const DEFAULT_PROPS: Omit<TenantShellProps, 'children'> = {
  tenantName: 'Acme Retail',
  userEmail: 'owner@acme.test',
  appVersion: '1.0.0',
  companySlug: 'acme',
}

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
    // The shell runs on a desktop with a mouse: the search shows its shortcut.
    if (query.includes('pointer: fine')) return true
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

function renderShell(
  children: React.ReactNode = <div data-testid="page-content">Page body</div>,
  overrides: Partial<TenantShellProps> = {},
) {
  return renderWithIntl(
    <TenantShell {...DEFAULT_PROPS} {...overrides}>
      {children}
    </TenantShell>,
  )
}

describe('TenantShell', () => {
  const originalGetEntriesByType = performance.getEntriesByType
  const originalMatchMedia = window.matchMedia
  let viewport: ReturnType<typeof createMatchMediaController>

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
    mockPush.mockReset()
    viewport = createMatchMediaController({ md: true, xl: true })
    mockUsePathname.mockReturnValue('/c/acme/items')
    mockUseSearchParams.mockReturnValue(new URLSearchParams())
    mockUseSession.mockReturnValue({
      data: {
        user: {
          name: 'Ada Lovelace',
          role: 'owner',
          businessType: 'retail',
        },
      },
      status: 'authenticated',
    })
    mockUseModuleAccess.mockReturnValue({
      isModuleEnabled: () => true,
      loaded: true,
      loadError: false,
    })
    mockUseMyScope.mockReturnValue({ scope: { mode: 'company' }, loading: false })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('loads scoped restaurant manager links only inside HR without granting display or past correction', async () => {
    const original = global.fetch
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, json: async () => ({ management: true, settings: true, correction: true }),
    })
    try {
      mockUseSession.mockReturnValue({ data: { user: { role: 'manager', businessType: 'restaurant' } } })
      mockUseMyScope.mockReturnValue({ scope: { mode: 'scoped', branchIds: ['cafe'] } })
      const shell = () => <CompanyContextProvider value={{
        tenantId: 'shop', userId: 'manager', tenantName: 'Cafe', tenantSlug: 'acme', businessType: 'restaurant',
        role: 'manager', currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h', isOwner: false,
      }}>
        <TenantShell {...DEFAULT_PROPS}>Content</TenantShell>
      </CompanyContextProvider>
      const { container, rerender } = renderWithIntl(shell())
      expect(global.fetch).not.toHaveBeenCalledWith('/api/my/attendance/navigation', expect.anything())
      mockUsePathname.mockReturnValue('/c/acme/attendance/roster')
      rerender(shell())
      const link = (path: string) => container.querySelector(`a[href="/c/acme/attendance/${path}"]`)
      await waitFor(() => expect(link('results')).toHaveTextContent('Attendance results'))
      for (const path of ['roster', 'settings', 'manager-correction']) expect(link(path)).toBeInTheDocument()
      for (const path of ['display', 'past-corrections']) expect(link(path)).toBeNull()
      expect(global.fetch).toHaveBeenCalledWith('/api/my/attendance/navigation', { cache: 'no-store' })
    } finally {
      global.fetch = original
    }
  })

  describe('focus mode', () => {
    it.each(['/c/acme/pos', '/pos'])(
      'renders [data-content-mode="focus"] and no module rail on %s',
      (pathname) => {
        mockUsePathname.mockReturnValue(pathname)
        const { container } = renderShell()

        const focusContainer = container.querySelector('[data-content-mode="focus"]')
        expect(focusContainer).toBeInTheDocument()
        expect(focusContainer).toContainElement(screen.getByTestId('page-content'))

        // No module rail or sidebar should be rendered in focus mode.
        expect(container.querySelector('a[href="/c/acme/dashboard"]')).toBeNull()
        expect(container.querySelector('a[href="/c/acme/stock"]')).toBeNull()
        expect(screen.queryByRole('complementary', { hidden: true })).toBeNull()
      },
    )

    it.each(['/c/acme/pos/daily-summary', '/c/acme/items'])(
      'renders the normal shell on %s',
      (pathname) => {
        mockUsePathname.mockReturnValue(pathname)
        const { container } = renderShell()

        expect(container.querySelector('[data-content-mode="focus"]')).toBeNull()
        expect(container.querySelector('a[href="/c/acme/dashboard"]')).toBeInTheDocument()
        expect(container.querySelector('a[href="/c/acme/stock"]')).toBeInTheDocument()
        expect(screen.getByRole('complementary', { hidden: true })).toBeInTheDocument()
      },
    )
  })

  describe('visible modules and module access', () => {
    it('omits a rail link when useModuleAccess disables that module', () => {
      mockUseModuleAccess.mockReturnValue({
        isModuleEnabled: (moduleKey: string) => moduleKey !== 'buying',
        loaded: true,
        loadError: false,
      })

      const { container } = renderShell()

      expect(container.querySelector('a[href="/c/acme/buying"]')).toBeNull()
      expect(container.querySelector('a[href="/c/acme/stock"]')).toBeInTheDocument()
      expect(container.querySelector('a[href="/c/acme/selling"]')).toBeInTheDocument()
    })

    it('keeps modules visible while access is still loading', () => {
      mockUseModuleAccess.mockReturnValue({
        isModuleEnabled: () => true,
        loaded: false,
        loadError: false,
      })

      const { container } = renderShell()

      expect(container.querySelector('a[href="/c/acme/buying"]')).toBeInTheDocument()
      expect(container.querySelector('a[href="/c/acme/stock"]')).toBeInTheDocument()
      expect(container.querySelector('a[href="/c/acme/selling"]')).toBeInTheDocument()
    })
  })

  describe('sidebar /pos link', () => {
    it('renders the /pos sidebar link once with the label returned by getModuleSidebar', () => {
      mockUsePathname.mockReturnValue('/c/acme/selling')
      const expectedLabel = getModuleSidebar('selling', 'retail', 'owner', () => true, {
        mode: 'company',
      })
        .flatMap((section) => section.items)
        .find((item) => item.href === '/pos')?.label

      expect(expectedLabel).toBeDefined()

      const { container } = renderShell()
      const posLinks = Array.from(container.querySelectorAll('a[href="/c/acme/pos"]'))

      expect(posLinks).toHaveLength(1)
      expect(posLinks[0]).toHaveTextContent(expectedLabel!)
    })
  })

  describe('alert bell', () => {
    it('does not mount the bell for a scoped person', () => {
      mockUseMyScope.mockReturnValue({ scope: { mode: 'scoped' }, loading: false })

      renderShell()

      expect(screen.queryByTestId('alert-bell')).toBeNull()
    })

    it('does not mount the bell while the scope is unknown', () => {
      mockUseMyScope.mockReturnValue({ scope: null, loading: true })

      renderShell()

      expect(screen.queryByTestId('alert-bell')).toBeNull()
    })

    it('mounts the bell for a company person', () => {
      mockUseMyScope.mockReturnValue({ scope: { mode: 'company' }, loading: false })

      renderShell()

      expect(screen.getAllByTestId('alert-bell').length).toBeGreaterThan(0)
    })
  })

  it.each([
    ['en', 'Breadcrumb', 'Stock', 'Account', 'Owner', 'Search... (Ctrl+K)'],
    ['ar', 'مسار التنقل', 'المخزون', 'الحساب', 'المالك', 'بحث... (Ctrl+K)'],
  ] as const)('localizes warehouse breadcrumbs, the owner card and global search in %s', async (locale, breadcrumbName, stock, account, owner, placeholder) => {
    mockUsePathname.mockReturnValue('/c/acme/settings/warehouses')
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<TenantShell {...DEFAULT_PROPS}>body</TenantShell>, { locale })
    const crumbs = screen.getByRole('navigation', { name: breadcrumbName })
    expect(within(crumbs).getByRole('link', { name: stock })).toHaveAttribute('href', '/c/acme/stock')
    expect(screen.getByPlaceholderText(placeholder)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: account }))
    expect(await screen.findByText(owner)).toBeInTheDocument()
  })

  describe('Arabic', () => {
    it('draws the sidebar links and the module breadcrumb in Arabic', () => {
      mockUsePathname.mockReturnValue('/c/acme/selling')
      const { container } = renderWithIntl(<TenantShell {...DEFAULT_PROPS}>body</TenantShell>, { locale: 'ar' })

      const posLink = container.querySelector('a[href="/c/acme/pos"]')
      expect(posLink).toHaveTextContent('نقطة البيع')
      expect(container).not.toHaveTextContent('Point of Sale')
      const crumbs = screen.getByRole('navigation', { name: 'مسار التنقل' })
      expect(crumbs).toHaveTextContent('المبيعات')
      expect(crumbs).not.toHaveTextContent('Selling')
    })
  })

  describe('sidebar collapsed state', () => {
    it('does not read localStorage before mount and applies stored collapsed state after mount', () => {
      window.localStorage.setItem('pospay.sidebar.collapsed', 'true')
      const getItemSpy = jest.spyOn(Storage.prototype, 'getItem')
      const setItemSpy = jest.spyOn(Storage.prototype, 'setItem')

      const getItemCallsDuringRender: number[] = []
      function RenderProbe() {
        getItemCallsDuringRender.push(getItemSpy.mock.calls.length)
        return <div data-testid="probe">Probe</div>
      }

      renderShell(<RenderProbe />)

      // First render pass must not read localStorage (prevents SSR/client hydration mismatch).
      expect(getItemCallsDuringRender[0]).toBe(0)
      expect(getItemSpy).toHaveBeenCalledWith('pospay.sidebar.collapsed')
      expect(setItemSpy).not.toHaveBeenCalled()

      const aside = screen.getByRole('complementary', { hidden: true })
      expect(aside).toHaveAttribute('inert')
      expect(aside).toHaveClass('w-0')
    })

    it('never overwrites a stored value on mount', () => {
      window.localStorage.setItem('pospay.sidebar.collapsed', 'false')
      const setItemSpy = jest.spyOn(Storage.prototype, 'setItem')

      renderShell()

      expect(setItemSpy).not.toHaveBeenCalled()
      expect(window.localStorage.getItem('pospay.sidebar.collapsed')).toBe('false')
    })

    it('does not crash when localStorage getItem and setItem throw', () => {
      jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('localStorage unavailable')
      })
      jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('localStorage unavailable')
      })

      expect(() => renderShell()).not.toThrow()

      const aside = screen.getByRole('complementary', { hidden: true })
      expect(aside).not.toHaveAttribute('inert')

      expect(() => {
        fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
      }).not.toThrow()

      expect(aside).toHaveAttribute('inert')
    })
  })

  describe('normal mode content wrapper', () => {
    it('renders children inside a p-5 wrapper in normal mode', () => {
      mockUsePathname.mockReturnValue('/c/acme/items')
      renderShell(<div data-testid="legacy-child">Legacy</div>)

      const child = screen.getByTestId('legacy-child')
      const wrapper = child.parentElement
      expect(wrapper).not.toBeNull()
      expect(wrapper).toHaveClass('p-5')
      expect(wrapper?.parentElement?.tagName).toBe('MAIN')
    })
  })

  describe.each(['desktop account menu', 'mobile drawer'] as const)('S094 Activity Log in the %s', (surface) => {
    const mobile = surface === 'mobile drawer'
    const role = mobile ? 'link' : 'menuitem'
    const companyScope: UseMyScopeResult = { scope: { mode: 'company' }, loading: false }
    const activityGrant = { viewActivityLogs: true, viewReports: false }

    function setAccess(permissions: Record<string, boolean> | null, scope = companyScope, stale = false) {
      mockUseMyScope.mockReturnValue(scope)
      jest.spyOn(effectivePermissions, 'useEffectivePermissions').mockReturnValue({
        permissions,
        allowedOrderTypes: null,
        canDispatchDelivery: null,
        canRecordRestaurantPickup: null,
        canConfigureDelivery: null,
        canOverrideDeliveryException: null,
        deliveryPlatformAccess: null,
        loading: permissions === null,
        hasPermission: (permission) => permissions?.[permission] === true,
        refresh: jest.fn(),
        stale,
        failed: false,
      })
    }

    async function openAccountLinks(user: ReturnType<typeof userEvent.setup>) {
      renderShell()
      await user.click(screen.getByRole('button', { name: mobile ? 'Open navigation' : 'Account' }))
      return mobile
        ? screen.findByRole('dialog', { name: 'Module navigation' })
        : screen.findByRole('menu')
    }

    beforeEach(() => {
      viewport = createMatchMediaController({ md: !mobile, xl: !mobile })
      mockUseSession.mockReturnValue({
        data: { user: { name: 'Ada Lovelace', role: 'system_manager', businessType: 'salon' } },
        status: 'authenticated',
      })
    })

    it.each([
      ['Activity Log', '/c/acme/activity-log'],
      ['Settings', '/c/acme/settings'],
    ])('lets a company activity-only reader open %s without viewReports', async (name, href) => {
      setAccess(activityGrant)
      const user = userEvent.setup({ delay: null })
      const panel = await openAccountLinks(user)
      const link = within(panel).getByRole(role, { name })
      expect(link).toHaveAttribute('href', href)
      expect(link).toBeVisible()

      const preventJSDOMNavigation = (event: MouseEvent) => event.preventDefault()
      document.addEventListener('click', preventJSDOMNavigation)
      try {
        await user.click(link)
      } finally {
        document.removeEventListener('click', preventJSDOMNavigation)
      }
      await waitFor(() => expect(panel).not.toBeVisible())
    })

    const deniedCases: Array<[string, Record<string, boolean> | null, UseMyScopeResult, boolean]> = [
      ['company reader with viewReports alone', { viewActivityLogs: false, viewReports: true }, companyScope, false],
      ['company reader with unknown grants', null, companyScope, false],
      ['reader with unknown scope', activityGrant, { scope: null, loading: true }, false],
      ['company reader with a stale activity grant', activityGrant, companyScope, true],
      ['branch-scoped reader with a current activity grant', activityGrant, { scope: { mode: 'scoped', branchIds: ['branch-1'] }, loading: false }, false],
    ]

    it.each(deniedCases)('hides Activity Log but keeps Settings for a %s', async (_actor, permissions, scope, stale) => {
      setAccess(permissions, scope, stale)
      const panel = await openAccountLinks(userEvent.setup({ delay: null }))
      const links = within(panel)
      const settings = mobile
        ? links.getAllByRole('link', { name: 'Settings' }).find(
            (link) => link.parentElement === links.getByText('Account').parentElement,
          )
        : links.getByRole('menuitem', { name: 'Settings' })
      expect(settings).toHaveAttribute('href', '/c/acme/settings')
      expect(links.queryByRole(role, { name: 'Activity Log' })).not.toBeInTheDocument()
    })
  })

  describe('company-only navigation', () => {
    it('a company person keeps every rail link to its own landing screen', () => {
      const { container } = renderShell()

      expect(container.querySelector('a[href="/c/acme/accounting"]')).toBeInTheDocument()
      expect(container.querySelector('a[href="/c/acme/stock"]')).toBeInTheDocument()
      expect(container.querySelector('a[href="/c/acme/hr"]')).toBeInTheDocument()
      expect(container.querySelector('a[href="/c/acme/items/bulk-price-update"]')).toBeInTheDocument()
    })

    it('a branch-limited person gets no link to a company-only screen', () => {
      mockUseMyScope.mockReturnValue({ scope: { mode: 'scoped' }, loading: false })

      const { container } = renderShell()

      expect(container.querySelector('a[href="/c/acme/accounting"]')).toBeNull()
      expect(container.querySelector('a[href="/c/acme/stock"]')).toBeNull()
      expect(container.querySelector('a[href="/c/acme/hr"]')).toBeNull()
      expect(container.querySelector('a[href="/c/acme/items/bulk-price-update"]')).toBeNull()
      // The accounting tab leads to the first screen the person may open.
      expect(
        container.querySelector('a[href="/c/acme/accounting/reports/sales-summary"]'),
      ).toBeInTheDocument()
      expect(container.querySelector('a[href="/c/acme/dashboard"]')).toBeInTheDocument()
    })

    it('no company-only link shows while the scope is loading or after it failed', () => {
      for (const scope of [null, undefined]) {
        mockUseMyScope.mockReturnValue({ scope, loading: scope === null })
        const { container, unmount } = renderShell()

        expect(container.querySelector('a[href="/c/acme/accounting"]')).toBeNull()
        expect(container.querySelector('a[href="/c/acme/stock"]')).toBeNull()
        expect(container.querySelector('a[href="/c/acme/hr"]')).toBeNull()
        expect(container.querySelector('a[href="/c/acme/dashboard"]')).toBeInTheDocument()
        unmount()
      }
    })
  })

  describe('responsive overlays, focus management, and navigation moves', () => {
    it('updates visible rail modules when permissions change after first render', () => {
      mockUseModuleAccess.mockReturnValue({
        isModuleEnabled: () => true,
        loaded: false,
        loadError: false,
      })

      const { container, rerender } = renderShell()
      expect(container.querySelector('a[href="/c/acme/buying"]')).toBeInTheDocument()

      mockUseModuleAccess.mockReturnValue({
        isModuleEnabled: (moduleKey: string) => moduleKey !== 'buying',
        loaded: true,
        loadError: false,
      })

      rerender(
        <TenantShell {...DEFAULT_PROPS}>
          <div data-testid="page-content">Page body</div>
        </TenantShell>,
      )

      expect(container.querySelector('a[href="/c/acme/buying"]')).toBeNull()
    })

    it('closes the tablet overlay and removes inert when pathname changes', async () => {
      const user = userEvent.setup({ delay: null })
      viewport = createMatchMediaController({ md: true, xl: false })
      const { container, rerender } = renderShell()

      const toggleBtn = screen.getAllByRole('button', { name: 'Toggle navigation' })[0]
      await user.click(toggleBtn)

      expect(await screen.findByRole('dialog', { name: 'Module navigation' })).toBeInTheDocument()
      expect(container.querySelector('main')?.parentElement).toHaveAttribute('inert')

      mockUsePathname.mockReturnValue('/c/acme/stock')
      rerender(
        <TenantShell {...DEFAULT_PROPS}>
          <div data-testid="page-content">Page body</div>
        </TenantShell>,
      )

      expect(screen.queryByRole('dialog', { name: 'Module navigation' })).toBeNull()
      expect(container.querySelector('main')?.parentElement).not.toHaveAttribute('inert')
    })

    it('closes the tablet overlay and removes inert when query changes', async () => {
      const user = userEvent.setup({ delay: null })
      viewport = createMatchMediaController({ md: true, xl: false })
      const { container, rerender } = renderShell()

      const toggleBtn = screen.getAllByRole('button', { name: 'Toggle navigation' })[0]
      await user.click(toggleBtn)

      expect(await screen.findByRole('dialog', { name: 'Module navigation' })).toBeInTheDocument()
      expect(container.querySelector('main')?.parentElement).toHaveAttribute('inert')

      mockUseSearchParams.mockReturnValue(new URLSearchParams('filter=low-stock'))
      rerender(
        <TenantShell {...DEFAULT_PROPS}>
          <div data-testid="page-content">Page body</div>
        </TenantShell>,
      )

      expect(screen.queryByRole('dialog', { name: 'Module navigation' })).toBeNull()
      expect(container.querySelector('main')?.parentElement).not.toHaveAttribute('inert')
    })

    it('closes the tablet overlay and removes inert when crossing a breakpoint', async () => {
      const user = userEvent.setup({ delay: null })
      viewport = createMatchMediaController({ md: true, xl: false })
      const { container } = renderShell()

      const toggleBtn = screen.getAllByRole('button', { name: 'Toggle navigation' })[0]
      await user.click(toggleBtn)

      expect(await screen.findByRole('dialog', { name: 'Module navigation' })).toBeInTheDocument()
      expect(container.querySelector('main')?.parentElement).toHaveAttribute('inert')

      act(() => {
        viewport.setViewport({ md: true, xl: true })
      })

      expect(screen.queryByRole('dialog', { name: 'Module navigation' })).toBeNull()
      expect(container.querySelector('main')?.parentElement).not.toHaveAttribute('inert')
    })

    // One open/close cycle per test. The three cycles used to share one test, which spent
    // about 3 s of CPU in jsdom (shell render plus three user-event clicks) and hit jest's
    // 5 s limit when the full suite ran in parallel. Each wait below is on a DOM condition.
    it.each([
      [
        'pathname',
        (rerenderShell: () => void) => {
          mockUsePathname.mockReturnValue('/c/acme/stock')
          rerenderShell()
        },
      ],
      [
        'query',
        (rerenderShell: () => void) => {
          mockUseSearchParams.mockReturnValue(new URLSearchParams('q=1'))
          rerenderShell()
        },
      ],
      [
        'breakpoint',
        () => {
          act(() => {
            viewport.setViewport({ md: true, xl: false })
          })
        },
      ],
    ])('closes the phone drawer when the %s changes', async (_trigger, change) => {
      const user = userEvent.setup({ delay: null })
      viewport = createMatchMediaController({ md: false, xl: false })
      const { rerender } = renderShell()

      await user.click(screen.getByRole('button', { name: 'Open navigation' }))
      await waitFor(() => {
        expect(screen.getByRole('dialog', { name: 'Module navigation' })).toBeInTheDocument()
      })

      change(() =>
        rerender(
          <TenantShell {...DEFAULT_PROPS}>
            <div data-testid="page-content">Page body</div>
          </TenantShell>,
        ),
      )
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Module navigation' })).toBeNull()
      })
    })

    it('focuses the real search input on Ctrl+K when tablet overlay is open and keeps opener focus only on Escape', async () => {
      const user = userEvent.setup({ delay: null })
      viewport = createMatchMediaController({ md: true, xl: false })
      const { container } = renderShell()

      const toggleBtn = screen.getAllByRole('button', { name: 'Toggle navigation' })[0]
      const searchInput = screen.getByRole('combobox', { name: 'Search' })

      // Escape dismisses the overlay and returns focus to its opener.
      await user.click(toggleBtn)
      expect(await screen.findByRole('dialog', { name: 'Module navigation' })).toBeInTheDocument()
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog', { name: 'Module navigation' })).toBeNull()
      expect(document.activeElement).toBe(toggleBtn)

      // Ctrl+K closes the overlay, lifts inert, and keeps focus on the search input.
      await user.click(toggleBtn)
      expect(await screen.findByRole('dialog', { name: 'Module navigation' })).toBeInTheDocument()
      expect(container.querySelector('main')?.parentElement).toHaveAttribute('inert')

      fireEvent.keyDown(document, { key: 'k', ctrlKey: true })

      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Module navigation' })).toBeNull()
        expect(container.querySelector('main')?.parentElement).not.toHaveAttribute('inert')
        expect(document.activeElement).toBe(searchInput)
      })
    })

    it('returns focus to the phone Search button when Escape hides the expanded search field', async () => {
      const user = userEvent.setup({ delay: null })
      viewport = createMatchMediaController({ md: false, xl: false })
      renderShell()

      const searchButton = screen.getByRole('button', { name: 'Search' })
      const searchInput = screen.getByRole('combobox', { name: 'Search' })

      await user.click(searchButton)
      await waitFor(() => {
        expect(document.activeElement).toBe(searchInput)
      })

      fireEvent.keyDown(document, { key: 'Escape' })
      await waitFor(() => {
        expect(document.activeElement).toBe(searchButton)
      })
    })

    it('closes an open shell menu before opening the legacy BugReportModal', async () => {
      const user = userEvent.setup({ delay: null })
      viewport = createMatchMediaController({ md: false, xl: false })
      renderShell()

      await user.click(screen.getByRole('button', { name: 'More actions' }))
      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument()
      })

      await user.click(screen.getByRole('menuitem', { name: 'Report Bug' }))
      await waitFor(() => {
        expect(screen.queryByRole('menu')).toBeNull()
        expect(screen.getByTestId('bug-report-modal')).toBeInTheDocument()
      })
    })
  })
})
