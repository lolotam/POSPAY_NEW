import { act, fireEvent, renderHook, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { reply } from '@/components/attendance/test-support'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import Summary from '../page'
import Items from '../../sales-by-item/page'
import Customers from '../../sales-by-customer/page'
import Staff from '../../sales-by-staff/page'
import Daily from '../../daily-sales/page'
import Collections from '../../payment-collection/page'
import fixture from './phase13-sales-report-d1.json'

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }), useParams: () => ({ slug: 'p13' }) }))
jest.mock('@/components/i18n/FormattingClockProvider', () => ({ useFormattingClock: () => new Date('2026-12-31T12:00:00Z') }))
jest.mock('@/components/workspace/charts/BarChart', () => () => null)
jest.mock('@/components/workspace/charts/PieChart', () => () => null)
jest.mock('@/components/ui/toast', () => ({ toast: { error: jest.fn() } }))

const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
const pages = { 'sales-summary': Summary, 'sales-by-item': Items, 'sales-by-customer': Customers,
  'sales-by-staff': Staff, 'daily-sales': Daily, 'payment-collection': Collections }
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  globalThis.CSS = { ...globalThis.CSS, supports: () => false } as typeof CSS
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
})
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'fetch', original)
  else Reflect.deleteProperty(globalThis, 'fetch')
})

it.each(Object.keys(pages) as (keyof typeof pages)[])('%s: prior-branch export is unavailable throughout a failed change of branch', async name => {
  const id = `p13-selection-${name}`
  const Page = pages[name]
  const driver = renderHook(() => useSelectedBranch(id))
  act(() => driver.result.current.setBranchId(fixture.branch))
  let finish!: (response: Response) => void
  const delayed = new Promise<Response>(resolve => { finish = resolve })
  const requests: string[] = []
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new URL(String(input), window.location.origin)
    if ((init?.method ?? 'GET') !== 'GET' || request.pathname !== `/api/reports/${name}`) throw new Error('Unexpected request')
    const branch = request.searchParams.get('branchId') ?? ''
    requests.push(branch)
    return branch === 'west' ? delayed : reply(fixture.reports[name])
  })
  const { container } = renderWithIntl(<CompanyContextProvider value={{ tenantId: id, tenantName: 'Test salon', tenantSlug: 'p13',
    currency: 'KWD', timezone: fixture.zone, dateFormat: 'DD/MM/YYYY', timeFormat: '12h', businessType: 'salon', role: 'owner', isOwner: true }}>
    <Page />
  </CompanyContextProvider>)
  for (const field of container.querySelectorAll('input[type=date]')) fireEvent.change(field, { target: { value: fixture.date } })
  const enabled = () => screen.queryByRole('button', { name: 'Export' })?.matches(':enabled') ?? false
  fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
  await screen.findByRole('table')
  const initial = container.querySelector('tbody')?.textContent
  expect(initial).toBeTruthy()
  expect(enabled()).toBe(true)
  act(() => driver.result.current.setBranchId('west'))
  expect(requests).toEqual(['east', 'west'])
  const exportWhilePending = enabled()
  await act(async () => { finish(reply({ error: 'Unavailable' }, 503)) })
  expect({ exportWhilePending, exportAfterFailure: enabled(), oldRowsAfterFailure: container.querySelector('tbody')?.textContent === initial })
    .toEqual({ exportWhilePending: false, exportAfterFailure: false, oldRowsAfterFailure: false })
})
