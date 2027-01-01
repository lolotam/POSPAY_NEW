import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import Page from '../page'

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useParams: () => ({ slug: 'p02' }), useSearchParams: () => new URLSearchParams() }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/useEffectivePermissions', () => ({ useEffectivePermissions: () => ({ hasPermission: () => false, loading: false, stale: false }) }))
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ isRealtime: false, isConnected: false }) }))
jest.mock('@/components/modals', () => ({ ItemFormModal: () => null }))
jest.mock('@/components/labels/PrintLabelsModal', () => ({ PrintLabelsModal: () => null }))
jest.mock('@/components/import-export/ExportDialog', () => ({ ExportDialog: () => null }))
jest.mock('@/components/import-export/ImportWizard', () => ({ ImportWizard: () => null }))
jest.mock('@/components/ui/warehouse-selector', () => ({ WarehouseSelector: () => null }))

const company: CompanyContext = {
  tenantId: 'p02-catalog', tenantSlug: 'p02', tenantName: 'Synthetic salon', businessType: 'salon',
  role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
}
const reply = (name: string, kind: 'product' | 'service') => ({ ok: true, json: async () => ({
  data: [{ id: name, name, kind, isActive: true, trackStock: kind === 'product', costPrice: '1.000', sellingPrice: '2.000', unit: 'pcs' }],
  pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
}) } as Response)

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function () { return !this.closest('[hidden]') && getComputedStyle(this).display !== 'none' }
  globalThis.CSS = { ...globalThis.CSS, supports: () => false } as typeof CSS
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  if (!performance.getEntriesByType) Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: () => [] })
})
const originalFetch = globalThis.fetch

afterEach(() => { globalThis.fetch = originalFetch })

it('keeps the active kind after switching from a slow service request to products', async () => {
  let finish!: (response: Response) => void
  const delayed = new Promise<Response>(resolve => { finish = resolve })
  const kinds: Array<string | null> = []
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname !== '/api/items' || (init?.method && init.method !== 'GET')) throw Error('Unexpected request')
    const kind = url.searchParams.get('kind')
    kinds.push(kind)
    if (kind === 'service') return delayed
    if (kind === 'product') return reply('Current retail product', 'product')
    return reply('Unfiltered catalog row', 'product')
  })
  const user = userEvent.setup()
  renderWithIntl(<CompanyContextProvider value={company}><Page /></CompanyContextProvider>)
  expect(await screen.findByText('Unfiltered catalog row')).toBeVisible()
  const trigger = screen.getByRole('combobox', { name: 'Type' })
  await user.click(trigger)
  await user.click(await screen.findByRole('option', { name: /services?/i }))
  await waitFor(() => expect(kinds).toContain('service'))
  await user.click(trigger)
  await user.click(await screen.findByRole('option', { name: /products?/i }))
  expect(await screen.findByText('Current retail product')).toBeVisible()
  await act(async () => { finish(reply('Superseded salon service', 'service')); await delayed })
  expect(kinds.at(-1)).toBe('product')
  expect(screen.queryByText('Superseded salon service')).not.toBeInTheDocument()
  expect(screen.getByText('Current retail product')).toBeVisible()
})
