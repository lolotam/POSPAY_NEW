import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import Page from '../page'

jest.mock('next/navigation', () => ({ useParams: () => ({ slug: 'p02' }), usePathname: () => '/c/p02/categories' }))
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ isRealtime: false, isConnected: false }) }))
jest.mock('@/components/import-export/ExportDialog', () => ({ ExportDialog: () => null }))
jest.mock('@/components/import-export/ImportWizard', () => ({ ImportWizard: () => null }))

const company: CompanyContext = {
  tenantId: 'p02-categories', tenantSlug: 'p02', tenantName: 'Synthetic salon', businessType: 'salon',
  role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
}
const reply = (name: string) => ({ ok: true, json: async () => ({
  data: [{ id: name, name, parentId: null, isActive: true, createdAt: '2027-01-01T00:00:00Z' }],
  pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
}) } as Response)

const originalFetch = globalThis.fetch

afterEach(() => { globalThis.fetch = originalFetch })

it('keeps only the latest category search results after an earlier response arrives', async () => {
  let finish!: (response: Response) => void
  const delayed = new Promise<Response>(resolve => { finish = resolve })
  const searches: string[] = []
  const requests = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname !== '/api/categories' || (init?.method && init.method !== 'GET')) throw Error('Unexpected request')
    const search = url.searchParams.get('search') ?? ''
    searches.push(search)
    if (search === 'skin') return delayed
    if (search === 'hair') return reply('Current hair category')
    return reply('All salon categories')
  })
  globalThis.fetch = requests
  renderWithIntl(<CompanyContextProvider value={company}><Page /></CompanyContextProvider>)
  expect(await screen.findByText('All salon categories')).toBeVisible()
  const search = screen.getByPlaceholderText(/search.*categor/i)
  fireEvent.change(search, { target: { value: 'skin' } })
  await waitFor(() => expect(searches).toContain('skin'))
  fireEvent.change(search, { target: { value: 'hair' } })
  expect(await screen.findByText('Current hair category')).toBeVisible()
  await act(async () => { finish(reply('Stale skin category')); await delayed })
  expect(search).toHaveValue('hair')
  expect(screen.queryByText('Stale skin category')).not.toBeInTheDocument()
  expect(screen.getByText('Current hair category')).toBeVisible()
  expect(requests.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true)
})
