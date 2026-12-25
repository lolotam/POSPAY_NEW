import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

const mockReplace = jest.fn()
const mockPush = jest.fn()
const mockBack = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: mockBack }),
  useParams: () => ({ slug: 'test-shop' }),
}))

const mockUseSession = jest.fn(() => ({
  data: { user: { role: 'owner', businessType: 'retail' } } as {
    user: { role?: string; businessType?: string }
  } | null,
  status: 'authenticated',
}))

jest.mock('next-auth/react', () => ({
  useSession: () => mockUseSession(),
}))

const mockUseRealtimeData = jest.fn()

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false, error: null }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (...args: unknown[]) => mockUseRealtimeData(...args),
}))

let shouldWorkspaceThrow = false
jest.mock('@/components/workspace/WorkspaceRenderer', () => ({
  WorkspaceRenderer: ({ workspaceKey }: { workspaceKey: string }) => {
    if (shouldWorkspaceThrow) {
      throw new Error('Workspace failed to load')
    }
    return (
      <section aria-label="Workspace Renderer Stub">
        workspaceKey={workspaceKey}
      </section>
    )
  },
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import DashboardPage from '@/app/c/[slug]/dashboard/page'

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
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

const BASE_COMPANY: CompanyContext = {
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

const EXPIRING_ITEMS_RESPONSE = {
  data: [
    {
      id: 'item-1',
      name: 'Fresh Milk 1L',
      expiryDate: '2026-12-03T12:00:00',
      sku: 'SKU-OVERDUE',
      currentStock: '12',
    },
    {
      id: 'item-2',
      name: 'Greek Yogurt',
      expiryDate: '2026-12-05T12:00:00',
      sku: null,
      currentStock: '5',
    },
    {
      id: 'item-3',
      name: 'Orange Juice',
      expiryDate: '2026-12-06T12:00:00',
      sku: 'SKU-ONE',
      currentStock: '8',
    },
    {
      id: 'item-4',
      name: 'Cheddar Cheese',
      expiryDate: '2026-12-10T12:00:00',
      sku: 'SKU-FIVE',
      currentStock: '15',
    },
  ],
}

function createFetchMock(
  itemsHandler?: (url: string) => Promise<Response>,
) {
  return jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/ai/insights') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          enabled: true,
          insights: [
            {
              title: 'Daily Margin Check',
              description: 'Gross margin is steady across categories.',
              type: 'info',
            },
          ],
        }),
      } as Response
    }
    if (url.startsWith('/api/items?')) {
      if (itemsHandler) return itemsHandler(url)
      return {
        ok: true,
        status: 200,
        json: async () => EXPIRING_ITEMS_RESPONSE,
      } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

function renderDashboard(company: CompanyContext = BASE_COMPANY, locale: 'ar' | 'en' = 'en') {
  return render(
    <CompanyContextProvider value={company}>
      <DashboardPage />
    </CompanyContextProvider>,
    { locale },
  )
}

// The page sends local today + 7 days as a UTC calendar date. With the clock frozen at 2026-12-05 local noon that
// is 2026-12-12 in UTC and nearby zones and 2026-12-11 east of UTC+12, so derive it the same way.
function expiringItemsUrl() {
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() + 7)
  return `/api/items?expiringBefore=${cutoff.toISOString().split('T')[0]}&pageSize=10`
}

describe('DashboardPage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date('2026-12-05T12:00:00'),
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    })
    if (typeof performance.getEntriesByType !== 'function') {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: () => [],
      })
    }
    jest.clearAllMocks()
    shouldWorkspaceThrow = false
    mockUseSession.mockReturnValue({
      data: { user: { role: 'owner', businessType: 'retail' } },
      status: 'authenticated',
    })
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  it('renders WorkspaceRenderer with workspaceKey="dashboard" and AIInsightsWidget without Expiring Soon for non-supermarket', async () => {
    renderDashboard({ ...BASE_COMPANY, businessType: 'retail' })

    const workspaceStub = screen.getByRole('region', { name: 'Workspace Renderer Stub' })
    expect(workspaceStub).toHaveTextContent('workspaceKey=dashboard')

    expect(await screen.findByText('Daily Margin Check')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'AI Insights' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 3, name: 'Expiring Soon' })).not.toBeInTheDocument()

    expect(global.fetch).toHaveBeenCalledWith('/api/ai/insights')
    const itemCalls = (global.fetch as jest.Mock).mock.calls.filter(
      ([url]) => typeof url === 'string' && url.startsWith('/api/items'),
    )
    expect(itemCalls).toHaveLength(0)
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('redirects chef in a restaurant to kitchen display and does not redirect other roles or business types', async () => {
    mockUseSession.mockReturnValue({
      data: { user: { role: 'chef', businessType: 'restaurant' } },
      status: 'authenticated',
    })

    const first = renderDashboard({ ...BASE_COMPANY, businessType: 'restaurant', role: 'chef' })

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledTimes(1)
      expect(mockReplace).toHaveBeenCalledWith('/c/test-shop/restaurant/kitchen')
    })
    first.unmount()

    jest.clearAllMocks()
    mockUseSession.mockReturnValue({
      data: { user: { role: 'manager', businessType: 'restaurant' } },
      status: 'authenticated',
    })

    const second = renderDashboard({ ...BASE_COMPANY, businessType: 'restaurant', role: 'manager' })
    await screen.findByText('Daily Margin Check')
    expect(mockReplace).not.toHaveBeenCalled()
    second.unmount()

    jest.clearAllMocks()
    mockUseSession.mockReturnValue({
      data: { user: { role: 'chef', businessType: 'supermarket' } },
      status: 'authenticated',
    })

    renderDashboard({ ...BASE_COMPANY, businessType: 'supermarket', role: 'chef' })
    await screen.findByText('Fresh Milk 1L')
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('fetches expiring items for supermarket and renders alerts, SKUs, formatted dates, count badge, and View all link', async () => {
    mockUseSession.mockReturnValue({
      data: { user: { role: 'manager', businessType: 'supermarket' } },
      status: 'authenticated',
    })

    renderDashboard({ ...BASE_COMPANY, businessType: '' })

    expect(screen.getByRole('heading', { level: 3, name: 'Expiring Soon' })).toBeInTheDocument()
    expect(screen.getByText('Loading...')).toBeInTheDocument()

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(expiringItemsUrl())
    })

    expect(await screen.findByText('Fresh Milk 1L')).toBeInTheDocument()
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument()
    // Let the AI insights widget settle so its fetch does not resolve after the test ends
    expect(await screen.findByText('Daily Margin Check')).toBeInTheDocument()

    // Count badge & View all link
    expect(screen.getByText('4')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View all' })).toHaveAttribute(
      'href',
      '/c/test-shop/items?filter=expiring',
    )

    // SKUs (when present), formatted dates (DD/MM/YYYY), and urgency labels
    expect(screen.getByText('SKU-OVERDUE')).toBeInTheDocument()
    expect(screen.getByText('03/12/2026')).toBeInTheDocument()
    expect(screen.getByText('2d overdue')).toBeInTheDocument()

    expect(screen.getByText('Greek Yogurt')).toBeInTheDocument()
    expect(screen.getByText('05/12/2026')).toBeInTheDocument()
    expect(screen.getByText('Expires today')).toBeInTheDocument()

    expect(screen.getByText('Orange Juice')).toBeInTheDocument()
    expect(screen.getByText('SKU-ONE')).toBeInTheDocument()
    expect(screen.getByText('06/12/2026')).toBeInTheDocument()
    expect(screen.getByText('1 day left')).toBeInTheDocument()

    expect(screen.getByText('Cheddar Cheese')).toBeInTheDocument()
    expect(screen.getByText('SKU-FIVE')).toBeInTheDocument()
    expect(screen.getByText('10/12/2026')).toBeInTheDocument()
    expect(screen.getByText('5 days left')).toBeInTheDocument()
  })

  it('renders the expiring-items widget in Arabic with Latin counts', async () => {
    renderDashboard({ ...BASE_COMPANY, businessType: 'supermarket' }, 'ar')

    expect(screen.getByRole('heading', { name: 'أصناف قاربت على انتهاء الصلاحية' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'عرض الكل' })).toBeInTheDocument()
    expect(screen.getByText('يتبقّى 5 أيام')).toBeInTheDocument()
  })

  it('renders empty state in Expiring Soon when no items are expiring', async () => {
    global.fetch = createFetchMock(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: [] }),
    } as Response))

    renderDashboard({ ...BASE_COMPANY, businessType: 'supermarket' })

    expect(await screen.findByText('No items expiring soon')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View all' })).toHaveAttribute(
      'href',
      '/c/test-shop/items?filter=expiring',
    )
    expect(screen.queryByText('0')).not.toBeInTheDocument()
  })

  it('handles expiring-items non-OK responses and network errors without crashing', async () => {
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    global.fetch = createFetchMock(async () => ({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Server error' }),
    } as Response))

    const first = renderDashboard({ ...BASE_COMPANY, businessType: 'supermarket' })
    expect(await screen.findByText('No items expiring soon')).toBeInTheDocument()
    first.unmount()

    global.fetch = createFetchMock(async () => {
      throw new Error('Network failure')
    })

    renderDashboard({ ...BASE_COMPANY, businessType: 'supermarket' })
    expect(await screen.findByText('No items expiring soon')).toBeInTheDocument()
    expect(consoleSpy).toHaveBeenCalledWith(
      'Error fetching expiring items:',
      expect.any(Error),
    )

    consoleSpy.mockRestore()
  })

  it('subscribes to realtime item updates and refreshes expiring items when triggered', async () => {
    let callCount = 0
    global.fetch = createFetchMock(async () => {
      callCount += 1
      if (callCount === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: 'item-1',
                name: 'Fresh Milk 1L',
                expiryDate: '2026-12-06T12:00:00',
                sku: 'SKU-1',
                currentStock: '4',
              },
            ],
          }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              id: 'item-2',
              name: 'Restocked Butter',
              expiryDate: '2026-12-07T12:00:00',
              sku: 'SKU-2',
              currentStock: '9',
            },
          ],
        }),
      } as Response
    })

    renderDashboard({ ...BASE_COMPANY, businessType: 'supermarket' })

    expect(await screen.findByText('Fresh Milk 1L')).toBeInTheDocument()

    expect(mockUseRealtimeData).toHaveBeenCalledWith(
      expect.any(Function),
      { entityType: 'item', refreshOnMount: false },
    )

    const itemCall = mockUseRealtimeData.mock.calls.find(
      ([, options]) => (options as { entityType?: string } | undefined)?.entityType === 'item',
    )
    expect(itemCall).toBeDefined()
    const [realtimeCallback] = itemCall as [() => Promise<void>]
    await act(async () => {
      await realtimeCallback()
    })

    expect(await screen.findByText('Restocked Butter')).toBeInTheDocument()
    expect(screen.queryByText('Fresh Milk 1L')).not.toBeInTheDocument()
    const itemCalls = (global.fetch as jest.Mock).mock.calls.filter(
      ([url]) => url === expiringItemsUrl(),
    )
    expect(itemCalls).toHaveLength(2)
  })

  it('isolates WorkspaceRenderer errors inside ErrorBoundary while keeping AIInsightsWidget mounted', async () => {
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    shouldWorkspaceThrow = true

    renderDashboard({ ...BASE_COMPANY, businessType: 'retail' })

    expect(screen.getByRole('heading', { level: 3, name: 'Something went wrong' })).toBeInTheDocument()
    expect(screen.getByText('Workspace failed to load')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try Again' })).toBeInTheDocument()
    expect(await screen.findByText('Daily Margin Check')).toBeInTheDocument()

    consoleSpy.mockRestore()
  })

  it('shows attendance access denied when leavePeriod is true but no dashboard attendance links are available', async () => {
    const originalFetch = global.fetch
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/my/attendance/navigation')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            personal: false,
            display: false,
            correction: false,
            settings: false,
            personalRoster: false,
            leaveAllowances: false,
            myLeave: false,
            leaveRequests: false,
            leavePeriod: true,
            management: false,
            past: false,
          }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: [] }),
      } as Response
    }) as unknown as typeof fetch

    try {
      renderDashboard({ ...BASE_COMPANY, userId: 'user-period-only', businessType: 'retail' })
      fireEvent.click(screen.getByRole('button', { name: /attendance/i }))
      expect(await screen.findByText('Attendance access denied. Contact your manager.')).toBeInTheDocument()
      const attendanceLinks = screen
        .queryAllByRole('link')
        .filter((link) => (link.getAttribute('href') ?? '').startsWith('/c/test-shop/attendance'))
      expect(attendanceLinks).toHaveLength(0)
    } finally {
      global.fetch = originalFetch
    }
  })
})
