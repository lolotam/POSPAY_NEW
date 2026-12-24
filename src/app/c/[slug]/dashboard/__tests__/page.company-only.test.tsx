import { fireEvent, screen, waitFor } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'

import { act } from 'react'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'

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

// The realtime connection of the tests: the events are given by the test.
const mockDataChangeHandlers = new Set<(event: unknown) => void>()

jest.mock('@/hooks/useWebSocket', () => ({
  useWebSocket: () => ({ status: 'connected', isConnected: true }),
  useDataChange: jest.fn(),
  wsClient: {
    onDataChange: (_type: string, handler: (event: unknown) => void) => {
      mockDataChangeHandlers.add(handler)
      return () => {
        mockDataChangeHandlers.delete(handler)
      }
    },
  },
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

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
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
      if (url === '/api/service-appointments/attention') {
        return { ok: true, status: 200, json: async () => ({ rows: [], count: 0 }) } as Response
      }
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
    mockDataChangeHandlers.clear()
    urls = []
    __resetMyScopeCacheForTests()
    __resetSharedReadsForTests()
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

  type AttentionRowStub = {
    id: string
    status: string
    state: string
    version: number
    depositVersion: number
    startsAt: string
    amount: string
    currency: string
    canDecide: boolean
    customerName: string
    branchId?: string
  }

  function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((r) => {
      resolve = r
    })
    return { promise, resolve }
  }

  function mockSalonAttentionFetch(options: {
    mode?: 'scoped' | 'company'
    branchIds?: string[]
    granted: boolean
    methods: string[]
    rows?: AttentionRowStub[]
    count?: number
    attentionStatus?: number
    statusPostStatus?: number
    statusPostBody?: unknown
    attentionAfterPost?: { count: number; rows: AttentionRowStub[]; status?: number }
  }): void {
    const mode = options.mode ?? 'scoped'
    const branchIds = options.branchIds ?? ['branch-1']
    let posted = false
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      urls.push(url)
      options.methods.push(method)
      if (url.startsWith('/api/my/scope')) {
        return {
          ok: true,
          status: 200,
          json: async () => (mode === 'company' ? { mode: 'company' } : { mode: 'scoped', branchIds }),
        } as Response
      }
      if (url === '/api/role-permissions/effective') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            permissions: { manageServiceAppointments: options.granted },
            allowedOrderTypes: [],
            canDispatchDelivery: false,
          }),
        } as Response
      }
      if (url.includes('/status') && method === 'POST') {
        posted = true
        const status = options.statusPostStatus ?? 200
        return {
          ok: status >= 200 && status < 300,
          status,
          json: async () => options.statusPostBody ?? { state: 'decision_due' },
        } as Response
      }
      if (url === '/api/service-appointments/attention') {
        const payload = posted && options.attentionAfterPost
          ? options.attentionAfterPost
          : { count: options.count ?? 0, rows: options.rows ?? [], status: options.attentionStatus ?? 200 }
        const status = payload.status ?? 200
        return {
          ok: status >= 200 && status < 300,
          status,
          json: async () => ({ count: payload.count, rows: payload.rows }),
        } as Response
      }
      return { ok: true, status: 200, json: async () => ({ data: [] }) } as Response
    }) as unknown as typeof fetch
  }

  const HELD_ROW: AttentionRowStub = {
    id: 'visit-held-1',
    status: 'confirmed',
    state: 'held',
    version: 1,
    depositVersion: 1,
    startsAt: '2026-12-22T09:00:00.000Z',
    amount: '2.000',
    currency: 'KWD',
    canDecide: false,
    customerName: 'Synthetic Client',
    branchId: 'branch-1',
  }

  it.each([
    ['en', 'Missed visits', 'Visit overdue', 'Open appointment', 'Record missed visit', 'Reserve refund', 'Convert to credit'],
    ['ar', 'المواعيد الفائتة', 'موعد متأخر', 'فتح الموعد', 'تسجيل عدم الحضور', 'حجز مبلغ الرد', 'تحويل إلى رصيد'],
  ] as const)(
    'shows held no-show attention for an authorized branch-scoped salon user without workspace or AI requests in %s',
    async (locale, title, overdue, openVisit, mark, refund, credit) => {
      const methods: string[] = []
      mockUseSession.mockReturnValue(session('salon'))
      mockSalonAttentionFetch({ granted: true, methods, rows: [HELD_ROW], count: 0 })

      renderWithIntl(
        <CompanyContextProvider value={{ ...COMPANY, businessType: 'salon' }}>
          <DashboardPage />
        </CompanyContextProvider>,
        { locale },
      )

      expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument()
      expect(screen.getByText(overdue)).toBeVisible()
      expect(screen.getByText('Synthetic Client')).toBeVisible()
      expect(screen.getByRole('link', { name: openVisit }))
        .toHaveAttribute('href', expect.stringContaining('service-appointments?appointment=visit-held-1'))
      expect(screen.getByRole('button', { name: mark })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: refund })).toBeNull()
      expect(screen.queryByRole('button', { name: credit })).toBeNull()
      expect(global.fetch).toHaveBeenCalledWith('/api/service-appointments/attention', { cache: 'no-store' })
      expect(urls.filter((url) => url === '/api/service-appointments/attention')).toHaveLength(1)
      expect(urls.filter((url) => url.includes('/api/workspace'))).toEqual([])
      expect(urls.filter((url) => url.includes('/api/ai/insights'))).toEqual([])
      expect(urls.filter((url) => url.includes('/deposit') || url.includes('/status') || url.includes('/balance'))).toEqual([])
      expect(methods.every((method) => method === 'GET')).toBe(true)
      expect(screen.queryByTestId('workspace-renderer')).toBeNull()
      expect(screen.queryByTestId('ai-insights')).toBeNull()
    },
  )

  it.each([
    ['en', 'Missed visits', 'Deposit decision pending', 'Reserve refund', 'Convert to credit'],
    ['ar', 'المواعيد الفائتة', 'قرار العربون معلق', 'حجز مبلغ الرد', 'تحويل إلى رصيد'],
  ] as const)(
    'mounts NoShowAttention alongside workspace and AI insights for a company-scoped salon user in %s',
    async (locale, title, pending, refund, credit) => {
      const methods: string[] = []
      mockUseSession.mockReturnValue(session('salon'))
      mockSalonAttentionFetch({
        mode: 'company',
        granted: true,
        methods,
        count: 1,
        rows: [{
          ...HELD_ROW,
          id: 'visit-pending-company',
          status: 'no_show',
          state: 'decision_due',
          version: 2,
          depositVersion: 2,
          canDecide: true,
          customerName: 'Company Client',
        }],
      })

      renderWithIntl(
        <CompanyContextProvider value={{ ...COMPANY, businessType: 'salon' }}>
          <DashboardPage />
        </CompanyContextProvider>,
        { locale },
      )

      expect(await screen.findByTestId('workspace-renderer')).toBeInTheDocument()
      expect(await screen.findByTestId('ai-insights')).toBeInTheDocument()
      expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument()
      expect(screen.getByText(pending)).toBeVisible()
      expect(screen.getByText('Company Client')).toBeVisible()
      expect(screen.getByRole('button', { name: refund })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: credit })).toBeInTheDocument()
      expect(urls).toContain('/api/workspace/dashboard')
      expect(urls).toContain('/api/ai/insights')
      expect(urls).toContain('/api/service-appointments/attention')
    },
  )

  it('does not request no-show attention for a branch-scoped salon user without manageServiceAppointments', async () => {
    const methods: string[] = []
    const permsDeferred = deferred<Response>()
    mockUseSession.mockReturnValue(session('salon'))
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      methods.push((init?.method ?? 'GET').toUpperCase())
      urls.push(url)
      if (url.startsWith('/api/my/scope')) {
        return { ok: true, status: 200, json: async () => ({ mode: 'scoped', branchIds: ['branch-1'] }) } as Response
      }
      if (url === '/api/role-permissions/effective') {
        return permsDeferred.promise
      }
      if (url === '/api/service-appointments/attention') {
        return { ok: true, status: 200, json: async () => ({ count: 1, rows: [HELD_ROW] }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({ data: [] }) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={{ ...COMPANY, businessType: 'salon' }}>
        <DashboardPage />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(urls.some((url) => url.startsWith('/api/my/scope'))).toBe(true)
      expect(urls).toContain('/api/role-permissions/effective')
    })
    await act(async () => {
      permsDeferred.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          permissions: { manageServiceAppointments: false },
          allowedOrderTypes: [],
          canDispatchDelivery: false,
        }),
      } as Response)
      await permsDeferred.promise
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Attendance' })).toBeInTheDocument()
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(urls.filter((url) => url.startsWith('/api/service-appointments/attention'))).toEqual([])
    expect(urls.filter((url) => url.includes('/api/workspace'))).toEqual([])
    expect(urls.filter((url) => url.includes('/api/ai/insights'))).toEqual([])
    expect(urls.filter((url) => url.includes('/deposit') || url.includes('/status') || url.includes('/balance'))).toEqual([])
    expect(methods.every((method) => method === 'GET')).toBe(true)
    expect(screen.queryByRole('heading', { name: 'Missed visits' })).toBeNull()
    expect(screen.queryByText('Visit overdue')).toBeNull()
    expect(screen.queryByTestId('workspace-renderer')).toBeNull()
    expect(screen.queryByTestId('ai-insights')).toBeNull()
  })

  it.each([
    ['en', 'Deposit decision pending', 'Reserve refund', 'Convert to credit'],
    ['ar', 'قرار العربون معلق', 'حجز مبلغ الرد', 'تحويل إلى رصيد'],
  ] as const)(
    'shows pending no-show disposition buttons only when canDecide is true for branch-scoped user in %s',
    async (locale, pendingLabel, refund, credit) => {
      const methods: string[] = []
      mockUseSession.mockReturnValue(session('salon'))
      mockSalonAttentionFetch({
        granted: true,
        methods,
        count: 1,
        rows: [{
          ...HELD_ROW,
          id: 'visit-pending-scoped',
          status: 'no_show',
          state: 'decision_due',
          version: 2,
          depositVersion: 2,
          canDecide: true,
          customerName: 'Pending Client',
        }],
      })

      renderWithIntl(
        <CompanyContextProvider value={{ ...COMPANY, businessType: 'salon' }}>
          <DashboardPage />
        </CompanyContextProvider>,
        { locale },
      )

      expect(await screen.findByText(pendingLabel)).toBeVisible()
      expect(screen.getByText('Pending Client')).toBeVisible()
      expect(screen.getByRole('button', { name: refund })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: credit })).toBeInTheDocument()
      expect(screen.queryByTestId('workspace-renderer')).toBeNull()
      expect(screen.queryByTestId('ai-insights')).toBeNull()
    },
  )

  it('hides no-show attention when the server denies a revoked branch-scoped user on read', async () => {
    const methods: string[] = []
    const attentionDeferred = deferred<Response>()
    mockUseSession.mockReturnValue(session('salon'))
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      methods.push((init?.method ?? 'GET').toUpperCase())
      urls.push(url)
      if (url.startsWith('/api/my/scope')) {
        return { ok: true, status: 200, json: async () => ({ mode: 'scoped', branchIds: ['branch-1'] }) } as Response
      }
      if (url === '/api/role-permissions/effective') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            permissions: { manageServiceAppointments: true },
            allowedOrderTypes: [],
            canDispatchDelivery: false,
          }),
        } as Response
      }
      if (url === '/api/service-appointments/attention') {
        return attentionDeferred.promise
      }
      return { ok: true, status: 200, json: async () => ({ data: [] }) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={{ ...COMPANY, businessType: 'salon' }}>
        <DashboardPage />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(urls).toContain('/api/service-appointments/attention')
    })
    await act(async () => {
      attentionDeferred.resolve({
        ok: false,
        status: 403,
        json: async () => ({ code: 'FORBIDDEN' }),
      } as Response)
      await attentionDeferred.promise
    })
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Missed visits' })).toBeNull()
      expect(screen.queryByText('Synthetic Client')).toBeNull()
    })
    expect(methods.every((method) => method === 'GET')).toBe(true)
    expect(screen.queryByTestId('workspace-renderer')).toBeNull()
    expect(screen.queryByTestId('ai-insights')).toBeNull()
  })

  it.each([
    {
      label: 'permission revoked mid-session (403)',
      response: { ok: false, status: 403, json: async () => ({ code: 'FORBIDDEN' }) } as Response,
    },
    {
      label: 'booking transferred out of branch mid-session (empty rows)',
      response: { ok: true, status: 200, json: async () => ({ count: 0, rows: [] }) } as Response,
    },
  ])(
    'clears previously visible no-show attention immediately on live refresh when $label',
    async ({ response }) => {
      jest.useFakeTimers({
        doNotFake: [
          'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame',
          'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate',
          'clearImmediate', 'setTimeout', 'clearTimeout',
        ],
      })
      try {
        mockUseSession.mockReturnValue(session('salon'))
        let attentionCalls = 0
        const nextAttention = deferred<Response>()
        global.fetch = jest.fn(async (input: RequestInfo | URL) => {
          const url = typeof input === 'string' ? input : input.toString()
          urls.push(url)
          if (url.startsWith('/api/my/scope')) {
            return { ok: true, status: 200, json: async () => ({ mode: 'scoped', branchIds: ['branch-1'] }) } as Response
          }
          if (url === '/api/role-permissions/effective') {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                permissions: { manageServiceAppointments: true },
                allowedOrderTypes: [],
                canDispatchDelivery: false,
              }),
            } as Response
          }
          if (url === '/api/service-appointments/attention') {
            attentionCalls += 1
            if (attentionCalls === 1) {
              return { ok: true, status: 200, json: async () => ({ count: 0, rows: [HELD_ROW] }) } as Response
            }
            return nextAttention.promise
          }
          return { ok: true, status: 200, json: async () => ({ data: [] }) } as Response
        }) as unknown as typeof fetch

        renderWithIntl(
          <CompanyContextProvider value={{ ...COMPANY, businessType: 'salon' }}>
            <DashboardPage />
          </CompanyContextProvider>,
        )

        expect(await screen.findByText('Synthetic Client')).toBeVisible()
        expect(screen.getByRole('heading', { name: 'Missed visits' })).toBeInTheDocument()

        await act(async () => {
          jest.advanceTimersByTime(30_000)
        })
        await waitFor(() => {
          expect(attentionCalls).toBe(2)
        })
        await act(async () => {
          nextAttention.resolve(response)
          await nextAttention.promise
        })
        await waitFor(() => {
          expect(screen.queryByText('Synthetic Client')).toBeNull()
          expect(screen.queryByRole('heading', { name: 'Missed visits' })).toBeNull()
        })
      } finally {
        jest.useRealTimers()
      }
    },
  )

  it('shows only the transferred branch row and hides the section for an unrelated branch view', async () => {
    const methods: string[] = []
    mockUseSession.mockReturnValue(session('salon'))
    mockSalonAttentionFetch({
      branchIds: ['branch-west'],
      granted: true,
      methods,
      count: 0,
      rows: [{ ...HELD_ROW, id: 'visit-west', branchId: 'branch-west', customerName: 'West Client' }],
    })

    const { unmount } = renderWithIntl(
      <CompanyContextProvider value={{ ...COMPANY, businessType: 'salon' }}>
        <DashboardPage />
      </CompanyContextProvider>,
    )

    expect(await screen.findByText('West Client')).toBeVisible()
    expect(screen.queryByText('Synthetic Client')).toBeNull()
    expect(screen.queryByTestId('workspace-renderer')).toBeNull()
    expect(screen.queryByTestId('ai-insights')).toBeNull()
    unmount()

    urls = []
    __resetMyScopeCacheForTests()
    __resetSharedReadsForTests()
    mockSalonAttentionFetch({
      branchIds: ['branch-unrelated'],
      granted: true,
      methods: [],
      count: 0,
      rows: [],
    })

    renderWithIntl(
      <CompanyContextProvider value={{ ...COMPANY, businessType: 'salon' }}>
        <DashboardPage />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(urls).toContain('/api/service-appointments/attention')
    })
    expect(screen.queryByRole('heading', { name: 'Missed visits' })).toBeNull()
    expect(screen.queryByText('West Client')).toBeNull()
    expect(screen.queryByTestId('workspace-renderer')).toBeNull()
    expect(screen.queryByTestId('ai-insights')).toBeNull()
  })

  it.each([
    ['en', 'Visit overdue', 'Record missed visit'],
    ['ar', 'موعد متأخر', 'تسجيل عدم الحضور'],
  ] as const)(
    'removes a stale overdue arrival prompt after 409 APPOINTMENT_CHANGED on refresh in %s',
    async (locale, overdue, mark) => {
      const methods: string[] = []
      mockUseSession.mockReturnValue(session('salon'))
      mockSalonAttentionFetch({
        granted: true,
        methods,
        count: 0,
        rows: [HELD_ROW],
        statusPostStatus: 409,
        statusPostBody: { code: 'APPOINTMENT_CHANGED' },
        attentionAfterPost: { count: 0, rows: [] },
      })

      renderWithIntl(
        <CompanyContextProvider value={{ ...COMPANY, businessType: 'salon' }}>
          <DashboardPage />
        </CompanyContextProvider>,
        { locale },
      )

      fireEvent.click(await screen.findByRole('button', { name: mark }))
      await waitFor(() => {
        expect(screen.queryByText(overdue)).not.toBeInTheDocument()
      })
      expect(urls.filter((url) => url === '/api/service-appointments/attention')).toHaveLength(2)
      expect(urls.filter((url) => url.includes('/api/workspace'))).toEqual([])
      expect(urls.filter((url) => url.includes('/api/ai/insights'))).toEqual([])
    },
  )
})
