import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { useEffect, useState, type ReactNode } from 'react'
import userEvent from '@testing-library/user-event'
import { IntlTestProvider, renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { quickPrint } from '@/hooks/usePrint'
import { toast } from '@/components/ui/toast'
import { addMoney, mulMoney, subMoney, sumMoney } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'
import POSPage from '../page'
import { createTranslator } from 'next-intl'
import arPosCheckout from '../../../../../../messages/ar/posCheckout.json'
import enPosCheckout from '../../../../../../messages/en/posCheckout.json'
import { beginIntent, clearIntent, getPendingAttempt, persistAttempt } from '@/lib/pos/checkout-intent'
import type { CartItem, Customer } from '@/components/pos/types'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/test-shop/pos',
  useSearchParams: () => new URLSearchParams(window.location.search),
}))

jest.mock('next-auth/react', () => ({
  // The cashier is signed in: the checkout-intent flow (station 1.10) needs its id.
  useSession: () => ({ data: { user: { id: 'user-1' } }, status: 'authenticated' }),
}))

/**
 * The real printer is used by the tests that read the document that is
 * really printed: the mock of the module answers the arguments of the call
 * only, and never writes a document.
 */
const mockRealPrint = { enabled: false }
const mockObservePayment = jest.fn()
const mockObserveSale = jest.fn()

jest.mock('@/lib/pos/checkout-intent', () => {
  const actual = jest.requireActual('@/lib/pos/checkout-intent')
  return { ...actual, beginIntent: jest.fn(actual.beginIntent) }
})

jest.mock('@/hooks/usePrint', () => {
  const actual = jest.requireActual<typeof import('@/hooks/usePrint')>(
    '@/hooks/usePrint',
  )

  return {
    ...actual,
    quickPrint: jest.fn(async (...args: Parameters<typeof actual.quickPrint>) => {
      if (!mockRealPrint.enabled) return true
      return actual.quickPrint(...args)
    }),
  }
})

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

// The customer and vehicle dialogs are not part of this flow, and their module
// pulls the server-side auth helpers into the jsdom bundle.
jest.mock('@/components/modals', () => ({
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

// The register panes are not what this suite exercises; the sale flow and the
// receipt builder are. The index is mocked as a whole because the sales
// dashboard it exports pulls the server-side auth helpers into the jsdom bundle.
jest.mock('@/components/pos', () => {
  const { POSPaymentModal } = jest.requireActual('@/components/pos/POSPaymentModal')
  const { SaleSuccessModal } = jest.requireActual('@/components/pos/SaleSuccessModal')
  return {
    ShiftOpenModal: () => null,
    ShiftCloseModal: () => null,
    DiscountModal: () => null,
    HeldSalesModal: () => null,
    ReturnLookupModal: ({
      onLoadSaleForReturn, onManualReturnMode,
    }: {
      onLoadSaleForReturn: (sale: unknown) => void
      onManualReturnMode: () => void
    }) => (
      <div>
        <button type="button" onClick={onManualReturnMode}>manual-return</button>
        <button
          type="button"
          onClick={() =>
            onLoadSaleForReturn({
              id: 'ret-gc-only',
              invoiceNo: 'INV-GC-ONLY',
              createdAt: '2026-12-05T09:00:00.000Z',
              total: '10.000',
              customer: null,
              items: [
                {
                  id: 'ri-1',
                  itemId: 'item-gc',
                  itemName: 'Gift Card 10',
                  quantity: '1',
                  unitPrice: '10.000',
                  total: '10.000',
                  item: { isGiftCard: true },
                },
              ],
            })
          }
        >
          return-gc-only
        </button>
        <button
          type="button"
          onClick={() =>
            onLoadSaleForReturn({
              id: 'ret-gc-mixed',
              invoiceNo: 'INV-GC-MIXED',
              createdAt: '2026-12-05T09:00:00.000Z',
              total: '20.000',
              customer: null,
              items: [
                {
                  id: 'ri-1',
                  itemId: 'item-gc',
                  itemName: 'Gift Card 10',
                  quantity: '1',
                  unitPrice: '10.000',
                  total: '10.000',
                  item: { isGiftCard: true },
                },
                {
                  id: 'ri-2',
                  itemId: 'item-1',
                  itemName: 'Espresso Beans',
                  quantity: '1',
                  unitPrice: '10.000',
                  total: '10.000',
                  item: { isGiftCard: false },
                },
              ],
            })
          }
        >
          return-gc-mixed
        </button>
      </div>
    ),
    VehicleMismatchDialog: () => null,
    PendingAttemptDialog: ({ isOpen, onClose, onResend }: { isOpen: boolean; onClose: () => void; onResend?: () => void }) =>
      isOpen ? <div>
        <button type="button" onClick={onClose}>close-recovery</button>
        {onResend && <button type="button" onClick={onResend}>resend-checkout</button>}
      </div> : null,
    ProductGrid: ({ onAddToCart }: { onAddToCart: (item: unknown) => void }) => (
      <button
        type="button"
        onClick={() =>
          onAddToCart({
            id: 'item-1',
            name: 'Espresso Beans',
            sku: null,
            barcode: null,
            sellingPrice: '10.000',
            currentStock: '100.000',
            reservedStock: '0',
            availableStock: '100.000',
            trackStock: true,
            alternatePartNumbers: null,
            categoryId: null,
          })
        }
      >
        add-item
      </button>
    ),
    CartPanel: ({
      onOpenPayment,
      subtotal,
      discountAmount,
      tax,
      total,
      cart,
      customers,
      selectedCustomer,
      onRemoveFromCart,
      onUpdateQuantity,
      onCustomerChange,
      onClearCart,
      canClearSale,
    }: {
      onOpenPayment: () => void
      subtotal: number
      discountAmount: number
      tax: number
      total: number
      cart: CartItem[]
      customers: Customer[]
      selectedCustomer: Customer | null
      onRemoveFromCart: (id: string) => void
      onUpdateQuantity: (id: string, delta: number) => void
      onCustomerChange: (customer: Customer | null) => void
      onClearCart: () => void
      canClearSale: boolean
    }) => (
      <div>
        <span data-testid="cart-subtotal">{displayMoney(subtotal, 'KWD')}</span>
        <span data-testid="cart-discount">{displayMoney(discountAmount, 'KWD')}</span>
        <span data-testid="cart-tax">{displayMoney(tax, 'KWD')}</span>
        <span data-testid="cart-total">{displayMoney(total, 'KWD')}</span>
        <span data-testid="cart-customer">{customers.find(customer => customer.id === selectedCustomer?.id)?.name}</span>
        {customers[0] && <button type="button" onClick={() => onCustomerChange(customers[0])}>select-first-customer</button>}
        <button type="button" onClick={onClearCart} disabled={!canClearSale}>Clear test sale</button>
        {cart[0] && <>
          <button type="button" onClick={() => onRemoveFromCart(cart[0].cartLineId)}>remove-first-line</button>
          <button type="button" onClick={() => onUpdateQuantity(cart[0].cartLineId, 1)}>increment-first-line</button>
        </>}
        <button type="button" onClick={onOpenPayment}>
          open-payment
        </button>
      </div>
    ),
    POSPaymentModal: (props: Parameters<typeof POSPaymentModal>[0]) => {
      const { isOpen, total, isReturnMode, loyaltyRedeemValue, selectedCustomer, paymentMethod, amountPaid, creditAmount, tenders, giftCardNumber, giftCardInfo, refundMethod, refundableTenders, refundSplit, refundMoneyTotal } = props
      mockObserveSale({ isOpen, total, isReturnMode, loyaltyRedeemValue, selectedCustomer, paymentMethod, amountPaid, creditAmount, tenders, giftCardNumber, giftCardInfo, refundMethod, refundableTenders, refundSplit, refundMoneyTotal })
      mockObservePayment({ refundableTenders: props.refundableTenders, refundSplit: props.refundSplit,
        refundMoneyTotal: props.refundMoneyTotal })
      return <POSPaymentModal {...props} />
    },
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

const LABELS = {
  en: {
    completeSale: 'Complete Sale',
    printReceipt: 'Print Receipt',
  },
  ar: {
    completeSale: 'إتمام البيع',
    printReceipt: 'طباعة الإيصال',
  },
}

/**
 * The language of the screen, and the switch that changes it.
 *
 * The cashier can change the language of the register while the sale of the
 * receipt is loaded, so the screen is rendered here with a language of its
 * own that the test can change at any moment.
 */
let switchToArabic: (() => void) | null = null

function LocaleHost({ initial, children }: { initial: 'en' | 'ar'; children: ReactNode }) {
  const [locale, setLocale] = useState<'en' | 'ar'>(initial)

  useEffect(() => {
    switchToArabic = () => setLocale('ar')
    return () => {
      switchToArabic = null
    }
  }, [])

  return (
    <>
      <span data-testid="locale-marker">{locale}</span>
      <IntlTestProvider locale={locale}>{children}</IntlTestProvider>
    </>
  )
}

function makeShift(
  overrides: {
    printOnComplete?: boolean
    receiptFooter?: string | null
    receiptPrintFormat?: string | null
  } = {},
) {
  return {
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
      printReceiptOnComplete: overrides.printOnComplete ?? false,
      skipPrintPreview: true,
      receiptPrintFormat:
        overrides.receiptPrintFormat === undefined ? '80mm' : overrides.receiptPrintFormat,
      receiptHeader: null,
      receiptFooter: overrides.receiptFooter === undefined ? 'Thanks <script>alert("x")</script>' : overrides.receiptFooter,
      showLogoOnReceipt: false,
      paymentMethods: [
        { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
        { paymentMethod: 'card', isDefault: false, allowInReturns: true, sortOrder: 2 },
      ],
    },
  }
}

interface ReceiptSaleItem {
  id: string
  itemName: string
  quantity: string
  unitPrice: string
  discount: string
  total: string
  serialNumberIds?: string[]
}

interface ReceiptSale {
  id: string
  invoiceNo: string
  createdAt: string
  /** The branch the sale happened at (review round 2, P2-10). */
  branchId?: string | null
  customerName?: string | null
  isReturn?: boolean
  subtotal: string
  discountAmount: string
  taxAmount: string
  total: string
  items: ReceiptSaleItem[]
  payments: { id: string; method: string; amount: string }[]
  changeAmount?: string
}

/**
 * The branches of the company the register may sell in, with the zone of every
 * branch (station 2.7d, review round 1, P2-8).
 */
const BRANCH_OPTIONS = [
  { id: 'branch-1', name: 'Main', nameAr: null, code: 'MAIN', timezone: 'Asia/Kuwait', isDefault: true },
  // A branch that was closed: the register reads it with the open ones, so
  // the receipt of an old sale prints the day of that branch (review round 2,
  // P2-10).
  { id: 'branch-closed', name: 'Closed', nameAr: null, code: 'CLOSED', timezone: 'Asia/Kuwait', isDefault: false },
]

const SALE = {
  id: 'sale-1',
  invoiceNo: 'INV-001',
  createdAt: '2026-12-05T10:00:00.000Z',
  branchId: 'branch-1',
  customerName: 'Ahmed & <b>Bold</b>',
  subtotal: '10.000',
  discountAmount: '1.000',
  taxAmount: '0.500',
  total: '9.500',
  items: [
    {
      id: 'line-1',
      itemName: 'Espresso Beans',
      quantity: '1',
      unitPrice: '10.000',
      discount: '1.000',
      total: '10.000',
      serialNumberIds: ['sn-1'],
    },
  ],
  payments: [
    { id: 'pay-1', method: 'cash', amount: '9.500' },
    { id: 'pay-2', method: 'loyalty_points', amount: '0.000' },
  ],
}

describe('POS receipt i18n', () => {
  const fetchMock = jest.fn()

  beforeAll(() => {
    // jsdom lacks Web Animations API, CSS.supports, ResizeObserver and performance entries.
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
    // The register renders both panes on a desktop width.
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
    fetchMock.mockReset()
    ;(quickPrint as jest.Mock).mockClear()
    global.fetch = fetchMock as unknown as typeof fetch
  })

  function mockApi(
    shift: unknown,
    options: {
      taxInclusive?: boolean
      sale?: ReceiptSale
      serials?: { id: string; serialNumber: string }[]
      // Called when the sale of the receipt is read.
      onSaleFetch?: () => void | Promise<void>
      bookingDraft?: 'loaded' | 'missing-customer' | 'missing-service' | 'inactive-service'
      beforeBookingItems?: () => Promise<void>
      onSalePost?: () => void
      saleDetail?: unknown
    } = {},
  ) {
    const salePayload = options.sale ?? SALE
    const serialsPayload = options.serials ?? [{ id: 'sn-1', serialNumber: 'SN-001' }]
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input)
      const method = (init?.method || 'GET').toUpperCase()
      const ok = (data: unknown) => ({
        ok: true,
        status: 200,
        json: async () => data,
      })
      // Station 1.9c, part C: the payment stays closed until the scope of the
      // caller is known, so the read is answered here.
      if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
      if (url.startsWith('/api/pos-opening-entries?current=true')) return ok({ shift })
      if (options.bookingDraft) {
        if (url.startsWith('/api/service-appointments/')) return ok({ customerId: 'outside-page', lines: [
          { itemId: 'service', performers: [{ userId: 'performer', shareBps: 10000 }] },
          { itemId: 'service', performers: [{ userId: 'performer', shareBps: 10000 }] },
        ] })
        if (url.startsWith('/api/items?')) {
          await options.beforeBookingItems?.()
          const data = options.bookingDraft === 'missing-service' ? [] : [{ id: 'service', kind: 'service', name: 'Service',
            sellingPrice: '4.125', isActive: options.bookingDraft !== 'inactive-service' }]
          return ok({ data, pagination: { total: data.length } })
        }
        if (url.startsWith('/api/customers')) return ok(options.bookingDraft === 'missing-customer'
          ? [] : [{ id: 'outside-page', name: 'Appointment Customer' }])
      }
      if (url.startsWith('/api/items')) return ok({ data: [], pagination: { total: 0 } })
      if (url.startsWith('/api/categories')) return ok([])
      if (url.startsWith('/api/customers')) return ok([])
      if (url.startsWith('/api/held-sales')) return ok([])
      if (url.startsWith('/api/tenant')) {
        return ok({
          name: 'Test Shop',
          phone: '+965 1234 5678',
          address: 'Kuwait City',
          currency: 'KWD',
          taxRate: '0',
          taxInclusive: options.taxInclusive ?? false,
        })
      }
      if (url.startsWith('/api/loyalty-programs')) return ok(null)
      if (url.startsWith('/api/accounting/cost-centers')) return ok([])
      if (url.startsWith('/api/accounting/tax-templates')) return ok([])
      if (url.startsWith('/api/accounting/settings')) return ok({})
      if (url.startsWith('/api/serial-numbers/by-ids')) {
        return ok(serialsPayload)
      }
      if (url.startsWith('/api/print-settings')) return ok({})
      // The zones of the branches of the company (station 2.7d, P2-8).
      if (url.startsWith('/api/branches/options')) {
        // The route of the switcher lists the branches that are open; the
        // register asks for the closed ones as well (review round 2, P2-10).
        const includeInactive = url.includes('includeInactive=true')
        return ok(
          includeInactive
            ? BRANCH_OPTIONS
            : BRANCH_OPTIONS.filter((branch) => branch.id !== 'branch-closed'),
        )
      }
      if (url === '/api/sales' && method === 'POST') {
        options.onSalePost?.()
        return ok({ id: salePayload.id, invoiceNo: salePayload.invoiceNo, total: salePayload.total })
      }
      if (url.startsWith('/api/sales/')) {
        await options.onSaleFetch?.()
        return ok(options.saleDetail ?? salePayload)
      }
      return ok([])
    })
  }

  it.each(['loaded', 'removed-last-line', 'payment-cleared', 'customer-cleared', 'item-loading', 'pending',
    'missing-customer', 'missing-service', 'inactive-service'] as const)('handles the %s booking import without partial state', async scenario => {
    window.history.replaceState(null, '', '/pos?appointment=visit&version=1')
    const scope = { tenantId: 'tenant-1', userId: 'user-1', kind: 'sale' as const }
    const pending = scenario === 'pending' ? beginIntent(scope) : undefined
    if (pending) expect(persistAttempt(pending, { endpoint: '/api/sales', body: { items: [] } })).toBe(true)
    let finishItems = () => {}
    const itemGate = new Promise<void>(resolve => { finishItems = resolve })
    const missing = scenario === 'missing-customer' || scenario === 'missing-service' || scenario === 'inactive-service'
    mockApi({ ...makeShift(), branchId: 'branch-1' }, { bookingDraft: missing ? scenario : 'loaded',
      beforeBookingItems: scenario === 'item-loading' ? () => itemGate : undefined })
    const user = userEvent.setup({ delay: null })
    try {
      renderWithIntl(<CompanyContextProvider value={KWD_COMPANY}><POSPage /></CompanyContextProvider>, { locale: 'en' })
      const convert = await screen.findByRole('button', { name: 'Convert to POS' })
      if (scenario === 'item-loading') {
        await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/items?'))).toBe(true))
        expect(convert).toBeDisabled()
        expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/pos-draft'))).toBe(false)
        finishItems()
      }
      if (scenario === 'removed-last-line') {
        await user.click(await screen.findByRole('button', { name: 'add-item' }))
        await user.click(screen.getByRole('button', { name: 'remove-first-line' }))
      }
      if (scenario === 'payment-cleared') {
        await user.click(await screen.findByRole('button', { name: 'add-item' }))
        await user.click(screen.getByRole('button', { name: 'open-payment' }))
        await user.click(await screen.findByRole('button', { name: 'Cancel', exact: true }))
        expect(convert).toBeDisabled()
        await user.click(screen.getByRole('button', { name: 'Clear test sale' }))
      }
      if (scenario === 'customer-cleared' || scenario === 'pending') {
        await user.click(await screen.findByRole('button', { name: 'select-first-customer' }))
        expect(screen.getByTestId('cart-customer')).toHaveTextContent('Appointment Customer')
        expect(screen.queryByRole('button', { name: 'remove-first-line' })).toBeNull()
        const clear = screen.getByRole('button', { name: 'Clear test sale' })
        if (pending) {
          expect(clear).toBeDisabled()
          expect(screen.getByTestId('cart-customer')).toHaveTextContent('Appointment Customer')
        } else {
          expect(clear).toBeEnabled()
          await user.click(clear)
        }
      }
      if (pending) {
        expect(convert).toBeDisabled()
        expect(getPendingAttempt(scope)?.key).toBe(pending.key)
        expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/pos-draft'))).toBe(false)
      } else if (!missing) {
        await waitFor(() => expect(convert).toBeEnabled())
        await user.click(convert)
        await waitFor(() => expect(screen.getByTestId('cart-total')).toHaveTextContent(displayMoney(8.25, 'KWD')))
        expect(screen.getByTestId('cart-customer')).toHaveTextContent('Appointment Customer')
        await user.click(screen.getByRole('button', { name: 'increment-first-line' }))
        expect(screen.getByTestId('cart-total')).toHaveTextContent(displayMoney(12.375, 'KWD'))
      } else {
        await waitFor(() => expect(convert).toBeEnabled())
        await user.click(convert)
        expect(await screen.findByText('The appointment customer and all active services must be in the loaded POS lists before importing.')).toBeVisible()
        expect(screen.getByTestId('cart-total')).toHaveTextContent(displayMoney(0, 'KWD'))
        expect(screen.getByTestId('cart-customer')).toBeEmptyDOMElement()
        expect(screen.queryByRole('button', { name: 'remove-first-line' })).toBeNull()
      }
    } finally {
      cleanup()
      finishItems()
      clearIntent(scope)
      window.history.replaceState(null, '', '/')
    }
  })

  it('blocks Clear during C1 and gives a new cart a different checkout ID after removing the last line', async () => {
    const scope = { tenantId: 'tenant-1', userId: 'user-1', kind: 'sale' as const }
    jest.mocked(beginIntent).mockClear()
    let posts = 0
    mockApi(makeShift(), { onSalePost: () => { if (++posts === 1) throw new Error('network unavailable') } })
    const user = userEvent.setup({ delay: null })
    window.history.replaceState(null, '', '/pos?appointment=visit&version=1')
    try {
      renderWithIntl(<CompanyContextProvider value={KWD_COMPANY}><POSPage /></CompanyContextProvider>, { locale: 'en' })
      await user.click(await screen.findByRole('button', { name: 'add-item' }))
      await user.click(screen.getByRole('button', { name: 'open-payment' }))
      await user.click(await screen.findByRole('button', { name: LABELS.en.completeSale }))
      await screen.findByRole('button', { name: 'resend-checkout' })
      const first = getPendingAttempt(scope)
      expect(first?.checkoutId).toBeTruthy()
      const clear = screen.getByRole('button', { name: 'Clear test sale' })
      expect(clear).toBeDisabled()
      expect(screen.getByText('Finish or discard the pending payment first.')).toBeVisible()
      await user.click(clear)
      expect(screen.getByTestId('cart-total')).toHaveTextContent(displayMoney(10, 'KWD'))
      expect(screen.getByRole('button', { name: 'Convert to POS' })).toBeDisabled()
      await user.click(screen.getByRole('button', { name: 'remove-first-line' }))
      expect(getPendingAttempt(scope)?.checkoutId).toBe(first?.checkoutId)
      expect(jest.mocked(beginIntent)).toHaveBeenCalledTimes(1)
      await user.click(screen.getByRole('button', { name: 'add-item' }))
      await waitFor(() => {
        const next = jest.mocked(beginIntent).mock.results.at(-1)?.value
        expect(next?.checkoutId).toBeTruthy()
        expect(next?.checkoutId).not.toBe(first?.checkoutId)
      })
      expect(getPendingAttempt(scope)?.key).toBe(first?.key)
      await user.click(screen.getByRole('button', { name: 'resend-checkout' }))
      await screen.findByRole('button', { name: LABELS.en.printReceipt })
      expect(posts).toBe(2)
      expect(getPendingAttempt(scope)).toBeNull()
      expect(screen.getByTestId('cart-total')).toHaveTextContent(displayMoney(10, 'KWD'))
    } finally {
      cleanup()
      clearIntent(scope)
      window.history.replaceState(null, '', '/')
    }
  })

  it.each(['cash', 'card'])('resets to the freshly mounted sale state for a %s-only profile', async paymentMethod => {
    const shift = makeShift()
    shift.posProfile.paymentMethods = [{ paymentMethod, isDefault: true, allowInReturns: true, sortOrder: 1 }]
    mockApi(shift)
    const user = userEvent.setup({ delay: null })
    const mount = () => renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}><POSPage /></CompanyContextProvider>,
      { locale: 'en' },
    )
    const first = mount()
    await user.click(await screen.findByRole('button', { name: 'add-item' }))
    await user.click(screen.getByRole('button', { name: 'open-payment' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel', exact: true }))
    await user.click(screen.getByRole('button', { name: 'Clear test sale' }))
    const reset = mockObserveSale.mock.lastCall?.[0]
    expect(reset).toMatchObject({ paymentMethod, total: 0, selectedCustomer: null })
    first.unmount()
    mount()
    await screen.findByRole('button', { name: 'add-item' })
    await waitFor(() => expect(mockObserveSale.mock.lastCall?.[0]).toEqual(reset))
  })

  it.each(['sale', 'Clear'] as const)('uses the card-only profile default after %s', async reset => {
    const shift = makeShift()
    shift.posProfile.paymentMethods = [{ paymentMethod: 'card', isDefault: true, allowInReturns: true, sortOrder: 1 }]
    mockApi(shift)
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<CompanyContextProvider value={KWD_COMPANY}><POSPage /></CompanyContextProvider>, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'add-item' }))
    if (reset === 'sale') {
      await user.click(screen.getByRole('button', { name: 'open-payment' }))
      await user.click(await screen.findByRole('button', { name: LABELS.en.completeSale }))
      await user.click(await screen.findByRole('button', { name: 'New Sale' }))
    } else {
      await user.click(screen.getByRole('button', { name: 'Clear test sale' }))
    }
    await user.click(screen.getByRole('button', { name: 'add-item' }))
    await user.click(screen.getByRole('button', { name: 'open-payment' }))
    await user.click(await screen.findByRole('button', { name: LABELS.en.completeSale }))
    await screen.findByRole('button', { name: LABELS.en.printReceipt })
    const posts = fetchMock.mock.calls.filter(([url, init]) => url === '/api/sales' && init?.method === 'POST')
    expect(posts).toHaveLength(reset === 'sale' ? 2 : 1)
    for (const [, init] of posts) {
      expect(JSON.parse(String(init.body)).payments.map((tender: { method: string }) => tender.method)).toEqual(['card'])
    }
  })

  it('drops the previous invoice refund plan when clearing before a manual return', async () => {
    mockApi(makeShift(), { saleDetail: { ...SALE, subtotal: '10.000', total: '10.000', discountAmount: '0.000', returns: [],
      items: [{ id: 'ri-2', itemId: 'item-1', itemName: 'Espresso Beans', quantity: '1', unitPrice: '10.000', total: '10.000' }],
      refundableTenders: [{ method: 'card', refundable: '10.000' }],
      refundBasis: { rows: [{ method: 'card', amount: '10.000' }], refundedByMethod: [], saleTotal: '10.000',
        creditedOverpayment: '0.000', receivableOutstanding: '0.000' },
    } })
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<CompanyContextProvider value={KWD_COMPANY}><POSPage /></CompanyContextProvider>, { locale: 'en' })
    await user.click(await screen.findByRole('button', { name: 'return-gc-mixed' }))
    await waitFor(() => expect(mockObservePayment.mock.lastCall?.[0]).toMatchObject({
      refundableTenders: [expect.objectContaining({ method: 'card' })], refundMoneyTotal: '10.000',
    }))
    await user.click(screen.getByRole('button', { name: 'Clear test sale' }))
    await user.click(screen.getByRole('button', { name: 'manual-return' }))
    await user.click(screen.getByRole('button', { name: 'add-item' }))
    expect(mockObservePayment.mock.lastCall?.[0]).toMatchObject({ refundableTenders: [], refundSplit: [], refundMoneyTotal: undefined })
  })

  async function completeSale(
    locale: 'en' | 'ar',
    shift: unknown,
    options: {
      taxInclusive?: boolean
      sale?: ReceiptSale
      serials?: { id: string; serialNumber: string }[]
      paymentButtonName?: string
    } = {},
  ) {
    mockApi(shift, options)
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale },
    )

    await user.click(await screen.findByRole('button', { name: 'add-item' }))
    await user.click(screen.getByRole('button', { name: 'open-payment' }))
    if (options.paymentButtonName) {
      await user.click(await screen.findByRole('button', { name: options.paymentButtonName }))
    }
    await user.click(await screen.findByRole('button', { name: LABELS[locale].completeSale }))
    return user
  }

  function lastPrintCall() {
    const mock = quickPrint as jest.Mock
    const call = mock.mock.calls[mock.mock.calls.length - 1]
    return { documentType: call[0], title: call[1], html: call[2], options: call[3] }
  }

  // Station 2.7d (PM money rule): the cart of the register adds up to the
  // total the route of the sale accepts: the rounded total of every line,
  // the discount of the invoice taken off it and the tax added to it.
  it('adds the cart up to the total the route of the sale accepts', async () => {
    mockApi(makeShift())
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByRole('button', { name: 'add-item' }))

    // The route of the sale: the rounded total of every line of the cart.
    const routeSubtotal = sumMoney([mulMoney('10.000', '1', 'KWD')], 'KWD')
    const routeTotal = addMoney(
      subMoney(routeSubtotal, '0.000', 'KWD'),
      '0.000',
      'KWD',
    )
    expect(routeSubtotal).toBe('10.000')
    expect(routeTotal).toBe('10.000')

    await waitFor(() => {
      expect(screen.getByTestId('cart-subtotal')).toHaveTextContent(routeSubtotal)
    })
    expect(screen.getByTestId('cart-discount')).toHaveTextContent('0.000')
    expect(screen.getByTestId('cart-tax')).toHaveTextContent('0.000')
    expect(screen.getByTestId('cart-total')).toHaveTextContent(routeTotal)
  })

  it('prints an English receipt with the translated labels, the raw values and the paper size', async () => {
    const user = await completeSale('en', makeShift())

    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))

    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    const print = lastPrintCall()

    expect(print.documentType).toBe('receipt')
    expect(print.title).toBe('Receipt-INV-001')
    expect(print.options).toEqual({ paperSize: 'thermal_80mm', locale: 'en' })

    // The fragment carries the language and the direction.
    expect(print.html).toContain('lang="en"')
    expect(print.html).toContain('dir="ltr"')

    // The receipt labels are the English ones, character for character.
    expect(print.html).toContain('Receipt:')
    expect(print.html).toContain('Date:')
    expect(print.html).toContain('Customer:')
    expect(print.html).toContain('Subtotal:')
    expect(print.html).toContain('Discount:')
    expect(print.html).toContain('Tax:')
    expect(print.html).toContain('TOTAL:')
    expect(print.html).toContain('S/N: ')

    // The invoice number and the serial number are isolated as Latin runs.
    expect(print.html).toContain('<bdi dir="ltr">INV-001</bdi>')
    expect(print.html).toContain('<bdi dir="ltr">SN-001</bdi>')

    // Every dynamic text is escaped.
    expect(print.html).toContain('Ahmed &amp; &lt;b&gt;Bold&lt;/b&gt;')
    expect(print.html).toContain('Thanks &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
    expect(print.html).not.toContain('<script>')

    // An unknown tender keeps its raw code.
    expect(print.html).toContain('loyalty_points')
    expect(print.html).toContain('Cash')
  })

  it('prints an Arabic receipt with the Arabic labels and the same money strings', async () => {
    const user = await completeSale('ar', makeShift())

    await user.click(await screen.findByRole('button', { name: LABELS.ar.printReceipt }))

    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    const print = lastPrintCall()

    expect(print.title).toBe('إيصال-INV-001')
    expect(print.options).toEqual({ paperSize: 'thermal_80mm', locale: 'ar' })

    expect(print.html).toContain('lang="ar"')
    expect(print.html).toContain('dir="rtl"')

    expect(print.html).toContain('الإيصال:')
    expect(print.html).toContain('التاريخ:')
    expect(print.html).toContain('العميل:')
    expect(print.html).toContain('المجموع الفرعي:')
    expect(print.html).toContain('الخصم:')
    expect(print.html).toContain('الضريبة:')
    expect(print.html).toContain('الإجمالي:')
    expect(print.html).toContain('الرقم التسلسلي: ')

    expect(print.html).toContain('<bdi dir="ltr">INV-001</bdi>')
    expect(print.html).toContain('<bdi dir="ltr">SN-001</bdi>')

    // The amount keeps its decimals and the total uses the receipt's prefix.
    expect(print.html).toContain('10.000')
    expect(print.html).toContain('9.500')
    expect(print.html).toContain('1.000')
    expect(print.html).toContain('0.500')
    expect(print.html).toContain('<bdi dir="rtl">د.ك <bdi dir="ltr">9.500</bdi></bdi>')
  })

  it('prints the sale date in the pattern, the clock and the zone of the tenant', async () => {
    // The tenant reads DD/MM/YYYY and the 12-hour clock, and its zone is
    // Kuwait: 10:00 UTC of the 5th of December is 13:00 of Kuwait.
    const english = await completeSale('en', makeShift())
    await english.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    const englishHtml = lastPrintCall().html
    expect(englishHtml).toContain('05/12/2026 1:00 PM')
    // The browser-default rendering of the old code carried the seconds; it is gone.
    expect(englishHtml).not.toContain(new Date(SALE.createdAt).toLocaleString())
    // The date of the browser is never the date of the receipt.
    expect(englishHtml).not.toContain('Dec 5, 2026')

    cleanup()
    ;(quickPrint as jest.Mock).mockClear()

    const arabic = await completeSale('ar', makeShift())
    await arabic.click(await screen.findByRole('button', { name: LABELS.ar.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    const arabicHtml = lastPrintCall().html
    expect(arabicHtml).toContain('05/12/2026 1:00 م')
    // The digits of the product are the Latin ones (decision D1).
    expect(arabicHtml).not.toContain('٠٥')
  })

  it('prints the date of the sale in the zone of the branch of the sale', async () => {
    // The tenant reads in UTC and the sale happened in a branch of Kuwait: at
    // 21:05 UTC the branch is already at 00:05 of the next day, so the receipt
    // prints the day of the branch and never the day of the tenant
    // (station 2.7d, review round 1, P2-8).
    const sale: ReceiptSale = {
      ...SALE,
      createdAt: '2026-12-05T21:05:00.000Z',
    }

    mockApi(makeShift(), { sale })
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={{ ...KWD_COMPANY, timezone: 'UTC' }}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByRole('button', { name: 'add-item' }))
    await user.click(screen.getByRole('button', { name: 'open-payment' }))
    await user.click(await screen.findByRole('button', { name: LABELS.en.completeSale }))
    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))

    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    const html = lastPrintCall().html

    // The day and the hour of the branch the sale happened at.
    expect(html).toContain('06/12/2026 12:05 AM')
    // The day and the hour of the tenant are never printed.
    expect(html).not.toContain('05/12/2026 9:05 PM')
  })

  /**
   * Review round 2, P2-10: the receipt of a sale of a branch that was closed
   * prints the day and the hour of that branch.
   *
   * The switcher of the header lists the branches that are open, so the
   * register used to lose the zone of a closed branch, and the receipt of an
   * old sale printed the day of the tenant.
   */
  it('prints the day of a branch that was closed, in the zone of that branch', async () => {
    const closedSale: ReceiptSale = {
      ...SALE,
      branchId: 'branch-closed',
      createdAt: '2026-12-05T21:05:00.000Z',
    }

    mockApi(makeShift(), { sale: closedSale })
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <CompanyContextProvider value={{ ...KWD_COMPANY, timezone: 'UTC' }}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    await user.click(await screen.findByRole('button', { name: 'add-item' }))
    await user.click(screen.getByRole('button', { name: 'open-payment' }))
    await user.click(await screen.findByRole('button', { name: LABELS.en.completeSale }))
    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))

    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    const html = lastPrintCall().html

    // The day and the hour of the branch the sale happened at.
    expect(html).toContain('06/12/2026 12:05 AM')
    // The day and the hour of the tenant are never printed.
    expect(html).not.toContain('05/12/2026 9:05 PM')
    // The register reads the closed branches with the open ones.
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('/api/branches/options?includeInactive=true'),
      ),
    ).toBe(true)
  })

  /**
   * Review round 2, P2-10: the signed discounts of the lines and of the
   * invoice are isolated as Latin runs, like the total of a return.
   */
  it('isolates the signed discounts of the line and of the invoice', async () => {
    const user = await completeSale('en', makeShift())
    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))

    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    const html = lastPrintCall().html

    // The discount of the line and the discount of the invoice.
    const isolated = html.match(/<bdi dir="ltr">-1\.000<\/bdi>/g) ?? []
    expect(isolated).toHaveLength(2)
  })

  it('groups the money of the receipt at 58 mm and at 80 mm', async () => {
    const wideSale: ReceiptSale = {
      ...SALE,
      invoiceNo: 'INV-WIDE-001',
      subtotal: '1234567.890',
      discountAmount: '0.000',
      taxAmount: '0.000',
      total: '1234567.890',
      items: [
        {
          id: 'line-1',
          itemName: 'Espresso Beans',
          quantity: '1',
          unitPrice: '1234567.890',
          discount: '0.000',
          total: '1234567.890',
          serialNumberIds: [],
        },
      ],
      payments: [{ id: 'pay-1', method: 'cash', amount: '1234567.890' }],
    }

    for (const width of ['58mm', '80mm'] as const) {
      cleanup()
      ;(quickPrint as jest.Mock).mockClear()

      const user = await completeSale('en', makeShift({ receiptPrintFormat: width }), { sale: wideSale })
      await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))
      await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))

      const print = lastPrintCall()
      // The amount keeps every digit and is grouped by the language.
      expect(print.html).toContain('1,234,567.890')
      expect(print.html).not.toContain('1234567.890')
    }
  })

  it('prints the largest sale of the storage without losing a digit', async () => {
    // sales.total is numeric(14,3): eleven whole digits and three decimals.
    const maxSale: ReceiptSale = {
      ...SALE,
      invoiceNo: 'INV-MAX-001',
      subtotal: '99999999999.999',
      discountAmount: '0.000',
      taxAmount: '0.000',
      total: '99999999999.999',
      items: [
        {
          id: 'line-1',
          itemName: 'Espresso Beans',
          quantity: '1',
          unitPrice: '99999999999.999',
          discount: '0.000',
          total: '99999999999.999',
          serialNumberIds: [],
        },
      ],
      payments: [{ id: 'pay-1', method: 'cash', amount: '99999999999.999' }],
    }

    const user = await completeSale('en', makeShift(), { sale: maxSale })
    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))

    const html = lastPrintCall().html
    expect(html).toContain('99,999,999,999.999')
    // A float would have written the amount as 100,000,000,000.000.
    expect(html).not.toContain('100,000,000,000.000')
  })

  it('prints a sale of a hundred lines without losing a line', async () => {
    const items = Array.from({ length: 100 }, (_, index) => ({
      id: `line-${index + 1}`,
      itemName: `Item ${index + 1}`,
      quantity: '1',
      unitPrice: '10.000',
      discount: '0.000',
      total: '10.000',
      serialNumberIds: [],
    }))
    const stressSale: ReceiptSale = {
      ...SALE,
      invoiceNo: 'INV-STRESS-001',
      subtotal: '1000.000',
      discountAmount: '0.000',
      taxAmount: '0.000',
      total: '1000.000',
      items,
      payments: [{ id: 'pay-1', method: 'cash', amount: '1000.000' }],
    }

    const user = await completeSale('en', makeShift(), { sale: stressSale })
    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))

    const html = lastPrintCall().html
    expect(html).toContain('Item 1<')
    expect(html).toContain('Item 100')
    expect(html).toContain('1,000.000')
  })
  it('prints the receipt in the language the cashier had when the sale was loaded', async () => {
    const user = userEvent.setup({ delay: null })

    mockApi(makeShift(), {
      // The language of the screen changes while the sale of the receipt is
      // read, and the screen reads itself again in the new language.
      onSaleFetch: async () => {
        switchToArabic?.()
        await new Promise((resolve) => setTimeout(resolve, 0))
      },
    })

    render(
      <LocaleHost initial="en">
        <CompanyContextProvider value={KWD_COMPANY}>
          <POSPage />
        </CompanyContextProvider>
      </LocaleHost>,
    )

    await user.click(await screen.findByRole('button', { name: 'add-item' }))
    await user.click(screen.getByRole('button', { name: 'open-payment' }))
    await user.click(await screen.findByRole('button', { name: LABELS.en.completeSale }))
    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))

    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))

    // The screen changed its language, and the receipt kept the language it
    // was composed in.
    expect(screen.getByTestId('locale-marker')).toHaveTextContent('ar')

    const print = lastPrintCall()
    expect(print.options).toEqual({ paperSize: 'thermal_80mm', locale: 'en' })
    expect(print.html).toContain('KWD 9.500')
    expect(print.html).toContain('lang="en"')
    expect(print.html).toContain('dir="ltr"')
    expect(print.title).toBe('Receipt-INV-001')
    // The language of the sale decides the date of the receipt as well.
    expect(print.html).toContain('05/12/2026 1:00 PM')
  })

  it('keeps the tenant receipt footer', async () => {
    const user = await completeSale('en', makeShift({ receiptFooter: 'Tenant footer' }))
    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    expect(lastPrintCall().html).toContain('Tenant footer')
  })

  it('falls back to the default receipt footer when the tenant has none', async () => {
    const user = await completeSale('en', makeShift({ receiptFooter: null }))
    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    expect(lastPrintCall().html).toContain('Thank you for your purchase!')
  })

  it('falls back to the Arabic default receipt footer when the tenant has none', async () => {
    const user = await completeSale('ar', makeShift({ receiptFooter: null }))
    await user.click(await screen.findByRole('button', { name: LABELS.ar.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    expect(lastPrintCall().html).toContain('شكراً لتسوقك!')
  })

  it('keeps restaurant completion manual with both profile preferences enabled',async()=>{
    const config = await import('@/hooks/usePOSBusinessConfig')
    const original = config.usePOSBusinessConfig
    const retail = jest.spyOn(config,'usePOSBusinessConfig').mockImplementation(()=>({...original(),enableModifiers:false,enableKitchenSend:false,showTableSelector:false}))
    const previous=KWD_COMPANY.businessType
    try {
      KWD_COMPANY.businessType='restaurant'
      await completeSale('en',makeShift({printOnComplete:true}))
      expect(quickPrint).not.toHaveBeenCalled()
    } finally { KWD_COMPANY.businessType=previous; retail.mockRestore() }
  })

  it('prints through the automatic path when the POS profile prints on completion', async () => {
    await completeSale('en', makeShift({ printOnComplete: true }))

    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    const print = lastPrintCall()
    expect(print.title).toBe('Receipt-INV-001')
    expect(print.html).toContain('<bdi dir="ltr">INV-001</bdi>')
    expect(print.html).toContain('lang="en"')
  })

  it('prints through the automatic path in Arabic when printReceiptOnComplete is enabled', async () => {
    await completeSale('ar', makeShift({ printOnComplete: true }))

    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    const print = lastPrintCall()
    expect(print.title).toBe('إيصال-INV-001')
    expect(print.html).toContain('lang="ar"')
    expect(print.html).toContain('dir="rtl"')
    expect(print.html).toContain('<bdi dir="ltr">INV-001</bdi>')
    expect(print.html).toContain('<bdi dir="ltr">SN-001</bdi>')
  })

  it('escapes HTML payloads like <img src=x onerror=1> across dynamic receipt fields in both locales', async () => {
    const xssPayload = '<img src=x onerror=1>'
    const xssSale = {
      ...SALE,
      invoiceNo: `INV-${xssPayload}`,
      customerName: xssPayload,
      items: [
        {
          id: 'line-1',
          itemName: xssPayload,
          quantity: '1',
          unitPrice: '10.000',
          discount: '1.000',
          total: '10.000',
          serialNumberIds: ['sn-1'],
        },
      ],
      payments: [
        { id: 'pay-1', method: xssPayload, amount: '9.500' },
      ],
    }

    const userAr = await completeSale('ar', makeShift({ receiptFooter: xssPayload }), {
      sale: xssSale,
      serials: [{ id: 'sn-1', serialNumber: `SN-${xssPayload}` }],
    })
    await userAr.click(await screen.findByRole('button', { name: LABELS.ar.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))

    const printAr = lastPrintCall()
    expect(printAr.title).toBe(`إيصال-INV-${xssPayload}`)
    expect(printAr.html).not.toContain('<img')
    expect(printAr.html).toContain('&lt;img src=x onerror=1&gt;')
    expect(printAr.html).toContain('<bdi dir="ltr">INV-&lt;img src=x onerror=1&gt;</bdi>')
    expect(printAr.html).toContain('<bdi dir="ltr">SN-&lt;img src=x onerror=1&gt;</bdi>')
  })

  it('gives tenant receipt footer precedence over the Arabic default footer', async () => {
    const user = await completeSale('ar', makeShift({ receiptFooter: 'شكراً لزيارتكم' }))
    await user.click(await screen.findByRole('button', { name: LABELS.ar.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))

    const html = lastPrintCall().html
    expect(html).toContain('شكراً لزيارتكم')
    expect(html).not.toContain('شكراً لتسوقك!')
  })

  it.each(['ar','en'] as const)('reprints escaped accepted restaurant details without charging a modifier twice in %s',async locale=>{
    const sale={...SALE,restaurantOrderNo:'K-21',restaurantOrderType:'dine_in',restaurantServerName:'Noor & Co',
      restaurantTableName:'Table <7>',total:'4.500',subtotal:'4.500',discountAmount:'0.000',taxAmount:'0.000',
      items:[{...SALE.items[0],itemName:'Burger',quantity:'1',unitPrice:'3.000',total:'3.000',discount:'0.000',
        restaurantModifiers:[{name:'Extra <Cheese>',price:'0.500'}],restaurantNotes:'No <onions>'},
        {...SALE.items[0],id:'tea',itemName:'Tea',unitPrice:'1.500',total:'1.500',discount:'0.000'}]}
    const user=await completeSale(locale,makeShift(),{sale})
    for(const count of [1,2]){
      await user.click(await screen.findByRole('button',{name:LABELS[locale].printReceipt}))
      await waitFor(()=>expect(quickPrint).toHaveBeenCalledTimes(count))
      const html=lastPrintCall().html
      for(const label of ['K-21','Noor &amp; Co','Table &lt;7&gt;','Extra &lt;Cheese&gt;','No &lt;onions&gt;','3.000','4.500'])expect(html).toContain(label)
      expect(html).not.toContain('3.500')
    }
  })

  it('omits tax and discount lines when zero and shows inclusive tax label when taxInclusive is true', async () => {
    const noTaxNoDiscSale = {
      ...SALE,
      discountAmount: '0.000',
      taxAmount: '0.000',
      total: '10.000',
      items: [
        {
          id: 'line-1',
          itemName: 'Espresso Beans',
          quantity: '1',
          unitPrice: '10.000',
          discount: '0.000',
          total: '10.000',
          serialNumberIds: [],
        },
      ],
      payments: [{ id: 'pay-1', method: 'cash', amount: '10.000' }],
    }

    const userNoTax = await completeSale('ar', makeShift(), { sale: noTaxNoDiscSale })
    await userNoTax.click(await screen.findByRole('button', { name: LABELS.ar.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))

    const htmlAbsent = lastPrintCall().html
    expect(htmlAbsent).not.toContain('الخصم:')
    expect(htmlAbsent).not.toContain('الضريبة:')
    expect(htmlAbsent).not.toContain('الضريبة (شاملة):')
    expect(htmlAbsent).not.toContain('<span>خصم</span>')

    cleanup()
    ;(quickPrint as jest.Mock).mockClear()
    const userIncl = await completeSale('ar', makeShift(), { taxInclusive: true })
    await userIncl.click(await screen.findByRole('button', { name: LABELS.ar.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    expect(lastPrintCall().html).toContain('الضريبة (شاملة):')
  })

  it.each([
    ['58mm', 'thermal_58mm'],
    ['80mm', 'thermal_80mm'],
    ['A4', 'a4'],
    [null, undefined],
  ])('maps POS profile receiptPrintFormat %p to paperSize %p', async (receiptPrintFormat, expectedPaperSize) => {
    const user = await completeSale('ar', makeShift({ receiptPrintFormat }))
    await user.click(await screen.findByRole('button', { name: LABELS.ar.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    expect(lastPrintCall().options).toEqual({ paperSize: expectedPaperSize, locale: 'ar' })
  })

  it('submits raw tender code card in POST /api/sales when completing a sale in Arabic', async () => {
    await completeSale('ar', makeShift(), { paymentButtonName: 'بطاقة' })

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/sales' && init?.method === 'POST',
    )
    expect(postCall).toBeDefined()
    // Station 3.4: the request carries the list of the tenders, and the raw
    // code of the tender travels with it.
    const body = JSON.parse(String((postCall as [string, RequestInit])[1].body))
    expect(body.payments.map((tender: { method: string }) => tender.method)).toEqual(['card'])
  })

  it('enforces Arabic gift card return guards for gift-card-only and mixed sales', async () => {
    const errorSpy = jest.spyOn(toast, 'error').mockImplementation(() => '')
    const warningSpy = jest.spyOn(toast, 'warning').mockImplementation(() => '')

    mockApi(makeShift())
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <POSPage />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    await user.click(await screen.findByRole('button', { name: 'return-gc-only' }))
    expect(errorSpy).toHaveBeenCalledWith('تتكون هذه العملية من بطاقات هدايا فقط ولا يمكن استرجاعها')

    await user.click(screen.getByRole('button', { name: 'return-gc-mixed' }))
    expect(warningSpy).toHaveBeenCalledWith(
      'تم استبعاد صنف واحد من بطاقات الهدايا — بطاقات الهدايا غير قابلة للاسترجاع',
    )

    errorSpy.mockRestore()
    warningSpy.mockRestore()
  })

  it('prints a KNET tender and the change the cashier gave back', async () => {
    const knetSale = {
      ...SALE,
      invoiceNo: 'INV-KNET-001',
      subtotal: '12.000',
      discountAmount: '0.000',
      taxAmount: '0.000',
      total: '12.000',
      items: [
        {
          id: 'line-1',
          itemName: 'Espresso Beans',
          quantity: '1',
          unitPrice: '12.000',
          discount: '0.000',
          total: '12.000',
          serialNumberIds: [],
        },
      ],
      payments: [
        { id: 'pay-1', method: 'knet', amount: '12.000' },
        { id: 'pay-2', method: 'cash', amount: '5.000' },
      ],
      changeAmount: '5.000',
    }

    const user = await completeSale('en', makeShift(), { sale: knetSale })
    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))

    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))
    const html = lastPrintCall().html

    // Station 3.4: the receipt names the KNET tender and prints the change
    // the cashier gave back.
    expect(html).toContain('KNET')
    expect(html).toContain('12.000')
    expect(html).toContain('Change Due')
    expect(html).toContain('5.000')
    expect(html).toContain('Cash')
  })

  // RCPT: the lines of a return are negative, so the total of a return is a
  // refund and it is printed as one. The header of a return keeps the amount
  // positive, so the receipt has to turn it around itself.
  const returnSale: ReceiptSale = {
    id: 'sale-ret-1',
    invoiceNo: 'INV-RET-001',
    createdAt: '2026-12-05T11:00:00.000Z',
    customerName: null,
    isReturn: true,
    subtotal: '10.000',
    discountAmount: '1.000',
    taxAmount: '0.450',
    total: '9.450',
    items: [
      {
        id: 'line-r1',
        itemName: 'Espresso Beans',
        quantity: '-1',
        unitPrice: '10.000',
        discount: '0.000',
        total: '-10.000',
        serialNumberIds: [],
      },
    ],
    payments: [],
  }

  it('prints the total of a return as a refund (RCPT)', async () => {
    const user = await completeSale('en', makeShift(), { sale: returnSale })
    await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))

    const html = lastPrintCall().html
    // The label says the line is a refund, and the amount is the negative one.
    expect(html).toContain('<span>Subtotal:</span><span>-10.000</span>')
    expect(html).toContain('<span>Discount:</span><span><bdi dir="ltr">-1.000</bdi></span>')
    expect(html).toContain('<span>Tax:</span><span>-0.450</span>')
    expect(html).toContain('<span>REFUND:</span><span><bdi dir="ltr">KWD -9.450</bdi></span>')
    expect(html).not.toContain('<span>TOTAL:</span>')
  })

  it('prints the total of a return as a refund in Arabic (RCPT)', async () => {
    const user = await completeSale('ar', makeShift(), { sale: returnSale })
    await user.click(await screen.findByRole('button', { name: LABELS.ar.printReceipt }))
    await waitFor(() => expect(quickPrint).toHaveBeenCalledTimes(1))

    const html = lastPrintCall().html
    expect(html).toContain('<span>المسترد:</span><span><bdi dir="rtl">د.ك <bdi dir="ltr">-9.450</bdi></bdi></span>')
    expect(html).not.toContain('<span>الإجمالي:</span>')
  })

  describe('the document that is printed', () => {
    beforeAll(() => {
      // jsdom knows no printer: the print of the frame is a no-op, so the
      // document of the frame stays readable.
      const descriptor = Object.getOwnPropertyDescriptor(
        HTMLIFrameElement.prototype,
        'contentWindow',
      )!

      Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
        configurable: true,
        get(this: HTMLIFrameElement) {
          const frameWindow = descriptor.get!.call(this) as Window | null
          if (frameWindow) {
            try {
              frameWindow.print = () => {}
              frameWindow.focus = () => {}
            } catch {
              // The window of the frame keeps its own print.
            }
          }
          return frameWindow
        },
      })
    })

    afterEach(() => {
      mockRealPrint.enabled = false
      jest.restoreAllMocks()
      document.querySelectorAll('iframe[title="Print Frame"]').forEach(frame => frame.remove())
    })

    it.each([
      ['58mm', 'en'], ['58mm', 'ar'],
      ['80mm', 'en'], ['80mm', 'ar'],
    ] as const)('constrains the %s quickPrint document to the paper and lets long names wrap in %s', async (width, locale) => {
      mockRealPrint.enabled = true
      const longName = (locale === 'ar' ? 'حبوبالقهوة' : 'EspressoBeans').repeat(12)
      const sale = { ...SALE, items: [{ ...SALE.items[0], itemName: longName }] }
      const user = await completeSale(locale, makeShift({ receiptPrintFormat: width }), { sale })
      await user.click(await screen.findByRole('button', { name: LABELS[locale].printReceipt }))

      const printed = await waitFor(() => {
        const doc = document.querySelector('iframe')?.contentDocument
        expect(doc?.querySelector('.print-content')).toBeInTheDocument()
        return doc!
      })
      const content = printed.querySelector<HTMLElement>('.print-content')!
      const receipt = content.firstElementChild as HTMLElement
      const styles = printed.querySelector('style')?.textContent
      expect(styles).toMatch(new RegExp(`@page\\s*\\{\\s*size:\\s*${width} 297mm`))
      expect(styles).toMatch(/\.print-content\s*\{\s*width:\s*100%/)
      expect(receipt).toHaveAttribute('lang', locale)
      expect(receipt.style.maxWidth).toBe('100%')
      // jsdom does not lay out text. Check the width and wrapping rules that
      // apply to every line in the actual print document, including a long token.
      expect(receipt.style.overflowWrap).toBe('anywhere')
      expect(Array.from(receipt.querySelectorAll<HTMLElement>('[style]')).every(line =>
        !line.style.minWidth && !line.style.width && line.style.whiteSpace !== 'nowrap',
      )).toBe(true)
      expect(receipt).toHaveTextContent(longName)
    })

    /**
     * A sale that is loaded while the language of the screen changes.
     */
    async function saleInAnotherLanguage() {
      const user = userEvent.setup({ delay: null })

      mockApi(makeShift(), {
        // The language of the screen changes while the sale of the receipt
        // is read, and the screen reads itself again in the new language.
        onSaleFetch: async () => {
          switchToArabic?.()
          await new Promise((resolve) => setTimeout(resolve, 0))
        },
      })

      render(
        <LocaleHost initial="en">
          <CompanyContextProvider value={KWD_COMPANY}>
            <POSPage />
          </CompanyContextProvider>
        </LocaleHost>,
      )

      await user.click(await screen.findByRole('button', { name: 'add-item' }))
      await user.click(screen.getByRole('button', { name: 'open-payment' }))
      await user.click(await screen.findByRole('button', { name: LABELS.en.completeSale }))
      await user.click(await screen.findByRole('button', { name: LABELS.en.printReceipt }))

      return user
    }

    it('carries the title, the language and the direction of the sale in the frame of the print', async () => {
      mockRealPrint.enabled = true
      await saleInAnotherLanguage()

      // The frame of the print carries the document that is printed.
      const frame = await waitFor(() => {
        const found = document.querySelector('iframe')
        expect(found).not.toBeNull()
        return found as HTMLIFrameElement
      })

      const printed = frame.contentDocument
      expect(printed).not.toBeNull()
      expect(printed!.title).toBe('Receipt-INV-001')
      expect(printed!.documentElement.getAttribute('lang')).toBe('en')
      expect(printed!.documentElement.getAttribute('dir')).toBe('ltr')

      // The labels of the receipt are the ones of the language of the sale.
      expect(printed!.body.innerHTML).toContain('Receipt:')
    })

    it('carries the title, the language and the direction of the sale in the window of the print', async () => {
      mockRealPrint.enabled = true

      const written: string[] = []
      const openSpy = jest.spyOn(window, 'open').mockImplementation(
        () =>
          ({
            document: {
              write: (html: string) => {
                written.push(html)
              },
              close: () => {},
            },
          }) as unknown as Window,
      )

      // The frame of the print is not available: the print falls back to the
      // window, and the window is what carries the document.
      const createElement = document.createElement.bind(document)
      jest
        .spyOn(document, 'createElement')
        .mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
          const element = createElement(tagName, options)
          if (String(tagName).toLowerCase() === 'iframe') {
            Object.defineProperty(element, 'contentDocument', {
              configurable: true,
              get: () => null,
            })
            Object.defineProperty(element, 'contentWindow', {
              configurable: true,
              get: () => null,
            })
          }
          return element
        }) as typeof document.createElement)

      await saleInAnotherLanguage()

      await waitFor(() => expect(written).toHaveLength(1))

      expect(written[0]).toContain('<html lang="en" dir="ltr">')
      expect(written[0]).toContain('<title>Receipt-INV-001</title>')
      expect(written[0]).toContain('Receipt:')

      openSpy.mockRestore()
    })
  });
})

it.each(['ar','en'])('labels the offline cash receipt separately from the invoice in %s',locale=>{
 const messages=locale==='ar'?arReceipt:enReceipt
 expect(messages.offlineReceipt).toMatchObject({title:expect.any(String),copy:expect.any(String),change:expect.any(String)})
})
import arReceipt from '../../../../../../messages/ar/print.json'
import enReceipt from '../../../../../../messages/en/print.json'


import {receiptDocument} from '@/lib/print/saved-receipt'
import {createFormatting} from '@/i18n/formatting'
it.each(['en','ar'] as const)('prints saved delivery fees and zero invoices in %s',locale=>{
  const formatting=createFormatting({channel:'receipt',locale,currency:'KWD',dateFormat:null,timeFormat:null,
    timeZone:'Asia/Kuwait',referenceTime:new Date('2026-12-16T10:00:00Z')})
  const messages = locale === 'ar' ? arPosCheckout : enPosCheckout
  const t = createTranslator({ locale, messages: { posCheckout: messages }, namespace: 'posCheckout' })
  const options={locale,formatting,copy:false,t,fallbackCurrency:'KWD'}
  const base={invoiceNo:'R-1',createdAt:'2026-12-16T10:00:00Z',subtotal:'1.250',
    discountAmount:'0',taxAmount:'0',total:'2.000',items:[]}
  const delivery=receiptDocument({...base,restaurantOrderType:'delivery',
    restaurantDeliveryFee:'0.750'},options,new Map())
  expect(delivery.html).toContain(`<span>${messages.service.deliveryFee}</span>`)
  expect(delivery.html).toContain('0.750')
  const zero=receiptDocument({...base,restaurantPartNo:1,restaurantPartCount:2,
    total:'0.000',discountAmount:'1.250',restaurantAllocatedTip:'0.100',restaurantAddedTip:'0.200'},options,new Map())
  expect(zero.html).toContain(messages.service.zeroInvoice)
  expect(zero.html).toContain(messages.service.originalTip)
  expect(zero.html).toContain(messages.service.addedTip)
})

it.each(['en','ar'] as const)('prints original financial shares instead of stock ticks in %s',locale=>{
  const formatting=createFormatting({channel:'receipt',locale,currency:'KWD',dateFormat:null,timeFormat:null,
    timeZone:'Asia/Kuwait',referenceTime:new Date('2026-12-16T10:00:00Z')})
  for(let i=1;i<=30;i++){
    const sale={invoiceNo:'SPL-'+i,createdAt:'2026-12-16T10:00:00Z',restaurantPartNo:i,restaurantPartCount:30,
      restaurantOrderNo:'T7',restaurantOrderType:'dine_in',restaurantTableName:'T7',
      restaurantAllocatedTip:'0.025',restaurantAddedTip:'0.150',discountReason:'Lunch <meal>',
      restaurantReceiptEvidence:{loyaltyReduction:'0.052',lines:[{id:'L',numerator:'1',denominator:'30'}]},
      subtotal:'1.000',discountAmount:'0',taxAmount:'0',total:'0.948',
      items:[{id:'line',restaurantBillPartLineId:'L',itemName:'Tea <hot>',restaurantNotes:'<urgent>',quantity:'0.000',unitPrice:'30.000',discount:'0',total:'1.000'}]}
    for(const copy of [false,true]){
      const [receiptPrintFormat,expected]=[['58mm','thermal_58mm'],['80mm','thermal_80mm'],['A4','a4']][i%3]
      const {html,paperSize}=receiptDocument({...sale,changeAmount:'0.052',payments:[
        {id:'a',method:'cash',amount:'0.600'},{id:'b',method:'knet',amount:'0.400'}]},
        {locale,formatting,copy,t:key=>key,fallbackCurrency:'KWD',
          profile:{receiptPrintFormat,receiptHeader:null,receiptFooter:null}},new Map())
      expect(paperSize).toBe(expected)
      expect(html.includes('printCopy.mark')).toBe(copy)
      expect(html).toContain(i+'/30')
      expect(html).toContain('1/30 x')
      expect(html).toContain('0.052')
      expect(html).toContain('service.originalTip')
      expect(html).toContain('service.addedTip')
      expect(html).toContain('0.025')
      expect(html).toContain('0.150')
      expect(html).toContain('Lunch &lt;meal&gt;')
      expect(html).toContain('&lt;urgent&gt;')
      expect(html).toContain('&lt;hot&gt;')
      expect(html).toContain('0.600')
      expect(html.indexOf('0.400')).toBeGreaterThan(html.indexOf('0.600'))
    }
  }
})
