import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import SerialNumbersPage from '../page'

jest.mock('next/navigation', () => ({ useParams: () => ({ slug: 'fixture' }) }))
jest.mock('@/hooks', () => ({
  useRealtimeData: jest.fn(),
  useDebouncedValue: (value: string) => value,
}))

const instant = '2026-01-01T21:05:00.000Z'
const originalFetch = global.fetch

afterEach(() => {
  global.fetch = originalFetch
})

it.each(['en', 'ar'] as const)('shows warranty dates and movement instants in %s', async (locale) => {
  global.fetch = jest.fn(async (url: string) => ({
    ok: true,
    json: async () => url.includes('/movements?')
      ? { data: [{ id: 'movement', toStatus: 'available', createdAt: instant }] }
      : { data: [{ id: 'serial', serialNumber: 'SN-001234', status: 'available', warrantyEndDate: '2026-01-03', createdAt: instant }] },
  })) as unknown as typeof fetch
  renderWithIntl(
    <CompanyContextProvider value={{
      tenantId: 'tenant', tenantSlug: 'fixture', tenantName: 'Fixture', businessType: 'retail',
      role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '24h', timezone: 'Asia/Kuwait',
    }}>
      <SerialNumbersPage />
    </CompanyContextProvider>,
    { locale },
  )

  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'SN-001234' } })
  const row = await screen.findByRole('row', { name: /SN-001234/ })
  expect(row).toHaveTextContent('03/01/2026')
  expect(row).toHaveTextContent('02/01/2026')
  const history = screen.getByRole('button', { name: /SN-001234/ })
  history.focus()
  await userEvent.keyboard('{Enter}')
  expect(history).toHaveAttribute('aria-expanded', 'true')
  expect(await screen.findByText('02/01/2026 00:05')).toBeVisible()
  expect(global.fetch).toHaveBeenCalledWith('/api/serial-numbers/serial/movements?pageSize=10')
})
