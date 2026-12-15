/**
 * The list of the sales shows the methods an invoice really received
 * (fix round 2, R20).
 *
 * The header of a sale carries ONE method, so an invoice that was settled with
 * several tenders (3.000 in cash and 2.000 on a card) said only "cash" in the
 * list. The server answers the methods that were really received, and the row
 * names them: the label of a split, and the methods themselves under it.
 */

import * as React from 'react'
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

/**
 * An invoice that was settled with two tenders: 3.000 in cash and 2.000 on a
 * card. Its header says "cash", because the header carries one method only.
 */
const SPLIT_SALE = {
  id: 'sale-1',
  invoiceNo: 'INV-000030',
  customerId: 'cust-1',
  customerName: 'Customer One',
  customer: { id: 'cust-1', name: 'Customer One' },
  user: { fullName: 'Cashier' },
  subtotal: '5.000',
  discountAmount: '0.000',
  taxAmount: '0.000',
  total: '5.000',
  paidAmount: '5.000',
  balanceDue: '0.000',
  status: 'completed',
  isReturn: false,
  paymentMethod: 'cash',
  paymentMethods: ['cash', 'card'],
  createdAt: '2026-12-01T09:00:00.000Z',
  returnStatus: 'none',
  linkedReturns: [],
  items: [],
}

/**
 * An invoice that was paid before the tenders existed: it carries no payment
 * row at all, so the method of its header is all there is.
 */
const OLD_SALE = {
  ...SPLIT_SALE,
  id: 'sale-2',
  invoiceNo: 'INV-000029',
  paymentMethod: 'card',
  paymentMethods: [],
}

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [SPLIT_SALE, OLD_SALE],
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
  if (typeof performance !== 'undefined' && !performance.getEntriesByType) {
    performance.getEntriesByType = () => []
  }
})

afterEach(() => {
  cleanup()
  jest.clearAllMocks()
})

describe('The methods of an invoice in the list of the sales', () => {
  it('names the split of an invoice that was paid with several tenders', async () => {
    renderWithIntl(<SalesPage />)
    await waitFor(() => expect(screen.getByText('INV-000030')).toBeInTheDocument())

    expect(screen.getByText('Split')).toBeInTheDocument()
    // The methods of the split are written under the badge.
    expect(screen.getAllByText('Cash + Card').length).toBeGreaterThan(0)
  })

  it('keeps the method of the header of an invoice that carries no payment row', async () => {
    renderWithIntl(<SalesPage />)
    await waitFor(() => expect(screen.getByText('INV-000029')).toBeInTheDocument())

    expect(screen.getByText('Card')).toBeInTheDocument()
    // Only the invoice that was really split says so: the old one keeps the
    // method of its header.
    expect(screen.getAllByText('Split')).toHaveLength(1)
  })

  it('writes the split in Arabic too', async () => {
    renderWithIntl(<SalesPage />, { locale: 'ar' })
    await waitFor(() => expect(screen.getByText('INV-000030')).toBeInTheDocument())

    expect(screen.getByText('مقسّم')).toBeInTheDocument()
    expect(screen.getAllByText('نقداً + بطاقة').length).toBeGreaterThan(0)
  })
})

it.each(['ar','en'] as const)('shows the original cash receipt beside its final invoice in %s',async locale=>{
 const receipt='OFF-ABC123-000042'
 const cash={...OLD_SALE,paymentMethod:'cash',paymentMethods:['cash'],offlineReceiptNo:receipt}
 const prior={...OLD_SALE}
 try{
   Object.assign(OLD_SALE,cash)
   renderWithIntl(<SalesPage/>,{locale})
   const invoice=await screen.findByText('INV-000029')
   expect(screen.getByText(receipt).closest('span')).toHaveTextContent(locale==='ar'?'إيصال دون اتصال':'Offline receipt')
   expect(invoice.parentElement?.parentElement).toContainElement(screen.getByText(receipt))
 }finally{
   Object.assign(OLD_SALE,prior,{offlineReceiptNo:undefined})
 }
})
