import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import type { UseMyScopeResult } from '@/hooks/useMyScope'
import type { Permission } from '@/lib/auth/roles'

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

const mockUseSession = jest.fn()
const mockUseEffectivePermissions = jest.fn()
const mockUseMyScope = jest.fn<UseMyScopeResult, []>()

jest.mock('next-auth/react', () => ({
  useSession: () => mockUseSession(),
}))

jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => mockUseEffectivePermissions(),
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => mockUseMyScope(),
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: jest.fn(),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import ActivityLogPage from '@/app/c/[slug]/activity-log/page'
import { toast } from '@/components/ui/toast'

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

const KWD_COMPANY: CompanyContext = {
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

const USERS_RESPONSE = [
  { id: 'user-1', fullName: 'Amina Saleh' },
  { id: 'user-2', email: 'omar@shop.test' },
]

const PAGE_1_RESPONSE = {
  logs: [
    {
      id: 'log-1',
      action: 'status_change',
      entityType: 'work_order',
      entityId: 'wo-1',
      entityName: 'WO-1001',
      description: 'Moved work order to completed',
      metadata: null,
      createdAt: '2026-12-04T10:00:00Z',
      user: {
        id: 'user-1',
        fullName: 'Amina Saleh',
        email: 'amina@shop.test',
      },
    },
    {
      id: 'log-2',
      action: 'create',
      entityType: 'customer',
      entityId: 'cust-1',
      entityName: 'Gulf Motors',
      description: null,
      metadata: null,
      createdAt: '2026-12-03T12:00:00Z',
      user: null,
    },
  ],
  pagination: {
    page: 1,
    limit: 50,
    total: 2,
    totalPages: 1,
  },
}

const PAGINATED_PAGE_1 = {
  logs: [PAGE_1_RESPONSE.logs[0]],
  pagination: {
    page: 1,
    limit: 50,
    total: 120,
    totalPages: 3,
  },
}

const PAGINATED_PAGE_2 = {
  logs: [
    {
      id: 'log-51',
      action: 'delete',
      entityType: 'item',
      entityId: 'item-9',
      entityName: 'Oil Filter',
      description: 'Removed discontinued SKU',
      metadata: null,
      createdAt: '2026-12-04T11:30:00Z',
      user: {
        id: 'user-2',
        fullName: 'omar@shop.test',
        email: 'omar@shop.test',
      },
    },
  ],
  pagination: {
    page: 2,
    limit: 50,
    total: 120,
    totalPages: 3,
  },
}

const EMPTY_RESPONSE = {
  logs: [],
  pagination: {
    page: 1,
    limit: 50,
    total: 0,
    totalPages: 0,
  },
}

function createFetchMock(
  logsHandler?: (url: string) => Promise<Response>,
) {
  return jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/users?all=true') {
      return {
        ok: true,
        status: 200,
        json: async () => USERS_RESPONSE,
      } as Response
    }
    if (url.startsWith('/api/activity-logs?')) {
      if (logsHandler) return logsHandler(url)
      return {
        ok: true,
        status: 200,
        json: async () => PAGE_1_RESPONSE,
      } as Response
    }
    if (url.startsWith('/api/export?')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ count: 2, totalCount: 2 }),
      } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

function setAccess(
  role: string,
  permissions: Record<'viewActivityLogs' | 'viewReports', boolean> & { manageUsers?: boolean },
  { stale = false, scope = { mode: 'company' } }: {
    stale?: boolean
    scope?: NonNullable<UseMyScopeResult['scope']>
  } = {},
) {
  const grants: Partial<Record<Permission, boolean>> = permissions
  mockUseSession.mockReturnValue({
    data: { user: { id: 'user-1', tenantId: KWD_COMPANY.tenantId, role } },
    status: 'authenticated',
  })
  mockUseEffectivePermissions.mockReturnValue({
    permissions: grants,
    loading: false,
    stale,
    failed: stale,
    hasPermission: (permission: Permission) => grants[permission] === true,
  })
  mockUseMyScope.mockReturnValue({ scope, loading: false })
}

function renderPage(locale: 'en' | 'ar' = 'en', role = 'owner') {
  return render(
    <CompanyContextProvider value={{ ...KWD_COMPANY, locale, role, isOwner: role === 'owner', userId: 'user-1' }}>
      <div dir={locale === 'ar' ? 'rtl' : 'ltr'}>
        <ActivityLogPage />
      </div>
    </CompanyContextProvider>,
    { locale },
  )
}

describe('ActivityLogPage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date('2026-12-04T12:00:00Z'),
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
    setAccess('owner', { viewActivityLogs: true, viewReports: true, manageUsers: true })
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  it.each([
    ['en', 'sales order', 'POS shift', 'POS shift closing', 'supplier quotation'],
    ['ar', 'أمر بيع', 'وردية نقطة البيع', 'إغلاق وردية نقطة البيع', 'عرض سعر مورد'],
  ] as const)('localizes activity entity types in %s', async (locale, ...labels) => {
    const entityTypes = ['sales_order', 'pos_shift', 'pos_shift_close', 'supplier-quotation', 'custom_entity']
    global.fetch = createFetchMock(async () => ({
      ok: true,
      json: async () => ({
        ...PAGE_1_RESPONSE,
        logs: entityTypes.map((entityType) => ({
          ...PAGE_1_RESPONSE.logs[0],
          id: entityType,
          entityType,
        })),
      }),
    }) as Response)

    renderPage(locale)

    for (const label of labels) {
      expect(await screen.findByText(label, { selector: 'span' })).toBeVisible()
    }
    expect(screen.getByText('custom entity')).toBeVisible()
  })

  it('shows initial loading state, fetches users and logs, and renders activity entries', async () => {
    renderPage()

    expect(screen.getByText('Loading activity logs...')).toBeInTheDocument()

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/users?all=true')
      expect(global.fetch).toHaveBeenCalledWith('/api/activity-logs?page=1&limit=50')
    })

    expect(await screen.findByRole('heading', { level: 1, name: 'Activity Log' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Reports' })).toHaveAttribute('href', '/c/test-shop/reports')

    // Formatted action, entityType, entityName, description, user, and frozen relative time
    expect(screen.getByText('status change')).toBeInTheDocument()
    expect(screen.getByText('work order')).toBeInTheDocument()
    expect(screen.getByText('WO-1001').parentElement).toHaveTextContent('- WO-1001')
    expect(screen.getByText('Moved work order to completed')).toBeInTheDocument()
    expect(screen.getByText('2 hours ago')).toBeInTheDocument()

    expect(screen.getByText('create')).toBeInTheDocument()
    expect(screen.getByText('customer')).toBeInTheDocument()
    expect(screen.getByText('Gulf Motors')).toBeInTheDocument()
    expect(screen.getByText('1 day ago')).toBeInTheDocument()

    // User dropdown populated (including fallback to email when fullName is missing)
    const userSelect = screen.getByDisplayValue('All Users')
    expect(within(userSelect).getByRole('option', { name: 'Amina Saleh' })).toHaveValue('user-1')
    expect(within(userSelect).getByRole('option', { name: 'omar@shop.test' })).toHaveValue('user-2')
  })

  it('applies entityType, action, userId, and date filters to fetch URL and clears filters', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()

    await screen.findByText('Moved work order to completed')

    await user.selectOptions(screen.getByDisplayValue('All Types'), 'work_order')
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/activity-logs?page=1&limit=50&entityType=work_order')
    })

    await user.selectOptions(screen.getByDisplayValue('All Actions'), 'update')
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/activity-logs?page=1&limit=50&entityType=work_order&action=update',
      )
    })

    await user.selectOptions(screen.getByDisplayValue('All Users'), 'user-1')
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/activity-logs?page=1&limit=50&entityType=work_order&action=update&userId=user-1',
      )
    })

    const dateInputs = screen.getAllByDisplayValue('')
    expect(dateInputs).toHaveLength(2)
    fireEvent.change(dateInputs[0], { target: { value: '2026-12-01' } })
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/activity-logs?page=1&limit=50&entityType=work_order&action=update&userId=user-1&startDate=2026-12-01',
      )
    })

    fireEvent.change(dateInputs[1], { target: { value: '2026-12-04' } })
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/activity-logs?page=1&limit=50&entityType=work_order&action=update&userId=user-1&startDate=2026-12-01&endDate=2026-12-04',
      )
    })

    // Clear filters button only renders when at least one filter is active
    const clearBtn = screen.getByRole('button', { name: 'Clear filters' })
    await user.click(clearBtn)

    await waitFor(() => {
      expect(global.fetch).toHaveBeenLastCalledWith('/api/activity-logs?page=1&limit=50')
    })
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument()
  })

  it('handles pagination controls, disabled bounds, and resets to page 1 on filter change', async () => {
    const user = userEvent.setup({ delay: null })
    global.fetch = createFetchMock(async (url) => {
      if (url.includes('page=2')) {
        return { ok: true, status: 200, json: async () => PAGINATED_PAGE_2 } as Response
      }
      return { ok: true, status: 200, json: async () => PAGINATED_PAGE_1 } as Response
    })

    renderPage()

    expect(await screen.findByText('Showing 1 to 50 of 120 entries')).toBeInTheDocument()
    const pageIndicator = screen.getByText('Page 1 of 3')
    const [prevBtn, nextBtn] = within(pageIndicator.parentElement as HTMLElement).getAllByRole('button')

    expect(prevBtn).toBeDisabled()
    expect(nextBtn).toBeEnabled()

    await user.click(nextBtn)

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/activity-logs?page=2&limit=50')
    })

    expect(await screen.findByText('Showing 51 to 100 of 120 entries')).toBeInTheDocument()
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument()
    expect(screen.getByText('Removed discontinued SKU')).toBeInTheDocument()

    // Changing a filter from page 2 resets page back to 1
    await user.selectOptions(screen.getByDisplayValue('All Actions'), 'create')
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/activity-logs?page=1&limit=50&action=create')
    })
  })

  it('renders empty state without pagination when logs array is empty', async () => {
    global.fetch = createFetchMock(async () => ({
      ok: true,
      status: 200,
      json: async () => EMPTY_RESPONSE,
    } as Response))

    renderPage()

    expect(await screen.findByText('No activity logs found')).toBeInTheDocument()
    expect(screen.queryByText(/Page \d+ of \d+/)).not.toBeInTheDocument()
  })

  it('shows specific error toasts for 403, non-OK responses, and network failures', async () => {
    global.fetch = createFetchMock(async () => ({
      ok: false,
      status: 403,
      json: async () => ({ error: 'Forbidden' }),
    } as Response))

    const { unmount } = renderPage()
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Access denied. Only managers and owners can view activity logs.')
    })
    unmount()

    jest.clearAllMocks()
    global.fetch = createFetchMock(async () => ({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Server error' }),
    } as Response))

    const secondRender = renderPage()
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to load activity logs')
    })
    secondRender.unmount()

    jest.clearAllMocks()
    global.fetch = createFetchMock(async () => {
      throw new Error('Network error')
    })

    renderPage()
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to load activity logs')
    })
  })

  it('refreshes logs on Refresh click and opens ExportDialog with current filters', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()

    await screen.findByText('Moved work order to completed')

    await user.selectOptions(screen.getByDisplayValue('All Types'), 'sale')
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/activity-logs?page=1&limit=50&entityType=sale')
    })

    const callsBeforeRefresh = (global.fetch as jest.Mock).mock.calls.filter(
      ([u]) => typeof u === 'string' && u.startsWith('/api/activity-logs?'),
    ).length

    await user.click(screen.getByRole('button', { name: 'Refresh' }))

    await waitFor(() => {
      const callsAfterRefresh = (global.fetch as jest.Mock).mock.calls.filter(
        ([u]) => typeof u === 'string' && u.startsWith('/api/activity-logs?'),
      ).length
      expect(callsAfterRefresh).toBe(callsBeforeRefresh + 1)
    })

    await user.click(screen.getByRole('button', { name: 'Export' }))

    await waitFor(() => {
      // The URL of the count request is the contract of the screen: the
      // entity, the count and the filters of the page. The request carries
      // the error-contract header beside the URL since station 2.6g, so the
      // second argument is accepted whatever it holds.
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/export?entity=activity-logs&countOnly=true&entityType=sale'),
        expect.anything(),
      )
    })

    // The header of the error contract travels with the request.
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/export?entity=activity-logs&countOnly=true&entityType=sale'),
      expect.objectContaining({
        headers: expect.objectContaining({ 'X-PosPay-Error-Contract': '1' }),
      }),
    )
  })

  it('renders Access Denied for a cashier without either grant', async () => {
    setAccess('cashier', { viewActivityLogs: false, viewReports: false })

    renderPage('en', 'cashier')

    expect(await screen.findByRole('heading', { name: 'Access Denied' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: 'Activity Log' })).not.toBeInTheDocument()
  })

  describe('S094 direct page access', () => {
    beforeEach(() => {
      jest.spyOn(console, 'error').mockImplementation(() => {})
      jest.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
      jest.restoreAllMocks()
    })

    function pageState() {
      return {
        activityLog: !!screen.queryByRole('heading', { level: 1, name: 'Activity Log' }),
        entry: !!screen.queryByText('Moved work order to completed'),
        exportButton: !!screen.queryByRole('button', { name: 'Export' }),
        requests: jest.mocked(global.fetch).mock.calls.map(([url]) => String(url)).sort(),
        consoleErrors: jest.mocked(console.error).mock.calls.length,
        consoleWarnings: jest.mocked(console.warn).mock.calls.length,
      }
    }

    it.each([
      { role: 'report_user', viewReports: true, description: 'lets a company report viewer with an effective activity grant read and see Export' },
      { role: 'system_manager', viewReports: false, description: 'lets a company activity-only reader read without a users query or Export' },
    ])('$description', async ({ role, viewReports }) => {
      setAccess(role, { viewActivityLogs: true, viewReports, manageUsers: false })

      await act(async () => { renderPage('en', role) })

      expect(pageState()).toEqual({
        activityLog: true,
        entry: true,
        exportButton: viewReports,
        requests: ['/api/activity-logs?page=1&limit=50'],
        consoleErrors: 0,
        consoleWarnings: 0,
      })
    })

    it.each([
      {
        description: 'denies a company report viewer with viewReports alone',
        role: 'report_user', grants: { viewActivityLogs: false, viewReports: true },
        denialTitle: 'Access Denied',
      },
      {
        description: 'denies a manager whose effective grants were revoked',
        role: 'manager', grants: { viewActivityLogs: false, viewReports: false },
        denialTitle: 'Access Denied',
      },
      {
        description: 'fails closed on a stale effective grant',
        role: 'manager', grants: { viewActivityLogs: true, viewReports: true },
        options: { stale: true },
      },
      {
        description: 'denies a branch-scoped manager even with both grants',
        role: 'manager', grants: { viewActivityLogs: true, viewReports: true },
        options: { scope: { mode: 'scoped' as const, branchIds: ['branch-1'] } },
        denialTitle: 'This screen is available at company level only',
      },
    ])('$description without starting page requests', async ({ role, grants, options, denialTitle }) => {
      setAccess(role, grants, options)

      await act(async () => { renderPage('en', role) })

      expect({
        ...pageState(),
        denial: denialTitle ? !!screen.queryByRole('heading', { name: denialTitle }) : undefined,
        errorToasts: jest.mocked(toast.error).mock.calls.length,
      }).toEqual({
        activityLog: false,
        entry: false,
        exportButton: false,
        requests: [],
        consoleErrors: 0,
        consoleWarnings: 0,
        denial: denialTitle ? true : undefined,
        errorToasts: 0,
      })
    })
  })
})
