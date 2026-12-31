import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'

/**
 * Issue #570 (010:T077, 033:FR-022 / SC-010): the mobile drawer control of the
 * fallback shell (Navbar + SidebarProvider + ConditionalSidebar/ModuleSidebar)
 * at 390 px must agree with the drawer the shell actually renders.
 *
 * - No control may claim a drawer that does not exist: dashboard, a module the
 *   business type does not support, a module whose sections are all filtered
 *   out, and a detail page all render no drawer, so no sidebar toggle may be
 *   offered there (keyboard or pointer).
 * - The supported document-only staff file keeps exactly one matching panel:
 *   the trigger reports the current expanded state, its aria-controls names the
 *   open dialog, the dialog has its localized title, Enter opens it, Escape
 *   closes it and returns focus to the trigger, and the only entry is the
 *   document-only staff file link.
 * - A route change closes an open drawer; moving to a screen without a drawer
 *   also removes the control.
 */

// jsdom has no Web Animations API, CSS.supports surface, ResizeObserver or
// performance entries; the ui-sdk drawer and the navigation fetch ask for them.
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

let mockPathname = '/c/acme/dashboard'
const mockUseMyScope = jest.fn()
const mockHasPermission = jest.fn((permission: string) => !mockPermissionsUnknown && mockGrants[permission] === true)
const mockGrants: Record<string, boolean> = {}
let mockPermissionsUnknown = false
let mockPermissionsStale = false
const mockIsModuleEnabled = jest.fn<boolean, [string]>(() => true)
/** The fallback shell is exercised at the phone width of 390 px. */
const mockIsDesktop = jest.fn(() => false)
const mockSessionRole = { value: 'technician' }

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { name: 'Ada Lovelace', id: 'user-1', tenantId: 'tenant-1', role: mockSessionRole.value, businessType: 'salon' } },
    status: 'authenticated',
  }),
  signOut: jest.fn(),
}))

jest.mock('@/components/layout/GlobalSearch', () => ({ GlobalSearch: () => null }))
jest.mock('@/components/layout/CompanySwitcher', () => ({ CompanySwitcher: () => null }))
jest.mock('@/components/layout/AlertBell', () => ({ AlertBell: () => <div data-testid="alert-bell" /> }))
jest.mock('@/components/ui/connection-status', () => ({ ConnectionDot: () => null }))
jest.mock('@/components/ui/theme-toggle', () => ({ ThemeToggle: () => null }))
jest.mock('@/components/ui/logo', () => ({ Logo: () => null }))
jest.mock('@/components/modals/BugReportModal', () => ({ BugReportModal: () => null }))
jest.mock('@/lib/stores/chat-store', () => ({
  useChatStore: () => ({ toggleWidget: jest.fn(), totalUnreadCount: 0 }),
}))
jest.mock('@/hooks/useResponsive', () => ({
  useBreakpoint: () => mockIsDesktop(),
  useIsMobile: () => !mockIsDesktop(),
}))
jest.mock('@/hooks/useModuleAccess', () => ({
  useModuleAccess: () => ({ isModuleEnabled: mockIsModuleEnabled, loaded: true, loadError: false }),
}))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => mockUseMyScope() }))
jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => ({
    permissions: mockPermissionsUnknown ? null : mockGrants,
    loading: mockPermissionsUnknown,
    hasPermission: mockHasPermission,
    refresh: jest.fn(),
    stale: mockPermissionsStale,
    failed: false,
  }),
}))

import { ConditionalSidebar } from '@/components/layout/ConditionalSidebar'
import { Navbar } from '@/components/layout/Navbar'
import { SidebarProvider } from '@/components/layout/Sidebar'

type Locale = 'en' | 'ar'

const TEXT: Record<Locale, { toggle: string; drawer: string; staffFile: string }> = {
  en: { toggle: 'Toggle sidebar', drawer: 'Module navigation', staffFile: 'Staff File' },
  ar: { toggle: 'إظهار الشريط الجانبي أو إخفاؤه', drawer: 'قائمة الوحدة', staffFile: 'ملف الموظفين' },
}

const COMPANY: CompanyContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  tenantName: 'Acme Salon',
  businessType: 'salon',
  role: 'technician',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** The fallback shell exactly as the company layout composes it. */
function shellTree() {
  return (
    <SidebarProvider>
      <CompanyContextProvider value={{ ...COMPANY, role: mockSessionRole.value }}>
        <Navbar tenantName="Acme Salon" userEmail="tech@acme.test" appVersion="1.0.0" companySlug="acme" />
        <ConditionalSidebar companySlug="acme" />
      </CompanyContextProvider>
    </SidebarProvider>
  )
}

function renderShell(locale: Locale = 'en') {
  return renderWithIntl(shellTree(), { locale })
}

function resetState(): void {
  jest.clearAllMocks()
  mockPathname = '/c/acme/dashboard'
  mockUseMyScope.mockReturnValue({ scope: { mode: 'company' }, loading: false })
  for (const key of Object.keys(mockGrants)) delete mockGrants[key]
  mockPermissionsUnknown = false
  mockPermissionsStale = false
  mockIsModuleEnabled.mockImplementation(() => true)
  mockIsDesktop.mockReturnValue(false)
  mockSessionRole.value = 'technician'
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({}),
  }) as unknown as typeof fetch
}

describe.each(['desktop profile', 'mobile menu'] as const)('S094 Activity Log in the legacy %s', (surface) => {
  const desktop = surface === 'desktop profile'

  beforeEach(() => {
    resetState()
    mockIsDesktop.mockReturnValue(desktop)
    mockSessionRole.value = 'system_manager'
    mockGrants.viewActivityLogs = true
    mockGrants.viewReports = false
  })

  afterEach(() => {
    delete (global as { fetch?: unknown }).fetch
  })

  async function openAccountLinks() {
    renderShell()
    const user = userEvent.setup({ delay: null })
    await user.click(screen.getByRole('button', { name: desktop ? 'AL' : 'More actions' }))
    if (desktop) return screen
    const menu = await screen.findByRole('dialog', { name: 'More actions' })
    const actions = within(menu).getByRole('button', { name: 'Logout' }).parentElement!
    return within(actions)
  }

  it('links a company reader to Activity Log without viewReports', async () => {
    const links = await openAccountLinks()
    expect(links.getByRole('link', { name: 'Activity Log' })).toHaveAttribute('href', '/c/acme/activity-log')
    expect(links.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/c/acme/settings')
  })

  it.each([
    ['company reader with viewReports alone', () => {
      mockGrants.viewActivityLogs = false
      mockGrants.viewReports = true
    }],
    ['company reader with unknown grants', () => {
      delete mockGrants.viewActivityLogs
      mockPermissionsUnknown = true
    }],
    ['reader with unknown scope', () => {
      mockUseMyScope.mockReturnValue({ scope: null, loading: true })
    }],
    ['company reader with a stale activity grant', () => {
      mockPermissionsStale = true
    }],
    ['branch-scoped reader with a current activity grant', () => {
      mockUseMyScope.mockReturnValue({ scope: { mode: 'scoped', branchIds: ['branch-1'] }, loading: false })
    }],
  ] as const)('hides Activity Log but keeps Settings for a %s', async (_actor, setAccess) => {
    setAccess()
    const links = await openAccountLinks()
    expect(links.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/c/acme/settings')
    expect(links.queryByRole('link', { name: 'Activity Log' })).not.toBeInTheDocument()
  })
})

describe('the mobile drawer control of the fallback shell (issue #570, 010:T077)', () => {
  beforeEach(() => {
    resetState()
  })

  afterEach(() => {
    delete (global as { fetch?: unknown }).fetch
  })

  function toggleFor(locale: Locale): HTMLElement | null {
    return screen.queryByRole('button', { name: TEXT[locale].toggle })
  }

  /** No control may claim a drawer the shell does not render. */
  async function expectNoDrawerControl(locale: Locale): Promise<void> {
    const label = TEXT[locale]
    const toggle = toggleFor(locale)
    if (toggle) {
      // Exercise the control the way a person at 390 px does: focus and Enter.
      toggle.focus()
      await userEvent.setup({ delay: null }).keyboard('{Enter}')
    }
    expect(screen.queryByRole('dialog', { name: label.drawer })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    // No control claiming a nonexistent drawer.
    expect(toggleFor(locale)).not.toBeInTheDocument()
    expect(document.querySelector('[aria-controls="mobile-module-sidebar"]')).toBeNull()
  }

  describe.each<Locale>(['en', 'ar'])('[%s] absent drawer targets', (locale) => {
    const cases: Array<[string, string, Record<string, boolean>]> = [
      ['the dashboard without a module', '/c/acme/dashboard', {}],
      ['a module the shell does not recognise', '/c/acme/chat', {}],
      ['a module the business type does not support', '/c/acme/restaurant', {}],
      ['a module whose sections are all filtered out', '/c/acme/buying', {}],
      ['a detail page of a supported module', '/c/acme/hr/salary-slips/slip-1', { manageStaffDocuments: true }],
    ]

    it.each(cases)('offers no drawer control for %s', async (_name, pathname, grants) => {
      mockPathname = pathname
      for (const [permission, granted] of Object.entries(grants)) {
        if (granted) mockGrants[permission] = true
      }

      renderShell(locale)

      await expectNoDrawerControl(locale)
    })
  })

  describe.each<Locale>(['en', 'ar'])('[%s] supported document-only staff file', (locale) => {
    beforeEach(() => {
      mockPathname = '/c/acme/hr/staff-documents'
      mockGrants.manageStaffDocuments = true
    })

    it('keeps one matching panel, the current expanded state, Escape and focus return', async () => {
      const text = TEXT[locale]
      const user = userEvent.setup({ delay: null })
      renderShell(locale)

      const toggle = screen.getByRole('button', { name: text.toggle })
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(toggle).toHaveAttribute('aria-controls', 'mobile-module-sidebar')

      toggle.focus()
      await user.keyboard('{Enter}')

      const panel = await screen.findByRole('dialog', { name: text.drawer })
      expect(screen.getAllByRole('dialog', { name: text.drawer })).toHaveLength(1)
      expect(panel).toHaveAttribute('id', toggle.getAttribute('aria-controls'))
      expect(toggle).toHaveAttribute('aria-expanded', 'true')

      const links = within(panel).getAllByRole('link')
      expect(links).toHaveLength(1)
      expect(links[0]).toHaveAccessibleName(text.staffFile)
      expect(links[0]).toHaveAttribute('href', '/c/acme/hr/staff-documents')

      await user.keyboard('{Escape}')
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: text.drawer })).not.toBeInTheDocument()
      })
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(document.activeElement).toBe(toggle)
    })
  })

  describe.each<Locale>(['en', 'ar'])('[%s] open state across route changes', (locale) => {
    it('closes the drawer and removes the control when the route leaves the sidebar', async () => {
      const text = TEXT[locale]
      const user = userEvent.setup({ delay: null })
      mockPathname = '/c/acme/hr/staff-documents'
      mockGrants.manageStaffDocuments = true
      const view = renderShell(locale)

      await user.click(screen.getByRole('button', { name: text.toggle }))
      expect(await screen.findByRole('dialog', { name: text.drawer })).toBeInTheDocument()

      mockPathname = '/c/acme/dashboard'
      view.rerender(shellTree())

      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: text.drawer })).not.toBeInTheDocument()
      })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(toggleFor(locale)).not.toBeInTheDocument()
      expect(document.querySelector('[aria-controls="mobile-module-sidebar"]')).toBeNull()
    })

    it('closes the drawer and keeps the toggle closed when the route moves between supported modules', async () => {
      const text = TEXT[locale]
      const user = userEvent.setup({ delay: null })
      mockPathname = '/c/acme/hr/staff-documents'
      mockGrants.manageStaffDocuments = true
      mockGrants.manageItems = true
      const view = renderShell(locale)

      const toggle = screen.getByRole('button', { name: text.toggle })
      await user.click(toggle)
      expect(await screen.findByRole('dialog', { name: text.drawer })).toBeInTheDocument()
      expect(toggle).toHaveAttribute('aria-expanded', 'true')

      mockPathname = '/c/acme/items'
      view.rerender(shellTree())

      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: text.drawer })).not.toBeInTheDocument()
      })
      const after = screen.getByRole('button', { name: text.toggle })
      expect(after).toHaveAttribute('aria-expanded', 'false')
      expect(after).toHaveAttribute('aria-controls', 'mobile-module-sidebar')
    })
  })
})
