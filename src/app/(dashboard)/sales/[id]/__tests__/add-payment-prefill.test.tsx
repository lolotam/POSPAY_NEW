/**
 * Station 1.9c.ii: the receipt of a payment on the screen of a sale opens with
 * the amount that is still due, and that amount is the one the server
 * computed.
 *
 * The fixture is a sale of 100.000 that a person scoped to branch A reads:
 *
 *   receipt of branch A              40.000   (the only row the person sees)
 *   voucher allocated here           10.000
 *   return posted in branch B       -30.000
 *
 * The server says 50.000 was paid in the branches of the person and 20.000 is
 * still due. The screen must not work the amount out from the total of the
 * sale and from what it can see of the payments: that difference is 50.000,
 * and a receipt opened for 50.000 asks the customer for money that is not due.
 */

import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import SalesInvoiceDetailPage from '../page'

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

const mockPush = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), prefetch: jest.fn(), back: jest.fn() }),
  usePathname: () => '/sales/sale-1',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: 'sale-1' }),
}))

// The screen loads the sale through the realtime hook, so the mock has to
// run the fetcher once, the way the hook does on mount.
jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (callback: () => unknown) => {
    const { useEffect, useRef } = jest.requireActual('react')
    const latest = useRef(callback)
    latest.current = callback
    useEffect(() => {
      void latest.current()
    }, [])
  },
  useRealtimeDataMultiple: () => {},
  useRealtimeDocument: () => {},
}))

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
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
  // The only receipt the person of branch A reads.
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
  scope: { mode: 'scoped', partial: true },
}

/** The answer of the payments route to a person scoped to branch A. */
const SCOPED_PAYMENTS = {
  sale: { id: 'sale-1', invoiceNo: 'INV-1', total: '100.000', status: 'partial', paidAmountInScope: '40.000' },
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
      createdAt: '2026-12-10T10:00:00.000Z',
    },
  ],
  journalEntryAllocations: [],
  totalPaid: '50.000',
  balanceDue: '20.000',
  settledOutsideScope: false,
  scope: { mode: 'scoped', partial: true },
}

function answer(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as unknown as Response
}

function mockFetch() {
  global.fetch = jest.fn(async (input: unknown) => {
    const url = typeof input === 'string' ? input : String(input)
    if (url.startsWith('/api/sales/sale-1/payments')) return answer(SCOPED_PAYMENTS)
    if (url.startsWith('/api/sales/sale-1')) return answer(SCOPED_SALE)
    if (url.startsWith('/api/refunds')) return answer({ data: [] })
    return answer([])
  }) as unknown as typeof fetch
}

beforeEach(() => {
  jest.clearAllMocks()
  mockFetch()
})

describe('the receipt of a payment on the screen of a sale', () => {
  it('opens with the balance of the server, not with the total of the sale minus what the screen can see', async () => {
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <SalesInvoiceDetailPage />
      </CompanyContextProvider>,
    )

    const addPayment = await screen.findByRole('button', { name: 'Add Payment' })
    await act(async () => {
      await user.click(addPayment)
    })

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledTimes(1)
    })
    const target = mockPush.mock.calls[0][0] as string
    const params = new URL(target, 'http://localhost').searchParams
    expect(params.get('referenceType')).toBe('sale')
    expect(params.get('referenceId')).toBe('sale-1')
    // 20.000 is what the server says is still due. The screen must not ask for
    // the 50.000 it can work out from the total of the sale and the rows it
    // reads: the return that took the receivable down is not a payment.
    expect(params.get('amount')).toBe('20.000')
  })
})
