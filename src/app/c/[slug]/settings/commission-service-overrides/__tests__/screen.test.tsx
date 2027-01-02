import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CommissionServiceOverridesScreen } from '@/app/c/[slug]/settings/commission-service-overrides/CommissionServiceOverridesScreen'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'

// The screen opens the override dialog with four ui-sdk selects, and every list
// renders its options through a portal. The walk through them is slower than
// the five seconds Jest allows by default, so the suite is given the time the
// walk needs. The assertions stay the same.
jest.setTimeout(60000)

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

import { toast } from '@/components/ui/toast'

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

describe('CommissionServiceOverridesScreen', () => {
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
        <CommissionServiceOverridesScreen />
      </CompanyContextProvider>,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('No access to the commission rules')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('disables delete for an in-effect override and enables delete for a future override', async () => {
    const user = userEvent.setup()
    const deleteCalls: string[] = []

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith('/api/commission-service-overrides?')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: 'ovr-past',
                userId: 'staff-1',
                userName: 'Amina Ali',
                serviceId: 'svc-1',
                serviceName: 'Haircut',
                ruleKind: 'PCT',
                rulePctBps: 1500,
                ruleFixedAmount: null,
                effectiveFrom: '2020-01-01',
                createdAt: '2020-01-01T00:00:00.000Z',
              },
              {
                id: 'ovr-future',
                userId: 'staff-2',
                userName: 'Noor Hassan',
                serviceId: 'svc-2',
                serviceName: 'Coloring',
                ruleKind: 'FIXED',
                rulePctBps: null,
                ruleFixedAmount: '5.000',
                effectiveFrom: '2099-12-31',
                createdAt: '2026-12-01T00:00:00.000Z',
              },
            ],
            pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
          }),
        } as Response
      }
      if (url.startsWith('/api/commission-service-overrides/') && init?.method === 'DELETE') {
        deleteCalls.push(url)
        return { ok: true, status: 200, json: async () => ({}) } as Response
      }
      if (url === '/api/commission-plans/staff-options') {
        return { ok: true, status: 200, json: async () => [] } as Response
      }
      if (url.startsWith('/api/items?')) {
        return { ok: true, status: 200, json: async () => [] } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={makeCompany('owner')}>
        <CommissionServiceOverridesScreen />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('Amina Ali')).toBeInTheDocument()
    })

    const pastRow = screen.getByText('Amina Ali').closest('tr')!
    const futureRow = screen.getByText('Noor Hassan').closest('tr')!

    const pastDeleteBtn = within(pastRow).getByRole('button', { name: 'Delete' })
    const futureDeleteBtn = within(futureRow).getByRole('button', { name: 'Delete' })

    expect(pastDeleteBtn).toBeDisabled()
    expect(pastDeleteBtn).toHaveAttribute('aria-disabled', 'true')
    expect(futureDeleteBtn).not.toBeDisabled()

    await user.click(futureDeleteBtn)

    await waitFor(() => {
      expect(deleteCalls).toEqual(['/api/commission-service-overrides/ovr-future'])
    })
  })

  it('shows the dedicated message when the fixed amount is not a valid amount', async () => {
    const user = userEvent.setup()

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/commission-service-overrides?')) {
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
          ],
        } as Response
      }
      if (url.startsWith('/api/items?')) {
        return {
          ok: true,
          status: 200,
          json: async () => [{ id: 'svc-1', name: 'Haircut', kind: 'service' }],
        } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={makeCompany('owner')}>
        <CommissionServiceOverridesScreen />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('No override yet')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'New override' }))
    const dialog = await screen.findByRole('dialog')

    const staffSelect = within(dialog).getByRole('combobox', { name: /Staff member/i })
    await user.click(staffSelect)
    await user.click(await screen.findByRole('option', { name: 'Amina Ali' }))

    const serviceSelect = within(dialog).getByRole('combobox', { name: /Service/i })
    await user.click(serviceSelect)
    await user.click(await screen.findByRole('option', { name: 'Haircut' }))

    // The fixed rule is chosen instead of the percentage.
    const ruleKindSelect = within(dialog).getByRole('combobox', { name: /Rule/i })
    await user.click(ruleKindSelect)
    await user.click(await screen.findByRole('option', { name: 'A fixed amount' }))

    const amountInput = within(dialog).getByRole('textbox', { name: 'Amount' })
    await user.type(amountInput, '5.1234')

    await user.click(within(dialog).getByRole('button', { name: 'Create' }))

    const expectedMessage = 'Enter a valid amount with at most 3 decimals'
    await waitFor(() => {
      expect(within(dialog).getByRole('alert')).toHaveTextContent(expectedMessage)
    })
  })

  it('shows the translated message on 409 COMMISSION_OVERRIDE_EXISTS', async () => {
    const user = userEvent.setup()

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith('/api/commission-service-overrides') && init?.method === 'POST') {
        return {
          ok: false,
          status: 409,
          json: async () => ({
            code: 'COMMISSION_OVERRIDE_EXISTS',
            error: 'duplicate key value violates unique constraint',
          }),
        } as Response
      }
      if (url.startsWith('/api/commission-service-overrides?')) {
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
          ],
        } as Response
      }
      if (url.startsWith('/api/items?')) {
        return {
          ok: true,
          status: 200,
          json: async () => [{ id: 'svc-1', name: 'Haircut', kind: 'service' }],
        } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={makeCompany('owner')}>
        <CommissionServiceOverridesScreen />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('No override yet')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'New override' }))
    const dialog = await screen.findByRole('dialog')

    // Select staff member
    const staffSelect = within(dialog).getByRole('combobox', { name: /Staff member/i })
    await user.click(staffSelect)
    await user.click(await screen.findByRole('option', { name: 'Amina Ali' }))

    // Select service
    const serviceSelect = within(dialog).getByRole('combobox', { name: /Service/i })
    await user.click(serviceSelect)
    await user.click(await screen.findByRole('option', { name: 'Haircut' }))

    // Enter percentage
    const percentInput = within(dialog).getByRole('textbox', { name: 'Percent' })
    await user.type(percentInput, '15')

    // Submit
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))

    const expectedMessage = 'This staff member already has an override of this service from that date'
    await waitFor(() => {
      expect(within(dialog).getByRole('alert')).toHaveTextContent(expectedMessage)
    })
    expect(toast.error).toHaveBeenCalledWith(expectedMessage)
    expect(dialog.textContent).not.toContain('COMMISSION_OVERRIDE_EXISTS')
    expect(dialog.textContent).not.toContain('duplicate key value')
  })

  it('offers FOLLOW_PLAN and ZERO options, hides value field for them, and submits without value fields', async () => {
    const user = userEvent.setup()
    const postedPayloads: Array<Record<string, unknown>> = []

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith('/api/commission-service-overrides') && init?.method === 'POST') {
        postedPayloads.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        return { ok: true, status: 201, json: async () => ({ id: 'ovr-new' }) } as Response
      }
      if (url.startsWith('/api/commission-service-overrides?')) {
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
          ],
        } as Response
      }
      if (url.startsWith('/api/items?')) {
        return {
          ok: true,
          status: 200,
          json: async () => [{ id: 'svc-1', name: 'Haircut', kind: 'service' }],
        } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={makeCompany('owner')}>
        <CommissionServiceOverridesScreen />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('No override yet')).toBeInTheDocument()
    })

    for (const [optionLabel, expectedRuleKind] of [
      ['The rule of the plan of the staff member', 'FOLLOW_PLAN'],
      ['Nothing', 'ZERO'],
    ] as const) {
      await user.click(screen.getByRole('button', { name: 'New override' }))
      const dialog = await screen.findByRole('dialog')

      // Ensure PCT shows Percent input before switching to FOLLOW_PLAN / ZERO
      if (expectedRuleKind === 'ZERO') {
        await user.click(within(dialog).getByRole('combobox', { name: /Rule/i }))
        await user.click(await screen.findByRole('option', { name: 'A percentage' }))
      }
      expect(within(dialog).getByRole('textbox', { name: 'Percent' })).toBeInTheDocument()

      await user.click(within(dialog).getByRole('combobox', { name: /Staff member/i }))
      await user.click(await screen.findByRole('option', { name: 'Amina Ali' }))

      await user.click(within(dialog).getByRole('combobox', { name: /Service/i }))
      await user.click(await screen.findByRole('option', { name: 'Haircut' }))

      await user.click(within(dialog).getByRole('combobox', { name: /Rule/i }))
      expect(
        await screen.findByRole('option', { name: 'The rule of the plan of the staff member' }),
      ).toBeInTheDocument()
      expect(screen.getByRole('option', { name: 'Nothing' })).toBeInTheDocument()
      await user.click(screen.getByRole('option', { name: optionLabel }))

      expect(within(dialog).queryByRole('textbox', { name: 'Percent' })).not.toBeInTheDocument()
      expect(within(dialog).queryByRole('textbox', { name: 'Amount' })).not.toBeInTheDocument()

      await user.click(within(dialog).getByRole('button', { name: 'Create' }))
      await waitFor(() => {
        expect(postedPayloads).toHaveLength(expectedRuleKind === 'FOLLOW_PLAN' ? 1 : 2)
      })
    }

    expect(postedPayloads[0]).toMatchObject({
      userId: 'staff-1',
      serviceId: 'svc-1',
      ruleKind: 'FOLLOW_PLAN',
    })
    expect(postedPayloads[0]).not.toHaveProperty('rulePctBps')
    expect(postedPayloads[0]).not.toHaveProperty('ruleFixedAmount')

    expect(postedPayloads[1]).toMatchObject({
      userId: 'staff-1',
      serviceId: 'svc-1',
      ruleKind: 'ZERO',
    })
    expect(postedPayloads[1]).not.toHaveProperty('rulePctBps')
    expect(postedPayloads[1]).not.toHaveProperty('ruleFixedAmount')
  })

  it('ignores a late overrides response for an older filter', async () => {
    const user = userEvent.setup()

    type DeferredResponse = {
      resolve: (res: Response) => void
    }
    const deferredByUserId = new Map<string, DeferredResponse>()

    global.fetch = jest.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/commission-plans/staff-options') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [
            { id: 'staff-a', fullName: 'Amina Ali', isActive: true },
            { id: 'staff-b', fullName: 'Noor Hassan', isActive: true },
          ],
        } as Response)
      }
      if (url.startsWith('/api/items?')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [{ id: 'svc-1', name: 'Haircut', kind: 'service' }],
        } as Response)
      }
      if (url.startsWith('/api/commission-service-overrides?')) {
        const parsed = new URL(url, 'http://localhost')
        const userId = parsed.searchParams.get('userId')
        if (!userId) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              data: [
                {
                  id: 'ovr-init',
                  userId: 'staff-a',
                  userName: 'Amina Ali',
                  serviceId: 'svc-1',
                  serviceName: 'Haircut',
                  ruleKind: 'PCT',
                  rulePctBps: 1000,
                  ruleFixedAmount: null,
                  effectiveFrom: '2099-01-01',
                  createdAt: '2026-12-01T00:00:00.000Z',
                },
              ],
              pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
            }),
          } as Response)
        }
        return new Promise<Response>((resolve) => {
          deferredByUserId.set(userId, { resolve })
        })
      }
      return Promise.resolve({ ok: false, status: 404, json: async () => ({}) } as Response)
    }) as unknown as typeof fetch

    renderWithIntl(
      <CompanyContextProvider value={makeCompany('owner')}>
        <CommissionServiceOverridesScreen />
      </CompanyContextProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('Amina Ali')).toBeInTheDocument()
    })

    // Pick Staff A (slow request)
    const staffFilterTrigger = screen.getByRole('combobox', { name: 'Staff member' })
    await user.click(staffFilterTrigger)
    await user.click(await screen.findByRole('option', { name: 'Amina Ali' }))

    await waitFor(() => {
      expect(deferredByUserId.has('staff-a')).toBe(true)
    })

    // Before Staff A resolves, switch filter to Staff B (fast request)
    await user.click(staffFilterTrigger)
    await user.click(await screen.findByRole('option', { name: 'Noor Hassan' }))

    await waitFor(() => {
      expect(deferredByUserId.has('staff-b')).toBe(true)
    })

    // Resolve Staff B first
    deferredByUserId.get('staff-b')!.resolve({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            id: 'ovr-b',
            userId: 'staff-b',
            userName: 'Noor Hassan',
            serviceId: 'svc-1',
            serviceName: 'Coloring',
            ruleKind: 'ZERO',
            rulePctBps: null,
            ruleFixedAmount: null,
            effectiveFrom: '2099-01-01',
            createdAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
      }),
    } as Response)

    await waitFor(() => {
      expect(screen.getByText('Coloring')).toBeInTheDocument()
    })

    // Now resolve the stale Staff A request late
    deferredByUserId.get('staff-a')!.resolve({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            id: 'ovr-a-stale',
            userId: 'staff-a',
            userName: 'Amina Ali',
            serviceId: 'svc-1',
            serviceName: 'Stale Manicure',
            ruleKind: 'PCT',
            rulePctBps: 3000,
            ruleFixedAmount: null,
            effectiveFrom: '2099-01-01',
            createdAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
      }),
    } as Response)

    // Allow microtasks to flush and verify stale rows did NOT overwrite Staff B's rows
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.getByText('Coloring')).toBeInTheDocument()
    expect(screen.queryByText('Stale Manicure')).not.toBeInTheDocument()
  })
})
