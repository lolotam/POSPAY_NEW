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

import userEvent from '@testing-library/user-event'

const versionsPath = `${detailPath}/versions`
const overridesPath = '/api/commission-service-overrides'
const readsByScreen = {
  plans: ['/api/commission-plans'],
  detail: [detailPath, versionsPath, staffPath],
  overrides: [overridesPath, staffPath, '/api/items'],
}

function recoveryBody(path: string, marker: string) {
  switch (path) {
    case '/api/commission-plans':
      return { data: [{ ...plan, name: marker, staffCount: 1 }] }
    case detailPath:
      return { ...plan, name: marker, versionCount: 1 }
    case versionsPath:
      return { data: [{
        id: 'version-1', planId: plan.id, userId: 'staff-1', userName: null, version: 1,
        effectiveFrom: marker, wholePeriod: false, createdAt: plan.createdAt,
      }] }
    case staffPath:
      return { data: [{ id: 'staff-1', fullName: marker, isActive: true }] }
    case '/api/items':
      return { data: [{ id: 'service-1', name: marker, kind: 'service' }] }
    case overridesPath:
      return { data: [{
        id: 'override-1', userId: 'staff-1', userName: 'Stylist', serviceId: 'service-1',
        serviceName: marker, ruleKind: 'ZERO', rulePctBps: null, ruleFixedAmount: null,
        effectiveFrom: '2026-01-01', createdAt: plan.createdAt,
      }] }
    default:
      throw new Error(`Unexpected commission read: ${path}`)
  }
}

function deferredRead() {
  let release!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  return { pending, finish: () => act(async () => { release() }) }
}

describe.each(['en', 'ar'] as const)('commission grant recovery (%s)', (locale) => {
  const messages = { en, ar }[locale]
  const reads = [
    { page: 'plans', path: '/api/commission-plans' },
    { page: 'detail', path: detailPath },
    { page: 'detail', path: versionsPath },
    { page: 'detail', path: staffPath },
    { page: 'overrides', path: overridesPath },
    { page: 'overrides', path: staffPath, filter: messages.overrides.filters.staff },
    { page: 'overrides', path: '/api/items', filter: messages.overrides.filters.service },
  ] as const

  beforeAll(() => {
    Element.prototype.getAnimations ??= () => []
    HTMLElement.prototype.checkVisibility ??= function () { return !this.closest('[hidden]') }
    global.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  })

  describe.each(reads)('$page $path', (read) => {
    it.each(['while revoked', 'after fresh data'] as const)('ignores a prior response arriving %s', async (arrival) => {
      const user = userEvent.setup()
      const params = Promise.resolve({ slug, id: plan.id })
      const prior = deferredRead()
      const fresh = deferredRead()
      const oldValue = read.path === versionsPath ? '2026-02-01' : 'Prior grant'
      const newValue = read.path === versionsPath ? '2026-03-01' : 'Current grant'
      const requests: string[] = []
      let regranted = false
      global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input), 'https://example.test').pathname
        requests.push(`${init?.method ?? 'GET'} ${path}`)
        const current = regranted
        if (path === read.path) await (current ? fresh : prior).pending
        const marker = path === read.path ? (current ? newValue : oldValue)
          : path === versionsPath ? '2026-01-01' : 'Unchanged'
        return { ok: true, status: 200, json: async () => recoveryBody(path, marker) } as Response
      })
      mockUseSession.mockReturnValue({
        status: 'authenticated', data: { user: { id: 'user-1', role: 'manager' } },
      })
      function view(granted: boolean) {
        mockUseEffectivePermissions.mockReturnValue({
          permissions: { manageCommissions: granted }, loading: false, stale: false,
          hasPermission: (key: string) => key === 'manageCommissions' && granted,
        })
        return (
          <CompanyContextProvider value={{
            tenantId: 'tenant-1', tenantSlug: slug, tenantName: 'Glow Salon',
            businessType: 'salon', role: 'manager', isOwner: false, locale,
            currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h',
          }}>
            <Suspense fallback={null}>
              {read.page === 'plans' && <CommissionPlansPage />}
              {read.page === 'detail' && <CommissionPlanDetailPage params={params} />}
              {read.page === 'overrides' && <CommissionServiceOverridesScreen />}
            </Suspense>
          </CompanyContextProvider>
        )
      }
      async function visibleValues() {
        if ('filter' in read) {
          await user.click(screen.getByRole('combobox', { name: read.filter }))
          expect(screen.getByRole('listbox')).toBeInTheDocument()
        }
        const values = [oldValue, newValue].filter((value) => screen.queryByText(value) !== null)
        if ('filter' in read) await user.keyboard('{Escape}')
        return values
      }

      const expected = readsByScreen[read.page].map((path) => `GET ${path}`).sort()
      let rerender!: ReturnType<typeof renderWithIntl>['rerender']
      await act(async () => {
        rerender = renderWithIntl(view(true), { locale }).rerender
      })
      expect(requests.slice().sort()).toEqual(expected)
      await act(async () => { rerender(view(false)) })
      expect(screen.getByRole('alert')).toHaveTextContent(messages.common.accessDeniedTitle)
      if (arrival === 'while revoked') await prior.finish()
      expect(screen.queryByText(oldValue)).not.toBeInTheDocument()
      expect(requests.slice().sort()).toEqual(expected)

      regranted = true
      await act(async () => { rerender(view(true)) })
      expect(requests.slice().sort()).toEqual([...expected, ...expected].sort())
      const duringReload = await visibleValues()
      await fresh.finish()
      expect(await visibleValues()).toEqual([newValue])
      if (arrival === 'after fresh data') await prior.finish()
      expect({ duringReload, settled: await visibleValues() }).toEqual({ duringReload: [], settled: [newValue] })
    })
  })
})
