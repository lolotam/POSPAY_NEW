import { act, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { TenantShell } from '@/components/pospay/TenantShell'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'

const mockUsePathname = jest.fn<string, []>()

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        tenantId: 'tenant-1',
        name: 'Ada Lovelace',
        role: 'owner',
        businessType: 'retail',
      },
    },
    status: 'authenticated',
  }),
  signOut: jest.fn(() => Promise.resolve()),
}))

jest.mock('@/components/providers/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'light', setTheme: jest.fn(), resolvedTheme: 'light' }),
}))

jest.mock('@/components/layout/CompanySwitcher', () => ({
  CompanySwitcher: () => null,
}))
jest.mock('@/components/layout/BranchSwitcher', () => ({
  BranchSwitcher: () => null,
}))
jest.mock('@/components/layout/GlobalSearch', () => ({
  GlobalSearch: () => null,
}))
jest.mock('@/components/layout/SystemAnnouncement', () => ({
  SystemAnnouncement: () => null,
}))
jest.mock('@/components/layout/TrialBanner', () => ({
  TrialBanner: () => null,
}))
jest.mock('@/components/layout/StorageBanner', () => ({
  StorageBanner: () => null,
}))
jest.mock('@/components/modals/BugReportModal', () => ({
  BugReportModal: () => null,
}))
jest.mock('@/components/ui/connection-status', () => ({
  ConnectionDot: () => null,
}))
jest.mock('@/components/ui/theme-toggle', () => ({
  ThemeToggle: () => null,
}))

const COMPANY: CompanyContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  tenantName: 'Acme Retail',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const ALERTS_URL = '/api/ai/alerts?all=true&unread=false'

let fetchMock: jest.Mock

function countFetch(url: string): number {
  return fetchMock.mock.calls.filter(([input]) => String(input) === url).length
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
}

describe('the reads of the shell', () => {
  const originalFetch = global.fetch

  beforeAll(() => {
    Element.prototype.getAnimations = () => []
    global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
    if (typeof global.ResizeObserver === 'undefined') {
      global.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    }
    if (typeof performance.getEntriesByType !== 'function') {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: () => [],
      })
    }
  })

  beforeEach(() => {
    __resetMyScopeCacheForTests()
    __resetSharedReadsForTests()
    mockUsePathname.mockReturnValue('/c/acme/items')
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/my/scope') {
        return { ok: true, status: 200, json: async () => ({ mode: 'company' }) } as Response
      }
      if (url === '/api/module-access') {
        return { ok: true, status: 200, json: async () => [] } as Response
      }
      if (url === ALERTS_URL) {
        return { ok: true, status: 200, json: async () => ({ data: [], unreadCount: 0 }) } as Response
      }
      if (url === '/api/auth/ws-token') {
        return { ok: false, status: 401, json: async () => ({}) } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: url }) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('reads the module table and the alerts of a company person', async () => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <TenantShell tenantName="Acme Retail" userEmail="owner@acme.test" companySlug="acme">
          <div>Page</div>
        </TenantShell>
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(countFetch(ALERTS_URL)).toBe(1)
    })
    expect(countFetch('/api/module-access')).toBe(1)
  })

  it('skips the module-access and alert reads while the scope is unknown', async () => {
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/my/scope') {
        // The scope never answers: the shell does not know the scope yet.
        return { ok: true, status: 200, json: async () => new Promise(() => {}) } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <TenantShell tenantName="Acme Retail" userEmail="owner@acme.test" companySlug="acme">
          <div>Page</div>
        </TenantShell>
      </CompanyContextProvider>,
    )

    await flush()

    expect(countFetch('/api/my/scope')).toBe(1)
    expect(countFetch('/api/module-access')).toBe(0)
    expect(countFetch(ALERTS_URL)).toBe(0)
  })

  it('skips the module-access and alert reads for a branch-limited person', async () => {
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/my/scope') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ mode: 'scoped', branchIds: ['branch-1'] }),
        } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <TenantShell tenantName="Acme Retail" userEmail="owner@acme.test" companySlug="acme">
          <div>Page</div>
        </TenantShell>
      </CompanyContextProvider>,
    )

    await flush()

    expect(countFetch('/api/my/scope')).toBe(1)
    expect(countFetch('/api/module-access')).toBe(0)
    expect(countFetch(ALERTS_URL)).toBe(0)
  })

  it('skips the module-access and alert reads when the scope cannot be read', async () => {
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/my/scope') {
        return { ok: false, status: 500, json: async () => ({ error: 'boom' }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })
    global.fetch = fetchMock as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <TenantShell tenantName="Acme Retail" userEmail="owner@acme.test" companySlug="acme">
          <div>Page</div>
        </TenantShell>
      </CompanyContextProvider>,
    )

    await flush()

    expect(countFetch('/api/module-access')).toBe(0)
    expect(countFetch(ALERTS_URL)).toBe(0)
  })
})
