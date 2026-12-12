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


/**
 * A return of 30.000: the row shows the sign of the refund in front of the
 * amount of the return.
 */
const RETURN_SALE = {
  id: 'sale-2',
  invoiceNo: 'RTN-000002',
  customerId: 'cust-1',
  customerName: 'Customer One',
  customer: { id: 'cust-1', name: 'Customer One' },
  user: { fullName: 'Cashier' },
  subtotal: '-30.000',
  discountAmount: '0.000',
  taxAmount: '0.000',
  total: '-30.000',
  paidAmountInScope: '0.000',
  balanceDue: '0.000',
  status: 'completed',
  isReturn: true,
  paymentMethod: 'cash',
  createdAt: '2026-12-02T11:30:00.000Z',
  returnStatus: 'complete',
  linkedReturns: [],
  items: [],
}

/**
 * A sale of a wide amount: the row keeps every digit of it and groups the
 * whole part the way the language writes it.
 */
const WIDE_SALE = {
  id: 'sale-3',
  invoiceNo: 'INV-000021',
  customerId: 'cust-2',
  customerName: 'Customer Two',
  customer: { id: 'cust-2', name: 'Customer Two' },
  user: { fullName: 'Cashier' },
  subtotal: '1234567.890',
  discountAmount: '0.000',
  taxAmount: '0.000',
  total: '1234567.890',
  paidAmountInScope: '1234567.890',
  balanceDue: '0.000',
  status: 'completed',
  isReturn: false,
  paymentMethod: 'cash',
  createdAt: '2026-12-03T06:00:00.000Z',
  returnStatus: 'complete',
  linkedReturns: [],
  items: [],
}
jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [SCOPED_SALE, RETURN_SALE, WIDE_SALE],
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
    // The tenant reads DD/MM/YYYY, the 24-hour clock and the zone of Kuwait.
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '24h',
    timezone: 'Asia/Kuwait',
  }),
  useCompanyOptional: () => ({
    tenantSlug: 'test-shop',
    businessType: 'retail',
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '24h',
    timezone: 'Asia/Kuwait',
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

describe('The list of the sales of the tenant (station 2.7d)', () => {
  it('writes the date of the sale in the pattern and the clock of the tenant', async () => {
    renderWithIntl(<SalesPage />)
    await waitFor(() => expect(screen.getByText('INV-000020')).toBeInTheDocument())

    // The tenant reads DD/MM/YYYY and the 24-hour clock in the zone of
    // Kuwait: 09:00 UTC of the 1st of December is 12:00 of Kuwait.
    expect(screen.getByText('01/12/2026 12:00')).toBeInTheDocument()
    expect(screen.getByText('02/12/2026 14:30')).toBeInTheDocument()
    // The stored instant is never written as it is stored.
    expect(screen.queryByText(/2026-12-01T09:00/)).toBeNull()
  })

  it('keeps the identifiers of the sale, of the customer and of the cashier as they are stored', async () => {
    renderWithIntl(<SalesPage />)
    await waitFor(() => expect(screen.getByText('INV-000020')).toBeInTheDocument())

    expect(screen.getByText('INV-000020')).toBeInTheDocument()
    // The number of the return is also the one the list of the linked returns names.
    expect(screen.getAllByText('RTN-000002').length).toBeGreaterThan(0)
    // The name of the customer and the name of the cashier stay side by side,
    // exactly as the server sent them.
    expect(screen.getAllByText('Customer One | Cashier').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Customer Two | Cashier').length).toBeGreaterThan(0)
  })

  it('writes the money of the row with the sign of the refund and the grouping of the language', async () => {
    renderWithIntl(<SalesPage />)
    await waitFor(() => expect(screen.getByText('INV-000020')).toBeInTheDocument())

    // The return carries the sign of the refund in front of the amount.
    expect(screen.getByText('-KWD 30.000')).toBeInTheDocument()
    expect(screen.getByText('Refund')).toBeInTheDocument()
    // The wide amount keeps every digit and is grouped by the language.
    expect(screen.getAllByText('KWD 1,234,567.890').length).toBeGreaterThan(0)
  })

  it('writes the same date and the same money in Arabic, with the digits of the product', async () => {
    renderWithIntl(<SalesPage />, { locale: 'ar' })
    await waitFor(() => expect(screen.getByText('INV-000020')).toBeInTheDocument())

    // The pattern and the clock of the tenant decide, not the language.
    expect(screen.getByText('01/12/2026 12:00')).toBeInTheDocument()
    // The digits of the product are the Latin ones (decision D1).
    expect(screen.getAllByText('KWD 1,234,567.890').length).toBeGreaterThan(0)
  })
})
