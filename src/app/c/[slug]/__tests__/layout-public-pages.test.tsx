/** @jest-environment node */
import CompanyLayout from '../layout'

const mockAuth = jest.fn()
const mockRedirect = jest.fn((path: string) => {
  throw Object.assign(new Error('NEXT_REDIRECT'), { path })
})
let currentPathname = ''

jest.mock('@/lib/auth', () => ({ auth: () => mockAuth() }))
jest.mock('next/navigation', () => ({ redirect: (path: string) => mockRedirect(path) }))
jest.mock('next/headers', () => ({
  headers: async () => ({ get: (name: string) => (name === 'x-pathname' ? currentPathname : null) }),
}))
jest.mock('@/lib/db', () => ({ db: {}, withTenant: jest.fn() }))
// The layout imports client components; this test only checks the auth gate, so stub them.
jest.mock('@/components/i18n/AppIntlProvider', () => ({
  AppIntlProvider: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('next-auth/react', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/ConditionalSidebar', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/Navbar', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/ToastProvider', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/ClientProviders', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/auth/SessionValidator', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/auth/ActivityTracker', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/providers/CompanyContextProvider', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/SystemAnnouncement', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/TrialBanner', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/StorageBanner', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/chat/ChatHub', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/layout/SubdomainUrlCleaner', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))
jest.mock('@/components/pospay/TenantShell', () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) }))

function renderLayout() {
  return CompanyLayout({ children: 'PAGE', params: Promise.resolve({ slug: 'acme' }) })
}

describe('CompanyLayout public pages', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockAuth.mockResolvedValue(null)
  })

  it.each(['/c/acme/login', '/c/acme/forgot-password'])(
    'lets a signed-out visitor open %s without a redirect',
    async (pathname) => {
      currentPathname = pathname
      await expect(renderLayout()).resolves.toBeTruthy()
      expect(mockRedirect).not.toHaveBeenCalled()
      expect(mockAuth).not.toHaveBeenCalled()
    },
  )

  it('still sends a signed-out visitor on any other company page to the company login', async () => {
    currentPathname = '/c/acme/dashboard'
    await expect(renderLayout()).rejects.toMatchObject({ path: '/c/acme/login' })
    expect(mockRedirect).toHaveBeenCalledWith('/c/acme/login')
  })
})
