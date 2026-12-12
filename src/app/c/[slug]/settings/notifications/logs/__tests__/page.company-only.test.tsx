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

/** The rows of the log, as the table of the notifications reads them. */
const mockLogs = [
  {
    id: 'log-1',
    channel: 'sms',
    status: 'sent',
    recipientContact: '+96550000000',
    content: 'hello',
    // Two hours before the clock of the test: the log reads its times from
    // the clock of the screen.
    createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    sentAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
  },
]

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
        data: mockLogs,
        pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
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

describe('the log of the notifications through the shared formatting layer', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    __resetMyScopeCacheForTests()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('names the time of a log in the language of the screen and measures it from the clock of the screen', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/my/scope')) {
        return { ok: true, status: 200, json: async () => ({ mode: 'company' }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({ data: mockLogs }) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <NotificationLogsPage />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    // The log of the notifications reads its times through the shared layer:
    // the ladder of the log is the long one, and every row is measured from
    // the clock of the screen.
    expect(await screen.findByText('قبل ساعتين')).toBeInTheDocument()
  })

  it('groups the counts of the pager of the log with the language of the screen', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/my/scope')) {
        return { ok: true, status: 200, json: async () => ({ mode: 'company' }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({ data: mockLogs }) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <NotificationLogsPage />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect(await screen.findByText('1-1 / 1')).toBeInTheDocument()
  })
})
