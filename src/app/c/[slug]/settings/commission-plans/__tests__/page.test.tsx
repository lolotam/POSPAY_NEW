import { screen, waitFor } from '@testing-library/react'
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
              },
            ],
            pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
          }),
        } as Response
      }
      if (url.includes('/versions?all=true')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{ userId: 'staff-1' }, { userId: 'staff-2' }],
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
})
