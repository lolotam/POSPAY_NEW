/** @jest-environment node */

/**
 * POSPAY #6b, round 2 (S-08): the layout of a company sends a session the server
 * ended to the login page with `reason=revoked`, so the login page never opens
 * a new company session from the account session by itself.
 *
 * A session the server ended is not a missing session: the session callback
 * answers a session whose user carries an empty id.
 */

const mockAuth = jest.fn()
const mockRedirect = jest.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`)
})

jest.mock('@/lib/auth', () => ({ auth: (...args: unknown[]) => mockAuth(...args) }))
jest.mock('next/navigation', () => ({ redirect: (url: string) => mockRedirect(url) }))
jest.mock('next/headers', () => ({ headers: async () => ({ get: () => '/c/acme/dashboard' }) }))
jest.mock('@/lib/db', () => ({
  db: { query: { accounts: { findFirst: jest.fn(async () => null) } } },
}))
jest.mock('@/lib/db/schema', () => ({ accounts: { id: 'accounts.id' } }))
jest.mock('next-auth/react', () => ({
  SessionProvider: ({ children }: { children: unknown }) => children,
}))
jest.mock('@/components/layout/ConditionalSidebar', () => ({ ConditionalSidebar: () => null }))
jest.mock('@/components/layout/Navbar', () => ({ Navbar: () => null }))
jest.mock('@/components/layout/ToastProvider', () => ({ ToastProvider: () => null }))
jest.mock('@/components/layout/ClientProviders', () => ({
  ClientProviders: ({ children }: { children: unknown }) => children,
}))
jest.mock('@/components/auth/SessionValidator', () => ({
  SessionValidator: ({ children }: { children: unknown }) => children,
}))
jest.mock('@/components/auth/SessionRenewal', () => ({ SessionRenewal: () => null }))
jest.mock('@/components/auth/ActivityTracker', () => ({ ActivityTracker: () => null }))
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  CompanyContextProvider: ({ children }: { children: unknown }) => children,
}))
jest.mock('@/components/layout/SystemAnnouncement', () => ({ SystemAnnouncement: () => null }))
jest.mock('@/components/layout/TrialBanner', () => ({ TrialBanner: () => null }))
jest.mock('@/components/layout/StorageBanner', () => ({ StorageBanner: () => null }))
jest.mock('@/components/chat/ChatHub', () => ({ ChatHub: () => null }))
jest.mock('@/components/layout/SubdomainUrlCleaner', () => ({ SubdomainUrlCleaner: () => null }))
jest.mock('@/components/pospay/TenantShell', () => ({
  TenantShell: ({ children }: { children: unknown }) => children,
}))
jest.mock('@/components/i18n/AppIntlProvider', () => ({
  AppIntlProvider: ({ children }: { children: unknown }) => children,
}))
jest.mock('@/lib/navigation/product-theme', () => ({ POSPAY_PHASE2_ENABLED: false }))
jest.mock('@/lib/money/currencies', () => ({ DEFAULT_CURRENCY_CODE: 'KWD' }))
jest.mock('@/lib/navigation/tenant-public-paths', () => ({ isPublicTenantPath: () => false }))
jest.mock('next-intl/server', () => ({ getLocale: async () => 'en' }))
jest.mock('@/i18n/config', () => ({ toAppLocale: (locale: string) => locale }))
jest.mock('@/lib/terminology-salon', () => ({ getSalonTerms: async () => ({}) }))
jest.mock('@/lib/company/screen-context', () => ({
  loadCompanyMembership: jest.fn(),
  loadCompanyTenant: jest.fn(),
}))

import CompanyLayout from '@/app/c/[slug]/layout'

/** The session of a person whose sessions the server ended. */
const endedSession = {
  user: {
    id: '',
    accountId: null,
    email: '',
    name: '',
    role: '',
    tenantId: '',
    tenantSlug: '',
    tenantName: '',
    businessType: '',
    aiEnabled: false,
    isSuperAdmin: false,
    isOwner: false,
    mode: 'company',
  },
}

describe('the layout of a company after a session the server ended (S-08)', () => {
  beforeEach(() => {
    mockAuth.mockReset()
    mockRedirect.mockClear()
  })

  it('sends a session the server ended to the login page with reason=revoked', async () => {
    mockAuth.mockResolvedValue(endedSession)

    await expect(
      CompanyLayout({ children: null, params: Promise.resolve({ slug: 'acme' }) }),
    ).rejects.toThrow(/^NEXT_REDIRECT:\/c\/acme\/login\?reason=revoked$/)
    expect(mockRedirect).toHaveBeenCalledWith('/c/acme/login?reason=revoked')
  })

  it('sends a visitor without a session to the login page, with no reason', async () => {
    mockAuth.mockResolvedValue(null)

    await expect(
      CompanyLayout({ children: null, params: Promise.resolve({ slug: 'acme' }) }),
    ).rejects.toThrow(/^NEXT_REDIRECT:\/c\/acme\/login$/)
    expect(mockRedirect).toHaveBeenCalledWith('/c/acme/login')
  })
})
