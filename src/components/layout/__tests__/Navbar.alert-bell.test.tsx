import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'

const mockUseMyScope = jest.fn()

// The navigation config reads the permission helpers, which import next/server.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/acme/items',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { name: 'Ada Lovelace', role: 'owner', businessType: 'retail' } },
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

import { Navbar } from '@/components/layout/Navbar'

const COMPANY: CompanyContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  tenantName: 'Acme Retail',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

function renderNavbar() {
  return renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <Navbar tenantName="Acme Retail" userEmail="owner@acme.test" appVersion="1.0.0" companySlug="acme" />
    </CompanyContextProvider>,
  )
}

describe('Navbar alert bell', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('does not mount the bell for a scoped person', () => {
    mockUseMyScope.mockReturnValue({ scope: { mode: 'scoped' }, loading: false })

    renderNavbar()

    expect(screen.queryByTestId('alert-bell')).toBeNull()
  })

  it('does not mount the bell while the scope is unknown', () => {
    mockUseMyScope.mockReturnValue({ scope: null, loading: true })

    renderNavbar()

    expect(screen.queryByTestId('alert-bell')).toBeNull()
  })

  it('mounts the bell for a company person', () => {
    mockUseMyScope.mockReturnValue({ scope: { mode: 'company' }, loading: false })

    renderNavbar()

    expect(screen.getAllByTestId('alert-bell').length).toBeGreaterThan(0)
  })
})
