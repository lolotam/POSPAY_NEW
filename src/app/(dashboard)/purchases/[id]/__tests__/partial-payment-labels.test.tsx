/**
 * Station 1.9c.ii, Part B (R-B6): what the screen of a purchase says about
 * the money when the person is scoped to some branches.
 *
 * The server answers a scoped person the rows of the invoice and a flag that
 * says the figures are partial. The screen has to label the figure it shows,
 * so the person never reads the money of their branches as the money of the
 * company, and must not show the total of a voucher.
 */

import { screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import PurchaseDetailPage from '../page'

// The permission hooks of the screen read the session of next-auth, which
// ships ESM: the session of a test is always empty.
jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

// The permission helpers of the roles module import the server runtime, which
// jsdom does not provide; the screen itself never calls it.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn(), back: jest.fn() }),
  usePathname: () => '/purchases/purchase-1',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: 'purchase-1' }),
}))

// The realtime hook calls the fetcher once on mount; no socket is opened in a
// test.
jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (callback: () => unknown) => {
    const { useEffect } = jest.requireActual('react')
    useEffect(() => {
      void callback()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
  },
  useRealtimeDataMultiple: () => {},
  useRealtimeDataDocument: () => {},
}))

// The warnings of the screen are an AI call; the test needs no warning.
jest.mock('@/hooks/useSmartWarnings', () => ({
  useSmartWarnings: () => ({
    warnings: [],
    loading: false,
    checkWarnings: jest.fn(async () => []),
    clearWarnings: jest.fn(),
  }),
}))

// jsdom lacks the APIs the components of the screen use.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'manager',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const PURCHASE = {
  id: 'purchase-1',
  purchaseNo: 'PI-1',
  purchaseOrderId: null,
  purchaseOrderNo: null,
  supplierId: 'supplier-1',
  supplierName: 'Supplier',
  warehouseId: 'warehouse-1',
  warehouseName: 'WH',
  costCenterId: null,
  supplierInvoiceNo: null,
  supplierBillDate: null,
  paymentTerm: 'cash',
  subtotal: '100.000',
  taxAmount: '0.000',
  total: '100.000',
  paidAmount: '40.000',
  status: 'partial',
  notes: null,
  isReturn: false,
  createdBy: null,
  createdByName: 'Buyer',
  cancellationReason: null,
  cancelledAt: null,
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
  items: [
    {
      id: 'item-row-1',
      itemId: 'item-1',
      itemName: 'Item',
      itemSku: null,
      itemBarcode: null,
      itemOemPartNumber: null,
      itemPluCode: null,
      quantity: '1',
      unitPrice: '100.000',
      tax: '0.000',
      total: '100.000',
    },
  ],
  payments: [
    {
      id: 'payment-1',
      amount: '40.000',
      paymentMethod: 'cash',
      paymentReference: null,
      notes: null,
      paidAt: '2026-12-10T10:00:00.000Z',
      createdByName: 'Buyer',
    },
  ],
}

/** The answer of the payments route to a person scoped to some branches. */
const SCOPED_PAYMENTS = {
  payments: [],
  // The server omits the total of the voucher; the screen must not show it
  // even when an answer carries one.
  paymentEntries: [
    {
      id: 'pe-ref-1',
      paymentEntryId: 'pe-1',
      entryNumber: 'PE-1',
      paymentType: 'pay',
      postingDate: '2026-12-10',
      status: 'submitted',
      allocatedAmount: '10.000',
      paidAmount: '40.000',
      createdAt: '2026-12-10T10:00:00.000Z',
    },
  ],
  journalEntryAllocations: [],
  scope: { mode: 'scoped', partial: true },
}

/** The answer of the payments route to a company person. */
const COMPANY_PAYMENTS = {
  payments: [],
  paymentEntries: [
    {
      id: 'pe-ref-1',
      paymentEntryId: 'pe-1',
      entryNumber: 'PE-1',
      paymentType: 'pay',
      postingDate: '2026-12-10',
      status: 'submitted',
      allocatedAmount: '10.000',
      paidAmount: '40.000',
      createdAt: '2026-12-10T10:00:00.000Z',
    },
  ],
  journalEntryAllocations: [],
}

const fetchMock = jest.fn()

function answer(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as unknown as Response
}

function mockFetch(paymentsAnswer: unknown, purchaseAnswer: unknown = PURCHASE) {
  fetchMock.mockImplementation(async (input: unknown) => {
    const url = typeof input === 'string' ? input : String(input)
    if (url.startsWith('/api/purchases/purchase-1/payments')) return answer(paymentsAnswer)
    if (url.startsWith('/api/purchases/purchase-1')) return answer(purchaseAnswer)
    // The lists of the screen (warehouses, categories, cost centers,
    // attachments, comments).
    return answer([])
  })
  global.fetch = fetchMock as unknown as typeof fetch
}

function renderPage() {
  return renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <PurchaseDetailPage />
    </CompanyContextProvider>,
  )
}

beforeEach(() => {
  fetchMock.mockReset()
})

describe('Station 1.9c.ii: the money of a purchase on the screen of the purchase', () => {
  it('labels the figure of a scoped person and hides the total of the voucher', async () => {
    mockFetch(SCOPED_PAYMENTS, { ...PURCHASE, payments: [] })
    renderPage()

    // The figure of the branches of the person carries its own label.
    const totalPaidLabel = await screen.findByText('Total Paid in your branches')
    expect(totalPaidLabel).toBeInTheDocument()
    expect(screen.queryByText('Total Paid')).toBeNull()

    // The scoped figure (10.000) is shown next to the label, not the company paidAmount (40.000).
    const totalPaidRow = totalPaidLabel.parentElement
    expect(totalPaidRow).not.toBeNull()
    expect(within(totalPaidRow as HTMLElement).getByText('10.000')).toBeInTheDocument()
    expect(within(totalPaidRow as HTMLElement).queryByText('40.000')).toBeNull()

    // The total of the voucher is never shown to a scoped person.
    expect(screen.queryByText(/Voucher total/)).toBeNull()
  })

  it('shows a company person the label and the total of the voucher of today', async () => {
    mockFetch(COMPANY_PAYMENTS)
    renderPage()

    await waitFor(() => {
      expect(screen.getByText('Total Paid')).toBeInTheDocument()
    })
    expect(screen.queryByText('Total Paid in your branches')).toBeNull()
    expect(screen.getByText(/Voucher total/)).toBeInTheDocument()
  })
})
