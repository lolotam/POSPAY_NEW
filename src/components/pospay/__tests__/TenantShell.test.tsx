import { fireEvent, render, screen } from '@testing-library/react'
import { TenantShell, type TenantShellProps } from '@/components/pospay/TenantShell'
import { getModuleSidebar } from '@/lib/navigation/module-sidebar'

const mockUsePathname = jest.fn<string, []>()
const mockUseSearchParams = jest.fn<URLSearchParams, []>()
const mockUseSession = jest.fn()
const mockUseModuleAccess = jest.fn()

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
  useSearchParams: () => mockUseSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => mockUseSession(),
  signOut: jest.fn(() => Promise.resolve()),
}))

jest.mock('@/hooks/useModuleAccess', () => ({
  useModuleAccess: () => mockUseModuleAccess(),
}))

jest.mock('@/components/providers/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'light', setTheme: jest.fn(), resolvedTheme: 'light' }),
}))

jest.mock('@/components/layout/GlobalSearch', () => ({
  GlobalSearch: () => <div data-testid="global-search" />,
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
  BugReportModal: () => null,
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

function renderShell(
  children: React.ReactNode = <div data-testid="page-content">Page body</div>,
  overrides: Partial<TenantShellProps> = {},
) {
  return render(
    <TenantShell {...DEFAULT_PROPS} {...overrides}>
      {children}
    </TenantShell>,
  )
}

describe('TenantShell', () => {
  const originalGetEntriesByType = performance.getEntriesByType

  beforeAll(() => {
    if (typeof performance.getEntriesByType !== 'function') {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: () => [],
      })
    }
  })

  afterAll(() => {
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
  })

  afterEach(() => {
    jest.restoreAllMocks()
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
      const expectedLabel = getModuleSidebar('selling', 'retail', 'owner', () => true)
        .flatMap((section) => section.items)
        .find((item) => item.href === '/pos')?.label

      expect(expectedLabel).toBeDefined()

      const { container } = renderShell()
      const posLinks = Array.from(container.querySelectorAll('a[href="/c/acme/pos"]'))

      expect(posLinks).toHaveLength(1)
      expect(posLinks[0]).toHaveTextContent(expectedLabel!)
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
})
