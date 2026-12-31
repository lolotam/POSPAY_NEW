import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import errorsAr from '../../../../../../messages/ar/errors.json'
import salesAr from '../../../../../../messages/ar/sales.json'
import errorsEn from '../../../../../../messages/en/errors.json'
import salesEn from '../../../../../../messages/en/sales.json'
import SalesPage from '../page'

jest.mock('next/navigation', () => {
  const router = { replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }
  return {
    useRouter: () => router,
    usePathname: () => '/c/test-shop/sales',
    useSearchParams: () => new URLSearchParams(),
    useParams: () => ({ slug: 'test-shop' }),
  }
})

const SALE = {
  id: 'sale-2',
  invoiceNo: 'INV-000016',
  customerId: 'cust-1',
  customerName: 'Customer One',
  customer: { id: 'cust-1', name: 'Customer One' },
  user: { fullName: 'Cashier' },
  total: '12.000',
  paidAmount: '12.000',
  status: 'completed',
  isReturn: false,
  paymentMethod: 'cash',
  createdAt: '2026-12-01T09:00:00.000Z',
  returnStatus: 'none',
  linkedReturns: [],
  items: [],
}

jest.mock('@/hooks', () => {
  const noop = jest.fn()
  return {
    usePaginatedData: () => ({
      data: [SALE],
      pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
      loading: false,
      search: '',
      setSearch: noop,
      setPage: noop,
      setPageSize: noop,
      refresh: noop,
    }),
  }
})

jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD' }) }))
jest.mock('@/hooks/useExport', () => ({ useExport: () => ({ exportData: jest.fn(), isExporting: false }) }))
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantSlug: 'test-shop', businessType: 'retail', currency: 'KWD' }),
  useCompanyOptional: () => ({ tenantSlug: 'test-shop', businessType: 'retail', currency: 'KWD' }),
}))
jest.mock('@/components/import-export/ExportDialog', () => ({ ExportDialog: () => null }))
jest.mock('@/components/pos', () => ({ SalesDashboard: () => null }))

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  globalThis.CSS = { ...(globalThis.CSS || {}), supports: () => false } as typeof CSS
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: () => [] })
  }
})

const originalFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
afterEach(() => {
  if (originalFetch) Object.defineProperty(globalThis, 'fetch', originalFetch)
  else Reflect.deleteProperty(globalThis, 'fetch')
})

const CODE = 'SALE_HAS_ACCOUNTING_ALLOCATIONS'
const REFUSAL = {
  error: 'This sale has active accounting allocations and cannot be voided. The accountant must release the allocation first.',
  code: CODE,
  issue: { code: CODE },
}
const REASON = 'Duplicate invoice in the test fixture'
const SALES_URL = `/api/sales/${SALE.id}`
const REASONS_URL = '/api/cancellation-reasons?documentType=sales_invoice'
const CATALOGUES = { en: { errors: errorsEn, sales: salesEn }, ar: { errors: errorsAr, sales: salesAr } }

function jsonReply(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

it.each(['en', 'ar'] as const)('IV07-SALE-REFUSAL shows the %s allocation refusal in the sale-list dialog', async (locale) => {
  const { errors, sales } = CATALOGUES[locale]
  const request = jest.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (url === REASONS_URL && method === 'GET') return jsonReply(200, [{ reason: REASON }])
    if (url === SALES_URL && method === 'PUT') return jsonReply(409, REFUSAL)
    throw new Error(`Unexpected request: ${method} ${url}`)
  })
  globalThis.fetch = request

  const user = userEvent.setup()
  renderWithIntl(<SalesPage />, { locale })
  await user.click(await screen.findByRole('button', {
    name: sales.salesList.voidSale.replace('{invoiceNo}', SALE.invoiceNo),
  }))
  const cancellation = within(await screen.findByRole('dialog', { name: sales.salesList.voidSaleTitle }))
  await user.click(await cancellation.findByRole('button', { name: REASON }))
  await user.click(cancellation.getByRole('button', { name: sales.cancellation.cancel }))

  const expected = errors.codes[CODE]
  const refusal = await screen.findByRole('dialog', { name: sales.salesList.error, description: expected })
  expect(within(refusal).getByText(expected)).toBeVisible()
  if (locale === 'ar') expect(screen.queryByText(REFUSAL.error)).not.toBeInTheDocument()

  const writes = request.mock.calls.filter(([, init]) => init?.method === 'PUT')
  expect(writes).toEqual([[SALES_URL, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1' },
    body: JSON.stringify({ voidReason: REASON }),
  }]])
})
