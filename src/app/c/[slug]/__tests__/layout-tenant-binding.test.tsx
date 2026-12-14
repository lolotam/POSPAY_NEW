/** @jest-environment node */

/**
 * Station 2.7 — the company layout and the identity of the tenant.
 *
 * The layout reads the tenant of the session and not the tenant of the slug
 * alone, and it hands the date and the clock over as they are stored, so an
 * empty or an unknown setting lets the language decide (decision D4).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import CompanyLayout from '../layout'
import { attendanceNavigation } from '@/lib/attendance/navigation'
jest.mock('@/lib/attendance/navigation', () => ({ attendanceNavigation: jest.fn() }))
import { resolveDateFormat, resolveTimeFormat } from '@/i18n/formatting'

const mockAuth = jest.fn()
const mockRedirect = jest.fn((path: string) => {
  throw Object.assign(new Error('NEXT_REDIRECT'), { path })
})
let currentPathname = '/c/acme/dashboard'

const loadCompanyTenant = jest.fn()
const loadCompanyMembership = jest.fn()
let companyContextValue: Record<string, unknown> | null = null

jest.mock('@/lib/auth', () => ({ auth: () => mockAuth() }))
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
  CompanyContextProvider: ({
    value,
    children,
  }: {
    value: Record<string, unknown>
    children: React.ReactNode
  }) => {
    companyContextValue = value
    return children
  },
}))
jest.mock('@/components/i18n/AppIntlProvider', () => ({
  AppIntlProvider: ({ children }: { children: React.ReactNode }) => children,
}))
// The layout reads the language of the request for the shared context.
let mockRequestLocale = 'ar'
jest.mock('next-intl/server', () => ({
  getLocale: async () => mockRequestLocale,
}))
jest.mock('next-auth/react', () => ({
  SessionProvider: ({ children }: { children: React.ReactNode }) => children,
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
jest.mock('@/components/auth/ActivityTracker', () => ({
  ActivityTracker: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('@/components/layout/SystemAnnouncement', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/TrialBanner', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/StorageBanner', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/chat/ChatHub', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/SubdomainUrlCleaner', () => ({
  SubdomainUrlCleaner: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('@/components/pospay/TenantShell', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))

const SESSION = {
  user: {
    id: 'user-1',
    accountId: null,
    email: 'owner@acme.test',
    tenantId: 'tenant-a',
    tenantSlug: 'acme',
    role: 'owner',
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
  timeFormat: 'nonsense',
  timezone: 'Asia/Kuwait',
  status: 'active' as const,
  setupCompletedAt: new Date('2026-01-01T00:00:00Z'),
}

function renderLayout() {
  return CompanyLayout({ children: 'PAGE', params: Promise.resolve({ slug: 'acme' }) })
}

/** The language the layout handed to the shared context of the screen. */
function localeOfContext(): unknown {
  return companyContextValue?.locale
}

/** The layout of the company, rendered, so the context of the screen is built. */
async function renderCompanyScreen() {
  const tree = await renderLayout()
  renderToStaticMarkup(tree)
}

describe('the company layout and the identity of the tenant', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    companyContextValue = null
    mockRequestLocale = 'ar'
    currentPathname = '/c/acme/dashboard'
    mockAuth.mockResolvedValue(SESSION)
    loadCompanyTenant.mockResolvedValue(TENANT)
    loadCompanyMembership.mockResolvedValue({ id: 'user-1', role: 'owner' })
  })

  it.each(['dashboard', 'pos', 'hr', 'attendance'])('renders %s without an attendance lookup', async path => {
    currentPathname = '/c/acme/' + path
    await renderCompanyScreen()
    expect(attendanceNavigation).not.toHaveBeenCalled()
    expect(companyContextValue).not.toHaveProperty('attendance')
  })

  it('reads the tenant of the session and not the slug alone', async () => {
    await renderLayout()

    expect(loadCompanyTenant).toHaveBeenCalledWith({ tenantId: 'tenant-a', slug: 'acme' })
  })

  it('reads the membership inside the tenant of the session', async () => {
    await renderLayout()

    expect(loadCompanyMembership).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      userId: 'user-1',
    })
  })

  it('hands the date and the clock over as they are stored', async () => {
    await renderCompanyScreen()

    expect(companyContextValue).not.toBeNull()
    expect(companyContextValue?.dateFormat).toBe('')
    expect(companyContextValue?.timeFormat).toBe('nonsense')
  })

  it('hands the product default when the stored clock is empty', async () => {
    loadCompanyTenant.mockResolvedValue({ ...TENANT, timeFormat: '' })
    await renderCompanyScreen()

    expect(companyContextValue?.timeFormat).toBe('12h')
  })

  it('hands the product default when the stored clock is null', async () => {
    loadCompanyTenant.mockResolvedValue({ ...TENANT, timeFormat: null })
    await renderCompanyScreen()

    expect(companyContextValue?.timeFormat).toBe('12h')
  })

  it('hands the language of the request to the context of the screen', async () => {
    mockRequestLocale = 'ar'
    await renderCompanyScreen()
    expect(localeOfContext()).toBe('ar')

    // The same layout, with a request in the other language of the app.
    companyContextValue = null
    mockRequestLocale = 'en'
    await renderCompanyScreen()
    expect(localeOfContext()).toBe('en')
  })

  it('lets the language decide when the stored setting is not a choice', async () => {
    await renderCompanyScreen()

    const dateFormat = companyContextValue?.dateFormat as string
    const timeFormat = companyContextValue?.timeFormat as string

    expect(resolveDateFormat(dateFormat, 'en')).toBe('MM/DD/YYYY')
    expect(resolveDateFormat(dateFormat, 'ar')).toBe('DD/MM/YYYY')
    expect(resolveTimeFormat(timeFormat)).toBeNull()
  })

  it('sends a visitor of another company to the login of that company', async () => {
    mockAuth.mockResolvedValue({
      user: { ...SESSION.user, tenantSlug: 'other', tenantId: 'tenant-b' },
    })

    await expect(renderLayout()).rejects.toMatchObject({ path: '/c/acme/login' })
    expect(loadCompanyTenant).not.toHaveBeenCalled()
  })
})
