import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'

// jsdom has no Web Animations API, no CSS.supports surface and no
// ResizeObserver; the ui-sdk drawer sheet and the alert fetching code ask for
// them (same stubs as ui-sdk-panels.test.tsx).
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

let mockPathname = '/c/acme/items'
const mockUseMyScope = jest.fn()
const mockHasPermission = jest.fn((permission: string) => mockGrants[permission] === true)
const mockGrants: Record<string, boolean> = {}
const mockIsModuleEnabled = jest.fn<boolean, [string]>(() => true)
/** The viewport the Navbar renders in; the compact tests turn it to a phone. */
const mockIsDesktop = jest.fn(() => true)
/** The role of the session; the badge tests vary it. */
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
    data: { user: { name: 'Ada Lovelace', role: mockSessionRole.value, businessType: 'salon' } },
    status: 'authenticated',
  }),
  signOut: jest.fn(),
}))

jest.mock('../Sidebar', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  const SidebarMockContext = React.createContext<{
    mobileOpen: boolean
    setMobileOpen: (open: boolean) => void
  } | null>(null)

  // A stateful stand-in for the context of the sidebar: the hamburger of the
  // Navbar and the drawer of the ModuleSidebar share one real state, so the
  // tests assert what a person on a phone sees through the DOM.
  function SidebarProvider({ children }: { children: ReactNode }) {
    const [mobileOpen, setMobileOpen] = React.useState(false)
    return React.createElement(
      SidebarMockContext.Provider,
      { value: { mobileOpen, setMobileOpen } },
      children,
    )
  }

  function useSidebar() {
    return React.useContext(SidebarMockContext) ?? { mobileOpen: false, setMobileOpen: () => {} }
  }

  return { useSidebar, SidebarProvider }
})
jest.mock('../GlobalSearch', () => ({ GlobalSearch: () => null }))
jest.mock('../CompanySwitcher', () => ({ CompanySwitcher: () => null }))
jest.mock('../AlertBell', () => ({ AlertBell: () => <div data-testid="alert-bell" /> }))
jest.mock('@/components/ui/connection-status', () => ({ ConnectionDot: () => null }))
jest.mock('@/components/ui/theme-toggle', () => ({ ThemeToggle: () => null }))
jest.mock('@/components/ui/logo', () => ({ Logo: () => null }))
jest.mock('@/components/modals/BugReportModal', () => ({ BugReportModal: () => null }))
jest.mock('@/lib/stores/chat-store', () => ({
  useChatStore: () => ({ toggleWidget: jest.fn(), totalUnreadCount: 0 }),
}))
jest.mock('@/hooks/useResponsive', () => ({ useBreakpoint: () => mockIsDesktop() }))
jest.mock('@/hooks/useModuleAccess', () => ({
  useModuleAccess: () => ({ isModuleEnabled: mockIsModuleEnabled, loaded: true, loadError: false }),
}))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => mockUseMyScope() }))

// Station 4.13, P3-4: the Navbar decides the tab of the staff file with the
// SAME effective permissions as the sidebar: a person that was given the
// permission of the staff file through an override sees the entry of the HR
// module, and a person that lost it does not.
jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => ({
    permissions: mockGrants,
    loading: false,
    hasPermission: mockHasPermission,
    refresh: jest.fn(),
    stale: false,
  }),
}))

import { ModuleSidebar } from '@/components/layout/ModuleSidebar'
import { Navbar } from '@/components/layout/Navbar'
import { SidebarProvider } from '../Sidebar'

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

function renderNavbar() {
  return renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <Navbar tenantName="Acme Salon" userEmail="tech@acme.test" appVersion="1.0.0" companySlug="acme" />
    </CompanyContextProvider>,
  )
}

/** The switcher of the applications of the Navbar holds the module tabs. */
function openSwitcher(): void {
  fireEvent.click(screen.getByLabelText('Open app switcher'))
}

/** The setup every describe of this file shares. */
function resetNavigationState(): void {
  jest.clearAllMocks()
  mockUseMyScope.mockReturnValue({ scope: { mode: 'company' }, loading: false })
  for (const key of Object.keys(mockGrants)) delete mockGrants[key]
  mockIsDesktop.mockReturnValue(true)
  mockSessionRole.value = 'technician'
}

describe('the tab of the staff file in the Navbar (station 4.13, P3-4)', () => {
  beforeEach(() => {
    resetNavigationState()
  })

  it('shares one permission lookup between the HR sidebar and tab, and never starts it on inventory', async () => {
    const original = global.fetch
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, json: async () => ({ personal: true, display: false, correction: false }),
    })
    try {
      const inventory = renderNavbar()
      expect(global.fetch).not.toHaveBeenCalled()
      inventory.unmount()
      mockPathname = '/c/acme/attendance'
      renderWithIntl(
        <CompanyContextProvider value={COMPANY}>
          <Navbar tenantName="Acme Salon" userEmail="tech@acme.test" companySlug="acme" />
          <ModuleSidebar companySlug="acme" />
        </CompanyContextProvider>,
      )
      const links = await screen.findAllByText('My Attendance')
      expect(links[0].closest('a')).toHaveAttribute('href', '/c/acme/attendance')
      openSwitcher()
      expect(screen.getByRole('link', { name: 'HR' })).toHaveAttribute('href', '/c/acme/attendance')
      expect(global.fetch).toHaveBeenCalledTimes(1)
    } finally {
      global.fetch = original
      mockPathname = '/c/acme/items'
    }
  })

  it('marks only the current attendance destination in the restaurant HR sidebar', async () => {
    const original = global.fetch
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, json: async () => ({ personal: true, personalRoster: true, past: true }),
    })
    try {
      mockPathname = '/c/acme/attendance/results'
      renderWithIntl(
        <CompanyContextProvider value={{ ...COMPANY, businessType: 'restaurant' }}>
          <Navbar tenantName="Acme" userEmail="tech@acme.test" companySlug="acme" />
          <ModuleSidebar companySlug="acme" />
        </CompanyContextProvider>, { locale: 'ar' },
      )
      for (const label of ['جدول الورديات', 'تصحيح الحضور السابق', 'حضوري']) {
        for (const link of await screen.findAllByRole('link', { name: label })) {
          expect(link).not.toHaveAttribute('aria-current')
        }
      }
      for (const link of screen.getAllByRole('link', { name: 'نتائج الحضور' })) {
        expect(link).toHaveAttribute('aria-current', 'page')
        expect(link).toHaveAttribute('href', mockPathname)
      }
      expect(screen.queryByText('إعدادات الحضور')).toBeNull()
      expect(global.fetch).toHaveBeenCalledTimes(1)
    } finally {
      global.fetch = original
      mockPathname = '/c/acme/items'
    }
  })

  it('hides the entry of the HR module without the effective permission', () => {
    renderNavbar()
    openSwitcher()

    expect(screen.queryByText('HR')).toBeNull()
  })

  it('shows the entry of the staff file when the permission was granted by an override', () => {
    mockGrants.manageStaffDocuments = true

    renderNavbar()
    openSwitcher()

    const link = screen.getByText('HR').closest('a')
    expect(link?.getAttribute('href')).toBe('/c/acme/hr')
  })
})

describe('the panel of the app switcher (station 010, T077)', () => {
  beforeEach(() => {
    resetNavigationState()
  })

  it('reports the open state of the switcher on the trigger', async () => {
    const user = userEvent.setup({ delay: null })
    renderNavbar()
    const trigger = screen.getByLabelText('Open app switcher')

    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens the switcher from the keyboard', async () => {
    const user = userEvent.setup({ delay: null })
    renderNavbar()
    const trigger = screen.getByLabelText('Open app switcher')

    trigger.focus()
    await user.keyboard('{Enter}')

    expect(await screen.findByRole('link', { name: 'Dashboard' })).toBeInTheDocument()
  })

  it('closes the switcher with Escape from inside and restores the focus to the trigger', async () => {
    const user = userEvent.setup({ delay: null })
    renderNavbar()
    const trigger = screen.getByLabelText('Open app switcher')

    await user.click(trigger)
    const link = await screen.findByRole('link', { name: 'Dashboard' })
    link.focus()
    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument()
    })
    expect(document.activeElement).toBe(trigger)
  })

  it('closes the switcher with Escape while the focus never left the trigger', async () => {
    const user = userEvent.setup({ delay: null })
    renderNavbar()
    const trigger = screen.getByLabelText('Open app switcher')

    await user.click(trigger)
    await screen.findByRole('link', { name: 'Dashboard' })
    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument()
    })
    expect(document.activeElement).toBe(trigger)
  })

  it('closes the switcher on a press outside', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <div data-testid="outside">Outside</div>
        <Navbar tenantName="Acme Salon" userEmail="tech@acme.test" companySlug="acme" />
      </CompanyContextProvider>,
    )
    const trigger = screen.getByLabelText('Open app switcher')

    await user.click(trigger)
    await screen.findByRole('link', { name: 'Dashboard' })
    await user.click(screen.getByTestId('outside'))

    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument()
    })
  })

  it('draws the entry of the staff module in the language of the user', async () => {
    mockGrants.manageStaffDocuments = true

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <Navbar tenantName="Acme Salon" userEmail="tech@acme.test" companySlug="acme" />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )
    fireEvent.click(screen.getByLabelText('فتح مبدّل التطبيقات'))

    const link = await screen.findByRole('link', { name: 'الموارد البشرية' })
    expect(link).toHaveAttribute('href', '/c/acme/hr')
    expect(screen.queryByRole('link', { name: 'HR' })).toBeNull()
  })

  it('gives the phone toggles a target of at least 44 px', () => {
    renderNavbar()

    // The bell of the notifications carries the same below-desktop target.
    for (const label of ['Toggle sidebar', 'Open app switcher']) {
      const trigger = screen.getByLabelText(label)
      expect(trigger).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    }
  })
})

describe('the grants of the staff file in the Navbar (station 010)', () => {
  beforeEach(() => {
    resetNavigationState()
  })

  it('hides the entry again when the company takes the grant away', () => {
    mockGrants.manageStaffDocuments = true
    const view = renderNavbar()
    openSwitcher()
    expect(screen.getByText('HR')).toBeInTheDocument()
    view.unmount()

    delete mockGrants.manageStaffDocuments
    renderNavbar()
    openSwitcher()

    expect(screen.queryByText('HR')).toBeNull()
  })

  it('keeps the entry closed when the company closes the module', () => {
    mockGrants.manageStaffDocuments = true
    mockIsModuleEnabled.mockImplementation((moduleKey: string) => moduleKey !== 'hr')
    try {
      renderNavbar()
      openSwitcher()

      expect(screen.queryByText('HR')).toBeNull()
    } finally {
      mockIsModuleEnabled.mockImplementation(() => true)
    }
  })

  it('hides the entry from a person limited to branches even with the grant', () => {
    mockGrants.manageStaffDocuments = true
    mockUseMyScope.mockReturnValue({ scope: { mode: 'scoped' }, loading: false })

    renderNavbar()
    openSwitcher()

    expect(screen.queryByText('HR')).toBeNull()
  })
})

describe('the mobile drawer of the sidebar (station 010, T077)', () => {
  beforeEach(() => {
    resetNavigationState()
    mockPathname = '/c/acme/hr/staff-documents'
  })

  afterEach(() => {
    mockPathname = '/c/acme/items'
    delete (global as { fetch?: unknown }).fetch
  })

  /** The shell on a phone: the Navbar and the drawer share one sidebar state. */
  function renderMobileShell() {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({}),
    })
    return renderWithIntl(
      <SidebarProvider>
        <CompanyContextProvider value={COMPANY}>
          <Navbar tenantName="Acme Salon" userEmail="tech@acme.test" companySlug="acme" />
          <ModuleSidebar companySlug="acme" />
        </CompanyContextProvider>
      </SidebarProvider>,
    )
  }

  /** The drawer of the modules, while it is open. */
  function drawer(): HTMLElement {
    return screen.getByRole('dialog', { name: 'Module navigation' })
  }

  it('opens the drawer from the hamburger and offers the file of the staff alone', async () => {
    mockGrants.manageStaffDocuments = true
    const user = userEvent.setup({ delay: null })
    renderMobileShell()
    const hamburger = screen.getByLabelText('Toggle sidebar')

    expect(screen.queryByRole('dialog', { name: 'Module navigation' })).toBeNull()
    hamburger.focus()
    await user.keyboard('{Enter}')

    const panel = await screen.findByRole('dialog', { name: 'Module navigation' })
    for (const link of within(panel).getAllByRole('link', { name: 'Staff File' })) {
      expect(link).toHaveAttribute('href', '/c/acme/hr/staff-documents')
    }
    expect(within(panel).queryByRole('link', { name: 'Employees' })).toBeNull()
    expect(hamburger).toHaveAttribute('aria-expanded', 'true')
    expect(hamburger).toHaveAttribute('aria-controls', 'mobile-module-sidebar')
  })

  it('dismisses the drawer from its close button', async () => {
    mockGrants.manageStaffDocuments = true
    const user = userEvent.setup({ delay: null })
    renderMobileShell()
    const hamburger = screen.getByLabelText('Toggle sidebar')

    await user.click(hamburger)
    await screen.findByRole('dialog', { name: 'Module navigation' })

    await user.click(within(drawer()).getByRole('button', { name: 'Close menu' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Module navigation' })).not.toBeInTheDocument()
    })
  })

  it('dismisses the drawer from the backdrop', async () => {
    mockGrants.manageStaffDocuments = true
    const user = userEvent.setup({ delay: null })
    renderMobileShell()
    const hamburger = screen.getByLabelText('Toggle sidebar')

    await user.click(hamburger)
    await screen.findByRole('dialog', { name: 'Module navigation' })
    const backdrop = document.querySelector('[data-slot="drawer-backdrop"]')
    expect(backdrop).not.toBeNull()

    await user.click(backdrop as Element)

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Module navigation' })).not.toBeInTheDocument()
    })
  })

  it('dismisses the drawer with Escape and restores the focus to the hamburger', async () => {
    mockGrants.manageStaffDocuments = true
    const user = userEvent.setup({ delay: null })
    renderMobileShell()
    const hamburger = screen.getByLabelText('Toggle sidebar')

    await user.click(hamburger)
    await screen.findByRole('dialog', { name: 'Module navigation' })

    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Module navigation' })).not.toBeInTheDocument()
    })
    expect(document.activeElement).toBe(hamburger)
  })
})

describe('the role badge of the person (station 010 R1, finding 9)', () => {
  beforeEach(() => {
    resetNavigationState()
  })

  it('names a known role in the language of the user in the user menu', () => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <Navbar tenantName="Acme Salon" userEmail="tech@acme.test" companySlug="acme" />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    fireEvent.click(screen.getByRole('button', { name: 'AL' }))

    expect(screen.getByText('فني')).toBeInTheDocument()
    expect(screen.queryByText('technician')).toBeNull()
  })

  it('preserves a role the product does not know', () => {
    mockSessionRole.value = 'wizard'
    renderNavbar()
    fireEvent.click(screen.getByRole('button', { name: 'AL' }))

    expect(screen.getByText('wizard')).toBeInTheDocument()
  })
})

describe('the compact menu of the Navbar (station 010 R1, finding 8)', () => {
  beforeEach(() => {
    resetNavigationState()
    mockIsDesktop.mockReturnValue(false)
  })

  afterEach(() => {
    mockIsDesktop.mockReturnValue(true)
    delete (global as { fetch?: unknown }).fetch
  })

  /** The Navbar on a phone, in the given language. */
  function renderCompactNavbar(locale: 'en' | 'ar' = 'en') {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    return renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <Navbar tenantName="Acme Salon" userEmail="tech@acme.test" companySlug="acme" />
      </CompanyContextProvider>,
      { locale },
    )
  }

  it('offers the localized modules and the entry of the staff file in English', async () => {
    mockGrants.manageStaffDocuments = true
    renderCompactNavbar()

    fireEvent.click(screen.getByLabelText('More actions'))
    const panel = await screen.findByRole('dialog', { name: 'More actions' })

    expect(within(panel).getByText('Modules')).toBeInTheDocument()
    const link = within(panel).getByRole('link', { name: 'HR' })
    expect(link).toHaveAttribute('href', '/c/acme/hr')
    expect(within(panel).getByText('technician')).toBeInTheDocument()
  })

  it('offers the localized modules and the entry of the staff file in Arabic', async () => {
    mockGrants.manageStaffDocuments = true
    renderCompactNavbar('ar')

    fireEvent.click(screen.getByLabelText('إجراءات أخرى'))
    const panel = await screen.findByRole('dialog', { name: 'إجراءات أخرى' })

    expect(within(panel).getByText('الوحدات')).toBeInTheDocument()
    const link = within(panel).getByRole('link', { name: 'الموارد البشرية' })
    expect(link).toHaveAttribute('href', '/c/acme/hr')
    expect(within(panel).getByText('فني')).toBeInTheDocument()
  })

  it('closes the compact menu with Escape and on a press outside', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <div data-testid="outside">Outside</div>
        <Navbar tenantName="Acme Salon" userEmail="tech@acme.test" companySlug="acme" />
      </CompanyContextProvider>,
    )
    const trigger = screen.getByLabelText('More actions')

    await user.click(trigger)
    await screen.findByRole('dialog', { name: 'More actions' })
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'More actions' })).not.toBeInTheDocument()
    })
    expect(document.activeElement).toBe(trigger)

    await user.click(trigger)
    await screen.findByRole('dialog', { name: 'More actions' })
    await user.click(screen.getByTestId('outside'))
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'More actions' })).not.toBeInTheDocument()
    })
  })
})

describe('the role label of the fallback menus (station 010 R2, finding 4)', () => {
  beforeEach(() => {
    resetNavigationState()
  })

  it('translates hr_manager from the settings roles in the user menu in Arabic', () => {
    mockSessionRole.value = 'hr_manager'
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <Navbar tenantName="Acme Salon" userEmail="tech@acme.test" companySlug="acme" />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    fireEvent.click(screen.getByRole('button', { name: 'AL' }))

    expect(screen.getByText('مدير الموارد البشرية')).toBeInTheDocument()
    expect(screen.queryByText('hr_manager')).toBeNull()
  })

  it('translates hr_manager from the settings roles in the compact menu in Arabic', async () => {
    mockSessionRole.value = 'hr_manager'
    mockIsDesktop.mockReturnValue(false)
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <Navbar tenantName="Acme Salon" userEmail="tech@acme.test" companySlug="acme" />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    fireEvent.click(screen.getByLabelText('إجراءات أخرى'))
    const panel = await screen.findByRole('dialog', { name: 'إجراءات أخرى' })

    expect(within(panel).getByText('مدير الموارد البشرية')).toBeInTheDocument()
    expect(within(panel).queryByText('hr_manager')).toBeNull()
  })

  it('preserves an unknown role in the compact menu', async () => {
    mockSessionRole.value = 'wizard'
    mockIsDesktop.mockReturnValue(false)
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <Navbar tenantName="Acme Salon" userEmail="tech@acme.test" companySlug="acme" />
      </CompanyContextProvider>,
    )

    fireEvent.click(screen.getByLabelText('More actions'))
    const panel = await screen.findByRole('dialog', { name: 'More actions' })

    expect(within(panel).getByText('wizard')).toBeInTheDocument()
  })
})

describe('the compact search (station 010 R2, finding 5)', () => {
  beforeEach(() => {
    resetNavigationState()
    mockIsDesktop.mockReturnValue(false)
  })

  afterEach(() => {
    mockIsDesktop.mockReturnValue(true)
  })

  function renderCompactNavbar(locale: 'en' | 'ar' = 'en') {
    return renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <Navbar tenantName="Acme Salon" userEmail="tech@acme.test" companySlug="acme" />
      </CompanyContextProvider>,
      { locale },
    )
  }

  it('moves the focus to its dismiss by Tab, closes by Enter, and returns to the toggle in English', async () => {
    const user = userEvent.setup({ delay: null })
    renderCompactNavbar()
    const trigger = screen.getByLabelText('Search')

    trigger.focus()
    await user.keyboard('{Enter}')
    const field = await screen.findByPlaceholderText('Search...')
    await waitFor(() => expect(document.activeElement).toBe(field))

    // Tab reaches the dismiss itself while the field stays open, and the
    // dismiss carries the words of the product (common.close).
    await user.keyboard('{Tab}')
    const dismiss = await screen.findByRole('button', { name: 'Close' })
    expect(document.activeElement).toBe(dismiss)
    expect(dismiss).toBeVisible()

    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByPlaceholderText('Search...')).not.toBeInTheDocument())
    expect(document.activeElement).toBe(trigger)
  })

  it('moves the focus to its dismiss by Tab, closes by Enter, and returns to the toggle in Arabic', async () => {
    const user = userEvent.setup({ delay: null })
    renderCompactNavbar('ar')
    const trigger = screen.getByLabelText('بحث')

    trigger.focus()
    await user.keyboard('{Enter}')
    const field = await screen.findByPlaceholderText('ابحث...')
    await waitFor(() => expect(document.activeElement).toBe(field))

    await user.keyboard('{Tab}')
    const dismiss = await screen.findByRole('button', { name: 'إغلاق' })
    expect(document.activeElement).toBe(dismiss)
    expect(dismiss).toBeVisible()

    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByPlaceholderText('ابحث...')).not.toBeInTheDocument())
    expect(document.activeElement).toBe(trigger)
  })
})
