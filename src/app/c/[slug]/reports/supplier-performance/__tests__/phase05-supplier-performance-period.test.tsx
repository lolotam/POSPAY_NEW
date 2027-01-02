import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import SupplierPerformancePage from '../page'

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/hooks/useFormatting', () => ({ useFormatting: () => ({
  formatMoney: (value: unknown) => String(value), formatCount: (value: unknown) => String(value),
}) }))
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantSlug: 'salon-test', currency: 'KWD' }),
}))

const initialFetch = global.fetch
const response = (data: unknown) => ({ ok: true, json: async () => data }) as Response
afterEach(() => { global.fetch = initialFetch })

it('S030 keeps the new empty period after the previous period responds late', async () => {
  let releaseOld!: (result: Response) => void
  const oldPeriod = new Promise<Response>((resolve) => { releaseOld = resolve })
  const requests: string[] = []
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    requests.push(url)
    if (url.includes('from=2026-10-01')) return oldPeriod
    if (url.includes('from=2026-11-01')) return response([])
    return response([])
  }) as jest.Mock

  const { container } = render(<SupplierPerformancePage />)
  await screen.findByText('messages.empty')
  const from = container.querySelector('input[type="date"]')!
  fireEvent.input(from, { target: { value: '2026-10-01' } })
  await waitFor(() => expect(requests.some((url) => url.includes('from=2026-10-01'))).toBe(true))
  fireEvent.input(from, { target: { value: '2026-11-01' } })
  await waitFor(() => expect(requests.some((url) => url.includes('from=2026-11-01'))).toBe(true))
  expect(await screen.findByText('messages.empty')).toBeInTheDocument()
  await act(async () => {
    releaseOld(response([{ id: 'old', name: 'Old supplier', totalOrders: 1, totalOrderValue: '5.000', totalInvoices: 1, totalPurchased: '5.000', outstandingBalance: '0.000' }]))
    await oldPeriod
  })
  expect(from).toHaveValue('2026-11-01')
  expect(screen.queryByText('Old supplier')).not.toBeInTheDocument()
})

it('S030 removes old results and reports failure when the current period cannot load', async () => {
  global.fetch = jest.fn(async (input: RequestInfo | URL) => String(input).includes('from=2026-11-01')
    ? { ok: false, status: 503 } as Response
    : response([{ id: 'old', name: 'Old supplier', totalOrders: 1, totalOrderValue: '5.000', totalInvoices: 1, totalPurchased: '5.000', outstandingBalance: '0.000' }])) as jest.Mock
  const { container } = render(<SupplierPerformancePage />)
  expect(await screen.findByText('Old supplier')).toBeInTheDocument()
  fireEvent.input(container.querySelector('input[type="date"]')!, { target: { value: '2026-11-01' } })
  expect(await screen.findByText('messages.loadFailed')).toBeInTheDocument()
  expect(screen.queryByText('Old supplier')).not.toBeInTheDocument()
})
