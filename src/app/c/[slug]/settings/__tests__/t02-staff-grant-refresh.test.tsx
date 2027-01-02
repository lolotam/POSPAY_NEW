import { act, screen } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'
import type { RealtimeRefreshContext } from '@/hooks/useRealtimeData'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'
import { renderWithIntl } from '@/test-utils/intl'
import SettingsPage from '../page'

const mockUseSession = jest.fn()
const mockPermissionRefreshes = new Set<(context: RealtimeRefreshContext) => void | Promise<void>>()

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/settings',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
jest.mock('next-auth/react', () => ({ useSession: () => mockUseSession(), signOut: jest.fn() }))
jest.mock('@/components/modals', () => ({ AIConsentModal: () => null }))
jest.mock('@/components/ui/logo-upload', () => ({ LogoUpload: () => null }))
jest.mock('@/hooks/useDebounce', () => ({ useDebounce: () => jest.fn() }))
jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (
    refresh: (context: RealtimeRefreshContext) => void | Promise<void>,
    options: { entityType: string; refreshOnMount: boolean },
  ) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react')
    useEffect(() => {
      if (options.entityType !== 'settings' || options.refreshOnMount !== false) return
      mockPermissionRefreshes.add(refresh)
      return () => { mockPermissionRefreshes.delete(refresh) }
    }, [refresh, options.entityType, options.refreshOnMount])
    return { isRealtime: true, isConnected: true, refresh }
  },
}))

const company: CompanyContext = {
  userId: 'owner-1',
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

function ok(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

const originalFetch = global.fetch

beforeEach(() => {
  __resetMyScopeCacheForTests()
  __resetSharedReadsForTests()
  mockUseSession.mockReturnValue({
    status: 'authenticated',
    data: {
      user: {
        id: company.userId,
        name: 'Test Owner',
        email: 'owner@example.test',
        role: company.role,
        businessType: company.businessType,
        tenantId: company.tenantId,
        tenantSlug: company.tenantSlug,
        tenantName: company.tenantName,
        aiEnabled: false,
      },
    },
  })
})

afterEach(() => {
  global.fetch = originalFetch
  mockPermissionRefreshes.clear()
})

it('preserves the Commissions card while the Staff grant is revalidated and revoked', async () => {
  const pendingGrant = Promise.withResolvers<Response>()
  const refreshRequested = jest.fn()
  let revalidating = false
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
    if (url.startsWith('/api/print-settings')) return ok(DEFAULT_PRINT_SETTINGS)
    if (url === '/api/role-permissions/effective') {
      if (revalidating) {
        refreshRequested()
        return pendingGrant.promise
      }
      return ok({ permissions: { manageUsers: true, manageCommissions: true } })
    }
    return ok({})
  }) as typeof fetch

  renderWithIntl(
    <CompanyContextProvider value={company}>
      <SettingsPage />
    </CompanyContextProvider>,
  )

  const commissions = () => screen.getByRole('link', { name: /^Commissions\b/i })
  expect(await screen.findByRole('link', { name: /^Staff\b/i })).toBeVisible()
  expect(commissions()).toHaveAttribute('href', '/c/test-shop/settings/commissions')

  let reads: Array<void | Promise<void>> = []
  try {
    revalidating = true
    await act(async () => {
      const since = Date.now()
      reads = [...mockPermissionRefreshes].map(refresh => refresh({ source: 'event', fresh: true, since }))
    })
    expect(refreshRequested).toHaveBeenCalled()
    expect(commissions()).toBeVisible()
  } finally {
    await act(async () => {
      pendingGrant.resolve(ok({ permissions: { manageUsers: false, manageCommissions: true } }))
      await Promise.all(reads)
    })
  }

  expect(screen.queryByRole('link', { name: /^Staff\b/i })).not.toBeInTheDocument()
  expect(commissions()).toHaveAttribute('href', '/c/test-shop/settings/commissions')
})
