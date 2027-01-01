import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import ar from '../../../../../../../messages/ar/settings.json'
import en from '../../../../../../../messages/en/settings.json'
import Page from '../page'

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ isRealtime: false, isConnected: false }) }))

const company: CompanyContext = {
  tenantId: 'p01-logs', tenantSlug: 'p01', tenantName: 'Synthetic salon', businessType: 'salon',
  role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
}
const originalFetch = globalThis.fetch
const log = { id: 'p01-log', level: 'warning', source: 'frontend', message: 'Synthetic display marker', createdAt: '2027-01-01T00:00:00Z' }

afterEach(() => { globalThis.fetch = originalFetch })

it.each([['en', en], ['ar', ar]] as const)('shows a real empty list rather than a stale warning after filtering (%s)', async (locale, messages) => {
  const select = messages.aiLogs.filters.level
  const requests = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname !== '/api/ai/error-logs' || (init?.method && init.method !== 'GET')) throw Error('Unexpected non-read request')
    const data = url.searchParams.get('level') === 'error' ? [] : [log]
    const stats = { total24h: 1, unresolvedCount: 1, userReportsCount: 0, frontendCount: 1, systemCount: 0 }
    return { ok: true, headers: new Headers(), json: async () => ({ data, stats, pagination: {
      page: 1, pageSize: 25, total: data.length, totalPages: 1,
    } }) } as Response
  })
  globalThis.fetch = requests
  renderWithIntl(<CompanyContextProvider value={company}><Page /></CompanyContextProvider>, { locale })
  expect(await screen.findByText(log.message)).toBeVisible()
  const filter = screen.getByRole('combobox', { name: select })
  fireEvent.change(filter, { target: { value: 'error' } })
  expect(await screen.findByText(messages.aiLogs.empty)).toBeVisible()
  expect(screen.queryByText(log.message)).not.toBeInTheDocument()
  expect(screen.queryByText(messages.aiLogs.loadError)).not.toBeInTheDocument()
  expect(filter).toHaveValue('error')
  expect(requests.mock.calls.some(([input]) => new URL(String(input), 'http://localhost').searchParams.get('level') === 'error')).toBe(true)
  fireEvent.change(filter, { target: { value: '' } })
  await waitFor(() => expect(screen.getByText(log.message)).toBeVisible())
  expect(screen.queryByText(messages.aiLogs.empty)).not.toBeInTheDocument()
  expect(requests.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true)
})
