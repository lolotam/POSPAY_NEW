import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { getDefaultWorkspace } from '@/lib/workspace/defaults'
import SellingWorkspacePage from '../page'

let mockScope: 'company' | 'scoped' = 'company'
jest.mock('next/navigation', () => ({ useParams: () => ({ slug: 'p08' }) }))
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { tenantSlug: 'p08', businessType: 'salon', role: 'cashier' } } }) }))
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => ({ tenantSlug: 'p08', businessType: 'salon', currency: 'KWD' }),
}))
jest.mock('@/hooks', () => ({ useRealtimeData: jest.fn(), useModuleAccess: () => ({ isModuleEnabled: () => true }) }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: mockScope }, loading: false }) }))

const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
beforeEach(() => {
  mockScope = 'company'
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const path = String(input)
    const data = path === '/api/workspace/selling' ? { config: getDefaultWorkspace('selling', 'salon') }
      : path.includes('quick-list?') ? { rows: [] } : path.includes('number-card') ? {} : null
    return { ok: true, json: async () => data } as Response
  })
})
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'fetch', original)
  else Reflect.deleteProperty(globalThis, 'fetch')
})

it('S115: stops a branch-limited cashier at the company guard before loading the selling workspace', () => {
  mockScope = 'scoped'
  renderWithIntl(<SellingWorkspacePage />, { locale: 'ar' })
  expect(screen.getByRole('link')).toHaveAttribute('href', '/c/p08/dashboard')
  expect(globalThis.fetch).not.toHaveBeenCalled()
})

it('S115: the default salon selling workspace exposes distinct customer, booking and invoice destinations', async () => {
  renderWithIntl(<SellingWorkspacePage />, { locale: 'en' })
  await screen.findByRole('heading', { level: 1 })
  const paths = [...new Set(screen.getAllByRole('link').map(link => link.getAttribute('href')))]
  expect(paths).toEqual(expect.arrayContaining(['/sales', '/customers', '/pos']))
  expect(paths).not.toContain('/appointments')
  expect(paths).toContain('/service-appointments')
})
