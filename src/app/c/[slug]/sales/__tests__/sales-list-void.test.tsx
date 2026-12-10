/**
 * The void of a sale that has a return (QA-047).
 *
 * A sale that has an active return is not voided (station 3.4, decision D5):
 * the mistake is corrected with a return, not with a void. The list does not
 * offer the action on such a sale and tells the reason, in the language of
 * the screen.
 */

import { cleanup, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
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

const RETURNED_SALE = {
  id: 'sale-1',
  invoiceNo: 'INV-000017',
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
  returnStatus: 'full',
  linkedReturns: [{ id: 'return-1', invoiceNo: 'RTN-000001', total: '-12.000' }],
  items: [],
}

const PLAIN_SALE = {
  ...RETURNED_SALE,
  id: 'sale-2',
  invoiceNo: 'INV-000016',
  returnStatus: 'none',
  linkedReturns: [],
}

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [RETURNED_SALE, PLAIN_SALE],
    pagination: { page: 1, pageSize: 20, total: 2, totalPages: 1 },
    loading: false,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    refresh: jest.fn(),
  }),
  useDateFormat: () => ({
    fDate: (value: string) => value,
    fDateTime: (value: string) => value,
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
}))

jest.mock('@/hooks/useCurrency', () => ({
  useCurrency: () => ({ currency: 'KWD' }),
}))

jest.mock('@/hooks/useExport', () => ({
  useExport: () => ({ exportData: jest.fn(), isExporting: false }),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({
    tenantSlug: 'test-shop',
    businessType: 'retail',
    currency: 'KWD',
  }),
}))

jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
}))

jest.mock('@/components/import-export/ExportDialog', () => ({
  ExportDialog: () => null,
}))

jest.mock('@/components/pos', () => ({
  SalesDashboard: () => null,
}))

/** The void action of the sale of an invoice. */
function voidButtonOf(invoiceNo: string): HTMLElement {
  const button = screen
    .getAllByRole('button')
    .find((candidate) => (candidate.getAttribute('aria-label') ?? '').includes(invoiceNo))
  if (!button) throw new Error(`no void action for ${invoiceNo}`)
  return button
}

beforeAll(() => {
  // jsdom does not know the entries of the performance timeline.
  if (typeof performance !== 'undefined' && !performance.getEntriesByType) {
    performance.getEntriesByType = () => []
  }
})

afterEach(() => {
  cleanup()
  jest.clearAllMocks()
})

describe('The list of the sales (RTL)', () => {
  it('does not offer the void of a sale that has an active return', async () => {
    renderWithIntl(<SalesPage />)

    await waitFor(() => expect(voidButtonOf('INV-000017')).toBeDisabled())
    expect(voidButtonOf('INV-000017')).toBeDisabled()
    expect(voidButtonOf('INV-000016')).not.toBeDisabled()
    expect(
      screen.getByText('This sale has an active return and cannot be voided'),
    ).toBeInTheDocument()
  })

  it('tells the reason of the blocked void in Arabic', async () => {
    renderWithIntl(<SalesPage />, { locale: 'ar' })

    await waitFor(() =>
      expect(
        screen.getByText('هذه العملية تحتوي على مرتجع نشط ولا يمكن إبطالها'),
      ).toBeInTheDocument(),
    )
    expect(voidButtonOf('INV-000017')).toBeDisabled()
  })
})
