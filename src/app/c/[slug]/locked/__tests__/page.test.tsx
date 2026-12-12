import { render, screen } from '@testing-library/react'
import mockEnAuth from '../../../../../../messages/en/auth.json'
import mockArAuth from '../../../../../../messages/ar/auth.json'

class RedirectSignal extends Error {
  constructor(readonly path: string) {
    super(`redirect:${path}`)
  }
}

const mockAuth = jest.fn()
const mockRedirect = jest.fn((path: string) => {
  throw new RedirectSignal(path)
})

const mockTenantsFindFirst = jest.fn()
const mockAccountTenantsFindFirst = jest.fn()
const mockSubscriptionsFindFirst = jest.fn()
const mockTenantUsageFindFirst = jest.fn()
const mockGetFileStorageCapBytes = jest.fn()

// The page is a server component, so it reads the messages of the request
// through `getTranslations`. The test picks the language it renders in.
const mockLocale = { current: 'en' as 'en' | 'ar' }

jest.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => {
    const messages = mockLocale.current === 'ar' ? mockArAuth : mockEnAuth
    // The file of the namespace IS the tree of that namespace.
    const tree = ((messages as unknown as Record<string, unknown>)[namespace] ??
      messages) as unknown as Record<string, unknown>

    return (key: string) => {
      const value = key.split('.').reduce<unknown>(
        (acc, part) =>
          acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined,
        tree
      )
      return typeof value === 'string' ? value : key
    }
  },
}))

jest.mock('@/lib/auth', () => ({
  auth: () => mockAuth(),
}))

jest.mock('next/navigation', () => ({
  redirect: (path: string) => mockRedirect(path),
}))

jest.mock('@/lib/db', () => ({
  db: {
    query: {
      tenants: { findFirst: (...args: unknown[]) => mockTenantsFindFirst(...args) },
      accountTenants: { findFirst: (...args: unknown[]) => mockAccountTenantsFindFirst(...args) },
      subscriptions: { findFirst: (...args: unknown[]) => mockSubscriptionsFindFirst(...args) },
      tenantUsage: { findFirst: (...args: unknown[]) => mockTenantUsageFindFirst(...args) },
    },
  },
}))

jest.mock('@/lib/billing/plan', () => ({
  getFileStorageCapBytes: (...args: unknown[]) => mockGetFileStorageCapBytes(...args),
}))

import LockedPage from '@/app/c/[slug]/locked/page'

const LOCKED_TENANT = {
  id: 'tenant-1',
  name: 'Acme Corp',
  slug: 'acme',
  status: 'locked',
  lockedReason: 'storage_full',
  deletionScheduledAt: '2026-12-10T12:00:00',
}

describe('LockedPage', () => {
  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date('2026-12-05T12:00:00'),
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    })
    jest.clearAllMocks()
    mockLocale.current = 'en'
    mockAuth.mockResolvedValue({ user: { id: 'u-1', accountId: 'acc-1' } })
    mockTenantsFindFirst.mockResolvedValue(LOCKED_TENANT)
    mockAccountTenantsFindFirst.mockResolvedValue({ id: 'mem-1', isActive: true })
    mockSubscriptionsFindFirst.mockResolvedValue({ id: 'sub-1', planId: 'plan-1' })
    mockTenantUsageFindFirst.mockResolvedValue({
      storageBytes: 150 * 1024 * 1024,
      fileStorageBytes: 512 * 1024,
    })
    mockGetFileStorageCapBytes.mockResolvedValue(1024 * 1024)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('redirects to /login when session lacks accountId', async () => {
    mockAuth.mockResolvedValueOnce(null)

    await expect(LockedPage({ params: Promise.resolve({ slug: 'acme' }) })).rejects.toMatchObject({
      path: '/login',
    })
    expect(mockRedirect).toHaveBeenCalledWith('/login')
    expect(mockTenantsFindFirst).not.toHaveBeenCalled()
  })

  it('redirects to /account when tenant does not exist and to /c/[slug] when tenant is not locked', async () => {
    mockTenantsFindFirst.mockResolvedValueOnce(null)

    await expect(LockedPage({ params: Promise.resolve({ slug: 'acme' }) })).rejects.toMatchObject({
      path: '/account',
    })
    expect(mockRedirect).toHaveBeenCalledWith('/account')

    mockTenantsFindFirst.mockResolvedValueOnce({ ...LOCKED_TENANT, status: 'active' })

    await expect(LockedPage({ params: Promise.resolve({ slug: 'acme' }) })).rejects.toMatchObject({
      path: '/c/acme',
    })
    expect(mockRedirect).toHaveBeenCalledWith('/c/acme')
  })

  it('redirects to /account?error=no_access when user has no active membership', async () => {
    mockAccountTenantsFindFirst.mockResolvedValueOnce(null)

    await expect(LockedPage({ params: Promise.resolve({ slug: 'acme' }) })).rejects.toMatchObject({
      path: '/account?error=no_access',
    })
    expect(mockRedirect).toHaveBeenCalledWith('/account?error=no_access')
  })

  it('renders locked reason, file storage usage, and action links for a locked tenant', async () => {
    render(await LockedPage({ params: Promise.resolve({ slug: 'acme' }) }))

    expect(screen.getByRole('heading', { level: 1, name: 'Storage limit exceeded' })).toBeInTheDocument()
    expect(
      screen.getByText('Your company has exceeded its file storage limit. Contact support to raise the limit.'),
    ).toBeInTheDocument()
    // Locked companies are kept, never deleted (one-month trial billing change).
    expect(screen.queryByText(/permanently deleted/)).not.toBeInTheDocument()

    expect(screen.getByText('Storage Usage')).toBeInTheDocument()
    expect(screen.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === '512 KB / 1 MB')).toBeInTheDocument()

    expect(screen.getByRole('link', { name: 'Subscribe Now' })).toHaveAttribute('href', '/account/subscription/tenant-1')
    expect(screen.getByRole('link', { name: 'Go to Account Dashboard' })).toHaveAttribute('href', '/account')
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent?.trim() === 'Acme Corp (acme)')).toBeInTheDocument()
  })

  it('renders trial_expired and fallback locked messages when the subscription is absent', async () => {
    mockTenantsFindFirst.mockResolvedValueOnce({
      ...LOCKED_TENANT,
      lockedReason: 'trial_expired',
      deletionScheduledAt: null,
    })
    mockSubscriptionsFindFirst.mockResolvedValueOnce(null)

    const { unmount } = render(await LockedPage({ params: Promise.resolve({ slug: 'acme' }) }))

    expect(screen.getByRole('heading', { level: 1, name: 'Your free trial has ended' })).toBeInTheDocument()
    expect(screen.queryByText(/Data will be permanently deleted/)).not.toBeInTheDocument()
    unmount()

    mockTenantsFindFirst.mockResolvedValueOnce({
      ...LOCKED_TENANT,
      lockedReason: 'unknown_reason',
      deletionScheduledAt: null,
    })
    mockSubscriptionsFindFirst.mockResolvedValueOnce(null)

    render(await LockedPage({ params: Promise.resolve({ slug: 'acme' }) }))
    expect(screen.getByRole('heading', { level: 1, name: 'Company access locked' })).toBeInTheDocument()
  })

  it('renders the same page in Arabic', async () => {
    mockLocale.current = 'ar'

    const { unmount } = render(await LockedPage({ params: Promise.resolve({ slug: 'acme' }) }))

    expect(
      screen.getByRole('heading', { level: 1, name: mockArAuth.locked.storageFullTitle }),
    ).toBeInTheDocument()
    expect(screen.getByText(mockArAuth.locked.storageUsage)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: mockArAuth.locked.subscribeNow })).toBeInTheDocument()
    unmount()
  })
})
