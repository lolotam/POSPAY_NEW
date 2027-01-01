import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import errorsAr from '../../../../../../messages/ar/errors.json'
import errorsEn from '../../../../../../messages/en/errors.json'
import salesAr from '../../../../../../messages/ar/sales.json'
import salesEn from '../../../../../../messages/en/sales.json'
import uiAr from '../../../../../../messages/ar/ui.json'
import uiEn from '../../../../../../messages/en/ui.json'
import SalesPage from '../page'

const mockRefresh = jest.fn()
const mockPending = jest.fn()
const mockSale = {
  id: 'phase08-sale', invoiceNo: 'INV-0801', total: '2.500', paidAmount: '1.000', status: 'partial', isReturn: false,
  customerId: 'customer', customer: { id: 'customer', name: 'Customer' }, customerName: 'Customer', user: { fullName: 'Cashier' },
  paymentMethod: 'credit', createdAt: '2026-12-30T12:00:00Z', returnStatus: 'none', linkedReturns: [], items: [],
}

jest.mock('next/navigation', () => {
  const router = { replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }
  return { useRouter: () => router, useParams: () => ({ slug: 'p08' }), usePathname: () => '/c/p08/sales', useSearchParams: () => new URLSearchParams() }
})
jest.mock('@/hooks', () => {
  const noop = jest.fn()
  return { usePaginatedData: ({ defaultPageSize }: { defaultPageSize?: number }) => ({
    data: [mockSale], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }, loading: false,
    search: '', setSearch: noop, setPage: noop, setPageSize: noop, refresh: defaultPageSize === 1 ? mockPending : mockRefresh,
  }) }
})
jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD' }) }))
jest.mock('@/hooks/useExport', () => ({ useExport: () => ({ exportData: jest.fn(), isExporting: false }) }))
jest.mock('@/components/providers/CompanyContextProvider', () => {
  const company = { tenantSlug: 'p08', businessType: 'salon', currency: 'KWD' }
  return { useCompany: () => company, useCompanyOptional: () => company }
})
jest.mock('@/components/import-export/ExportDialog', () => ({ ExportDialog: () => null }))
jest.mock('@/components/pos', () => ({ SalesDashboard: () => null }))

const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function () { return !this.closest('[hidden]') && getComputedStyle(this).display !== 'none' }
  globalThis.CSS = { ...globalThis.CSS, supports: () => false } as typeof CSS
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  if (!performance.getEntriesByType) Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: () => [] })
})
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'fetch', original)
  else Reflect.deleteProperty(globalThis, 'fetch')
  jest.clearAllMocks()
})

it.each(['ar', 'en'] as const)('S019: %s keeps the failed void open and refreshes both views only on a successful retry after release', async locale => {
  const sales = locale === 'ar' ? salesAr : salesEn
  const ui = locale === 'ar' ? uiAr : uiEn
  const code = 'SALE_HAS_ACCOUNTING_ALLOCATIONS'
  const refusal = (locale === 'ar' ? errorsAr : errorsEn).codes[code]
  const reason = 'Duplicate receipt'
  const url = `/api/sales/${mockSale.id}`
  const writes: unknown[] = []
  let released = false
  const reply = (status: number, body: unknown) => ({ status, ok: status === 200, json: async () => body }) as Response
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === '/api/cancellation-reasons?documentType=sales_invoice') return reply(200, [{ reason }])
    if (String(input) !== url || init?.method !== 'PUT') throw new Error('Unexpected request')
    writes.push(JSON.parse(String(init.body)))
    return released ? reply(200, { id: mockSale.id, status: 'void' })
      : reply(409, { code, issue: { code }, error: 'Internal accounting refusal' })
  })
  const user = userEvent.setup()
  renderWithIntl(<div dir={locale === 'ar' ? 'rtl' : 'ltr'}><SalesPage /></div>, { locale })
  await user.click(await screen.findByRole('button', { name: sales.salesList.voidSale.replace('{invoiceNo}', mockSale.invoiceNo) }))
  const modal = within(await screen.findByRole('dialog', { name: sales.salesList.voidSaleTitle }))
  await user.click(await modal.findByRole('button', { name: reason }))
  const submit = () => modal.getByRole('button', { name: sales.cancellation.cancel })
  await user.click(submit())
  const denied = await screen.findByRole('dialog', { name: sales.salesList.error, description: refusal })
  expect(screen.queryByText('Internal accounting refusal')).not.toBeInTheDocument()
  expect(screen.queryByText(sales.salesList.voidedTitle)).not.toBeInTheDocument()
  expect(mockRefresh).not.toHaveBeenCalled()
  expect(mockPending).not.toHaveBeenCalled()
  await user.click(within(denied).getByRole('button', { name: ui.dialog.ok }))
  await waitFor(() => expect(denied).not.toBeInTheDocument())
  expect(writes).toEqual([{ voidReason: reason }])
  released = true
  await user.click(submit())
  const success = await screen.findByRole('dialog', { name: sales.salesList.voidedTitle })
  expect(within(success).getByText(sales.salesList.voidedMessage.replace('{invoiceNo}', mockSale.invoiceNo))).toBeVisible()
  expect(writes).toEqual([{ voidReason: reason }, { voidReason: reason }])
  expect(mockRefresh).toHaveBeenCalledTimes(1)
  expect(mockPending).toHaveBeenCalledTimes(1)
  expect(screen.queryByText(refusal)).not.toBeInTheDocument()
}, 15000)
