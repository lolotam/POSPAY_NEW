import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CommissionPlansPage from '@/app/c/[slug]/settings/commission-plans/page'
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

describe('CommissionPlansPage', () => {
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

  it('shows the access-denied component when the user lacks manageCommissions', () => {
    mockUseSession.mockReturnValue({
      status: 'authenticated',
      data: { user: { id: 'user-2', role: 'cashier' } },
    })
    const fetchSpy = jest.fn()
    global.fetch = fetchSpy as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={makeCompany('cashier')}>
        <CommissionPlansPage />
      </CompanyContextProvider>,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('No access to the commission rules')
    expect(screen.getByRole('link', { name: 'Back to the settings' })).toHaveAttribute(
      'href',
      '/c/glow-salon/settings',
    )
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('renders loaded plans with percentage summary rather than bps for authorized roles', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/commission-plans?')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: 'plan-1',
                name: 'Stylist Standard',
                description: 'Base stylist plan',
                plan: {
                  base: { enabled: true, calc: { kind: 'PCT', bps: 1250 } },
                  tiers: { enabled: false },
                  package_sale: { enabled: false },
                },
                isActive: true,
                createdBy: 'user-1',
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
                staffCount: 2,
              },
            ],
            pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
          }),
        } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={makeCompany('owner')}>
        <CommissionPlansPage />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('Stylist Standard')).toBeInTheDocument()
    })
    expect(screen.getByText('12.5% of every service')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('1250')
    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it('keeps the stored rule body byte-identical when editing only name and description', async () => {
    const user = userEvent.setup()
    // Include a non-normalized threshold value ('0' instead of '0.000') and a kept base component:
    // rebuilding via buildPlanBody would alter '0' to '0.000'.
    const storedBody = {
      base: { enabled: true, calc: { kind: 'PCT', bps: 250 } },
      tiers: {
        enabled: true,
        mode: 'WHOLE',
        accumulator: 'AMOUNT',
        steps: [{ from: { kind: 'AMOUNT', value: '0' }, calc: { kind: 'PCT', bps: 1000 } }],
      },
      package_sale: { enabled: false },
    }
    const storedBodyJson = JSON.stringify(storedBody)
    const putPayloads: Array<Record<string, unknown>> = []

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith('/api/commission-plans?') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: 'plan-1',
                name: 'Original Plan',
                description: 'Original desc',
                plan: storedBody,
                isActive: true,
                createdBy: 'user-1',
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
                staffCount: 0,
              },
            ],
            pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
          }),
        } as Response
      }
      if (url === '/api/commission-plans/plan-1' && init?.method === 'PUT') {
        putPayloads.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        return { ok: true, status: 200, json: async () => ({ id: 'plan-1' }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={makeCompany('owner')}>
        <CommissionPlansPage />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('Original Plan')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'Edit' }))
    const dialog = await screen.findByRole('dialog')

    const nameInput = within(dialog).getByRole('textbox', { name: /Name/i })
    await user.clear(nameInput)
    await user.type(nameInput, 'Renamed Plan')

    const descInput = within(dialog).getByRole('textbox', { name: /Description/i })
    await user.clear(descInput)
    await user.type(descInput, 'Renamed desc')

    await user.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(putPayloads).toHaveLength(1)
    })
    expect(putPayloads[0].name).toBe('Renamed Plan')
    expect(putPayloads[0].description).toBe('Renamed desc')
    expect(JSON.stringify(putPayloads[0].plan)).toBe(storedBodyJson)
  })

  it('ignores a late plans search response for an older query', async () => {
    const user = userEvent.setup()
    const deferredBySearch = new Map<string, (res: Response) => void>()

    const makePlanRow = (id: string, name: string) => ({
      id,
      name,
      description: null,
      plan: {
        base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
        tiers: { enabled: false },
        package_sale: { enabled: false },
      },
      isActive: true,
      createdBy: 'user-1',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      staffCount: 0,
    })

    global.fetch = jest.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/commission-plans?')) {
        const parsed = new URL(url, 'http://localhost')
        const search = parsed.searchParams.get('search') ?? ''
        if (!search) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              data: [makePlanRow('plan-init', 'Initial Plan')],
              pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
            }),
          } as Response)
        }
        return new Promise<Response>((resolve) => {
          deferredBySearch.set(search, resolve)
        })
      }
      return Promise.resolve({ ok: false, status: 404, json: async () => ({}) } as Response)
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={makeCompany('owner')}>
        <CommissionPlansPage />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('Initial Plan')).toBeInTheDocument()
    })

    const searchInput = screen.getByRole('searchbox', { name: 'Search' })

    // Type first query 'Alpha' and let the 350ms debounce fire
    await user.type(searchInput, 'Alpha')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400))
    })
    await waitFor(() => {
      expect(deferredBySearch.has('Alpha')).toBe(true)
    })

    // Type second query 'Beta' before 'Alpha' resolves
    await user.clear(searchInput)
    await user.type(searchInput, 'Beta')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400))
    })
    await waitFor(() => {
      expect(deferredBySearch.has('Beta')).toBe(true)
    })

    // Resolve 'Beta' first
    deferredBySearch.get('Beta')!({
      ok: true,
      status: 200,
      json: async () => ({
        data: [makePlanRow('plan-beta', 'Beta Plan')],
        pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
      }),
    } as Response)

    await waitFor(() => {
      expect(screen.getByText('Beta Plan')).toBeInTheDocument()
    })

    // Now resolve the stale 'Alpha' search late
    deferredBySearch.get('Alpha')!({
      ok: true,
      status: 200,
      json: async () => ({
        data: [makePlanRow('plan-alpha', 'Alpha Stale Plan')],
        pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
      }),
    } as Response)

    await new Promise((r) => setTimeout(r, 20))
    expect(screen.getByText('Beta Plan')).toBeInTheDocument()
    expect(screen.queryByText('Alpha Stale Plan')).not.toBeInTheDocument()
  })
})
