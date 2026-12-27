/**
 * @jest-environment jsdom
 *
 * The help surface shows the product version label V1, not the technical
 * version supplied by the build. The Search item keeps its Ctrl+K hint on
 * desktop and in the phone drawer.
 */

import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { TenantShell, type TenantShellProps } from '@/components/pospay/TenantShell'

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/acme/items',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: jest.fn() }),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { name: 'Ada Lovelace', role: 'owner', businessType: 'retail' } },
    status: 'authenticated',
  }),
  signOut: jest.fn(() => Promise.resolve()),
}))

jest.mock('@/hooks/useModuleAccess', () => ({
  useModuleAccess: () => ({
    isModuleEnabled: () => true,
    loaded: true,
    loadError: false,
  }),
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false }),
}))

jest.mock('@/components/providers/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'light', setTheme: jest.fn(), resolvedTheme: 'light' }),
}))

jest.mock('@/components/layout/CompanySwitcher', () => ({
  CompanySwitcher: () => null,
}))

jest.mock('@/components/layout/AlertBell', () => ({
  AlertBell: () => null,
}))

jest.mock('@/components/ui/connection-status', () => ({
  ConnectionDot: () => null,
}))

jest.mock('@/components/ui/theme-toggle', () => ({
  ThemeToggle: () => null,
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

const PROPS: Omit<TenantShellProps, 'children'> = {
  tenantName: 'Acme Retail',
  userEmail: 'owner@acme.test',
  appVersion: '1.0.7',
  companySlug: 'acme',
}

type ViewportState = { md: boolean; xl: boolean }

function setViewport(state: ViewportState) {
  const matchesForQuery = (query: string) => {
    if (query.includes('768px')) return state.md
    if (query.includes('1280px')) return state.xl
    if (query.includes('pointer: fine')) return true
    return false
  }
  window.matchMedia = jest.fn((query: string) => ({
    get matches() {
      return matchesForQuery(query)
    },
    media: query,
    onchange: null,
    addListener: jest.fn(),
    removeListener: jest.fn(),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    dispatchEvent: () => true,
  })) as unknown as typeof window.matchMedia
}

describe('the help surface version label', () => {
  const originalMatchMedia = window.matchMedia
  const originalGetEntriesByType = performance.getEntriesByType

  beforeAll(() => {
    Element.prototype.getAnimations = () => []
    global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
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
  })

  it('shows V1 in the help trigger hover title and desktop menu instead of the technical version', async () => {
    setViewport({ md: true, xl: true })
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <TenantShell {...PROPS}>
        <div>body</div>
      </TenantShell>,
    )

    const help = screen.getByRole('button', { name: 'Help' })
    const hoverTitle = help.getAttribute('title') ?? ''
    expect(hoverTitle).toContain('V1')
    expect(hoverTitle).not.toContain(PROPS.appVersion ?? '')

    await user.click(help)
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByText('PosPay System')).toBeInTheDocument()
    expect(within(menu).getByText(/V1/)).toBeInTheDocument()
    expect(within(menu).queryByText(/1\.0\.7/)).toBeNull()

    const search = within(menu).getByRole('menuitem', { name: /Search/ })
    expect(search).toHaveTextContent('Ctrl+K')
  })

  it('shows V1 in the phone drawer help section and keeps Ctrl+K', async () => {
    setViewport({ md: false, xl: false })
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <TenantShell {...PROPS}>
        <div>body</div>
      </TenantShell>,
    )

    await user.click(screen.getByRole('button', { name: 'Open navigation' }))
    const drawer = await screen.findByRole('dialog', { name: 'Module navigation' })
    await waitFor(() => expect(within(drawer).getByText('PosPay System')).toBeInTheDocument())

    expect(within(drawer).getByText(/V1/)).toBeInTheDocument()
    expect(within(drawer).queryByText(/1\.0\.7/)).toBeNull()
    const search = within(drawer).getByRole('button', { name: /Search/ })
    expect(search).toHaveTextContent('Ctrl+K')
  })
})
