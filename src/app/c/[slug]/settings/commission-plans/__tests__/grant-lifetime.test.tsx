import { act, screen, waitFor } from '@testing-library/react'
import { Suspense } from 'react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { renderWithIntl } from '@/test-utils/intl'
import ar from '../../../../../../../messages/ar/commissions.json'
import en from '../../../../../../../messages/en/commissions.json'
import { CommissionServiceOverridesScreen } from '../../commission-service-overrides/CommissionServiceOverridesScreen'
import CommissionPlanDetailPage from '../[id]/page'
import CommissionPlansPage from '../page'

const mockGrant = jest.fn()
const mockScope = jest.fn()
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { user: { id: 'manager-1' } } }) }))
jest.mock('@/hooks/useEffectivePermissions', () => ({ useEffectivePermissions: () => mockGrant() }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => mockScope() }))
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

const tenant: CompanyContext = {
  tenantId: 'company-a', tenantSlug: 'salon-a', tenantName: 'Salon A', businessType: 'salon',
  role: 'manager', isOwner: false, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h',
}
const originalFetch = global.fetch

function grant(value: boolean) {
  mockGrant.mockReturnValue({
    permissions: { manageCommissions: value }, loading: false, stale: false,
    hasPermission: (key: string) => key === 'manageCommissions' && value,
  })
}

function reply(body: unknown, status = 200) {
  return { ok: status === 200, status, json: async () => body } as Response
}

function deferredRead() {
  let release!: (value: Response) => void
  const result = new Promise<Response>((resolve) => { release = resolve })
  return { result, release }
}

beforeEach(() => {
  mockScope.mockReturnValue({ scope: { mode: 'company' }, loading: false })
})

afterEach(() => {
  global.fetch = originalFetch
  jest.mocked(toast.error).mockClear()
})

describe.each([{ locale: 'ar', labels: ar }, { locale: 'en', labels: en }] as const)(
  '$locale commission reads crossing a permission boundary',
  ({ locale, labels }) => {
    it('does not publish the prior list error while access is denied or when the grant is restored', async () => {
      const before = deferredRead()
      const current = deferredRead()
      const fetchMock = jest.fn().mockReturnValueOnce(before.result).mockReturnValueOnce(current.result)
      global.fetch = fetchMock
      const view = () => <CompanyContextProvider value={tenant}><CommissionPlansPage /></CompanyContextProvider>
      grant(true)
      const rendered = renderWithIntl(view(), { locale })
      expect(fetchMock).toHaveBeenCalledTimes(1)

      grant(false)
      rendered.rerender(view())
      expect(screen.getByRole('alert')).toHaveTextContent(labels.common.accessDeniedTitle)
      await act(async () => { before.release(reply({}, 500)) })
      const errorsWhileDenied = jest.mocked(toast.error).mock.calls.length
      expect(fetchMock).toHaveBeenCalledTimes(1)

      grant(true)
      rendered.rerender(view())
      expect(fetchMock).toHaveBeenCalledTimes(2)
      const staleAlertWhileLoading = screen.queryByRole('alert') !== null
      await act(async () => { current.release(reply({ data: [] })) })
      expect(await screen.findByText(labels.plans.emptyTitle)).toBeVisible()
      expect({ errorsWhileDenied, staleAlertWhileLoading, finalAlert: screen.queryByRole('alert') !== null }).toEqual({
        errorsWhileDenied: 0, staleAlertWhileLoading: false, finalAlert: false,
      })
    })

    it('does not surface an old staff lookup refusal after restored override reads have settled', async () => {
      const oldStaff = deferredRead()
      const freshStaff = deferredRead()
      let staffReads = 0
      global.fetch = jest.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input), 'https://salon.example.invalid').pathname
        if (path === '/api/commission-plans/staff-options') return (++staffReads === 1 ? oldStaff : freshStaff).result
        if (path === '/api/items' || path === '/api/commission-service-overrides') return reply({ data: [] })
        throw new Error('Unexpected mocked commission read')
      })
      const view = () => <CompanyContextProvider value={tenant}><CommissionServiceOverridesScreen /></CompanyContextProvider>
      grant(true)
      const rendered = renderWithIntl(view(), { locale })
      expect(staffReads).toBe(1)
      grant(false)
      rendered.rerender(view())
      expect(screen.getByRole('alert')).toHaveTextContent(labels.common.accessDeniedTitle)
      grant(true)
      rendered.rerender(view())
      expect(staffReads).toBe(2)
      await act(async () => { freshStaff.release(reply({ data: [{ id: 'fresh-1', fullName: 'Fresh option' }] })) })
      expect(await screen.findByText(labels.overrides.emptyTitle)).toBeVisible()
      expect(screen.queryByRole('alert')).toBeNull()

      await act(async () => { oldStaff.release(reply({}, 403)) })
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.getByText(labels.overrides.emptyTitle)).toBeVisible()
      expect(staffReads).toBe(2)
    })

    it('does not surface an older plan versions error after a scoped shutdown and company switch', async () => {
      const previousVersions = deferredRead()
      const currentPlan = deferredRead()
      const secondTenant = { ...tenant, tenantId: 'company-b', tenantSlug: 'salon-b', tenantName: 'Salon B' }
      const previousParams = Promise.resolve({ slug: tenant.tenantSlug, id: 'plan-a' })
      const nextParams = Promise.resolve({ slug: secondTenant.tenantSlug, id: 'plan-b' })
      const plan = (id: string, name: string) => ({
        id, name, isActive: true, versionCount: 0,
        createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
        plan: { base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } }, tiers: { enabled: false } },
      })
      const paths: string[] = []
      global.fetch = jest.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input), 'https://salon.example.invalid').pathname
        paths.push(path)
        if (path === '/api/commission-plans/plan-a') return reply(plan('plan-a', 'Prior company plan'))
        if (path === '/api/commission-plans/plan-a/versions') return previousVersions.result
        if (path === '/api/commission-plans/plan-b') return currentPlan.result
        if (path === '/api/commission-plans/plan-b/versions' || path === '/api/commission-plans/staff-options') return reply({ data: [] })
        throw new Error('Unexpected mocked commission read')
      })
      const view = (company: CompanyContext, params: typeof previousParams) => (
        <CompanyContextProvider value={company}>
          <Suspense fallback={null}><CommissionPlanDetailPage params={params} /></Suspense>
        </CompanyContextProvider>
      )
      grant(true)
      let rendered!: ReturnType<typeof renderWithIntl>
      await act(async () => { rendered = renderWithIntl(view(tenant, previousParams), { locale }) })
      expect(await screen.findByRole('heading', { name: 'Prior company plan' })).toBeVisible()
      expect(paths).toContain('/api/commission-plans/plan-a/versions')

      mockScope.mockReturnValue({ scope: { mode: 'scoped', branchIds: ['branch-a'] }, loading: false })
      await act(async () => { rendered.rerender(view(tenant, previousParams)) })
      expect(screen.queryByRole('heading', { name: 'Prior company plan' })).toBeNull()
      mockScope.mockReturnValue({ scope: { mode: 'company' }, loading: false })
      await act(async () => { rendered.rerender(view(secondTenant, nextParams)) })
      await waitFor(() => expect(paths).toContain('/api/commission-plans/plan-b/versions'))
      expect(screen.queryByRole('heading', { name: 'Prior company plan' })).toBeNull()
      await act(async () => { currentPlan.release(reply(plan('plan-b', 'Current company plan'))) })
      expect(await screen.findByRole('heading', { name: 'Current company plan' })).toBeVisible()

      await act(async () => { previousVersions.release(reply({}, 403)) })
      expect(screen.getByRole('heading', { name: 'Current company plan' })).toBeVisible()
      expect(jest.mocked(toast.error)).not.toHaveBeenCalled()
      expect(screen.queryByRole('alert')).toBeNull()
    })
  },
)
