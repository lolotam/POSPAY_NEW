import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import SupplierPerformancePage from '../page'

const company: CompanyContext = {
  tenantId: 'company', tenantSlug: 'phase05', tenantName: 'Synthetic salon', businessType: 'salon',
  role: 'purchase_manager', isOwner: false, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
}
const supplier = (name: string) => ({
  id: name, name, totalOrders: 1, totalOrderValue: '12.000', totalInvoices: 1, totalPurchased: '12.000', outstandingBalance: '8.000',
})
const response = (rows: object[]) => ({ ok: true, json: async () => rows } as Response)
const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })

it('S030 retains the latest empty date range when an older supplier report finishes after it', async () => {
  let resolveOld!: (res: Response) => void
  const delayed = new Promise<Response>(resolve => { resolveOld = resolve })
  const fetchReport = jest.fn(async (input: RequestInfo | URL) => {
    const from = new URL(String(input), 'http://localhost').searchParams.get('from')
    if (from === '2026-12-01') return delayed
    if (from === '2026-12-02') return response([])
    return response([supplier('Unfiltered baseline supplier')])
  })
  global.fetch = fetchReport
  const { container } = renderWithIntl(<CompanyContextProvider value={company}><SupplierPerformancePage /></CompanyContextProvider>)
  expect(await screen.findByText('Unfiltered baseline supplier')).toBeInTheDocument()
  const from = container.querySelector<HTMLInputElement>('input[type="date"]')!
  fireEvent.input(from, { target: { value: '2026-12-01' } })
  await waitFor(() => expect(fetchReport).toHaveBeenCalledWith('/api/reports/supplier-performance?from=2026-12-01'))
  fireEvent.input(from, { target: { value: '2026-12-02' } })
  await waitFor(() => expect(fetchReport).toHaveBeenCalledWith('/api/reports/supplier-performance?from=2026-12-02'))
  await waitFor(() => expect(screen.queryByText('Unfiltered baseline supplier')).not.toBeInTheDocument())
  await act(async () => { resolveOld(response([supplier('Supplier from the superseded range')])); await delayed })
  expect(from).toHaveValue('2026-12-02')
  expect(screen.queryByText('Supplier from the superseded range')).not.toBeInTheDocument()
})
