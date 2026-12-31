import { act, Suspense } from 'react'
import { screen } from '@testing-library/react'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import ar from '../../../../../../../messages/ar/commissions.json'
import en from '../../../../../../../messages/en/commissions.json'
import { CommissionServiceOverridesScreen } from '../../commission-service-overrides/CommissionServiceOverridesScreen'
import CommissionPlanDetailPage from '../[id]/page'
import CommissionPlansPage from '../page'

const mockUseSession = jest.fn()
const mockUseEffectivePermissions = jest.fn()
jest.mock('next-auth/react', () => ({ useSession: () => mockUseSession() }))
jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => mockUseEffectivePermissions(),
}))
jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false, error: null }),
}))
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

const slug = 'glow-salon'
const plan = {
  id: 'plan-1',
  name: 'Stylist Standard',
  description: null,
  plan: {
    base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
    tiers: { enabled: false },
    package_sale: { enabled: false },
  },
  isActive: true,
  versionCount: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
}
const detailPath = `/api/commission-plans/${plan.id}`
const staffPath = '/api/commission-plans/staff-options'
const originalFetch = global.fetch

afterEach(() => {
  global.fetch = originalFetch
})

const cases = [
  { label: 'delegated cashier', role: 'cashier', grant: true, view: 'allowed' },
  { label: 'revoked manager', role: 'manager', grant: false, view: 'denied' },
  { label: 'loading', role: 'manager', grant: null, loading: true, view: 'pending' },
  { label: 'loading with a prior grant', role: 'manager', grant: true, loading: true, view: 'pending' },
  { label: 'stale grant', role: 'manager', grant: true, stale: true, view: 'pending' },
  { label: 'missing permissions', role: 'manager', grant: null, view: 'pending' },
  { label: 'owner control', role: 'owner', grant: true, view: 'allowed' },
  { label: 'cashier control', role: 'cashier', grant: false, view: 'denied' },
]

describe.each(['en', 'ar'] as const)('commission access (%s)', (locale) => {
  const messages = { en, ar }[locale]
  const surfaces = [
    {
      name: 'plans',
      render: () => <CommissionPlansPage />,
      reads: ['/api/commission-plans'],
      heading: messages.plans.title,
      content: messages.plans.emptyTitle,
    },
    {
      name: 'plan detail',
      render: () => <CommissionPlanDetailPage params={Promise.resolve({ slug, id: plan.id })} />,
      reads: [detailPath, `${detailPath}/versions`, staffPath],
      heading: plan.name,
      content: messages.detail.addVersion,
    },
    {
      name: 'service overrides',
      render: () => <CommissionServiceOverridesScreen />,
      reads: ['/api/commission-service-overrides', staffPath, '/api/items'],
      heading: messages.overrides.title,
      content: messages.overrides.emptyTitle,
    },
  ]

  describe.each(surfaces)('$name', (surface) => {
    it.each(cases)('$label renders $view and gates all reads', async ({
      role, grant, loading = false, stale = false, view,
    }) => {
      mockUseSession.mockReturnValue({
        status: 'authenticated',
        data: { user: { id: 'user-1', role } },
      })
      mockUseEffectivePermissions.mockReturnValue({
        permissions: grant === null ? null : { manageCommissions: grant },
        loading,
        stale,
        hasPermission: (permission: string) => permission === 'manageCommissions' && grant === true,
      })

      const requests: string[] = []
      global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input), 'https://example.test').pathname
        requests.push(`${init?.method ?? 'GET'} ${path}`)
        const body = path === detailPath ? plan : { data: [] }
        return { ok: true, status: 200, json: async () => body } as Response
      })

      // Flush use(params) and mount effects before asserting the absence of reads or UI.
      await act(async () => {
        renderWithIntl(
          <CompanyContextProvider value={{
            tenantId: 'tenant-1', tenantSlug: slug, tenantName: 'Glow Salon',
            businessType: 'salon', role, isOwner: role === 'owner', locale,
            currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h',
          }}>
            <Suspense fallback={null}>{surface.render()}</Suspense>
          </CompanyContextProvider>,
          { locale },
        )
      })

      const allowed = view === 'allowed'
      const deniedTitle = messages.common.accessDeniedTitle
      expect({
        requests: requests.sort(),
        headings: screen.queryAllByRole('heading', { level: 1 }).map((node) => node.textContent),
        denied: screen.queryByRole('alert')?.textContent?.includes(deniedTitle) ?? false,
        managementContent: screen.queryByText(surface.content) !== null,
      }).toEqual({
        requests: allowed ? surface.reads.map((path) => `GET ${path}`).sort() : [],
        headings: allowed ? [surface.heading] : view === 'denied' ? [deniedTitle] : [],
        denied: view === 'denied',
        managementContent: allowed,
      })
    })
  })
})
