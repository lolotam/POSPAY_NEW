import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import POSPage from '../page'
import { toast } from '@/components/ui/toast'
import type { RefundableTender } from '@/components/pos/types'
import { computeReturnRefundPlan, validateRefundSplit, type ReturnRefundBasis } from '@/lib/sales/tenders'
import { lineTotalOf, loyaltyReturnBasis, loyaltyReturnMoney, returnedLineTotalOf } from '@/lib/sales/loyalty-return'
import { includedDeliveryFee } from '@/lib/sales/included-delivery-fee'
import { computeReturnAmount } from '@/lib/sales/return-amount'
import { moneyText } from '@/lib/utils/money-values'

const saleId = '10000000-0000-4000-8000-000000000001'
const saleLineId = '10000000-0000-4000-8000-000000000002'
const returnedLineId = '10000000-0000-4000-8000-000000000005'
const itemId = '10000000-0000-4000-8000-000000000003'
const CURRENCY = 'KWD'

/** The invoice of the plain scenario, as the lookup hands it to the screen. */
const PLAIN_SALE = {
  id: saleId,
  invoiceNo: 'INV-100',
  createdAt: '2026-12-09T10:00:00.000Z',
  total: '2.000',
  customer: null,
  items: [
    {
      id: saleLineId,
      itemId,
      itemName: 'Coffee',
      quantity: '3.000',
      unitPrice: '1.000',
      total: '3.000',
      item: { isGiftCard: false, kind: 'product' },
      performers: [],
    },
  ],
}

/**
 * The invoice of the taxed scenario: three units of 10.000 with a 10% tax that
 * is NOT in the price, paid with 900 points (9.000) and 24.000 in cash.
 */
const TAXED_SALE = {
  id: saleId,
  invoiceNo: 'INV-200',
  createdAt: '2026-12-09T10:00:00.000Z',
  total: '24.000',
  customer: null,
  items: [
    {
      id: saleLineId,
      itemId,
      itemName: 'Coffee',
      quantity: '3.000',
      unitPrice: '10.000',
      total: '30.000',
      item: { isGiftCard: false, kind: 'product' },
      performers: [],
    },
  ],
}

/**
 * The invoice of the delivery scenario: two units of 1.250 (2.500 of goods)
 * and a delivery fee of 0.750, paid with 0.500 of points and 2.750 in cash.
 */
const DELIVERY_SALE = {
  id: saleId,
  invoiceNo: 'INV-300',
  createdAt: '2026-12-09T10:00:00.000Z',
  total: '2.750',
  customer: null,
  items: [
    {
      id: saleLineId,
      itemId,
      itemName: 'Coffee',
      quantity: '2.000',
      unitPrice: '1.250',
      total: '2.500',
      item: { isGiftCard: false, kind: 'product' },
      performers: [],
    },
  ],
}

/**
 * Station 3.4 (loyalty returns), P2: the screen of the return computes the
 * amount of a return of a sale that redeemed points in the proportion of the
 * LINES that come back, the tax that is not in the price included, and not in
 * the proportion of the money that was left once the points were redeemed.
 *
 * The first invoice holds three units of 1.000 and was paid with 100 points
 * (1.000) and 2.000 in cash, so the money the customer really paid for the
 * lines is 2.000. The cashier returns one unit of the three and sends the
 * return as it is: the split of the refund has to add up to the money the
 * server pays back, which is 0.667 (2.000 for a third of the lines) and
 * not the 1.000 the screen used to send (400 REFUND_SPLIT_TOTAL_MISMATCH).
 *
 * The second invoice carries a tax that is NOT in the price: 30.000 of lines
 * and 3.000 of tax, 900 points (9.000) and 24.000 in cash. One unit of the
 * three comes back: the lines that come back are 11.000 (10.000 and 1.000 of
 * tax) out of 33.000, so the server pays back 8.000.
 */

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'salon-shop' }),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/salon-shop/pos',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'staff-1' } }, status: 'authenticated' }),
}))
// The register reads the permissions of the person; this suite is about the amount of the loyalty return, so the person may do everything.
jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway', 'delivery', 'drive_through'],
}))

jest.mock('@/hooks/usePrint', () => ({
  quickPrint: jest.fn(async () => true),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

jest.mock('@/components/modals', () => ({
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

jest.mock('@/components/pos', () => {
  const { CartPanel } = jest.requireActual('@/components/pos/CartPanel')
  const { POSPaymentModal } = jest.requireActual<typeof import('@/components/pos/POSPaymentModal')>('@/components/pos/POSPaymentModal')
  return {
    ShiftOpenModal: () => null,
    ShiftCloseModal: () => null,
    DiscountModal: () => null,
    HeldSalesModal: () => null,
    ReturnLookupModal: ({
      onLoadSaleForReturn,
    }: {
      onLoadSaleForReturn: (sale: unknown) => void
    }) => (
      <>
        <button type="button" onClick={() => onLoadSaleForReturn(PLAIN_SALE)}>
          load-return-sale
        </button>
        <button type="button" onClick={() => onLoadSaleForReturn(TAXED_SALE)}>
          load-taxed-return-sale
        </button>
        <button type="button" onClick={() => onLoadSaleForReturn(DELIVERY_SALE)}>
          load-delivery-return-sale
        </button>
      </>
    ),
    VehicleMismatchDialog: () => null,
    PendingAttemptDialog: () => null,
    ProductGrid: () => null,
    CartPanel,
    POSPaymentModal,
    SaleSuccessModal: () => null,
  }
})

const SALON_COMPANY: CompanyContext = {
  tenantId: 'tenant-salon',
  tenantSlug: 'salon-shop',
  tenantName: 'Salon Shop',
  businessType: 'salon',
  role: 'owner',
  isOwner: true,
  currency: CURRENCY,
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** One return that was already posted against the invoice. */
interface PostedReturnLine {
  id?: string
  originalSaleItemId?: string | null
  itemId: string | null
  itemName: string
  unitPrice: string
  quantity: string
  total: string
  discount?: string | null
  taxAmount?: string | null
}

interface PostedReturn {
  /** The money the return paid back. */
  total: string
  /** The lines the return took back. */
  subtotal: string
  discountAmount: string
  /** The tax of the return, split over the components of the template. */
  taxBreakdown?: unknown
  items: PostedReturnLine[]
}

/** The line of the invoice, as the screen reads it. */
interface InvoiceLine {
  unitPrice: string
  quantity: string
  total: string
  taxAmount: string | null
  taxBreakdown?: unknown
}

/** The invoice the screen reads, and the returns that were posted against it. */
interface InvoiceDetail {
  total: string
  subtotal: string
  discountAmount: string
  taxBreakdown?: unknown
  tipAmount: string
  redeemedPoints: number
  /** The delivery fee the invoice charged (sales.delivery_fee_charged). */
  deliveryFeeCharged?: string | null
  /** The tax that is added to the price, as a fraction of the lines. */
  exclusiveTaxRate: string
  line: InvoiceLine
  returns: PostedReturn[]
}

/** The invoice: three units of 1.000, paid with 100 points and 2.000 cash. */
const INVOICE: InvoiceDetail = {
  total: '2.000',
  subtotal: '3.000',
  discountAmount: '0.000',
  tipAmount: '0.000',
  redeemedPoints: 100,
  exclusiveTaxRate: '0',
  line: { unitPrice: '1.000', quantity: '3.000', total: '3.000', taxAmount: null },
  returns: [],
}

const VAT_10_EXCLUSIVE = [
  { name: 'VAT', rate: 10, amount: '3.000', includedInPrice: false, accountId: null },
]

/**
 * The invoice with the tax that is NOT in the price: 30.000 of lines and
 * 3.000 of tax, 900 points worth 9.000 and 24.000 paid in cash.
 */
const TAXED_INVOICE: InvoiceDetail = {
  total: '24.000',
  subtotal: '30.000',
  discountAmount: '0.000',
  taxBreakdown: VAT_10_EXCLUSIVE,
  tipAmount: '0.000',
  redeemedPoints: 900,
  exclusiveTaxRate: '0.1',
  line: {
    unitPrice: '10.000',
    quantity: '3.000',
    total: '30.000',
    taxAmount: '3.000',
    taxBreakdown: VAT_10_EXCLUSIVE,
  },
  returns: [],
}

/**
 * The invoice with the delivery fee: 2.500 of goods and 0.750 of delivery fee
 * (a base of 3.250), paid with 0.500 of points and 2.750 in cash.
 */
const DELIVERY_INVOICE: InvoiceDetail = {
  total: '2.750',
  subtotal: '2.500',
  discountAmount: '0.000',
  tipAmount: '0.000',
  redeemedPoints: 50,
  deliveryFeeCharged: '0.750',
  exclusiveTaxRate: '0',
  line: { unitPrice: '1.250', quantity: '2.000', total: '2.500', taxAmount: null },
  returns: [],
}

const REFUNDABLE_TENDERS: RefundableTender[] = [
  { method: 'cash', amount: '2.000', refunded: '0.000', refundable: '2.000' },
]

const REFUND_BASIS: ReturnRefundBasis = {
  rows: [{ method: 'cash', amount: '2.000' }],
  refundedByMethod: [],
  saleTotal: '2.000',
  creditedOverpayment: '0.000',
  receivableOutstanding: '0.000',
}

/** The tenders and the basis of the refund of the invoice under test. */
let refundableTenders: RefundableTender[] = REFUNDABLE_TENDERS
let refundBasis: ReturnRefundBasis = REFUND_BASIS

/**
 * The money the server pays back for the lines that come back, computed the
 * way the server of the return computes it (station 3.4, loyalty returns).
 */
function serverReturnMoney(invoice: InvoiceDetail, returnedLineTotal: string): string {
  const basis = loyaltyReturnBasis({
    redeemedPoints: invoice.redeemedPoints,
    originalSubtotal: invoice.subtotal,
    originalDiscount: invoice.discountAmount,
    originalTaxBreakdown: invoice.taxBreakdown,
    originalTotal: invoice.total,
    originalTip: invoice.tipAmount,
    currency: CURRENCY,
  })
  return loyaltyReturnMoney({
    basis,
    priorReturnedLineTotals: invoice.returns.map((returned) => lineTotalOf(returned, CURRENCY)),
    priorReturnedMoney: invoice.returns.map((returned) => returned.total),
    returnedLineTotal,
    allOriginalLinesReturned: false,
    currency: CURRENCY,
  }).money
}

/** The request of a return, as the screen sends it. */
interface ReturnRequest {
  cartItems: Array<{
    itemId?: string | null
    name?: string | null
    unitPrice: number | string
    quantity: number | string
    originalSaleItemId?: string | null
    serialNumberIds?: string[]
  }>
}

/**
 * The amount POST /api/sales computes for this request: the engine of the
 * return (computeReturnAmount) and then the proportion of a sale that redeemed
 * points, over the rows the server reads — the delivery fee the sale charged
 * included. The screen has to send exactly this amount.
 */
function serverReturnMoneyOfRequest(invoice: InvoiceDetail, request: ReturnRequest): string {
  const basis = loyaltyReturnBasis({
    redeemedPoints: invoice.redeemedPoints,
    originalSubtotal: invoice.subtotal,
    originalDiscount: invoice.discountAmount,
    originalTaxBreakdown: invoice.taxBreakdown,
    originalTotal: invoice.total,
    originalTip: invoice.tipAmount,
    originalDeliveryFee: includedDeliveryFee({ deliveryFeeCharged: invoice.deliveryFeeCharged ?? null }),
    currency: CURRENCY,
  })
  const computed = computeReturnAmount({
    originalTotal: basis.applies ? lineTotalOf(invoice, CURRENCY) : moneyText(invoice.total, CURRENCY),
    originalSubtotal: invoice.subtotal,
    originalDiscount: invoice.discountAmount || '0',
    originalLines: [{
      id: saleLineId,
      itemId,
      itemName: 'Coffee',
      unitPrice: invoice.line.unitPrice,
      quantity: invoice.line.quantity,
      total: invoice.line.total,
      discount: '0.000',
      taxAmount: invoice.line.taxAmount,
      taxBreakdown: invoice.line.taxBreakdown,
    }],
    existingReturns: invoice.returns.map((returned) => ({
      total: basis.applies ? lineTotalOf(returned, CURRENCY) : moneyText(returned.total, CURRENCY),
      discountAmount: returned.discountAmount,
    })),
    existingReturnLines: invoice.returns.flatMap((returned) => returned.items.map((line) => ({
      id: line.id,
      originalSaleItemId: line.originalSaleItemId,
      itemId: line.itemId,
      itemName: line.itemName,
      unitPrice: line.unitPrice,
      quantity: line.quantity,
      total: line.total,
      discount: line.discount ?? '0.000',
      taxAmount: line.taxAmount ?? null,
    }))),
    cartLines: request.cartItems.map((line) => ({
      itemId: line.itemId,
      name: line.name,
      unitPrice: line.unitPrice,
      quantity: line.quantity,
      originalSaleItemId: line.originalSaleItemId,
      serialNumberIds: line.serialNumberIds,
    })),
    currency: CURRENCY,
  })
  if (!computed.ok) throw new Error(`the server refuses this return: ${computed.error.code}`)
  if (!basis.applies) return computed.amount.total

  return loyaltyReturnMoney({
    basis,
    priorReturnedLineTotals: invoice.returns.map((returned) => lineTotalOf(returned, CURRENCY)),
    priorReturnedMoney: invoice.returns.map((returned) => moneyText(returned.total, CURRENCY)),
    returnedLineTotal: returnedLineTotalOf({
      subtotal: computed.amount.subtotal,
      discount: computed.amount.discount,
      exclusiveLineTaxRefunds: computed.amount.lines.map((line) => line.exclusiveLineTaxRefund),
      currency: CURRENCY,
    }),
    allOriginalLinesReturned: computed.allOriginalLinesReturned,
    currency: CURRENCY,
  }).money
}

describe('the amount of a return of a sale that redeemed points (station 3.4, loyalty returns)', () => {
  const fetchMock = jest.fn()
  let invoice: InvoiceDetail = INVOICE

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
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }))
    if (typeof performance.getEntriesByType !== 'function') {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: () => [],
      })
    }
  })

  beforeEach(() => {
    localStorage.clear()
    fetchMock.mockReset()
    invoice = INVOICE
    refundableTenders = REFUNDABLE_TENDERS
    refundBasis = REFUND_BASIS
    jest.clearAllMocks()
    global.fetch = fetchMock as unknown as typeof fetch
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
      if (url === '/api/sales' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body))
        // The server computes the amount of the return with the proportion of
        // the lines that come back, and the split of the refund has to add
        // up to the money it pays back.
        const serverTotal = serverReturnMoneyOfRequest(invoice, body as ReturnRequest)
        const planned = computeReturnRefundPlan({
          ...refundBasis,
          returnTotal: serverTotal,
          currency: CURRENCY,
        })
        const checked = validateRefundSplit({
          shares: (body.refundTenders ?? []).map((share: { method: string; amount: string }) => ({
            method: share.method,
            amount: moneyText(String(share.amount), CURRENCY),
          })),
          refundableTenders,
          refundAmount: planned.ok ? planned.plan.moneyTotal : '0.000',
          currency: CURRENCY,
        })
        if (checked.ok) return ok({ id: 'return-1', invoiceNo: 'RET-100', total: `-${serverTotal}` })
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: checked.error.message, code: checked.error.code }),
        }
      }
      if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
      if (url.startsWith('/api/pos-opening-entries?current=true')) {
        return ok({
          shift: {
            id: '10000000-0000-4000-8000-000000000004',
            entryNumber: 'OPEN-1',
            branchId: 'branch-1',
            openingTime: '2026-12-09T08:00:00.000Z',
            status: 'open',
            warehouse: { id: 'wh-1', name: 'Main WH' },
            posProfile: {
              id: 'prof-1',
              name: 'Main',
              costCenterId: null,
              applyDiscountOn: 'subtotal',
              allowRateChange: true,
              allowDiscountChange: true,
              maxDiscountPercent: '100',
              requirePayment: false,
              printReceiptOnComplete: false,
              skipPrintPreview: true,
              receiptPrintFormat: '80mm',
              receiptHeader: null,
              receiptFooter: null,
              showLogoOnReceipt: false,
              paymentMethods: [
                { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
              ],
            },
          },
        })
      }
      if (url.startsWith(`/api/sales/${saleId}`)) {
        return ok({
          total: invoice.total,
          subtotal: invoice.subtotal,
          discountAmount: invoice.discountAmount,
          taxBreakdown: invoice.taxBreakdown,
          tipAmount: invoice.tipAmount,
          redeemedPoints: invoice.redeemedPoints,
          deliveryFeeCharged: invoice.deliveryFeeCharged ?? null,
          refundableTenders,
          refundBasis,
          items: [
            {
              id: saleLineId,
              itemId,
              itemName: 'Coffee',
              unitPrice: invoice.line.unitPrice,
              quantity: invoice.line.quantity,
              total: invoice.line.total,
              discount: '0.000',
              taxAmount: invoice.line.taxAmount,
              taxBreakdown: invoice.line.taxBreakdown,
            },
          ],
          returns: invoice.returns,
        })
      }
      if (url.startsWith('/api/pos/performers')) return ok([{ id: 'staff-1', name: 'Amina' }])
      if (url.startsWith('/api/items')) return ok({ data: [], pagination: { total: 0 } })
      if (url.startsWith('/api/tenant')) {
        return ok({ name: 'Salon Shop', currency: CURRENCY, taxRate: '0', taxInclusive: false })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/settings')) return ok({})
      return ok([])
    })
  })

  /** Loads the invoice for the return and returns one unit of the three. */
  async function returnOneUnit(
    user: ReturnType<typeof userEvent.setup>,
    startsAt: string,
    buttonName = 'load-return-sale',
  ) {
    renderWithIntl(
      <CompanyContextProvider value={SALON_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByRole('button', { name: buttonName }))
    await waitFor(() => {
      expect(screen.getByText('Return Item')).toBeInTheDocument()
    })

    const quantityValues = () =>
      (screen.getAllByRole('spinbutton') as HTMLInputElement[]).map((input) => input.value)
    await waitFor(() => {
      expect(quantityValues()).toContain(startsAt)
    })
    // The cashier returns one unit of the three: every unit that is left on
    // the invoice is taken off the line, one step at a time.
    for (let step = Math.abs(Number(startsAt)) - 1; step > 0; step--) {
      await user.click(screen.getByRole('button', { name: 'Increase quantity' }))
    }
    await waitFor(() => {
      expect(quantityValues()).toContain('-1')
    })

    // The cashier sends the return without touching the split of the refund.
    await user.click(await screen.findByRole('button', { name: 'Process Refund' }))
    const dialog = await screen.findByRole('dialog', { name: 'Process Refund' })
    await user.click(within(dialog).getByRole('button', { name: 'Process Refund' }))

    const request = fetchMock.mock.calls.find(([url, init]) => url === '/api/sales' && init?.method === 'POST')
    expect(request).toBeDefined()
    return JSON.parse(String(request?.[1]?.body))
  }

  it('sends the split of the refund the server accepts for a sale that redeemed points', async () => {
    const user = userEvent.setup({ delay: null })
    const body = await returnOneUnit(user, '-3')

    // The money the server pays back: a third of what the customer paid for
    // the lines of the invoice.
    const expected = serverReturnMoney(invoice, '1.000')
    expect(expected).toBe('0.667')
    expect(body.refundAmount).toBe(Number(expected))
    expect(body.refundTenders).toEqual([{ method: 'cash', amount: expected }])

    // The server accepted the split, so the return is posted and the screen
    // leaves the return.
    await waitFor(() => {
      expect(screen.queryByText('Return Item')).not.toBeInTheDocument()
    })
    expect(toast.error).not.toHaveBeenCalled()
  }, 30000)

  it('pays back the balance of the lines of the invoice when a return was already posted', async () => {
    // A return of one unit of the three was already posted: it paid 0.667 and
    // took one unit of the lines back.
    invoice = {
      ...INVOICE,
      returns: [
        {
          total: '0.667',
          subtotal: '1.000',
          discountAmount: '0.000',
          items: [
            {
              id: returnedLineId,
              originalSaleItemId: saleLineId,
              itemId,
              itemName: 'Coffee',
              unitPrice: '1.000',
              quantity: '1.000',
              total: '1.000',
            },
          ],
        },
      ],
    }

    const user = userEvent.setup({ delay: null })
    const body = await returnOneUnit(user, '-2')

    // The money the server pays back now: the two thirds of the lines that
    // came back so far are worth 1.333, and 0.667 were paid back already.
    const expected = serverReturnMoney(invoice, '1.000')
    expect(expected).toBe('0.666')
    expect(body.refundAmount).toBe(Number(expected))
    expect(body.refundTenders).toEqual([{ method: 'cash', amount: expected }])

    await waitFor(() => {
      expect(screen.queryByText('Return Item')).not.toBeInTheDocument()
    })
    expect(toast.error).not.toHaveBeenCalled()
  }, 30000)

  it('sends the split the server accepts when the tax is not in the price', async () => {
    invoice = TAXED_INVOICE
    refundableTenders = [{ method: 'cash', amount: '24.000', refunded: '0.000', refundable: '24.000' }]
    refundBasis = {
      rows: [{ method: 'cash', amount: '24.000' }],
      refundedByMethod: [],
      saleTotal: '24.000',
      creditedOverpayment: '0.000',
      receivableOutstanding: '0.000',
    }

    const user = userEvent.setup({ delay: null })
    const body = await returnOneUnit(user, '-3', 'load-taxed-return-sale')

    // The lines of the invoice are 33.000 (30.000 of lines and 3.000 of tax)
    // and the lines that come back are 11.000 (10.000 and 1.000 of tax):
    // 24.000 x 11.000 / 33.000 = 8.000, and not 24.000 x 10.000 / 30.000.
    const expected = serverReturnMoney(invoice, '11.000')
    expect(expected).toBe('8.000')
    expect(body.refundAmount).toBe(Number(expected))
    expect(body.refundTenders).toEqual([{ method: 'cash', amount: expected }])

    await waitFor(() => {
      expect(screen.queryByText('Return Item')).not.toBeInTheDocument()
    })
    expect(toast.error).not.toHaveBeenCalled()
  }, 30000)

  it('sends the money the server pays back for a delivery fee and points, on the half return', async () => {
    invoice = DELIVERY_INVOICE
    refundableTenders = [{ method: 'cash', amount: '2.750', refunded: '0.000', refundable: '2.750' }]
    refundBasis = {
      rows: [{ method: 'cash', amount: '2.750' }],
      refundedByMethod: [],
      saleTotal: '2.750',
      creditedOverpayment: '0.000',
      receivableOutstanding: '0.000',
    }

    const user = userEvent.setup({ delay: null })
    const body = await returnOneUnit(user, '-2', 'load-delivery-return-sale')

    // 2.500 of goods and 0.750 of delivery fee: the base of the proportion is
    // 3.250 and the customer paid 2.750 (0.500 was redeemed in points). One of
    // the two units comes back: he gets what he paid for it, 1.250, and the fee
    // stays until the last return. A screen that does not read the delivery fee
    // sends 1.375 and the server refuses the split.
    expect(serverReturnMoneyOfRequest(invoice, body)).toBe('1.250')
    expect(body.refundAmount).toBe(1.25)
    expect(body.refundTenders).toEqual([{ method: 'cash', amount: '1.250' }])

    await waitFor(() => {
      expect(screen.queryByText('Return Item')).not.toBeInTheDocument()
    })
    expect(toast.error).not.toHaveBeenCalled()
  }, 30000)

  it('sends the money the server pays back when the last unit comes back with the delivery fee', async () => {
    // The first half was already returned and paid 1.250.
    invoice = {
      ...DELIVERY_INVOICE,
      returns: [
        {
          total: '1.250',
          subtotal: '1.250',
          discountAmount: '0.000',
          items: [
            {
              id: returnedLineId,
              originalSaleItemId: saleLineId,
              itemId,
              itemName: 'Coffee',
              unitPrice: '1.250',
              quantity: '1.000',
              total: '1.250',
            },
          ],
        },
      ],
    }
    refundableTenders = [{ method: 'cash', amount: '2.750', refunded: '1.250', refundable: '1.500' }]
    refundBasis = {
      rows: [{ method: 'cash', amount: '2.750' }],
      refundedByMethod: [{ method: 'cash', amount: '1.250' }],
      saleTotal: '2.750',
      creditedOverpayment: '0.000',
      receivableOutstanding: '0.000',
    }

    const user = userEvent.setup({ delay: null })
    const body = await returnOneUnit(user, '-1', 'load-delivery-return-sale')

    // The last unit comes back with the fee: the whole of what the customer
    // paid, 2.750, minus the 1.250 the first return already paid.
    expect(serverReturnMoneyOfRequest(invoice, body)).toBe('1.500')
    expect(body.refundAmount).toBe(1.5)
    expect(body.refundTenders).toEqual([{ method: 'cash', amount: '1.500' }])

    await waitFor(() => {
      expect(screen.queryByText('Return Item')).not.toBeInTheDocument()
    })
    expect(toast.error).not.toHaveBeenCalled()
  }, 30000)
})
