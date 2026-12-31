/** @jest-environment node */

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import CompanyLayout from '../layout'
import { existsSync, readFileSync } from 'node:fs'

const mockAuth = jest.fn()
const mockRedirect = jest.fn((path: string) => {
  throw Object.assign(new Error('NEXT_REDIRECT'), { path })
})
const mockNotFound = jest.fn(() => {
  throw new Error('NEXT_NOT_FOUND')
})
const mockGetLocale = jest.fn(async () => 'ar')
const mockGetSalonTerms = jest.fn(async () => ({}))
let currentPathname = '/c/acme/dashboard'

const loadCompanyTenant = jest.fn()
const loadCompanyMembership = jest.fn()
let companyContextMounted = false
const mockChildRender = jest.fn(() => 'PAGE')

jest.mock('@/lib/auth', () => ({ auth: () => mockAuth() }))
jest.mock('next/navigation', () => ({
  redirect: (path: string) => mockRedirect(path),
  notFound: () => mockNotFound(),
}))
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
    children,
  }: {
    value: Record<string, unknown>
    children: React.ReactNode
  }) => {
    companyContextMounted = true
    return children
  },
}))
jest.mock('@/components/i18n/AppIntlProvider', () => ({
  AppIntlProvider: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('next-intl/server', () => ({
  getLocale: () => mockGetLocale(),
}))
jest.mock('@/lib/terminology-salon', () => ({
  getSalonTerms: () => mockGetSalonTerms(),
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
jest.mock('@/components/auth/SessionRenewal', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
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
jest.mock('@/components/pospay/TenantShell', () => ({
  TenantShell: ({ children }: { children: React.ReactNode }) => children,
}))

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

const BASE_TENANT = {
  id: 'tenant-a',
  name: 'Acme',
  slug: 'acme',
  businessType: 'salon',
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
  timezone: 'Asia/Kuwait',
  status: 'active' as const,
  setupCompletedAt: new Date('2026-01-01T00:00:00Z'),
}

function renderLayout() {
  return CompanyLayout({
    children: createElement(mockChildRender),
    params: Promise.resolve({ slug: 'acme' }),
  })
}

async function renderCompanyScreen() {
  const tree = await renderLayout()
  return renderToStaticMarkup(tree)
}

describe('the company layout business-type route guards', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    companyContextMounted = false
    mockChildRender.mockClear()
    currentPathname = '/c/acme/dashboard'
    mockAuth.mockResolvedValue(SESSION)
    mockGetLocale.mockResolvedValue('ar')
    mockGetSalonTerms.mockResolvedValue({})
    loadCompanyTenant.mockResolvedValue(BASE_TENANT)
    loadCompanyMembership.mockResolvedValue({ id: 'user-1', role: 'owner' })
  })

  it.each([
    '/c/acme/appointments',
    '/c/acme/appointments/apt-123',
    '/c/acme/settings/commissions',
    '/c/acme/settings/commissions/payouts',
    '/c/acme/my/commissions',
    '/c/acme/my/commissions/history',
  ])('returns notFound before loading locale, terms, context, or children for salon path %s', async pathname => {
    currentPathname = pathname

    await expect(renderLayout()).rejects.toThrow('NEXT_NOT_FOUND')

    expect(mockNotFound).toHaveBeenCalledTimes(1)
    expect(mockGetLocale).not.toHaveBeenCalled()
    expect(mockGetSalonTerms).not.toHaveBeenCalled()
    expect(companyContextMounted).toBe(false)
    expect(mockChildRender).not.toHaveBeenCalled()
  })

  it.each([
    '/c/acme/dashboard',
    '/c/acme/service-appointments',
    '/c/acme/settings/commission-plans',
    '/c/acme/settings/commission-service-overrides',
  ])('allows salon tenant to render %s', async pathname => {
    currentPathname = pathname

    await renderCompanyScreen()

    expect(mockNotFound).not.toHaveBeenCalled()
    expect(companyContextMounted).toBe(true)
    expect(mockChildRender).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['auto_service', '/c/acme/appointments'],
    ['auto_service', '/c/acme/appointments/apt-123'],
    ['dealership', '/c/acme/appointments'],
    ['dealership', '/c/acme/appointments/apt-123'],
  ])('allows %s tenant to render %s', async (businessType, pathname) => {
    loadCompanyTenant.mockResolvedValue({ ...BASE_TENANT, businessType })
    currentPathname = pathname

    await renderCompanyScreen()

    expect(mockNotFound).not.toHaveBeenCalled()
    expect(companyContextMounted).toBe(true)
    expect(mockChildRender).toHaveBeenCalledTimes(1)
  })

  it.each(['retail', 'restaurant', 'supermarket'])('returns notFound for %s tenant on /c/acme/appointments', async businessType => {
    loadCompanyTenant.mockResolvedValue({ ...BASE_TENANT, businessType })
    currentPathname = '/c/acme/appointments'

    await expect(renderLayout()).rejects.toThrow('NEXT_NOT_FOUND')

    expect(mockNotFound).toHaveBeenCalledTimes(1)
    expect(mockGetLocale).not.toHaveBeenCalled()
    expect(mockGetSalonTerms).not.toHaveBeenCalled()
    expect(companyContextMounted).toBe(false)
    expect(mockChildRender).not.toHaveBeenCalled()
  })

  it.each([
    ['retail', '/c/acme/settings/commissions'],
    ['retail', '/c/acme/my/commissions'],
    ['restaurant', '/c/acme/settings/commissions'],
    ['restaurant', '/c/acme/my/commissions'],
    ['auto_service', '/c/acme/settings/commissions'],
    ['auto_service', '/c/acme/my/commissions'],
    ['dealership', '/c/acme/settings/commissions'],
    ['dealership', '/c/acme/my/commissions'],
    ['supermarket', '/c/acme/settings/commissions'],
    ['supermarket', '/c/acme/my/commissions'],
  ])('allows %s tenant to render %s', async (businessType, pathname) => {
    loadCompanyTenant.mockResolvedValue({ ...BASE_TENANT, businessType })
    currentPathname = pathname

    await renderCompanyScreen()

    expect(mockNotFound).not.toHaveBeenCalled()
    expect(companyContextMounted).toBe(true)
    expect(mockChildRender).toHaveBeenCalledTimes(1)
  })

  it('redirects unauthenticated requests on /c/acme/appointments to login before notFound', async () => {
    mockAuth.mockResolvedValue(null)
    currentPathname = '/c/acme/appointments'

    await expect(renderLayout()).rejects.toMatchObject({
      message: 'NEXT_REDIRECT',
      path: '/c/acme/login',
    })

    expect(mockNotFound).not.toHaveBeenCalled()
    expect(companyContextMounted).toBe(false)
    expect(mockChildRender).not.toHaveBeenCalled()
  })

  it('redirects setup-incomplete salon tenant on /c/acme/appointments to setup before notFound', async () => {
    loadCompanyTenant.mockResolvedValue({ ...BASE_TENANT, setupCompletedAt: null })
    currentPathname = '/c/acme/appointments'

    await expect(renderLayout()).rejects.toMatchObject({
      message: 'NEXT_REDIRECT',
      path: '/c/acme/setup',
    })

    expect(mockNotFound).not.toHaveBeenCalled()
    expect(companyContextMounted).toBe(false)
    expect(mockChildRender).not.toHaveBeenCalled()
  })

  it('has no loading boundary or streaming shell above the company layout', () => {
    // Live first-hop HTTP 404 for the blocked salon routes is checked against
    // the running Next.js server in e2e/tests/salon/fixtures.ts
    // (verifyDenialPathsBeforePositiveJourney, salon-route-blocked:*).
    expect(existsSync('src/app/loading.tsx')).toBe(false)
    expect(existsSync('src/app/c/loading.tsx')).toBe(false)
    expect(existsSync('src/app/c/[slug]/loading.tsx')).toBe(false)
    expect(existsSync('src/app/c/layout.tsx')).toBe(false)
    const wrapperSources = [
      'src/app/layout.tsx',
      'src/components/providers/ThemeProvider.tsx',
      'src/components/providers/ErrorCaptureProvider.tsx',
      'src/components/providers/ProductThemeScope.tsx',
    ]
    for (const filePath of wrapperSources) {
      const source = readFileSync(filePath, 'utf8')
      expect(source).not.toMatch(/\bSuspense\b/)
      expect(source).not.toMatch(/\bgenerateMetadata\b/)
    }
  })
})

describe('DEF-ACCESS-001 workshop layout guard', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    companyContextMounted = false
    mockAuth.mockResolvedValue(SESSION)
    loadCompanyTenant.mockResolvedValue(BASE_TENANT)
    loadCompanyMembership.mockResolvedValue({ id: 'user-1', role: 'owner' })
  })

  const workshopRoutes = [
    ['/c/acme/work-orders', 'wo-123'],
    ['/c/acme/vehicles', 'veh-123'],
    ['/c/acme/service-types', 'st-1'],
    ['/c/acme/insurance-estimates', 'est-1'],
    ['/c/acme/insurance-companies', 'co-1'],
    ['/c/acme/auto-service', 'sub'],
    ['/c/acme/settings/vehicle-types', 'vt-1'],
    ['/c/acme/settings/inspection-templates', 'it-1'],
    ['/c/acme/settings/labor-guides', 'lg-1'],
  ]

  it.each([
    ...workshopRoutes.flatMap(([prefix, id]) => [prefix, `${prefix}/${id}`]),
    '/c/acme/work-orders/',
    '/c/acme//work-orders',
    '/c/acme/work-orders?tab=open',
    '/c/acme/work-orders#details',
    '/c/acme/%77ork-orders',
  ])('rejects salon workshop path %s before loading the shell', async pathname => {
    currentPathname = pathname

    await expect(renderLayout()).rejects.toThrow('NEXT_NOT_FOUND')

    expect(mockNotFound).toHaveBeenCalledTimes(1)
    expect(mockGetLocale).not.toHaveBeenCalled()
    expect(mockGetSalonTerms).not.toHaveBeenCalled()
    expect(companyContextMounted).toBe(false)
    expect(mockChildRender).not.toHaveBeenCalled()
  })

  async function expectAllowedScreen(pathname: string) {
    currentPathname = pathname
    await renderCompanyScreen()

    expect(mockNotFound).not.toHaveBeenCalled()
    expect(companyContextMounted).toBe(true)
    expect(mockChildRender).toHaveBeenCalledTimes(1)
  }

  describe.each([
    'auto_service', 'dealership', 'retail', 'restaurant', 'supermarket', null, undefined, '',
  ])('businessType=%p', businessType => {
    it.each(workshopRoutes)('renders workshop path %s', async pathname => {
      loadCompanyTenant.mockResolvedValue({ ...BASE_TENANT, businessType })
      await expectAllowedScreen(pathname)
    })
  })

  it.each([
    '/c/acme/service-appointments',
    '/c/acme/settings/commission-plans',
    '/c/acme/settings/commission-service-overrides',
    '/c/acme/settings/salon-statements',
    '/c/acme/dashboard',
    '/c/acme/work-orders-extra',
    '/c/acme/settings/vehicle-types-extra',
    '/c/acme/settings%2Fvehicle-types',
  ])('renders salon path %s', expectAllowedScreen)
})
