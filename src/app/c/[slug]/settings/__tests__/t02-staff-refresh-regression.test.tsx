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

type EventRead = (context: { source: 'event'; fresh: true; since: number }) => void | Promise<void>
const mockEventReads = new Set<EventRead>()
jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (read: EventRead, options: { entityType: string; refreshOnMount: boolean }) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react')
    useEffect(() => {
      if (options.entityType !== 'settings' || options.refreshOnMount !== false) return
      mockEventReads.add(read)
      return () => { mockEventReads.delete(read) }
    }, [read, options.entityType, options.refreshOnMount])
    return { isRealtime: true, isConnected: true, refresh: read }
  },
}))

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

describe('Settings Staff card during an authenticated permission refresh', () => {
  const originalFetch = global.fetch
  beforeEach(() => {
    __resetSharedReadsForTests()
    __resetMyScopeCacheForTests()
    const initial = session()
    mockUseSession.mockReturnValue({
      ...initial,
      data: { user: { ...initial.data.user, role: 'manager', businessType: 'salon' } },
    })
  })
  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
    mockEventReads.clear()
  })

  it.each(['grid', 'search'])('retires the old Staff grant immediately in the %s', async (surface) => {
    const reply = Promise.withResolvers<Response>()
    let changing = false
    const refreshRequests = jest.fn()
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
      if (url.startsWith('/api/print-settings')) return ok(DEFAULT_PRINT_SETTINGS)
      if (url === '/api/role-permissions/effective') {
        if (changing) {
          refreshRequests()
          return reply.promise
        }
        return ok({ permissions: { manageSettings: false, manageCommissions: true, manageUsers: true } })
      }
      return ok({})
    }) as typeof fetch
    renderWithIntl(
      <CompanyContextProvider value={{ ...COMPANY, role: 'manager', isOwner: false, businessType: 'salon' }}>
        <SettingsPage />
      </CompanyContextProvider>,
    )

    const staff = () => screen.queryByRole('link', { name: /staff/i })
    expect(await screen.findByRole('link', { name: /staff/i })).toBeVisible()

    if (surface === 'search') {
      await userEvent.setup({ delay: null }).type(screen.getByPlaceholderText('Search settings...'), 'staff')
      expect(staff()).toBeVisible()
    }
    let inFlight: Array<void | Promise<void>> = []
    try {
      changing = true
      expect(mockEventReads.size).toBeGreaterThan(0)
      await act(async () => {
        const since = Date.now()
        inFlight = [...mockEventReads].map(read => read({ source: 'event', fresh: true, since }))
      })
      expect(refreshRequests).toHaveBeenCalled()
      expect(staff()).not.toBeInTheDocument()
    } finally {
      await act(async () => {
        reply.resolve(ok({ permissions: { manageSettings: false, manageCommissions: true, manageUsers: false } }))
        await Promise.all(inFlight)
      })
    }
    expect(staff()).not.toBeInTheDocument()
  })
})
