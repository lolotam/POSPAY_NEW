import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { getDefaultWorkspace } from '@/lib/workspace/defaults'
import { WorkspaceRenderer } from '@/components/workspace/WorkspaceRenderer'
import StockPage from '../page'

let mockMode: 'company' | 'scoped'
let mockRole: 'owner' | 'cashier'
const mockModuleEnabled = jest.fn(() => false)
jest.mock('next/navigation', () => ({ useParams: () => ({ slug: 'p02' }) }))
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { role: mockRole, businessType: 'salon' } } }) }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: mockMode, branchIds: ['p02-east'] }, loading: false }) }))
jest.mock('@/hooks', () => ({ useRealtimeData: jest.fn(), useModuleAccess: () => ({ isModuleEnabled: mockModuleEnabled }) }))

const originalFetch = globalThis.fetch

function mockRequests() {
  const request = jest.fn(async (input: RequestInfo | URL) => {
    const path = String(input)
    if (path === '/api/workspace/stock') {
      return { ok: true, json: async () => ({ config: getDefaultWorkspace('stock', 'salon') }) } as Response
    }
    if (path.startsWith('/api/workspace/')) return { ok: true, json: async () => ({ rows: [], labels: [], datasets: [] }) } as Response
    throw Error(`Unexpected request: ${path}`)
  })
  globalThis.fetch = request
  return request
}

afterEach(() => { globalThis.fetch = originalFetch })

it('prevents a branch cashier from mounting the stock workspace even though the default config includes catalog links', async () => {
  mockMode = 'scoped'
  mockRole = 'cashier'
  const fetchMock = mockRequests()
  renderWithIntl(<StockPage />)
  expect(screen.queryByRole('heading', { name: 'Stock', level: 1 })).not.toBeInTheDocument()
  expect(document.querySelector('a[href$="/items"]')).not.toBeInTheDocument()
  expect(fetchMock).not.toHaveBeenCalled()
})

it('lets the company owner mount and read the stock workspace', async () => {
  mockMode = 'company'
  mockRole = 'owner'
  const fetchMock = mockRequests()
  renderWithIntl(<StockPage />)
  expect(await screen.findByRole('heading', { name: 'Stock', level: 1 })).toBeVisible()
  await waitFor(() => expect(document.querySelector('a[href$="/items"]')).toBeInTheDocument())
  expect(fetchMock.mock.calls.some(([input]) => input === '/api/workspace/stock')).toBe(true)
})

it('shows what the default renderer does in isolation, without crediting it as the page guard', async () => {
  mockMode = 'scoped'
  mockRole = 'cashier'
  const fetchMock = mockRequests()
  renderWithIntl(<WorkspaceRenderer workspaceKey="stock" />)
  expect(await screen.findByRole('heading', { name: 'Stock', level: 1 })).toBeVisible()
  expect(document.querySelector('a[href$="/items"]')).toBeInTheDocument()
  expect(fetchMock.mock.calls.some(([input]) => input === '/api/workspace/stock')).toBe(true)
})
