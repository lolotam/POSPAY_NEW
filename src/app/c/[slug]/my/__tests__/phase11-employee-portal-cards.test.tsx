import { act, screen } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import MyPortalPage from '../page'

let mockActor = 'first'
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: mockActor, tenantId: 'fixture-salon', role: 'cashier' } }, status: 'authenticated' }),
}))

const company: CompanyContext = {
  tenantId: 'fixture-salon', tenantSlug: 'phase11', tenantName: 'Synthetic salon', businessType: 'salon',
  role: 'cashier', isOwner: false, currency: 'KWD', dateFormat: 'YYYY-MM-DD', timeFormat: '24h',
}
const originalFetch = global.fetch
beforeEach(() => {
  mockActor = 'first'
  jest.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => { throw new Error('Network disabled for this test') })
})
afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks() })

const rows = (total: number) => ({ ok: true, json: async () => ({ data: [], pagination: { total } }) } as Response)
const withheld = { ok: false, status: 404 } as Response
const page = () => <CompanyContextProvider value={{ ...company, userId: mockActor }}><MyPortalPage /></CompanyContextProvider>
const assertGet = (init?: RequestInit) => {
  if ((init?.method ?? 'GET') !== 'GET') throw new Error('Only mocked display reads are allowed')
}

it('S095 gives salon staff their salary-count and advance cards without a legacy commission link or fetch', async () => {
  const read = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    assertGet(init)
    switch (String(input)) {
      case '/api/my/salary-slips?pageSize=1': return rows(2)
      case '/api/my/advances?pageSize=1&status=pending_approval': return rows(1)
      case '/api/my/commissions?pageSize=1': return withheld
      default: throw new Error('Unexpected mocked portal route')
    }
  })
  global.fetch = read
  renderWithIntl(page())
  const advances = await screen.findByRole('link', { name: /My Advances/ })
  expect(advances).toHaveAttribute('href', '/c/phase11/my/advances')
  expect(advances).toHaveTextContent('1 pending')
  expect(screen.getByRole('link', { name: /My Salary Slips/ })).toHaveTextContent('2 total slips')
  expect({
    legacyLink: !!screen.queryByRole('link', { name: /My Commissions/ }),
    legacyRead: read.mock.calls.some(([input]) => String(input).startsWith('/api/my/commissions')),
  }).toEqual({ legacyLink: false, legacyRead: false })
})

it('S095 mounts a new employee portal without the previous employee’s counts', async () => {
  const slowSecond = Promise.withResolvers<Response>()
  const read = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    assertGet(init)
    switch (String(input)) {
      case '/api/my/salary-slips?pageSize=1': return rows(mockActor === 'first' ? 17 : 1)
      case '/api/my/advances?pageSize=1&status=pending_approval':
        return mockActor === 'first' ? rows(7) : slowSecond.promise
      case '/api/my/commissions?pageSize=1': return withheld
      default: throw new Error('Unexpected mocked portal route')
    }
  })
  global.fetch = read
  const firstView = renderWithIntl(page())
  expect(await screen.findByText('17 total slips')).toBeInTheDocument()
  expect(screen.getByText('7 pending')).toBeInTheDocument()
  firstView.unmount()

  mockActor = 'second'
  renderWithIntl(page())
  expect(screen.queryByText('17 total slips')).not.toBeInTheDocument()
  expect(screen.queryByText('7 pending')).not.toBeInTheDocument()
  await act(async () => { slowSecond.resolve(rows(0)); await slowSecond.promise })
  expect(await screen.findByText('1 total slip')).toBeInTheDocument()
  expect(screen.getByText('0 pending')).toBeInTheDocument()
  expect(screen.queryByText('7 pending')).not.toBeInTheDocument()
})
