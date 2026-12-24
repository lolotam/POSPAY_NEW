/** @jest-environment node */

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import CompanyLayout from '../layout'
import type { approverBranches } from '@/lib/leave/decisions'

type ApproverBranchesResult = Awaited<ReturnType<typeof approverBranches>>
const AUTHORIZED_APPROVER: NonNullable<ApproverBranchesResult> = {
  actor: { id: 'user-1', accountId: null, membershipId: null },
  branches: [{ id: 'branch-1', name: 'Main Branch', nameAr: 'الفرع الرئيسي', code: 'MAIN' }],
}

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

const TX = { tx: true }
const SCOPE = { kind: 'scope' }
const mockWithTenantTransaction = jest.fn(
  async (_session: unknown, callback: (tx: unknown) => unknown) => callback(TX),
)
const mockScopeOf = jest.fn((_session: unknown) => SCOPE)
const mockApproverBranches = jest.fn<
  ReturnType<typeof approverBranches>,
  Parameters<typeof approverBranches>
>(async () => null)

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
jest.mock('@/lib/db/tenant-context', () => ({
  withTenantTransaction: (session: unknown, callback: (tx: unknown) => unknown) =>
    mockWithTenantTransaction(session, callback),
}))
jest.mock('@/lib/branches/scope', () => ({
  scopeOf: (session: unknown) => mockScopeOf(session),
}))
jest.mock('@/lib/leave/decisions', () => ({
  approverBranches: (...args: Parameters<typeof approverBranches>) =>
    mockApproverBranches(...args),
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

describe('the company layout leave approver route guards', () => {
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
    mockWithTenantTransaction.mockImplementation(async (_session: unknown, callback: (tx: unknown) => unknown) =>
      callback(TX),
    )
    mockScopeOf.mockReturnValue(SCOPE)
    mockApproverBranches.mockResolvedValue(null)
  })

  it.each([
    '/c/acme/leave/requests',
    '/c/acme/leave/requests/sub',
    '/c/acme/leave/overtime',
    '/c/acme/leave/overtime/sub',
  ])('redirects an unauthorized visitor on %s to the dashboard before the shell mounts', async pathname => {
    currentPathname = pathname

    await expect(renderLayout()).rejects.toMatchObject({
      message: 'NEXT_REDIRECT',
      path: '/c/acme/dashboard',
    })

    expect(mockRedirect).toHaveBeenCalledTimes(1)
    expect(mockRedirect).toHaveBeenCalledWith('/c/acme/dashboard')
    expect(mockWithTenantTransaction).toHaveBeenCalledTimes(1)
    expect(mockWithTenantTransaction.mock.calls[0][0]).toBe(SESSION)
    expect(mockScopeOf).toHaveBeenCalledTimes(1)
    expect(mockScopeOf).toHaveBeenCalledWith(SESSION)
    expect(mockApproverBranches).toHaveBeenCalledTimes(1)
    expect(mockApproverBranches).toHaveBeenCalledWith(TX, SESSION, SCOPE)
    expect(mockGetLocale).not.toHaveBeenCalled()
    expect(mockGetSalonTerms).not.toHaveBeenCalled()
    expect(companyContextMounted).toBe(false)
    expect(mockChildRender).not.toHaveBeenCalled()
  })

  it.each(['/c/acme/leave/requests', '/c/acme/leave/overtime'])(
    'allows an authorized approver to render %s',
    async pathname => {
      mockApproverBranches.mockResolvedValue(AUTHORIZED_APPROVER)
      currentPathname = pathname

      await renderCompanyScreen()

      expect(mockRedirect).not.toHaveBeenCalled()
      expect(mockWithTenantTransaction).toHaveBeenCalledTimes(1)
      expect(mockScopeOf).toHaveBeenCalledWith(SESSION)
      expect(mockApproverBranches).toHaveBeenCalledTimes(1)
      expect(mockApproverBranches).toHaveBeenCalledWith(TX, SESSION, SCOPE)
      expect(companyContextMounted).toBe(true)
      expect(mockChildRender).toHaveBeenCalledTimes(1)
    },
  )

  it.each([
    '/c/acme/dashboard',
    '/c/acme/leave/my-requests',
    '/c/acme/leave/requests-other',
  ])('renders %s without the leave approver check', async pathname => {
    currentPathname = pathname

    await renderCompanyScreen()

    expect(mockRedirect).not.toHaveBeenCalled()
    expect(mockWithTenantTransaction).not.toHaveBeenCalled()
    expect(mockScopeOf).not.toHaveBeenCalled()
    expect(mockApproverBranches).not.toHaveBeenCalled()
    expect(companyContextMounted).toBe(true)
    expect(mockChildRender).toHaveBeenCalledTimes(1)
  })
})
