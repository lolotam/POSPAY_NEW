/**
 * Station 2.7d (PM money rule, review round 1): the tax of a cart that carries
 * a discount.
 *
 * The share of the discount that falls on a line is money: it is worked out
 * with the shared money module, so the base of the tax of every line is an
 * exact amount and the tax of the cart is the tax the route of the sale
 * accepts. A float share (a ratio of two floats, multiplied by the line) put
 * a fil too much in the tax of the cart and a total the screen showed that
 * the route refused.
 *
 * The request the screen really sends is read here: the totals of the cart
 * are compared with what the route of the sale computes from that very body.
 */

import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { quickPrint } from '@/hooks/usePrint'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'
import { allocate, mulMoney, subMoney, sumMoney } from '@/lib/money'
import { computePosExclusiveTax, computePosTotal } from '@/lib/pos/cart-money'
import { displayMoney, toAmountText } from '@/lib/utils/money-values'
import POSPage from '../page'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/test-shop/pos',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'user-1' } }, status: 'authenticated' }),
}))
// The register reads the permissions of the person; this suite is about the tax and the discount of the cart, so the person may do everything.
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

jest.mock('@/components/pos', () => {
  const { POSPaymentModal } = jest.requireActual('@/components/pos/POSPaymentModal')
  const { SaleSuccessModal } = jest.requireActual('@/components/pos/SaleSuccessModal')
  return {
    ShiftOpenModal: () => null,
    ShiftCloseModal: () => null,
    HeldSalesModal: () => null,
    ReturnLookupModal: () => null,
    VehicleMismatchDialog: () => null,
    PendingAttemptDialog: () => null,
    ProductGrid: ({ onAddToCart }: { onAddToCart: (item: unknown) => void }) => (
      <div>
        <button
          type="button"
          onClick={() =>
            onAddToCart({
              id: 'item-1',
              name: 'Line one',
              sku: null,
              barcode: null,
              sellingPrice: '0.461',
              currentStock: '100.000',
              reservedStock: '0',
              availableStock: '100.000',
              trackStock: true,
              alternatePartNumbers: null,
              categoryId: null,
            })
          }
        >
          add-line-one
        </button>
        <button
          type="button"
          onClick={() =>
            onAddToCart({
              id: 'item-2',
              name: 'Line two',
              sku: null,
              barcode: null,
              sellingPrice: '0.540',
              currentStock: '100.000',
              reservedStock: '0',
              availableStock: '100.000',
              trackStock: true,
              alternatePartNumbers: null,
              categoryId: null,
            })
          }
        >
          add-line-two
        </button>
        <button
          type="button"
          onClick={() =>
            onAddToCart({
              id: 'item-3',
              name: 'Line three',
              sku: null,
              barcode: null,
              sellingPrice: '0.005',
              currentStock: '100.000',
              reservedStock: '0',
              availableStock: '100.000',
              trackStock: true,
              alternatePartNumbers: null,
              categoryId: null,
            })
          }
        >
          add-line-three
        </button>
        <button
          type="button"
          onClick={() =>
            onAddToCart({
              id: 'item-4',
              name: 'Line four',
              sku: null,
              barcode: null,
              sellingPrice: '0.005',
              currentStock: '100.000',
              reservedStock: '0',
              availableStock: '100.000',
              trackStock: true,
              alternatePartNumbers: null,
              categoryId: null,
            })
          }
        >
          add-line-four
        </button>
      </div>
    ),
    CartPanel: ({
      onOpenPayment,
      subtotal,
      discountAmount,
      tax,
      total,
    }: {
      onOpenPayment: () => void
      subtotal: number
      discountAmount: number
      tax: number
      total: number
    }) => (
      <div>
        <span data-testid="cart-subtotal">{displayMoney(subtotal, 'KWD')}</span>
        <span data-testid="cart-discount">{displayMoney(discountAmount, 'KWD')}</span>
        <span data-testid="cart-tax">{displayMoney(tax, 'KWD')}</span>
        <span data-testid="cart-total">{displayMoney(total, 'KWD')}</span>
        <button type="button" onClick={onOpenPayment}>
          open-payment
        </button>
      </div>
    ),
    DiscountModal: ({ onApply }: { onApply: (discount: unknown) => void }) => (
      <button
        type="button"
        onClick={() => onApply({ type: 'fixed', value: discountState.value, reason: 'test' })}
      >
        apply-discount
      </button>
    ),
    POSPaymentModal,
    SaleSuccessModal,
  }
})

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const SHIFT = {
  id: 'shift-1',
  entryNumber: 'POS-OPEN-1',
  openingTime: '2026-12-05T08:00:00.000Z',
  status: 'open',
  warehouse: { id: 'wh-1', name: 'Main Warehouse' },
  posProfile: {
    id: 'profile-1',
    name: 'Main Profile',
    costCenterId: null,
    applyDiscountOn: 'subtotal',
    allowDiscountChange: true,
    maxDiscountPercent: '100',
    allowRateChange: false,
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
}

/** The rate of the template and the discount the suite applies. */
const taxState = { rate: '15' }
let scopeMode: 'company' | 'scoped'
const discountState = { value: 0.038 }

/** The default template of the tenant: the rate of the suite, added to the price. */
function taxTemplates() {
  return [
    {
      id: 'tt-vat',
      name: 'VAT',
      isActive: true,
      items: [
        {
          id: 'ttc-1',
          taxName: 'VAT',
          rate: taxState.rate,
          accountId: null,
          includedInPrice: false,
        },
      ],
    },
  ]
}

const fetchMock = jest.fn()

beforeAll(() => {
  Element.prototype.getAnimations = () => []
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
  __resetMyScopeCacheForTests()
  scopeMode = 'company'
  taxState.rate = '15'
  discountState.value = 0.038
  fetchMock.mockReset()
  ;(quickPrint as jest.Mock).mockClear()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = (init?.method || 'GET').toUpperCase()
    const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
    if (url.startsWith('/api/my/scope')) return ok({ mode: scopeMode, branchIds: ['branch-1'] })
    if (url.startsWith('/api/pos-opening-entries?current=true')) return ok({ shift: SHIFT })
    if (url.startsWith('/api/items')) return ok({ data: [], pagination: { total: 0 } })
    if (url.startsWith('/api/categories')) return ok([])
    if (url.startsWith('/api/customers')) return ok([])
    if (url.startsWith('/api/held-sales')) return ok([])
    if (url.startsWith('/api/tenant')) {
      return ok({ name: 'Test Shop', currency: 'KWD', taxRate: '0', taxInclusive: false })
    }
    if (url.startsWith('/api/loyalty-programs')) return ok(null)
    if (url.startsWith('/api/accounting/')) return { ok: false, status: 403 }
    // The tax context of the company: every person who is allowed to price
    // a document reads it (review round 2, P1-1).
    if (url.startsWith('/api/sales/tax-context')) {
      return ok({ templates: taxTemplates(), defaultTemplateId: 'tt-vat' })
    }
    if (url.startsWith('/api/print-settings')) return ok({})
    if (url === '/api/sales' && method === 'POST') {
      return ok({ id: 'sale-1', invoiceNo: 'INV-001', total: '1.107' })
    }
    if (url.startsWith('/api/sales/')) {
      return ok({
        id: 'sale-1',
        invoiceNo: 'INV-001',
        createdAt: '2026-12-05T10:00:00.000Z',
        subtotal: '1.001',
        discountAmount: '0.038',
        taxAmount: '0.144',
        total: '1.107',
        items: [],
        payments: [],
      })
    }
    return ok([])
  })
})

afterEach(() => {
  cleanup()
})

describe('the tax of a cart that carries a discount (station 2.7d)', () => {
  it.each(['company', 'scoped'] as const)('prices every discounted line with tax-context for a %s cashier', async (mode) => {
    scopeMode = mode
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByRole('button', { name: 'add-line-one' }))
    await user.click(screen.getByRole('button', { name: 'add-line-two' }))
    await user.click(screen.getByRole('button', { name: 'apply-discount' }))

    // The share of the discount of every line is exact money: the base of the
    // tax is an amount of the currency, never the product of two floats, and
    // the parts always add up to what is left of the cart (review round 2,
    // P2-5).
    const subtotalText = '1.001'
    const discountText = '0.038'
    const afterDiscount = subMoney(subtotalText, discountText, 'KWD')
    expect(afterDiscount).toBe('0.963')
    expect(allocate(afterDiscount, ['0.461', '0.540'], 'KWD')).toEqual(['0.443', '0.520'])

    // The tax of the cart is the tax of the exact bases: 15% of 0.443 and of
    // 0.520.
    await waitFor(() => {
      expect(screen.getByTestId('cart-tax')).toHaveTextContent('0.144')
    })
    expect(screen.getByTestId('cart-total')).toHaveTextContent('1.107')

    // The float share of the old code put a fil too much in the cart.
    expect(screen.queryByText('0.145')).toBeNull()
    expect(screen.queryByText('1.108')).toBeNull()

    // The request the screen really sends, and what the route of the sale
    // computes from that very body: the rounded total of every line, the
    // discount of the invoice taken off it and the exclusive tax of the
    // breakdown that travelled with the request added to it.
    await user.click(screen.getByRole('button', { name: 'open-payment' }))
    await user.click(await screen.findByRole('button', { name: 'Complete Sale' }))

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => url === '/api/sales' && (init as RequestInit)?.method === 'POST',
        ),
      ).toBe(true)
    })

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/sales' && (init as RequestInit)?.method === 'POST',
    ) as [string, RequestInit]
    const body = JSON.parse(String(postCall[1].body))

    const lineTotals = body.cartItems.map((line: { unitPrice: string; quantity: number; discount?: string }) =>
      subMoney(
        mulMoney(line.unitPrice, String(line.quantity), 'KWD'),
        toAmountText(line.discount || 0),
        'KWD',
      ),
    )
    const routeSubtotal = sumMoney(lineTotals, 'KWD')

    // The route of the sale (`src/app/api/sales/route.ts`) adds the rounded
    // lines, takes the discount of the invoice off them and adds the exclusive
    // part of the breakdown that travelled with the request
    // (`computePosExclusiveTax` of `src/lib/pos/cart-money.ts`). The test
    // asks the very helpers of the route, so the total of the screen is the
    // total the route computes and accepts.
    const routeTotal = computePosTotal(
      subMoney(routeSubtotal, toAmountText(body.discount), 'KWD'),
      body.taxBreakdown ?? [],
      'KWD',
    )

    expect(body.subtotal).toBe(routeSubtotal)
    expect(body.taxComputedOnServer).toBeUndefined()
    expect(body.total).toBe(routeTotal)
    expect(routeTotal).toBe('1.107')
    // The exclusive tax of the route is the tax of the screen.
    expect(computePosExclusiveTax(body.taxBreakdown ?? [], 'KWD')).toBe(body.tax)
    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/sales/tax-context')).toBe(true)
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/accounting/'))).toBe(mode === 'company')
  })

  /**
   * Review round 2, P2-5: the share of the discount of every line adds up to
   * what is left of the cart.
   *
   * Two lines of 0.005 with a discount of 0.001 are 0.009. A share that is
   * rounded on its own gives 0.005 and 0.005, and the tax of 0.010 at 10% is
   * 0.002. The share that keeps the sum gives 0.005 and 0.004, and the tax
   * of 0.009 at 10% is 0.001.
   */
  it('shares the discount over the lines without losing a fil of the base of the tax', async () => {
    taxState.rate = '10'
    discountState.value = 0.001

    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByRole('button', { name: 'add-line-three' }))
    await user.click(screen.getByRole('button', { name: 'add-line-four' }))
    await user.click(screen.getByRole('button', { name: 'apply-discount' }))

    // The base of the tax of the cart is what is left of the cart.
    expect(allocate('0.009', ['0.005', '0.005'], 'KWD')).toEqual(['0.005', '0.004'])

    await waitFor(() => {
      expect(screen.getByTestId('cart-tax')).toHaveTextContent('0.001')
    })
    expect(screen.getByTestId('cart-total')).toHaveTextContent('0.010')
    // The tax of the old share was a fil too much.
    expect(screen.queryByText('0.002')).toBeNull()
  })
})
