import { fireEvent, screen, waitFor } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'

const mockUseSession = jest.fn()

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/dashboard',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => mockUseSession(),
}))

jest.mock('@/hooks', () => ({
  useRealtimeData: () => {},
  useDateFormat: () => ({ fDate: (value: string) => value }),
}))

// The two parts that read company-only routes are replaced by stubs that make
// the same first request as the real ones, so the test reads the decision of
// the dashboard page itself: mount them or not.
jest.mock('@/components/workspace/WorkspaceRenderer', () => ({
  WorkspaceRenderer: () => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react')
    useEffect(() => {
      void fetch('/api/workspace/dashboard')
    }, [])
    return <div data-testid="workspace-renderer" />
  },
}))

jest.mock('@/components/dashboard/AIInsightsWidget', () => ({
  AIInsightsWidget: () => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react')
    useEffect(() => {
      void fetch('/api/ai/insights')
    }, [])
    return <div data-testid="ai-insights" />
  },
}))

import DashboardPage from '@/app/c/[slug]/dashboard/page'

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
  businessType: 'supermarket',
  role: 'manager',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

function session(businessType: string) {
  return {
    data: {
      user: {
        id: 'user-1',
        role: 'manager',
        businessType,
        tenantId: 'tenant-1',
        tenantSlug: 'test-shop',
      },
    },
    status: 'authenticated',
  }
}

describe('DashboardPage with branch scope', () => {
  const originalFetch = global.fetch
  let urls: string[] = []

  function mockFetch(scope: unknown, flags: Record<string, boolean> = { personal: true }): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      urls.push(url)
      if (url === '/api/my/attendance/navigation') {
        return { ok: true, status: 200, json: async () => flags } as Response
      }
      if (url.startsWith('/api/my/scope')) {
        return { ok: true, status: 200, json: async () => scope } as Response
      }
      return { ok: true, status: 200, json: async () => ({ data: [] }) } as Response
    }) as unknown as typeof fetch
  }

  beforeEach(() => {
    jest.clearAllMocks()
    urls = []
    __resetMyScopeCacheForTests()
    mockUseSession.mockReturnValue(session('supermarket'))
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('loads only the authorized links when the attendance section opens', async () => {
    mockFetch({ mode: 'scoped', branchIds: ['branch-1'] })
    renderWithIntl(<CompanyContextProvider value={COMPANY}><DashboardPage /></CompanyContextProvider>)
    const button = await screen.findByRole('button', { name: 'Attendance' })
    const path = '/api/my/attendance/navigation'
    expect(createAgent().snapshot().some(control => control.label === 'Attendance')).toBe(true)
    expect(urls).not.toContain(path)
    fireEvent.click(button)
    expect(await screen.findByRole('link', { name: 'My attendance' })).toHaveAttribute('href', '/c/test-shop/attendance')
    expect(screen.queryByRole('link', { name: 'Attendance QR' })).toBeNull()
    expect(urls.filter(url => url === path)).toHaveLength(1)
    expect(global.fetch).toHaveBeenCalledWith(path, { cache: 'no-store' })
  })

  it('waits for the dashboard panel before exposing company attendance settings', async () => {
    mockFetch({ mode: 'company' }, { personal: true, settings: true })
    renderWithIntl(<CompanyContextProvider value={COMPANY}><DashboardPage /></CompanyContextProvider>)
    const button = await screen.findByRole('button', { name: 'Attendance' })
    expect(urls).not.toContain('/api/my/attendance/navigation')
    fireEvent.click(button)
    expect(await screen.findByRole('link', { name: 'Attendance settings' }))
      .toHaveAttribute('href', '/c/test-shop/attendance/settings')
  })

  it.each([
    ['en', 'Attendance', 'Shift roster', 'Attendance results', 'Past corrections'],
    ['ar', 'الحضور والانصراف', 'جدول الورديات', 'نتائج الحضور', 'تصحيح الحضور السابق'],
  ] as const)('loads independent restaurant attendance links on demand in %s', async (locale, title, roster, results, past) => {
    mockUseSession.mockReturnValue(session('restaurant'))
    mockFetch({ mode: 'scoped', branchIds: ['branch-1'] }, { personalRoster: true, past: true })
    renderWithIntl(
      <CompanyContextProvider value={{ ...COMPANY, businessType: 'restaurant' }}><DashboardPage /></CompanyContextProvider>,
      { locale },
    )
    const trigger = await screen.findByRole('button', { name: title })
    expect(urls).not.toContain('/api/my/attendance/navigation')
    fireEvent.click(trigger)
    expect(await screen.findByRole('link', { name: roster })).toHaveAttribute('href', '/c/test-shop/attendance/roster')
    expect(screen.getByRole('link', { name: results })).toHaveAttribute('href', '/c/test-shop/attendance/results')
    expect(screen.getByRole('link', { name: past })).toHaveAttribute('href', '/c/test-shop/attendance/past-corrections')
    expect(screen.getAllByRole('link')).toHaveLength(3)
  })

  it('sends neither the workspace request nor the AI insights request for a scoped user', async () => {
    mockFetch({ mode: 'scoped', branchIds: ['branch-1'] })

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <DashboardPage />
      </CompanyContextProvider>,
    )

    // The rest of the dashboard stays: the expiring items are still read.
    await waitFor(() => {
      expect(urls.some((url) => url.startsWith('/api/items?expiringBefore='))).toBe(true)
    })
    expect(screen.getByText('Expiring Soon')).toBeInTheDocument()
    expect(urls.filter((url) => url.includes('/api/workspace'))).toEqual([])
    expect(urls.filter((url) => url.includes('/api/ai/insights'))).toEqual([])
    expect(screen.queryByTestId('workspace-renderer')).toBeNull()
    expect(screen.queryByTestId('ai-insights')).toBeNull()
  })

  it('mounts nothing company-only while the scope is being read', async () => {
    let resolveScope: (value: unknown) => void = () => {}
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      urls.push(url)
      if (url.startsWith('/api/my/scope')) {
        const body = await new Promise((resolve) => {
          resolveScope = resolve
        })
        return { ok: true, status: 200, json: async () => body } as Response
      }
      return { ok: true, status: 200, json: async () => ({ data: [] }) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <DashboardPage />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(urls.some((url) => url.startsWith('/api/my/scope'))).toBe(true)
    })
    expect(urls.filter((url) => url.includes('/api/workspace'))).toEqual([])
    expect(urls.filter((url) => url.includes('/api/ai/insights'))).toEqual([])
    expect(screen.queryByTestId('workspace-renderer')).toBeNull()
    expect(screen.queryByTestId('ai-insights')).toBeNull()

    resolveScope({ mode: 'scoped', branchIds: ['branch-1'] })
    await waitFor(() => {
      expect(screen.getByText('Expiring Soon')).toBeInTheDocument()
    })
    expect(urls.filter((url) => url.includes('/api/workspace'))).toEqual([])
    expect(urls.filter((url) => url.includes('/api/ai/insights'))).toEqual([])
  })

  it('mounts the workspace and the AI insights for a company user', async () => {
    mockFetch({ mode: 'company' })

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <DashboardPage />
      </CompanyContextProvider>,
    )

    expect(await screen.findByTestId('workspace-renderer')).toBeInTheDocument()
    expect(await screen.findByTestId('ai-insights')).toBeInTheDocument()
    await waitFor(() => {
      expect(urls).toContain('/api/workspace/dashboard')
      expect(urls).toContain('/api/ai/insights')
    })
  })
})
