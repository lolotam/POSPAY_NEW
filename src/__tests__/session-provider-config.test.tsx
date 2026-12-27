/** @jest-environment node */

/**
 * The provider of the layouts (POSPAY #6, round 3).
 *
 * The provider of next-auth turns a failed poll into a session that is not
 * there, and a session that is not there ends the session of the user. So
 * the provider of the layouts does not poll the session endpoint, and it does
 * not ask again when the tab comes back to the front: the renewal of the
 * cookie belongs to the tab, and the tab knows how a failure is read.
 *
 * The provider of the layout is rendered here, and the props it was given
 * are the ones under test: the source of the layout is not read.
 */

import { renderToStaticMarkup } from 'react-dom/server'
import CompanyLayout from '@/app/c/[slug]/layout'
jest.mock('@/lib/attendance/navigation', () => ({ attendanceNavigation: async () => undefined }))
// Next precompiled font functions are not callable in this Node test runner.
jest.mock('@/app/account/account-fonts', () => ({
  accountFontVars: 'font-account-test-vars',
}))
import AccountLayout from '@/app/account/layout'

/** The props the provider of the layout was given. */
const providerProps: Array<{
  refetchInterval?: number
  refetchOnWindowFocus?: boolean
}> = []

jest.mock('next-auth/react', () => ({
  SessionProvider: (props: {
    children: React.ReactNode
    refetchInterval?: number
    refetchOnWindowFocus?: boolean
  }) => {
    providerProps.push({
      refetchInterval: props.refetchInterval,
      refetchOnWindowFocus: props.refetchOnWindowFocus,
    })
    return props.children
  },
}))

const mockRedirect = jest.fn((path: string) => {
  throw Object.assign(new Error('NEXT_REDIRECT'), { path })
})
let currentPathname = '/c/acme/dashboard'

const loadCompanyTenant = jest.fn()
const loadCompanyMembership = jest.fn()

jest.mock('@/lib/auth', () => ({ auth: async () => SESSION }))
jest.mock('@/lib/auth/account-auth', () => ({ accountAuth: async () => SESSION }))
jest.mock('next/navigation', () => ({ redirect: (path: string) => mockRedirect(path) }))
jest.mock('next/headers', () => ({
  headers: async () => ({ get: (name: string) => (name === 'x-pathname' ? currentPathname : null) }),
}))
jest.mock('@/lib/db', () => ({
  db: { query: { accounts: { findFirst: jest.fn(async () => null) } } },
}))
jest.mock('@/lib/company/screen-context', () => ({
  loadCompanyTenant: (params: unknown) => loadCompanyTenant(params),
  loadCompanyMembership: (params: unknown) => loadCompanyMembership(params),
}))
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  CompanyContextProvider: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('@/components/account/AccountShell', () => ({
  AccountShell: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('@/components/i18n/AppIntlProvider', () => ({
  AppIntlProvider: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('next-intl/server', () => ({
  getLocale: async () => 'ar',
}))
jest.mock('@/components/layout/ConditionalSidebar', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/Navbar', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/ToastProvider', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/ClientProviders', () => ({
  ClientProviders: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('@/components/auth/SessionValidator', () => ({
  SessionValidator: ({ children }: { children: React.ReactNode }) => children,
}))

/** The pages that mount the renewal of the cookie of the session. */
const renewalPages: string[] = []

jest.mock('@/components/auth/SessionRenewal', () => ({
  SessionRenewal: () => {
    renewalPages.push('renewal')
    return null
  },
}))
jest.mock('@/components/auth/ActivityTracker', () => ({
  ActivityTracker: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('@/components/layout/SystemAnnouncement', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/TrialBanner', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/StorageBanner', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/chat/ChatHub', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/SubdomainUrlCleaner', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/pospay/TenantShell', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))

const SESSION = {
  user: {
    id: 'user-1',
    accountId: null,
    email: 'owner@acme.test',
    role: 'owner',
    tenantId: 'tenant-a',
    tenantSlug: 'acme',
  },
}

/** The row of the tenant, with the settings as they are stored. */
const TENANT = {
  id: 'tenant-a',
  name: 'Acme',
  slug: 'acme',
  businessType: 'retail',
  currency: 'KWD',
  dateFormat: '',
  timeFormat: '12h',
  timezone: 'Asia/Kuwait',
  status: 'active' as const,
  setupCompletedAt: new Date('2026-01-01T00:00:00Z'),
}

async function renderCompanyLayout() {
  const tree = await CompanyLayout({
    children: 'PAGE',
    params: Promise.resolve({ slug: 'acme' }),
  })
  renderToStaticMarkup(tree)
}

async function renderAccountLayout() {
  const tree = await AccountLayout({ children: 'PAGE' })
  renderToStaticMarkup(tree)
}

describe('The provider of the layouts', () => {
  beforeEach(() => {
    providerProps.length = 0
    currentPathname = '/c/acme/dashboard'
    loadCompanyTenant.mockResolvedValue(TENANT)
    loadCompanyMembership.mockResolvedValue({ id: 'user-1', role: 'owner' })
  })

  it('does not poll the session endpoint in the company layout', async () => {
    await renderCompanyLayout()

    expect(providerProps.length).toBeGreaterThan(0)
    for (const props of providerProps) {
      expect(props.refetchInterval).toBe(0)
      expect(props.refetchOnWindowFocus).toBe(false)
    }
  })

  it('does not poll the session endpoint in the account layout', async () => {
    await renderAccountLayout()

    expect(providerProps.length).toBeGreaterThan(0)
    for (const props of providerProps) {
      expect(props.refetchInterval).toBe(0)
      expect(props.refetchOnWindowFocus).toBe(false)
    }
  })

  it('keeps the session of the tab alive on the locked page of a company', async () => {
    // The locked page has no guard of the session, so the renewal of the
    // cookie sits on the page itself.
    currentPathname = '/c/acme/locked'
    renewalPages.length = 0

    await renderCompanyLayout()

    expect(renewalPages.length).toBe(1)
  })
})
