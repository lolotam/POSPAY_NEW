import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import ErrorLogsClient from '../ErrorLogsClient'

interface ErrorLogFixture {
  id: string
  tenantId: string | null
  tenantName: string | null
  tenantSlug: string | null
  level: 'error' | 'warning' | 'info'
  source: string
  message: string
  stack: string | null
  context: Record<string, unknown> | null
  aiAnalysis: string | null
  aiSuggestion: string | null
  groupHash: string | null
  resolvedAt: string | null
  createdAt: string
  errorSource: string | null
  resolutionStatus: string | null
  resolutionNotes: string | null
  occurrenceCount: number | null
  lastOccurredAt: string | null
  reportedUrl: string | null
  userDescription: string | null
  reportedByUserId: string | null
  reportedByName: string | null
}

function makeLog(overrides: Partial<ErrorLogFixture> = {}): ErrorLogFixture {
  return {
    id: 'log-1',
    tenantId: 'tenant-1',
    tenantName: 'Acme Company',
    tenantSlug: 'acme',
    level: 'error',
    source: 'api/invoices',
    message: 'TypeError: cannot read properties of undefined',
    stack: 'TypeError: cannot read properties of undefined\n    at handler (src/app/api/invoices/route.ts:42:7)',
    context: { route: '/api/invoices' },
    aiAnalysis: null,
    aiSuggestion: null,
    groupHash: null,
    resolvedAt: null,
    createdAt: '2026-12-18T10:00:00.000Z',
    errorSource: 'system',
    resolutionStatus: 'open',
    resolutionNotes: null,
    occurrenceCount: 3,
    lastOccurredAt: '2026-12-18T10:30:00.000Z',
    reportedUrl: null,
    userDescription: null,
    reportedByUserId: null,
    reportedByName: null,
    ...overrides,
  }
}

const firstLog = makeLog()
const secondLog = makeLog({
  id: 'log-2',
  tenantId: null,
  tenantName: null,
  tenantSlug: null,
  level: 'warning',
  source: 'pos/checkout',
  message: 'RangeError: invalid array length',
  stack: 'RangeError: invalid array length\n    at other (src/app/pos/checkout.ts:10:2)',
  errorSource: 'frontend',
  resolutionStatus: 'resolved',
  reportedByName: 'Layla',
  occurrenceCount: 1,
})

describe('the error logs of the super admin', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  function mockFetch(logs: ErrorLogFixture[]) {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => ({
      ok: true,
      json: async () => ({
        data: logs,
        pagination: { page: 1, pageSize: 50, total: logs.length, totalPages: logs.length > 0 ? 1 : 0 },
        stats: { total24h: logs.length, unresolvedCount: logs.length, userReportsCount: 0, systemCount: logs.length },
      }),
    } as Response))
    global.fetch = fetchMock as unknown as typeof fetch
    return fetchMock
  }

  function expandNameFor(message: string) {
    const escaped = message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`^Show details for \\u2068${escaped}\\u2069,`)
  }

  function collapseNameFor(message: string) {
    const escaped = message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`^Hide details for \\u2068${escaped}\\u2069,`)
  }

  it.each([
    ['en', ['Details', 'Level', 'Message', 'Source', 'Tenant', 'Occurrences', 'Status', 'Reporter', 'Time']],
    ['ar', ['التفاصيل', 'المستوى', 'الرسالة', 'المصدر', 'الشركة', 'مرات التكرار', 'الحالة', 'المبلّغ', 'الوقت']],
  ] as const)('renders the log table headers in %s', async (locale, expectedHeaders) => {
    mockFetch([firstLog])

    renderWithIntl(<ErrorLogsClient />, { locale })

    const table = await screen.findByRole('table')
    const headers = within(table).getAllByRole('columnheader').map((cell) => cell.textContent)
    expect(headers).toEqual(expectedHeaders)
  })

  it('renders one row per log with its message, tenant, source, status and reporter', async () => {
    mockFetch([firstLog, secondLog])

    renderWithIntl(<ErrorLogsClient />)

    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(3)

    const firstRow = rows[1]
    const firstExpandButton = within(within(firstRow).getAllByRole('cell')[0]).getByRole('button')
    expect(firstExpandButton).toHaveAttribute('aria-expanded', 'false')
    expect(within(firstRow).getByText(firstLog.message)).toBeInTheDocument()
    expect(within(firstRow).getByText('Acme Company')).toBeInTheDocument()
    expect(within(firstRow).getByText('System')).toBeInTheDocument()
    expect(within(firstRow).getByText('api/invoices')).toBeInTheDocument()
    expect(within(firstRow).getByText('Open')).toBeInTheDocument()
    expect(within(firstRow).getByText('—')).toBeInTheDocument()

    const secondRow = rows[2]
    expect(within(within(secondRow).getAllByRole('cell')[0]).getByRole('button')).toBeInTheDocument()
    expect(within(secondRow).getByText(secondLog.message)).toBeInTheDocument()
    expect(within(secondRow).getByText('System')).toBeInTheDocument()
    expect(within(secondRow).getByText('Frontend')).toBeInTheDocument()
    expect(within(secondRow).getByText('pos/checkout')).toBeInTheDocument()
    expect(within(secondRow).getByText('Resolved')).toBeInTheDocument()
    expect(within(secondRow).getByText('Layla')).toBeInTheDocument()
  })

  it('wraps the table in its own sideways-scroll region', async () => {
    mockFetch([firstLog])

    renderWithIntl(<ErrorLogsClient />)

    const table = await screen.findByRole('table')
    const region = screen.getByRole('region', { name: 'Error log entries' })
    expect(region).toHaveClass('overflow-x-auto')
    expect(region).toContainElement(table)
  })

  it('expands a row to show its detail and collapses it when another row expands', async () => {
    mockFetch([firstLog, secondLog])

    renderWithIntl(<ErrorLogsClient />)

    await screen.findByRole('table')
    const firstExpandName = expandNameFor(firstLog.message)
    const secondExpandName = expandNameFor(secondLog.message)
    const firstCollapseName = collapseNameFor(firstLog.message)
    const secondCollapseName = collapseNameFor(secondLog.message)

    const firstButton = screen.getByRole('button', { name: firstExpandName })
    const secondButton = screen.getByRole('button', { name: secondExpandName })
    expect(firstButton).toHaveAttribute('aria-expanded', 'false')
    expect(secondButton).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(firstButton)

    await screen.findByText(/at handler/)
    const firstDetailRow = screen
      .getAllByRole('row')
      .find((row) => within(row).queryAllByRole('cell').length === 1)
    if (!firstDetailRow) throw new Error('expanded detail row not found')
    expect(within(firstDetailRow).getByText(/at handler/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: firstCollapseName })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: secondExpandName })).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(screen.getByRole('button', { name: firstCollapseName }))

    expect(screen.getByRole('button', { name: firstExpandName })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/at handler/)).not.toBeInTheDocument()
    expect(screen.getAllByRole('row').find((row) => within(row).queryAllByRole('cell').length === 1)).toBeUndefined()

    fireEvent.click(screen.getByRole('button', { name: firstExpandName }))
    await screen.findByText(/at handler/)

    fireEvent.click(screen.getByRole('button', { name: secondExpandName }))

    await screen.findByText(/at other/)
    const secondDetailRow = screen
      .getAllByRole('row')
      .find((row) => within(row).queryAllByRole('cell').length === 1)
    if (!secondDetailRow) throw new Error('expanded detail row not found')
    expect(within(secondDetailRow).getByText(/at other/)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(/at handler/)).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: secondCollapseName })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: firstExpandName })).toHaveAttribute('aria-expanded', 'false')
  })

  it('updates a log status with a PUT request from the expanded detail', async () => {
    const fetchMock = mockFetch([firstLog])

    renderWithIntl(<ErrorLogsClient />)

    await screen.findByRole('table')
    fireEvent.click(screen.getByRole('button', { name: expandNameFor(firstLog.message) }))
    fireEvent.click(screen.getByRole('button', { name: 'Investigating' }))

    await waitFor(() => {
      const putCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')
      expect(putCall).toBeDefined()
      expect(putCall?.[0]).toBe('/api/sys-control/error-logs')
      expect(JSON.parse(String(putCall?.[1]?.body))).toEqual({ id: firstLog.id, resolutionStatus: 'investigating' })
    })
  })

  it('saves resolution notes with a PUT request from the expanded detail', async () => {
    const fetchMock = mockFetch([firstLog])

    renderWithIntl(<ErrorLogsClient />)

    await screen.findByRole('table')
    fireEvent.click(screen.getByRole('button', { name: expandNameFor(firstLog.message) }))
    fireEvent.click(screen.getByRole('button', { name: 'Add notes' }))

    const notesField = await screen.findByLabelText('Resolution notes')
    fireEvent.change(notesField, { target: { value: 'Checked the invoice handler' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      const putCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')
      expect(putCall).toBeDefined()
      expect(putCall?.[0]).toBe('/api/sys-control/error-logs')
      expect(JSON.parse(String(putCall?.[1]?.body))).toEqual({ id: firstLog.id, resolutionNotes: 'Checked the invoice handler' })
    })
  })

  it('gives expand buttons distinct names when message and createdAt repeat', async () => {
    const duplicateA = makeLog({ id: 'abcdef12-0000-4000-8000-000000000001' })
    const duplicateB = makeLog({
      id: '12345678-0000-4000-8000-000000000002',
      message: duplicateA.message,
      createdAt: duplicateA.createdAt,
    })
    mockFetch([duplicateA, duplicateB])

    renderWithIntl(<ErrorLogsClient />)

    await screen.findByRole('table')
    const buttons = screen.getAllByRole('button', { name: /^Show details for/ })
    expect(buttons).toHaveLength(2)
    expect(buttons[0].getAttribute('aria-label')).not.toBe(buttons[1].getAttribute('aria-label'))
    expect(buttons[0]).toHaveAccessibleName(/abcdef12/)
    expect(buttons[1]).toHaveAccessibleName(/12345678/)
  })

  it('shows full source, tenant and reporter in the expanded detail and labels the empty reporter cell', async () => {
    const longSource = 'api/sys-control/very/deep/path/to/invoices/recalculate'
    const longTenant = 'Very Long Company Name For Truncation Check'
    const longReporter = 'Abdullah Mohammed Al-Sabah'
    const reportedLog = makeLog({
      id: 'log-reported',
      message: 'Failure inside a deeply nested path',
      source: longSource,
      tenantName: longTenant,
      reportedByName: longReporter,
    })
    const unreportedLog = makeLog({
      id: 'log-unreported',
      message: 'Failure without a reporter',
      source: 'short/source',
      tenantName: 'Other Company',
      reportedByName: null,
    })
    mockFetch([reportedLog, unreportedLog])

    renderWithIntl(<ErrorLogsClient />)

    await screen.findByRole('table')
    const rowsBefore = screen.getAllByRole('row')
    expect(within(rowsBefore[2]).getByText('Not reported')).toBeInTheDocument()
    expect(within(rowsBefore[2]).getByRole('cell', { name: 'Not reported' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: expandNameFor(reportedLog.message) }))

    await screen.findByText(/at handler/)
    const detailRow = screen
      .getAllByRole('row')
      .find((row) => within(row).queryAllByRole('cell').length === 1)
    if (!detailRow) throw new Error('expanded detail row not found')
    expect(within(detailRow).getByText(longSource)).toBeInTheDocument()
    expect(within(detailRow).getByText(longTenant)).toBeInTheDocument()
    expect(within(detailRow).getByText(longReporter)).toBeInTheDocument()
  })

  it('shows the empty state without a table', async () => {
    mockFetch([])

    renderWithIntl(<ErrorLogsClient />)

    expect(await screen.findByText('No errors found')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('refetches with the chosen filter query parameter', async () => {
    const fetchMock = mockFetch([firstLog])

    renderWithIntl(<ErrorLogsClient />)

    await screen.findByRole('table')
    fireEvent.change(screen.getByLabelText('Level'), { target: { value: 'error' } })

    await waitFor(() => {
      const lastInput = fetchMock.mock.calls.at(-1)?.[0]
      const url = new URL(String(lastInput), 'http://localhost')
      expect(url.searchParams.get('level')).toBe('error')
      expect(url.searchParams.get('includeStats')).toBe('true')
      expect(url.searchParams.get('page')).toBe('1')
    })
  })
})
