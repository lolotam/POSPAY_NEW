import { act, cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'

const mockUseSession = jest.fn()

// The permission helpers import next/server, which jsdom does not provide.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/settings',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => mockUseSession(),
  signOut: jest.fn(),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

jest.mock('@/components/modals', () => ({ AIConsentModal: () => null }))
jest.mock('@/components/ui/logo-upload', () => ({
  LogoUpload: () => <div data-testid="logo-upload" />,
}))
jest.mock('@/hooks/useDebounce', () => ({ useDebounce: () => jest.fn() }))

import SettingsPage from '@/app/c/[slug]/settings/page'

const COMPANY: CompanyContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

function session() {
  return {
    data: {
      user: {
        id: 'user-1',
        name: 'Ada Lovelace',
        email: 'ada@test.shop',
        role: 'owner',
        businessType: 'retail',
        tenantId: 'tenant-1',
        tenantSlug: 'test-shop',
        tenantName: 'Test Shop',
        aiEnabled: false,
      },
    },
    status: 'authenticated',
  }
}

function ok(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

const COMPANY_ONLY_CARDS = ['Notifications', 'Loyalty Program', 'Gift Cards']

describe('SettingsPage cards with branch scope', () => {
  const originalFetch = global.fetch
  let urls: string[] = []

  function mockFetch(scope: unknown, permissions?: Record<string, boolean>): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      urls.push(url)
      if (url.startsWith('/api/my/scope')) return ok(scope)
      if (url.startsWith('/api/print-settings')) return ok(DEFAULT_PRINT_SETTINGS)
      if (url === '/api/role-permissions/effective' && permissions) return ok({ permissions })
      return ok({})
    }) as unknown as typeof fetch
  }

  beforeEach(() => {
    jest.clearAllMocks()
    urls = []
    __resetSharedReadsForTests()
    __resetMyScopeCacheForTests()
    mockUseSession.mockReturnValue(session())
  })

  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
  })

  function renderPage() {
    return renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <SettingsPage />
      </CompanyContextProvider>,
    )
  }

  it('offers no company-only card to a scoped person, in the grid or in the search', async () => {
    mockFetch({ mode: 'scoped', branchIds: ['branch-1'] })

    renderPage()

    // A card the person may open stays.
    expect(await screen.findByText('Warehouses')).toBeInTheDocument()
    for (const title of COMPANY_ONLY_CARDS) {
      expect(screen.queryByText(title)).toBeNull()
    }

    // The search reads the same filtered list.
    const search = screen.getByPlaceholderText('Search settings...')
    const user = userEvent.setup({ delay: null })
    await user.type(search, 'loyalty')
    expect(screen.queryByText('Loyalty Program')).toBeNull()
    expect(await screen.findByText('No settings match "loyalty"')).toBeInTheDocument()
  })

  it('offers no company-only card while the scope is being read', async () => {
    let resolveScope: (value: unknown) => void = () => {}
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      urls.push(url)
      if (url.startsWith('/api/my/scope')) {
        const body = await new Promise((resolve) => {
          resolveScope = resolve
        })
        return ok(body)
      }
      if (url.startsWith('/api/print-settings')) return ok(DEFAULT_PRINT_SETTINGS)
      return ok({})
    }) as unknown as typeof fetch

    renderPage()

    expect(await screen.findByText('Warehouses')).toBeInTheDocument()
    for (const title of COMPANY_ONLY_CARDS) {
      expect(screen.queryByText(title)).toBeNull()
    }

    resolveScope({ mode: 'company' })
    expect(await screen.findByText('Loyalty Program')).toBeInTheDocument()
  })

  it.each([false, true])('uses the manager’s effective Staff grant (manageUsers=%s)', async (manageUsers) => {
    const owner = session()
    mockUseSession.mockReturnValue({
      ...owner,
      data: { user: { ...owner.data.user, role: 'manager', businessType: 'salon' } },
    })
    mockFetch({ mode: 'company' }, { manageSettings: false, manageCommissions: true, manageUsers })
    await act(async () => {
      renderWithIntl(
        <CompanyContextProvider value={{ ...COMPANY, role: 'manager', isOwner: false, businessType: 'salon' }}>
          <SettingsPage />
        </CompanyContextProvider>,
      )
    })

    expect(await screen.findByText('Warehouses')).toBeInTheDocument()
    expect(urls).toContain('/api/role-permissions/effective')
    if (manageUsers) {
      expect(await screen.findByRole('link', { name: /staff/i })).toHaveAttribute('href', '/c/test-shop/settings/staff')
    } else {
      expect(screen.queryByRole('link', { name: /staff/i })).not.toBeInTheDocument()
    }
  })

  it('does not show the Staff grant for a different company', async () => {
    mockFetch({ mode: 'company' }, { manageUsers: true })
    await act(async () => {
      renderWithIntl(
        <CompanyContextProvider value={{ ...COMPANY, tenantId: 'tenant-2', tenantSlug: 'other-shop' }}>
          <SettingsPage />
        </CompanyContextProvider>,
      )
    })
    expect(urls).toContain('/api/role-permissions/effective')
    expect(screen.getByText('Warehouses')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /staff/i })).not.toBeInTheDocument()
  })

  it('offers every card to a company person', async () => {
    mockFetch({ mode: 'company' })

    renderPage()

    for (const title of COMPANY_ONLY_CARDS) {
      expect(await screen.findByText(title)).toBeInTheDocument()
    }
  })
})
