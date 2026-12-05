import { render, screen } from '@testing-library/react'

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
const mockPricingTiersFindFirst = jest.fn()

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
      pricingTiers: { findFirst: (...args: unknown[]) => mockPricingTiersFindFirst(...args) },
    },
  },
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
    mockAuth.mockResolvedValue({ user: { id: 'u-1', accountId: 'acc-1' } })
    mockTenantsFindFirst.mockResolvedValue(LOCKED_TENANT)
    mockAccountTenantsFindFirst.mockResolvedValue({ id: 'mem-1', isActive: true })
    mockSubscriptionsFindFirst.mockResolvedValue({ id: 'sub-1', tierId: 'tier-1' })
    mockTenantUsageFindFirst.mockResolvedValue({
      storageBytes: 150 * 1024 * 1024,
      fileStorageBytes: 512 * 1024,
    })
    mockPricingTiersFindFirst.mockResolvedValue({
      id: 'tier-1',
      maxDatabaseBytes: 100 * 1024 * 1024,
      maxFileStorageBytes: 1024 * 1024,
    })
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

  it('renders locked reason, storage usage, and action links for a locked tenant', async () => {
    render(await LockedPage({ params: Promise.resolve({ slug: 'acme' }) }))

    expect(screen.getByRole('heading', { level: 1, name: 'Storage limit exceeded' })).toBeInTheDocument()
    expect(
      screen.getByText('Your company has exceeded its storage limits. Upgrade to a higher plan to get more storage.'),
    ).toBeInTheDocument()
    // Locked companies are kept, never deleted (one-month trial billing change).
    expect(screen.queryByText(/permanently deleted/)).not.toBeInTheDocument()

    expect(screen.getByText('Storage Usage')).toBeInTheDocument()
    expect(screen.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === '150 MB / 100 MB')).toBeInTheDocument()
    expect(screen.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === '512 KB / 1 MB')).toBeInTheDocument()

    expect(screen.getByRole('link', { name: 'Upgrade Now' })).toHaveAttribute('href', '/account/subscription/tenant-1')
    expect(screen.getByRole('link', { name: 'Go to Account Dashboard' })).toHaveAttribute('href', '/account')
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent?.trim() === 'Acme Corp (acme)')).toBeInTheDocument()
  })

  it('renders trial_expired and fallback locked messages when tier is absent', async () => {
    mockTenantsFindFirst.mockResolvedValueOnce({
      ...LOCKED_TENANT,
      lockedReason: 'trial_expired',
      deletionScheduledAt: null,
    })
    mockSubscriptionsFindFirst.mockResolvedValueOnce(null)

    const { unmount } = render(await LockedPage({ params: Promise.resolve({ slug: 'acme' }) }))

    expect(screen.getByRole('heading', { level: 1, name: 'Your free trial has ended' })).toBeInTheDocument()
    expect(screen.queryByText(/Data will be permanently deleted/)).not.toBeInTheDocument()
    expect(screen.queryByText('Storage Usage')).not.toBeInTheDocument()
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
})
