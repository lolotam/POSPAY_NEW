import { fireEvent, screen, waitFor } from '@testing-library/react'
import SmsCenterPage from '@/app/c/[slug]/settings/notifications/sms-center/page'
import { renderWithIntl } from '@/test-utils/intl'
import ar from '../../../../messages/ar/notificationSettings.json'
import en from '../../../../messages/en/notificationSettings.json'

const mockBack = jest.fn()
jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'phase03-04' }),
  useRouter: () => ({ back: mockBack }),
}))
jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false }),
}))

const originalFetch = global.fetch
const recipient = { name: 'QA 03-04', phone: '+96500003104' }

afterEach(() => {
  global.fetch = originalFetch
  mockBack.mockReset()
})

it.each([{ locale: 'ar', labels: ar }, { locale: 'en', labels: en }] as const)(
  '$locale leaves a prepared SMS draft without dispatching',
  async ({ locale, labels }) => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const url = String(input)
      const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response
      if (method === 'GET' && url === '/api/sms-settings') {
        return json({ isEnabled: true, genericApiUrl: 'https://sms.example.invalid/send' })
      }
      if (method === 'GET' && url === '/api/customers?all=true') {
        return json({ data: [recipient, { name: 'No contact', phone: null }] })
      }
      throw new Error('Unexpected mocked SMS center request')
    })
    global.fetch = fetchMock
    const view = renderWithIntl(<SmsCenterPage />, { locale })
    mockBack.mockImplementation(() => view.unmount())

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'customers' } })
    fireEvent.click(screen.getByRole('button', { name: labels.smsCenter.getReceivers }))
    expect(await screen.findByText(recipient.phone)).toBeVisible()
    expect(screen.queryByText('No contact')).toBeNull()
    fireEvent.change(screen.getByPlaceholderText(labels.smsCenter.messagePlaceholder), { target: { value: 'معاينة 03-04' } })
    await waitFor(() => expect(screen.getByRole('button', { name: labels.smsCenter.send })).toBeEnabled())

    fireEvent.click(screen.getByRole('button', { name: labels.common.back }))
    expect(mockBack).toHaveBeenCalledTimes(1)
    expect(screen.queryByPlaceholderText(labels.smsCenter.messagePlaceholder)).toBeNull()
    expect(fetchMock.mock.calls.map(([url, init]) => [String(url), init?.method ?? 'GET'])).toEqual([
      ['/api/sms-settings', 'GET'], ['/api/customers?all=true', 'GET'],
    ])
  },
)
