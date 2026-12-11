import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/settings/notifications/logs',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/hooks', () => {
  const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react')
  return {
    usePaginatedData: ({ endpoint }: { endpoint: string }) => {
      const ref = useRef(endpoint)
      ref.current = endpoint
      useEffect(() => {
        void fetch(ref.current)
      }, [])
      return {
        data: [],
        pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
        loading: false,
        search: '',
        setSearch: jest.fn(),
        setPage: jest.fn(),
        setPageSize: jest.fn(),
        refresh: jest.fn(),
      }
    },
  }
})

import NotificationLogsPage from '@/app/c/[slug]/settings/notifications/logs/page'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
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

const COMPANY: CompanyContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'manager',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

describe('NotificationLogsPage direct link with branch scope', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    __resetMyScopeCacheForTests()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('renders CompanyOnlyScreen for a scoped user and never starts the notification-logs request', async () => {
    const urls: string[] = []
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      urls.push(url)
      if (url.startsWith('/api/my/scope')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ mode: 'scoped', branchIds: ['branch-1'] }),
        } as Response
      }
      return { ok: true, status: 200, json: async () => ({ data: [] }) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <NotificationLogsPage />
      </CompanyContextProvider>,
    )

    expect(await screen.findByText('This screen is available at company level only')).toBeInTheDocument()
    expect(urls.filter((u) => u.includes('/api/notification-logs'))).toEqual([])
    expect(urls.filter((u) => u.includes('/api/send-notification'))).toEqual([])
  })

  it('mounts NotificationLogTable and requests /api/notification-logs for a company user', async () => {
    const urls: string[] = []
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      urls.push(url)
      if (url.startsWith('/api/my/scope')) {
        return { ok: true, status: 200, json: async () => ({ mode: 'company' }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({ data: [] }) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <NotificationLogsPage />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(urls.some((u) => u.includes('/api/notification-logs'))).toBe(true)
    })
    expect(screen.queryByText('This screen is available at company level only')).toBeNull()
  })
})
