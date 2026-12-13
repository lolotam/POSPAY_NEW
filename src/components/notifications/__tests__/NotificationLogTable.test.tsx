/**
 * The table of the log of the notifications.
 *
 * The record of a send keeps what it kept, but the screen and the export of
 * the screen show the sentence of the public outcome: the answer of a
 * provider never becomes a display path for its diagnostics.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IntlTestProvider, renderWithIntl } from '@/test-utils/intl'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'

const FAILED_LOG = {
  id: 'log-1',
  channel: 'sms' as const,
  status: 'failed' as const,
  recipientContact: '+96550000001',
  recipientName: 'Ali',
  content: 'Hello',
  errorMessage: 'resend_api_error: the provider said no (internal marker)',
  createdAt: '2026-01-01T00:00:00.000Z',
}

let mockLogs: unknown[] = []

jest.mock('@/hooks', () => ({
  usePaginatedData: jest.fn(() => ({
    data: mockLogs,
    pagination: { page: 1, pageSize: 25, total: mockLogs.length, totalPages: 1 },
    loading: false,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    refresh: jest.fn(),
  })),
}))

import { NotificationLogTable } from '../NotificationLogTable'

describe('the table of the log of the notifications', () => {
  it('writes the headers in 11 pixels and the cells in 12 pixels on a phone', () => {
    renderWithIntl(<NotificationLogTable />)

    // The rule of the spec at the width of a phone: every column stays, the
    // table scrolls inside its box, and the letters are smaller.
    const header = screen.getByRole('columnheader', { name: 'Channel' })
    expect(header.className).toContain('text-[11px]')
    expect(header.className).toContain('xl:text-sm')

    const cell = screen.getByText('SMS')
    expect(cell.className).toContain('text-[12px]')
    expect(cell.className).toContain('xl:text-sm')
  })

  const originalCreateObjectURL = URL.createObjectURL
  const originalBlob = global.Blob

  /** The content of the file the export wrote. */
  let exported: string[] = []

  beforeEach(() => {
    mockLogs = [FAILED_LOG]
    exported = []
    URL.createObjectURL = jest.fn(() => 'blob:log')
    URL.revokeObjectURL = jest.fn()
    // The browser opens the file; the test reads the file instead.
    HTMLAnchorElement.prototype.click = jest.fn()
    global.Blob = class {
      constructor(parts: string[]) {
        exported.push(parts.join(''))
      }
    } as unknown as typeof Blob
  })

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL
    global.Blob = originalBlob
  })

  it('shows the sentence of the public outcome, never the answer of the provider', async () => {
    renderWithIntl(<NotificationLogTable />)

    await waitFor(() =>
      expect(screen.getByText('The message could not be sent.')).toBeInTheDocument(),
    )
    expect(screen.queryByText(/internal marker/)).toBeNull()
  })

  it('exports the sentence of the public outcome, never the answer of the provider', async () => {
    const user = userEvent.setup()
    renderWithIntl(<NotificationLogTable />)

    await waitFor(() =>
      expect(screen.getByText('The message could not be sent.')).toBeInTheDocument(),
    )

    await user.click(screen.getByRole('button', { name: 'Export CSV' }))

    expect(exported).toHaveLength(1)
    const csv = exported[0]

    expect(csv).toContain('The message could not be sent')
    expect(csv).not.toContain('internal marker')
  })
})

/**
 * Station 2.7 (2.7c, T030) — the relative time of the log.
 *
 * The unit of the shared policy, the language of the screen and one clock
 * for the whole list.
 */
describe('the relative time of the log of the notifications', () => {
  const CLOCK = new Date('2026-01-02T09:00:00Z')

  function tree(locale: 'ar' | 'en' = 'en') {
    return (
      <IntlTestProvider locale={locale}>
        <FormattingClockProvider referenceTime={CLOCK}>
          <NotificationLogTable />
        </FormattingClockProvider>
      </IntlTestProvider>
    )
  }

  it('writes the unit of the shared policy', () => {
    render(tree())

    expect(screen.getByText('1 day ago')).toBeInTheDocument()
  })

  it('writes the relative time in the language of the screen', () => {
    render(tree('ar'))

    expect(screen.getByText(/قبل/)).toBeInTheDocument()
    expect(screen.queryByText('1 day ago')).not.toBeInTheDocument()
  })

  it('reads one clock for the whole list', () => {
    jest.useFakeTimers()
    try {
      jest.setSystemTime(CLOCK)
      render(tree())
      expect(screen.getByText('1 day ago')).toBeInTheDocument()

      // The wall clock moves; the list keeps the reference of its rendering.
      jest.setSystemTime(new Date('2026-01-02T11:00:00Z'))
      fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'sent' } })

      expect(screen.getByText('1 day ago')).toBeInTheDocument()
      expect(screen.queryByText('2 days ago')).not.toBeInTheDocument()
    } finally {
      jest.useRealTimers()
    }
  })

  it('refreshes the reference for all rows when the log data changes', () => {
    jest.useFakeTimers()
    try {
      const recentLog = { ...FAILED_LOG, createdAt: '2026-01-02T08:57:00Z' }
      mockLogs = [recentLog]
      jest.setSystemTime(new Date('2026-01-02T10:00:00Z'))
      const { rerender } = render(tree())
      expect(screen.getByText('3 minutes ago')).toBeInTheDocument()

      mockLogs = [recentLog, { ...FAILED_LOG, id: 'log-2', createdAt: new Date().toISOString() }]
      rerender(tree())

      expect(screen.getByText('now')).toBeInTheDocument()
      expect(screen.getByText('1 hour ago')).toBeInTheDocument()
    } finally {
      jest.useRealTimers()
    }
  })
})
