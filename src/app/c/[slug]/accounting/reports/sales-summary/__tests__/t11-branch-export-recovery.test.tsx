import { act, fireEvent, renderHook, screen, within } from '@testing-library/react'
import { reply } from '@/components/attendance/test-support'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { exportToCSV } from '@/lib/reports/export'
import { renderWithIntl } from '@/test-utils/intl'
import SalesSummaryPage from '../page'

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }), useParams: () => ({ slug: 't11' }) }))
jest.mock('@/components/i18n/FormattingClockProvider', () => ({
  useFormattingClock: () => new Date('2027-01-02T12:00:00Z'),
}))
jest.mock('@/components/workspace/charts/BarChart', () =>
  function Chart({ labels }: { labels: string[] }) {
    return <output aria-label="Chart groups">{labels.join(', ')}</output>
  })
jest.mock('@/lib/reports/export', () => ({ exportToCSV: jest.fn() }))

const originalFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch')

afterEach(() => {
  jest.mocked(exportToCSV).mockClear()
  if (originalFetch) Object.defineProperty(globalThis, 'fetch', originalFetch)
  else Reflect.deleteProperty(globalThis, 'fetch')
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(complete => { resolve = complete })
  return { promise, resolve }
}

function summary(customer: string, netSales: number) {
  const totals = {
    totalSales: netSales, totalReturns: 0, netSales, serviceGross: 0,
    serviceReversed: 0, serviceNet: 0, orderCount: 1,
  }
  return {
    summary: { ...totals, avgOrderValue: netSales, returnCount: 0 },
    groupLabel: 'Customer',
    data: [{ group: customer, ...totals }],
  }
}

function startReport(tenantId: string, responses: Record<string, Promise<Response>[]>) {
  const { result } = renderHook(() => useSelectedBranch(tenantId))
  const selectBranch = (branch: string) => act(() => result.current.setBranchId(branch))
  selectBranch('east')

  const requests: string[] = []
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const target = new URL(String(input), window.location.origin)
    if ((init?.method ?? 'GET') !== 'GET' || target.pathname !== '/api/reports/sales-summary' ||
      target.searchParams.get('groupBy') !== 'customer') throw new Error('Unexpected report request')
    const branch = target.searchParams.get('branchId') ?? ''
    requests.push(branch)
    const response = responses[branch]?.shift()
    if (!response) throw new Error('Unexpected report branch')
    return response
  })

  renderWithIntl(
    <CompanyContextProvider value={{
      tenantId, tenantSlug: 't11', tenantName: 'Test salon', businessType: 'salon',
      role: 'report_user', isOwner: false, currency: 'KWD', timezone: 'Asia/Kuwait',
      dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
    }}>
      <SalesSummaryPage />
    </CompanyContextProvider>,
    { locale: 'en' },
  )
  fireEvent.change(screen.getByRole('combobox', { name: 'Group By' }), { target: { value: 'customer' } })
  fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
  return { requests, selectBranch }
}

function reportSurface() {
  const table = screen.queryByRole('table')
  return {
    customers: table ? within(table).getAllByRole('row').slice(1)
      .map(row => within(row).getAllByRole('cell')[0].textContent) : [],
    chart: screen.queryByLabelText('Chart groups')?.textContent ?? null,
    exportEnabled: screen.queryByRole('button', { name: 'Export' })?.matches(':enabled') ?? false,
  }
}

function exportedRows() {
  if (!reportSurface().exportEnabled) return null
  fireEvent.click(screen.getByRole('button', { name: 'Export' }))
  fireEvent.click(screen.getByRole('button', { name: 'CSV (.csv)' }))
  return jest.mocked(exportToCSV).mock.calls[0]?.[0].map(({ group, netSales }) => ({ group, netSales }))
}

it('reads the selected branch when the first report is pending and suppresses the old response', async () => {
  const east = deferred<Response>()
  const west = deferred<Response>()
  const report = startReport('t11-first-report', { east: [east.promise], west: [west.promise] })

  expect(report.requests).toEqual(['east'])
  report.selectBranch('west')
  // An East report arriving now has never belonged to the selected West branch.
  await act(async () => { east.resolve(reply(summary('East customer', 12.125))) })
  const whileWestPending = reportSurface()
  await act(async () => { west.resolve(reply(summary('West customer', 7.375))) })

  expect({
    requests: report.requests,
    whileWestPending,
    settled: reportSurface(),
    exported: exportedRows(),
  }).toEqual({
    requests: ['east', 'west'],
    whileWestPending: { customers: [], chart: null, exportEnabled: false },
    settled: { customers: ['West customer'], chart: 'West customer', exportEnabled: true },
    exported: [{ group: 'West customer', netSales: 7.375 }],
  })
})

it('keeps the newest report and export when the previous branch body arrives after a round trip', async () => {
  const firstEast = deferred<Response>()
  const west = deferred<Response>()
  const latestEast = deferred<Response>()
  const westBody = deferred<ReturnType<typeof summary>>()
  const report = startReport('t11-round-trip', {
    east: [firstEast.promise, latestEast.promise], west: [west.promise],
  })

  await act(async () => { firstEast.resolve(reply(summary('Original East customer', 12.125))) })
  expect(reportSurface().customers).toEqual(['Original East customer'])
  report.selectBranch('west')
  await act(async () => { west.resolve({ ...reply(null), json: () => westBody.promise }) })
  report.selectBranch('east')
  await act(async () => { latestEast.resolve(reply(summary('Current East customer', 6.875))) })
  const beforeOldBody = reportSurface()
  // The West headers arrived earlier, but its JSON can still settle after the East report.
  await act(async () => { westBody.resolve(summary('West customer', 7.375)) })

  const current = { customers: ['Current East customer'], chart: 'Current East customer', exportEnabled: true }
  expect({
    requests: report.requests,
    beforeOldBody,
    afterOldBody: reportSurface(),
    exported: exportedRows(),
  }).toEqual({
    requests: ['east', 'west', 'east'],
    beforeOldBody: current,
    afterOldBody: current,
    exported: [{ group: 'Current East customer', netSales: 6.875 }],
  })
})

it('generates a fresh report on the next branch after the replacement fails', async () => {
  const firstEast = deferred<Response>()
  const west = deferred<Response>()
  const latestEast = deferred<Response>()
  const report = startReport('t11-failed-replacement', {
    east: [firstEast.promise, latestEast.promise], west: [west.promise],
  })

  await act(async () => { firstEast.resolve(reply(summary('Original East customer', 12.125))) })
  expect(reportSurface().customers).toEqual(['Original East customer'])
  report.selectBranch('west')
  const duringWest = reportSurface()
  await act(async () => { west.resolve(reply({ error: 'Unavailable' }, 503)) })
  const failedWest = reportSurface()

  report.selectBranch('east')
  const duringLatestEast = reportSurface()
  await act(async () => { latestEast.resolve(reply(summary('Current East customer', 6.875))) })

  const empty = { customers: [], chart: null, exportEnabled: false }
  expect({
    requests: report.requests,
    duringWest,
    failedWest,
    duringLatestEast,
    settled: reportSurface(),
    exported: exportedRows(),
  }).toEqual({
    requests: ['east', 'west', 'east'],
    duringWest: empty,
    failedWest: empty,
    duringLatestEast: empty,
    settled: { customers: ['Current East customer'], chart: 'Current East customer', exportEnabled: true },
    exported: [{ group: 'Current East customer', netSales: 6.875 }],
  })
})
