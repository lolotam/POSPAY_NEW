import { act, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { TenantShell } from '../TenantShell'

const mockUser = { id: 'operator', tenantId: 'company', tenantSlug: 'p08', name: 'Cashier', role: 'cashier', businessType: 'salon' }
const mockPermissions = { createSales: true, manageServiceAppointments: true }
const mockScope = { mode: 'company' }
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next/navigation', () => ({ usePathname: () => '/c/p08/selling', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: jest.fn() }) }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: mockUser } }), signOut: jest.fn() }))
jest.mock('@/hooks/useEffectivePermissions', () => ({ useEffectivePermissions: () => ({ permissions: { ...mockPermissions },
  hasPermission: (key: keyof typeof mockPermissions) => mockPermissions[key] === true, loading: false, stale: false, failed: false }) }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: mockScope, loading: false }) }))
jest.mock('@/hooks/useModuleAccess', () => ({ useModuleAccess: () => ({ isModuleEnabled: () => true, loaded: true, loadError: false }) }))
jest.mock('@/hooks/useWebSocket', () => ({ useDataChange: jest.fn() }))
jest.mock('@/components/providers/ThemeProvider', () => ({ useTheme: () => ({ theme: 'light', setTheme: jest.fn(), resolvedTheme: 'light' }) }))
jest.mock('@/components/layout/CompanySwitcher', () => ({ CompanySwitcher: () => null }))
jest.mock('@/components/layout/BranchSwitcher', () => ({ BranchSwitcher: () => null }))
jest.mock('@/components/layout/AlertBell', () => ({ AlertBell: () => null }))
jest.mock('@/components/ui/connection-status', () => ({ ConnectionDot: () => null }))
jest.mock('@/components/ui/theme-toggle', () => ({ ThemeToggle: () => null }))
jest.mock('@/components/modals/BugReportModal', () => ({ BugReportModal: () => null }))
jest.mock('@/components/layout/SystemAnnouncement', () => ({ SystemAnnouncement: () => null }))
jest.mock('@/components/layout/TrialBanner', () => ({ TrialBanner: () => null }))
jest.mock('@/components/layout/StorageBanner', () => ({ StorageBanner: () => null }))

const company: CompanyContext = { tenantId: 'company', tenantSlug: 'p08', tenantName: 'Test salon', businessType: 'salon', role: 'cashier',
  userId: 'operator', isOwner: false, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h' }
const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
const originalMedia = window.matchMedia
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  globalThis.CSS = { ...globalThis.CSS, supports: () => false } as typeof CSS
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  if (!performance.getEntriesByType) Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: () => [] })
  window.matchMedia = jest.fn().mockImplementation(media => ({ media, matches: /768px|1280px|pointer: fine/.test(media),
    addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn() }))
})
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'fetch', original)
  else Reflect.deleteProperty(globalThis, 'fetch')
})
afterAll(() => { window.matchMedia = originalMedia })

it.each(['ar', 'en'] as const)('S115 %s: the salon sidebar separates booking visibility from cashier access and rejects a late eligibility reply', async locale => {
  mockPermissions.createSales = true
  mockPermissions.manageServiceAppointments = true
  let resolve!: (response: Response) => void
  const first = new Promise<Response>(done => { resolve = done })
  const allowed = () => ({ ok: true, json: async () => ({ canOpenServiceAppointments: true }) }) as Response
  const check = jest.fn().mockReturnValueOnce(first).mockImplementation(async () => allowed())
  globalThis.fetch = jest.fn(async (url: RequestInfo | URL) => {
    if (url === '/api/my/service-appointments/navigation') return check()
    throw new Error('Unexpected non-navigation request')
  })
  const shell = () => <CompanyContextProvider value={company}><TenantShell tenantName="Test salon" companySlug="p08" userEmail="cashier@example.test">
    <div>Workspace</div>
  </TenantShell></CompanyContextProvider>
  const { container, rerender } = renderWithIntl(shell(), { locale })
  const link = (path: string) => container.querySelector(`a[href="/c/p08/${path}"]`)
  await waitFor(() => expect(check).toHaveBeenCalledTimes(1))
  expect(link('service-appointments')).toBeNull()
  expect(link('pos')).not.toBeNull()
  mockPermissions.manageServiceAppointments = false
  rerender(shell())
  await act(async () => { resolve(allowed()) })
  expect(link('service-appointments')).toBeNull()
  mockPermissions.manageServiceAppointments = true
  rerender(shell())
  await waitFor(() => expect(link('service-appointments')).not.toBeNull())
  expect(link('appointments')).toBeNull()
  for (const path of ['sales', 'customers', 'pos', 'sales-orders', 'layaways']) expect(link(path)).not.toBeNull()
  mockPermissions.createSales = false
  rerender(shell())
  for (const path of ['pos', 'sales-orders', 'layaways']) expect(link(path)).toBeNull()
  for (const path of ['sales', 'customers', 'service-appointments']) expect(link(path)).not.toBeNull()
  mockPermissions.manageServiceAppointments = false
  rerender(shell())
  expect(link('service-appointments')).toBeNull()
  expect(check).toHaveBeenCalledTimes(2)
})
