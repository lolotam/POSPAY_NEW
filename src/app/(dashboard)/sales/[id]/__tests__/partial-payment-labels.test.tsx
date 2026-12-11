/**
 * Station 1.9c.ii, Part B (R-B7): what the screen of a sale says about the
 * money when the person is scoped to some branches.
 *
 * The server answers a scoped person the money of their branches, the real
 * amount that is still due and a flag that says the figures are partial. The
 * screen has to label the figure it shows and must not show the total of a
 * voucher, whatever the answer carries.
 *
 * The fixture is the sale of the API tests:
 *
 *   total of the sale            100.000
 *   payment of branch A           40.000
 *   voucher allocated here        10.000   of a voucher of 40.000
 *   return posted in branch B    -30.000
 *
 * The scoped answer says 50.000 was paid in the branches of the person and
 * 20.000 is still due; the company answer says the same money of the company.
 */

import { act, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import SalesInvoiceDetailPage from '../page'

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
  usePathname: () => '/sales/sale-1',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: 'sale-1' }),
}))

// The realtime hook calls the fetcher once on mount and keeps it, so a test
// can fire a realtime update after the screen loaded; no socket is opened in
// a test.
const mockRealtimeCallbacks = new Set<() => unknown>()

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (callback: () => unknown) => {
    const { useEffect, useRef } = jest.requireActual('react')
    const latest = useRef(callback)
    latest.current = callback
    useEffect(() => {
      const entry = () => latest.current()
      mockRealtimeCallbacks.add(entry)
      void entry()
      return () => {
        mockRealtimeCallbacks.delete(entry)
      }
    }, [])
  },
  useRealtimeDataMultiple: () => {},
  useRealtimeDocument: () => {},
}))

/** Fires every realtime callback of the screen, the way a socket event does. */
async function fireRealtimeUpdate() {
  await act(async () => {
    for (const callback of [...mockRealtimeCallbacks]) {
      await callback()
    }
  })
}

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

const SALE = {
  id: 'sale-1',
  invoiceNo: 'INV-1',
  salesOrderId: null,
  customerId: 'customer-1',
  customerName: 'Customer',
  warehouseId: 'warehouse-1',
  costCenterId: null,
  subtotal: '100.000',
  discountAmount: '0.000',
  taxAmount: '0.000',
  total: '100.000',
  paidAmount: '40.000',
  paymentMethod: 'cash',
  status: 'partial',
  notes: null,
  voidReason: null,
  voidedAt: null,
  isReturn: false,
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
  customer: { id: 'customer-1', name: 'Customer', balance: '0.000' },
  user: { fullName: 'Cashier' },
  items: [
    {
      id: 'item-row-1',
      itemId: 'item-1',
      itemName: 'Item',
      quantity: '1',
      unitPrice: '100.000',
      discount: '0.000',
      taxAmount: '0.000',
      taxRate: '0',
      total: '100.000',
      item: null,
      performers: null,
    },
  ],
  payments: [
    {
      id: 'payment-1',
      amount: '40.000',
      method: 'cash',
      reference: null,
      receivedBy: 'Cashier',
      createdAt: '2026-12-10T10:00:00.000Z',
      voidedAt: null,
    },
  ],
}

/** The answer of the payments route to a person scoped to branch A. */
const SCOPED_PAYMENTS = {
  sale: { id: 'sale-1', invoiceNo: 'INV-1', total: '100.000', status: 'partial', paidAmountInScope: '40.000' },
  payments: [],
  // The server omits the total of the voucher; the screen must not show it
  // even when an answer carries one.
  paymentEntries: [
    {
      id: 'pe-ref-1',
      paymentEntryId: 'pe-1',
      entryNumber: 'PE-1',
      paymentType: 'receive',
      postingDate: '2026-12-10',
      status: 'submitted',
      allocatedAmount: '10.000',
      paidAmount: '40.000',
      createdAt: '2026-12-10T10:00:00.000Z',
    },
  ],
  journalEntryAllocations: [],
  totalPaid: '50',
  balanceDue: '20',
  // The return that was posted in branch B is not money that was paid: the
  // server says that no part of the sale was settled outside the branches of
  // the person.
  settledOutsideScope: false,
  scope: { mode: 'scoped', partial: true },
}

/** The answer of the payments route to a scoped person who reads a part of the money of an old sale. */
const SCOPED_PAYMENTS_OUTSIDE = {
  ...SCOPED_PAYMENTS,
  // The money of this old sale is on its header only, so the person does not
  // read it: the server says a part of the sale was settled outside what they
  // see.
  settledOutsideScope: true,
}

/** The answer of the detail route to a person scoped to branch A. */
const SCOPED_SALE = {
  ...SALE,
  // The header of the sale is the sum of every branch, so a scoped person
  // never receives it.
  paidAmount: undefined,
  paidAmountInScope: '40.000',
  totalPaid: '50.000',
  balanceDue: '20.000',
  settledOutsideScope: false,
  // The person may not process a return, so the returns themselves are not
  // answered; the server says the sale has one.
  hasActiveReturn: true,
  scope: { mode: 'scoped', partial: true },
}

/** The answer of the payments route to a company person. */
const COMPANY_PAYMENTS = {
  sale: { id: 'sale-1', invoiceNo: 'INV-1', total: '100.000', status: 'partial', paidAmount: '40.000' },
  payments: [],
  paymentEntries: [
    {
      id: 'pe-ref-1',
      paymentEntryId: 'pe-1',
      entryNumber: 'PE-1',
      paymentType: 'receive',
      postingDate: '2026-12-10',
      status: 'submitted',
      allocatedAmount: '10.000',
      paidAmount: '40.000',
      createdAt: '2026-12-10T10:00:00.000Z',
    },
  ],
  journalEntryAllocations: [],
  totalPaid: '50',
  balanceDue: '20',
}

const fetchMock = jest.fn()

function answer(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as unknown as Response
}

function mockFetch(paymentsAnswer: unknown, detailAnswer: unknown = SALE) {
  fetchMock.mockImplementation(async (input: unknown) => {
    const url = typeof input === 'string' ? input : String(input)
    if (url.startsWith('/api/sales/sale-1/payments')) {
      // The answer of the payments may be slow or may fail.
      if (paymentsAnswer === 'fail') throw new Error('network')
      return answer(paymentsAnswer)
    }
    if (url.startsWith('/api/sales/sale-1')) return answer(detailAnswer)
    if (url.startsWith('/api/refunds')) return answer({ data: [] })
    // The comments and the activity of the document are lists.
    return answer([])
  })
  global.fetch = fetchMock as unknown as typeof fetch
}

function renderPage() {
  return renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <SalesInvoiceDetailPage />
    </CompanyContextProvider>,
  )
}

beforeEach(() => {
  fetchMock.mockReset()
  mockRealtimeCallbacks.clear()
})

describe('Station 1.9c.ii: the money of a sale on the screen of the sale', () => {
  it('labels the figure of a scoped person and hides the total of the voucher', async () => {
    mockFetch(SCOPED_PAYMENTS)
    renderPage()

    // The figure of the branches of the person carries its own label.
    expect(await screen.findByText('Paid in your branches')).toBeInTheDocument()
    expect(screen.queryByText('Paid')).toBeNull()

    // The return that took the receivable down is not money that was paid:
    // the screen says nothing about another branch, whatever the difference
    // between the total, the money of the branches of the person and the real
    // balance is.
    expect(
      screen.queryByText('Part of the settlement of this invoice is outside the amount shown as paid.'),
    ).toBeNull()

    // The figures come from the server: 50.000 paid in the branches of the
    // person and 20.000 still due (the balance is shown in the summary and in
    // the side card of the screen).
    expect(screen.getByText('50.000')).toBeInTheDocument()
    expect(screen.getAllByText('20.000').length).toBeGreaterThan(0)

    // The total of the voucher is never shown to a scoped person.
    expect(screen.queryByText(/Voucher total/)).toBeNull()
  })

  it('says that a part of the invoice was settled elsewhere only when the server says so', async () => {
    mockFetch(SCOPED_PAYMENTS_OUTSIDE)
    renderPage()

    expect(await screen.findByText('Paid in your branches')).toBeInTheDocument()
    expect(
      screen.getByText('Part of the settlement of this invoice is outside the amount shown as paid.'),
    ).toBeInTheDocument()
  })

  it('takes the figures of a scoped person from the answer of the detail when the payments fail', async () => {
    mockFetch('fail', SCOPED_SALE)
    renderPage()

    // The screen never works the figures of a scoped person out on its own:
    // the answer of the detail carries them.
    expect(await screen.findByText('Paid in your branches')).toBeInTheDocument()
    expect(screen.getByText('50.000')).toBeInTheDocument()
    expect(screen.getAllByText('20.000').length).toBeGreaterThan(0)
  })

  it('takes the figures of a scoped person from the latest answer of the detail', async () => {
    // The answer of the payments is the one of before the collection; the
    // refresh of the detail carries the money of today.
    mockFetch({ ...SCOPED_PAYMENTS, totalPaid: '10', balanceDue: '90' }, SCOPED_SALE)
    renderPage()

    expect(await screen.findByText('Paid in your branches')).toBeInTheDocument()
    expect(screen.getByText('50.000')).toBeInTheDocument()
    expect(screen.getAllByText('20.000').length).toBeGreaterThan(0)
    expect(screen.queryByText('90.000')).toBeNull()
  })

  it('refreshes the figures of a scoped person when a realtime update arrives', async () => {
    // The screen opens on the figures of before the collection, and the
    // answer of `/payments` is older than both answers of the detail.
    const stalePayments = { ...SCOPED_PAYMENTS, totalPaid: '15', balanceDue: '85' }
    let detail: unknown = { ...SCOPED_SALE, totalPaid: '45.000', balanceDue: '55.000' }
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = typeof input === 'string' ? input : String(input)
      if (url.startsWith('/api/sales/sale-1/payments')) return answer(stalePayments)
      if (url.startsWith('/api/sales/sale-1')) return answer(detail)
      if (url.startsWith('/api/refunds')) return answer({ data: [] })
      return answer([])
    })
    global.fetch = fetchMock as unknown as typeof fetch

    renderPage()

    expect(await screen.findByText('Paid in your branches')).toBeInTheDocument()
    expect(screen.getByText('45.000')).toBeInTheDocument()
    expect(screen.getAllByText('55.000').length).toBeGreaterThan(0)

    // A collection arrived while the screen was open: the realtime refresh
    // brings the answer of the detail of today, and the answer of
    // `/payments` stays the one of before.
    detail = { ...SCOPED_SALE, totalPaid: '65.000', balanceDue: '35.000' }
    await fireRealtimeUpdate()

    await waitFor(() => {
      expect(screen.getByText('65.000')).toBeInTheDocument()
    })
    expect(screen.getAllByText('35.000').length).toBeGreaterThan(0)

    // The figures of before the collection are gone, and the stale answer of
    // `/payments` never reaches the screen.
    expect(screen.queryByText('45.000')).toBeNull()
    expect(screen.queryByText('55.000')).toBeNull()
    expect(screen.queryByText('15.000')).toBeNull()
    expect(screen.queryByText('85.000')).toBeNull()
  })

  it('does not offer the void of a sale the server says has an active return', async () => {
    // A person who may not process a return receives no returns, so the
    // screen reads the flag of the server: the void is refused by the server.
    mockFetch(SCOPED_PAYMENTS, SCOPED_SALE)
    renderPage()

    expect(await screen.findByText('Active return')).toBeInTheDocument()
    const voidControl = screen.getByLabelText('Void')
    expect(voidControl).toHaveAttribute('aria-disabled', 'true')
  })

  it('shows a company person the label and the total of the voucher of today', async () => {
    mockFetch(COMPANY_PAYMENTS)
    renderPage()

    await waitFor(() => {
      expect(screen.getByText('Paid')).toBeInTheDocument()
    })
    expect(screen.queryByText('Paid in your branches')).toBeNull()
    expect(screen.queryByText('Part of this invoice was settled in another branch.')).toBeNull()
    expect(screen.getByText(/Voucher total/)).toBeInTheDocument()
  })
})
