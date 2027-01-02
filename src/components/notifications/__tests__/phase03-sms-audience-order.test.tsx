import { act, fireEvent, screen } from '@testing-library/react'
import SmsCenterPage from '@/app/c/[slug]/settings/notifications/sms-center/page'
import { renderWithIntl } from '@/test-utils/intl'
import en from '../../../../messages/en/notificationSettings.json'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'phase03-04' }),
  useRouter: () => ({ back: jest.fn() }),
}))
jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false }),
}))

const originalFetch = global.fetch

afterEach(() => {
  global.fetch = originalFetch
})

function jsonResponse(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as Response
}

it('keeps the selected SMS audience and count when an older audience read finishes', async () => {
  const labels = en.smsCenter
  const manualNumber = '+96500003101'
  const oldCustomers = [
    { name: 'Synthetic customer A', phone: '+96500003102' },
    { name: 'Synthetic customer B', phone: '+96500003103' },
  ]
  let resolveCustomers!: (response: Response) => void
  const customersResponse = new Promise<Response>(resolve => {
    resolveCustomers = resolve
  })
  const fetchMock = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const url = String(input)
    if (method === 'GET' && url === '/api/sms-settings') {
      return Promise.resolve(jsonResponse({ isEnabled: false, genericApiUrl: '' }))
    }
    if (method === 'GET' && url === '/api/customers?all=true') {
      return customersResponse
    }
    throw new Error('Unexpected request in the SMS audience test')
  })
  global.fetch = fetchMock

  renderWithIntl(<SmsCenterPage />, { locale: 'en' })
  const audience = screen.getByRole('combobox')
  fireEvent.change(audience, { target: { value: 'customers' } })
  const loadCustomers = screen.getByRole('button', { name: labels.getReceivers })
  fireEvent.click(loadCustomers)
  expect(loadCustomers).toBeDisabled()

  fireEvent.change(audience, { target: { value: 'manual' } })
  fireEvent.change(screen.getByPlaceholderText('+965 5000 0000'), { target: { value: manualNumber } })
  fireEvent.click(screen.getByRole('button', { name: labels.add }))
  fireEvent.change(screen.getByPlaceholderText(labels.messagePlaceholder), { target: { value: 'Audience preview' } })
  const readCount = () => screen.getByText(labels.totalSms).nextElementSibling?.textContent

  expect(audience).toHaveValue('manual')
  expect(screen.getByText(manualNumber)).toBeVisible()
  expect(readCount()).toBe('1')

  await act(async () => {
    resolveCustomers(jsonResponse({ data: oldCustomers }))
    await customersResponse
  })

  expect(fetchMock.mock.calls.map(([url, init]) => [String(url), init?.method ?? 'GET'])).toEqual([
    ['/api/sms-settings', 'GET'],
    ['/api/customers?all=true', 'GET'],
  ])
  expect(audience).toHaveValue('manual')
  expect({
    manualRecipientVisible: screen.queryByText(manualNumber) !== null,
    oldCustomersVisible: oldCustomers.filter(({ phone }) => screen.queryByText(phone) !== null).length,
    totalSms: readCount(),
  }).toEqual({ manualRecipientVisible: true, oldCustomersVisible: 0, totalSms: '1' })
})
