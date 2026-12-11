/**
 * Station 1.9c.ii (review round 2): the money of a row of the list of the
 * sales for a person scoped to some branches.
 *
 * The server answers the money of the branches of the person (the applied part
 * of the receipts) and the real amount that is still due. The screen shows what
 * the server answered: it never subtracts the money of the branches from the
 * total of the sale, or a credit invoice of 100.000 that a return of 30.000
 * took down would show 96.000 still due instead of 70.000.
 */

import * as React from 'react'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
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

/**
 * A credit invoice of 100.000 of which 4.000 was paid in the branches of the
 * person (a receipt of 6.000 of which 4.000 settled the invoice) and that a
 * return of 30.000 took down: 70.000 is still due.
 */
const SCOPED_SALE = {
  id: 'sale-1',
  invoiceNo: 'INV-000020',
  customerId: 'cust-1',
  customerName: 'Customer One',
  customer: { id: 'cust-1', name: 'Customer One' },
  user: { fullName: 'Cashier' },
  subtotal: '100.000',
  discountAmount: '0.000',
  taxAmount: '0.000',
  total: '100.000',
  // The header of the sale is the sum of every branch, so a scoped person
  // never receives it.
  paidAmountInScope: '4.000',
  balanceDue: '70.000',
  status: 'pending',
  isReturn: false,
  paymentMethod: 'cash',
  createdAt: '2026-12-01T09:00:00.000Z',
  returnStatus: 'partial',
  linkedReturns: [{ id: 'return-1', invoiceNo: 'RTN-000002', total: '-30.000' }],
  items: [],
}

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [SCOPED_SALE],
    pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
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

describe('The list of the sales for a scoped person (RTL)', () => {
  it('shows the amount that is still due as the server computed it', async () => {
    renderWithIntl(<SalesPage />)
    await waitFor(() => expect(screen.getByText('INV-000020')).toBeInTheDocument())

    // 70.000 is still due: the return of 30.000 took the receivable of the
    // invoice down. The screen never subtracts the money of the branches of
    // the person from the total of the invoice.
    expect(screen.getAllByText(/70\.000/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/96\.000/)).toBeNull()
  })

  it('shows the money of the branches and the balance of the server in the row it opens', async () => {
    renderWithIntl(<SalesPage />)
    await waitFor(() => expect(screen.getByText('INV-000020')).toBeInTheDocument())

    fireEvent.click(screen.getByText('INV-000020'))

    expect(await screen.findByText('Paid in your branches:')).toBeInTheDocument()
    // The applied part of the receipt, not the 6.000 the cashier handed over.
    expect(screen.getAllByText('4.000').length).toBeGreaterThan(0)
    expect(screen.queryByText('6.000')).toBeNull()
    expect(screen.getByText('Balance Due:')).toBeInTheDocument()
  })
})
