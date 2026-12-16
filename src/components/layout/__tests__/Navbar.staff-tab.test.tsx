import { fireEvent, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'

let mockPathname = '/c/acme/items'
const mockUseMyScope = jest.fn()
const mockHasPermission = jest.fn((permission: string) => mockGrants[permission] === true)
const mockGrants: Record<string, boolean> = {}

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
    data: { user: { name: 'Ada Lovelace', role: 'technician', businessType: 'salon' } },
    status: 'authenticated',
  }),
  signOut: jest.fn(),
}))

jest.mock('../Sidebar', () => ({
  useSidebar: () => ({ mobileOpen: false, setMobileOpen: jest.fn() }),
}))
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
jest.mock('@/hooks/useResponsive', () => ({ useBreakpoint: () => true }))
jest.mock('@/hooks/useModuleAccess', () => ({
  useModuleAccess: () => ({ isModuleEnabled: () => true, loaded: true, loadError: false }),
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

describe('the tab of the staff file in the Navbar (station 4.13, P3-4)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockUseMyScope.mockReturnValue({ scope: { mode: 'company' }, loading: false })
    for (const key of Object.keys(mockGrants)) delete mockGrants[key]
  })

  /** The switcher of the applications of the Navbar holds the module tabs. */
  function openSwitcher(): void {
    fireEvent.click(screen.getByLabelText('Open app switcher'))
  }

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
