import { act, Suspense } from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CommissionPlanDetailPage from '@/app/c/[slug]/settings/commission-plans/[id]/page'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

const mockUseSession = jest.fn()
jest.mock('next-auth/react', () => ({
  useSession: () => mockUseSession(),
}))

jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => {
    const allowed = mockUseSession().data.user.role === 'owner'
    return {
      permissions: { manageCommissions: allowed },
      loading: false,
      stale: false,
      hasPermission: (permission: string) => permission === 'manageCommissions' && allowed,
    }
  },
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false, error: null }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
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

function makeCompany(role: string): CompanyContext {
  return {
    tenantId: 'tenant-1',
    tenantSlug: 'glow-salon',
    tenantName: 'Glow Salon',
    businessType: 'salon',
    role,
    isOwner: role === 'owner',
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }
}

describe('CommissionPlanDetailPage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    mockUseSession.mockReturnValue({
      status: 'authenticated',
      data: { user: { id: 'user-1', role: 'owner' } },
    })
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('shows the access-denied component when the user lacks manageCommissions', async () => {
    mockUseSession.mockReturnValue({
      status: 'authenticated',
      data: { user: { id: 'user-2', role: 'cashier' } },
    })
    const fetchSpy = jest.fn()
    global.fetch = fetchSpy as unknown as typeof fetch

    const params = Promise.resolve({ slug: 'glow-salon', id: 'plan-1' })
    await act(async () => {
      renderWithIntl(
        <Suspense fallback={null}>
          <CompanyContextProvider value={makeCompany('cashier')}>
            <CommissionPlanDetailPage params={params} />
          </CompanyContextProvider>
        </Suspense>,
      )
    })

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('No access to the commission rules')
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('requires confirm dialog for apply-all, posts {effectiveFrom, wholePeriod}, and shows created/skipped counts', async () => {
    const user = userEvent.setup()
    const applyRequests: Array<{ url: string; method?: string; body: unknown }> = []

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/commission-plans/plan-1' && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'plan-1',
            name: 'Stylist Standard',
            description: null,
            plan: {
              base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
              tiers: { enabled: false },
              package_sale: { enabled: false },
            },
            isActive: true,
            versionCount: 2,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          }),
        } as Response
      }
      if (url.startsWith('/api/commission-plans/plan-1/versions?')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [],
            pagination: { page: 1, pageSize: 25, total: 0, totalPages: 0 },
          }),
        } as Response
      }
      if (url === '/api/commission-plans/staff-options') {
        return {
          ok: true,
          status: 200,
          json: async () => [
            { id: 'staff-1', fullName: 'Amina Ali', isActive: true },
            { id: 'staff-2', fullName: 'Noor Hassan', isActive: true },
            { id: 'staff-3', fullName: 'Sara Omar', isActive: true },
          ],
        } as Response
      }
      if (url === '/api/commission-plans/plan-1/versions/apply-all' && init?.method === 'POST') {
        applyRequests.push({
          url,
          method: init.method,
          body: JSON.parse(String(init.body)),
        })
        return {
          ok: true,
          status: 200,
          json: async () => ({
            created: [
              { userId: 'staff-1', versionId: 'v-10', version: 2 },
              { userId: 'staff-2', versionId: 'v-11', version: 2 },
            ],
            skipped: [{ userId: 'staff-3', reason: 'VERSION_EXISTS' }],
          }),
        } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    }) as unknown as typeof fetch

    const params = Promise.resolve({ slug: 'glow-salon', id: 'plan-1' })
    await act(async () => {
      renderWithIntl(
        <Suspense fallback={null}>
          <CompanyContextProvider value={makeCompany('owner')}>
            <CommissionPlanDetailPage params={params} />
          </CompanyContextProvider>
        </Suspense>,
      )
    })

    await waitFor(() => {
      expect(screen.getByText('Stylist Standard')).toBeInTheDocument()
    })

    // Clicking the page button opens the confirmation dialog and does not POST yet.
    const triggerButton = screen.getByRole('button', {
      name: 'Apply the new version to all the staff of the plan',
    })
    await user.click(triggerButton)
    expect(applyRequests).toHaveLength(0)

    const alertDialog = await screen.findByRole('alertdialog')
    expect(within(alertDialog).getByText('Apply the new version to all the staff')).toBeInTheDocument()

    const dateInput = within(alertDialog).getByLabelText(/Effective from/i) as HTMLInputElement
    await user.clear(dateInput)
    await user.type(dateInput, '2026-12-20')

    const wholePeriodCheckbox = within(alertDialog).getByRole('checkbox')
    await user.click(wholePeriodCheckbox)

    const confirmButton = within(alertDialog).getByRole('button', {
      name: 'Apply the new version to all the staff of the plan',
    })
    await user.click(confirmButton)

    await waitFor(() => {
      expect(applyRequests).toHaveLength(1)
    })

    expect(applyRequests[0].body).toEqual({
      effectiveFrom: '2026-12-20',
      wholePeriod: true,
    })

    await waitFor(() => {
      expect(screen.getByText('2 versions were created')).toBeInTheDocument()
    })
    expect(screen.getByText('1 staff members were skipped')).toBeInTheDocument()
    expect(screen.getByText('Amina Ali')).toBeInTheDocument()
    expect(screen.getByText('Noor Hassan')).toBeInTheDocument()
    expect(
      screen.getByText('Sara Omar — A version of the plan already exists from that date'),
    ).toBeInTheDocument()
  })
})
