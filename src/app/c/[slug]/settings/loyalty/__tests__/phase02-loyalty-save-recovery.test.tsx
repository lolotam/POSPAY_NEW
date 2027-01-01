import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import Page from '../page'

jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: jest.fn() }))
jest.mock('@/components/ui/toast', () => ({ toast: { error: jest.fn(), success: jest.fn() } }))

const company: CompanyContext = {
  tenantId: 'p02-loyalty', tenantSlug: 'p02', tenantName: 'Synthetic salon', businessType: 'salon',
  role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
}
const reply = (status: number, body: unknown) => ({ status, ok: status < 400, json: async () => body }) as Response

const originalFetch = globalThis.fetch

afterEach(() => { globalThis.fetch = originalFetch; jest.clearAllMocks() })

it('keeps unsaved loyalty edits after a refused save and reads the saved record on reopen', async () => {
  const saved = { id: 'existing', name: 'Saved salon points', collectionFactor: '2', minRedemptionPoints: 150 }
  const fetchMock = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (url !== '/api/loyalty-programs') throw Error('Unexpected request')
    if (init?.method === 'POST') return reply(409, { error: 'Rejected test save' })
    return reply(200, saved)
  })
  globalThis.fetch = fetchMock
  const user = userEvent.setup()
  const view = () => renderWithIntl(<CompanyContextProvider value={company}><Page /></CompanyContextProvider>)
  const old = view()
  const name = await screen.findByDisplayValue(saved.name)
  await user.clear(name)
  await user.type(name, 'Unsaved points draft')
  const save = screen.getByRole('button', { name: 'Save' })
  await user.click(save)
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
  expect(toast.success).not.toHaveBeenCalled()
  expect(name).toHaveValue('Unsaved points draft')
  expect(save).toBeEnabled()
  old.unmount()
  view()
  expect(await screen.findByDisplayValue(saved.name)).toBeVisible()
  expect(screen.queryByDisplayValue('Unsaved points draft')).not.toBeInTheDocument()
  expect(fetchMock.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['GET', 'POST', 'GET'])
})
