import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SmsLogPage from '@/app/c/[slug]/settings/notifications/sms-log/page'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import ar from '../../../../messages/ar/notificationSettings.json'
import en from '../../../../messages/en/notificationSettings.json'
import { NotificationLogTable } from '../NotificationLogTable'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'phase03-04' }),
  usePathname: () => '/c/phase03-04/settings/notifications',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
jest.mock('@/hooks', () => ({ usePaginatedData: jest.requireActual('@/hooks/usePaginatedData').usePaginatedData }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ isRealtime: false }) }))

beforeAll(() => {
  // The real dialog needs browser APIs that jsdom does not implement.
  Element.prototype.getAnimations ??= () => []
  HTMLElement.prototype.checkVisibility ??= function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS ??= {} as typeof CSS
  global.CSS.supports ??= () => false
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: () => [] })
  }
})

const originalFetch = global.fetch
const company: CompanyContext = {
  tenantId: 'company-test-03', tenantSlug: 'phase03-04', tenantName: 'QA Salon', businessType: 'salon',
  role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h',
}
const old = 'QA 03-04 previous unfiltered row'
const current = 'QA 03-04 selected failed row'

afterEach(() => { global.fetch = originalFetch })

function deferredReply() {
  let release!: (response: Response) => void
  const response = new Promise<Response>((resolve) => { release = resolve })
  return { response, release }
}

function rowResponse(content: string, status: string, pageSize: number) {
  const data = [{
    id: status, channel: 'sms', status, content, createdAt: '2027-01-01T10:00:00Z',
    recipientContact: '00003104', recipientName: 'QA 03-04', segments: 1,
  }]
  return { ok: true, status: 200, json: async () => ({ data, pagination: { page: 1, total: 1, totalPages: 1, pageSize } }) } as Response
}

describe.each([{ locale: 'ar', labels: ar }, { locale: 'en', labels: en }] as const)(
  '$locale notification status filters',
  ({ locale, labels }) => {
    it.each([
      { name: 'company log', path: '/api/notification-logs' },
      { name: 'SMS log', path: '/api/sms-log' },
    ])('keeps the filtered $name when the previous unfiltered request arrives last', async ({ path }) => {
      const previous = deferredReply()
      const statuses: string[] = []
      let previousPageSize = 0
      global.fetch = jest.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
        const url = new URL(String(input), 'https://salon.example.invalid')
        if (url.pathname !== path || (options?.method ?? 'GET') !== 'GET') throw new Error('Unexpected mocked log request')
        const status = url.searchParams.get('status') ?? ''
        const pageSize = Number(url.searchParams.get('pageSize'))
        statuses.push(status)
        if (status === '') {
          previousPageSize = pageSize
          return previous.response
        }
        if (status === 'failed') return rowResponse(current, 'failed', pageSize)
        throw new Error('Unexpected status filter')
      })
      const isSms = path === '/api/sms-log'
      const displayed = (content: string) => isSms ? content : `${content}...`
      renderWithIntl(<CompanyContextProvider value={company}>
        {isSms ? <SmsLogPage /> : <NotificationLogTable />}
      </CompanyContextProvider>, { locale })
      await waitFor(() => expect(statuses).toEqual(['']))

      const filter = screen.getByRole('combobox', { name: isSms ? labels.smsLog.status : labels.logs.filterStatus })
      fireEvent.change(filter, { target: { value: 'failed' } })
      expect(await screen.findByText(displayed(current))).toBeVisible()
      expect(statuses).toEqual(['', 'failed'])
      await act(async () => { previous.release(rowResponse(old, 'sent', previousPageSize)) })

      expect(filter).toHaveValue('failed')
      expect(screen.queryByText(displayed(old))).toBeNull()
      expect(screen.getByText(displayed(current))).toBeVisible()
    })
  },
)

describe.each([
  { locale: 'ar', labels: ar, detailsName: (recipient: string) => `فتح تفاصيل الرسالة لـ ${recipient}` },
  { locale: 'en', labels: en, detailsName: (recipient: string) => `Open SMS details for ${recipient}` },
] as const)('$locale SMS log keyboard details', ({ locale, labels, detailsName }) => {
  it('opens the message of the focused row and keeps the active filter on close', async () => {
    const user = userEvent.setup()
    const rows = [
      { recipientName: 'QA Recipient A', content: 'QA first failed SMS', key: '{Enter}' },
      { recipientName: 'QA Recipient B', content: 'QA second failed SMS', key: ' ' },
    ]
    const fetchLogs = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(rowResponse(old, 'sent', 20))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: rows.map(({ recipientName, content }, index) => ({
            id: `qa-failed-${index}`, channel: 'sms', status: 'failed', content,
            recipientContact: `0000310${index}`, recipientName, segments: 1, createdAt: '2027-01-01T10:00:00Z',
          })),
          pagination: { page: 1, total: rows.length, totalPages: 1, pageSize: 20 },
        }),
      } as Response)
    global.fetch = fetchLogs
    renderWithIntl(
      <CompanyContextProvider value={company}><SmsLogPage /></CompanyContextProvider>,
      { locale },
    )

    expect(await screen.findByText(old)).toBeVisible()
    const filter = screen.getByRole('combobox', { name: labels.smsLog.status })
    fireEvent.change(filter, { target: { value: 'failed' } })
    expect(await screen.findByText(rows[0].content)).toBeVisible()
    expect(screen.queryByText(old)).not.toBeInTheDocument()

    for (const entry of rows) {
      const row = screen.getByRole('row', { name: new RegExp(entry.recipientName) })
      const action = within(row).getByRole('button', { name: detailsName(entry.recipientName) })
      expect(action.tagName).toBe('BUTTON')
      expect(action).toBeEnabled()
      action.focus()
      expect(action).toHaveFocus()
      await user.keyboard(entry.key)

      const dialog = await screen.findByRole('dialog', { name: labels.smsLog.detailsTitle })
      expect(within(dialog).getByText(entry.content, { exact: true })).toBeVisible()
      expect(within(dialog).getByText(`(${entry.recipientName})`)).toBeVisible()
      for (const other of rows) {
        if (other !== entry) expect(within(dialog).queryByText(other.content)).not.toBeInTheDocument()
      }

      await user.click(within(dialog).getByRole('button', { name: labels.common.close }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: labels.smsLog.detailsTitle })).not.toBeInTheDocument())
      expect(filter).toHaveValue('failed')
      expect(screen.queryByText(old)).not.toBeInTheDocument()
    }

    expect(fetchLogs.mock.calls.map(([url]) => url)).toEqual([
      '/api/sms-log?page=1&pageSize=20',
      '/api/sms-log?page=1&pageSize=20&status=failed',
    ])
  })
})

it('hides old SMS rows and totals on failure and retries the same filter', async () => {
  const failed = deferredReply()
  const fetchLogs = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockResolvedValueOnce(rowResponse(old, 'sent', 20))
    .mockReturnValueOnce(failed.response)
    .mockResolvedValueOnce(rowResponse(current, 'failed', 20))
  global.fetch = fetchLogs
  renderWithIntl(<CompanyContextProvider value={company}><SmsLogPage /></CompanyContextProvider>)

  expect(await screen.findByText(old)).toBeVisible()
  expect(screen.getByText('1-1 / 1')).toBeVisible()
  fireEvent.change(screen.getByRole('combobox', { name: en.smsLog.status }), { target: { value: 'failed' } })
  expect(screen.queryByText(old)).not.toBeInTheDocument()
  expect(screen.queryByText('1-1 / 1')).not.toBeInTheDocument()
  await act(async () => { failed.release({ ok: false, status: 503 } as Response) })
  expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong')
  expect(screen.queryByText(old)).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByText(current)).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(fetchLogs.mock.calls.map(([url]) => url)).toEqual([
    '/api/sms-log?page=1&pageSize=20',
    '/api/sms-log?page=1&pageSize=20&status=failed',
    '/api/sms-log?page=1&pageSize=20&status=failed',
  ])
})
