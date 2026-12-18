import { useState } from 'react'
import { renderWithIntl as render } from '@/test-utils/intl'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { POSPaymentModal } from '@/components/pos/POSPaymentModal'
import { BillSplitPanel } from '@/components/pos/BillSplitPanel'
import { checkoutStorageKey } from '@/lib/pos/checkout-intent'
import type { PaymentMethodConfig, PosTender, RefundableTender } from '@/components/pos/types'

// The panel of the split of a bill is opened from the footer of the modal: it
// only renders its button here, and it subscribes to nothing while it is shut.
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: jest.fn() }))

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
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

// The dialog of the checkout lives in a portal of the document: every test
// starts with an empty document.
afterEach(() => cleanup())

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'restaurant',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/**
 * The register of a QA tenant that holds the same method twice: the table of
 * the methods of a register has no unique key on the pair, so a row written
 * twice stays. The checkout would show two buttons of the same method.
 */
const DUPLICATE_METHODS: PaymentMethodConfig[] = [
  { id: 'pm-row-1', paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
  { id: 'pm-row-2', paymentMethod: 'cash', isDefault: false, allowInReturns: true, sortOrder: 2 },
  { id: 'pm-row-3', paymentMethod: 'card', isDefault: false, allowInReturns: true, sortOrder: 3 },
]

/**
 * The same register, without the id of the row: a register written by an old
 * release has no id on its rows.
 */
const METHODS_WITHOUT_ID: PaymentMethodConfig[] = [
  { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
  { paymentMethod: 'cash', isDefault: false, allowInReturns: true, sortOrder: 2 },
  { paymentMethod: 'card', isDefault: false, allowInReturns: true, sortOrder: 3 },
]

/**
 * The tenders of a sale that was paid with cash twice: the drawer of the sale
 * has two rows of cash, and the refund of a method is one share of it.
 */
const DUPLICATE_REFUND_TENDERS: RefundableTender[] = [
  { method: 'cash', amount: '5.000', refunded: '0.000', refundable: '5.000' },
  { method: 'cash', amount: '3.000', refunded: '0.000', refundable: '3.000' },
  { method: 'card', amount: '2.000', refunded: '0.000', refundable: '2.000' },
]

const KEY_WARNING = /same key|unique .?key/i

/**
 * The console of React during a render.
 *
 * The errors about the keys are kept for the assertion, and every other error
 * is given back to the console it came from: a test of the keys never hides an
 * error it did not mean to hide.
 */
function watchConsoleError() {
  const original = console.error
  const messages: string[] = []
  const spy = jest.spyOn(console, 'error').mockImplementation((...args: Parameters<typeof console.error>) => {
    const message = args.map((arg) => String(arg)).join(' ')
    messages.push(message)
    if (!KEY_WARNING.test(message)) original(...args)
  })
  return {
    messages,
    keyWarnings: () => messages.filter((message) => KEY_WARNING.test(message)),
    restore: () => spy.mockRestore(),
  }
}

interface CheckoutProps {
  methods?: PaymentMethodConfig[]
  isReturnMode?: boolean
  total?: number
  refundMoneyTotal?: string
  refundableTenders?: RefundableTender[]
  initialRefundSplit?: { method: string; amount: string }[]
  onRefundSplitChangeSpy?: jest.Mock
}

/**
 * The checkout of a sale, or the refund of a sale: the same screen, so the
 * same harness serves both.
 */
function renderCheckout({
  methods = [],
  isReturnMode = false,
  total = 7.209,
  refundMoneyTotal,
  refundableTenders = [],
  initialRefundSplit = [],
  onRefundSplitChangeSpy = jest.fn(),
}: CheckoutProps = {}) {
  function Harness() {
    const [tenders, setTenders] = useState<PosTender[]>([
      { id: 'tender-1', method: 'cash', amount: '7.209' },
    ])
    const [refundSplit, setRefundSplit] = useState(initialRefundSplit)
    return (
      <CompanyContextProvider value={KWD_COMPANY}>
        <POSPaymentModal
          isOpen={true}
          onClose={jest.fn()}
          onCompleteSale={jest.fn()}
          isReturnMode={isReturnMode}
          total={total}
          loyaltyRedeemValue={0}
          selectedCustomer={null}
          processing={false}
          paymentMethod={tenders[tenders.length - 1]?.method ?? 'cash'}
          setPaymentMethod={(method) =>
            setTenders(current =>
              current.map((tender, index) =>
                index === current.length - 1 ? { ...tender, method } : tender,
              ),
            )
          }
          tenders={tenders}
          onTendersChange={setTenders}
          refundableTenders={refundableTenders}
          refundSplit={refundSplit}
          onRefundSplitChange={(next) => {
            onRefundSplitChangeSpy(next)
            setRefundSplit(next)
          }}
          refundMoneyTotal={refundMoneyTotal}
          refundMethod="cash"
          setRefundMethod={jest.fn()}
          amountPaid={tenders[tenders.length - 1]?.amount ?? '7.209'}
          setAmountPaid={(value) =>
            setTenders(current =>
              current.map((tender, index) =>
                index === current.length - 1 ? { ...tender, amount: value } : tender,
              ),
            )
          }
          creditAmount=""
          setCreditAmount={jest.fn()}
          customerCredit={0}
          enabledPaymentMethods={methods}
          enabledRefundMethods={['cash', 'card']}
          loyaltyProgram={null}
          loyaltyPointsToRedeem=""
          setLoyaltyPointsToRedeem={jest.fn()}
          showLoyaltyRedeem={false}
          setShowLoyaltyRedeem={jest.fn()}
          tierRedeemRate={1}
          loyaltyRedeemPoints={0}
          currency="KWD"
          giftCardNumber=""
          setGiftCardNumber={jest.fn()}
          giftCardInfo={null}
          giftCardLookupLoading={false}
          onLookupGiftCard={jest.fn()}
        />
      </CompanyContextProvider>
    )
  }

  return { ...render(<Harness />, { locale: 'en' }), onRefundSplitChangeSpy }
}

/**
 * The bill of a restaurant, with its saved split: the shares of the part carry
 * the id of their line.
 */
const SAVED_BILL = {
  id: 't7',
  orderNo: 'T-7',
  orderType: 'dine_in',
  tableId: 'T7',
  table: { name: 'T7' },
  tenantId: 'company',
  splitActor: 'cashier',
  status: 'open',
  updatedAt: 'v1',
  total: '4.000',
  deliveryFee: '0.000',
  items: [{ id: 'tea', itemId: 'tea', itemName: 'Tea', quantity: 4, unitPrice: '1.000' }],
  split: {
    currency: 'KWD',
    protected: false,
    canRedistribute: true,
    rate: '1',
    factor: '0.0100',
    allocationDigest: 'digest',
    parts: [
      {
        id: 'part-1',
        partNo: 1,
        subtotal: '4.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        tipAmount: '0.000',
        total: '4.000',
        taxBreakdown: [],
        lines: [
          {
            id: 'line-1',
            restaurantOrderItemId: 'tea',
            quantityNumerator: '1',
            quantityDenominator: '2',
            postingQuantity: '0.500',
            grossAmount: '2.000',
          },
          {
            id: 'line-2',
            restaurantOrderItemId: 'tea',
            quantityNumerator: '1',
            quantityDenominator: '2',
            postingQuantity: '0.500',
            grossAmount: '2.000',
          },
        ],
      },
    ],
  },
}

/**
 * The answer of a preview: the shares of the part carry no id yet, because the
 * lines of the part are written when the split is confirmed.
 */
const PREVIEW_RESULT = {
  preview: true,
  mode: 'equal',
  expectedUpdatedAt: 'v1',
  currency: 'KWD',
  originalTotal: '4.000',
  combinedTotal: '4.000',
  previewDigest: 'digest',
  parts: [
    {
      partNo: 1,
      subtotal: '4.000',
      discountAmount: '0.000',
      taxAmount: '0.000',
      tipAmount: '0.000',
      total: '4.000',
      taxBreakdown: [],
      lines: [
        {
          restaurantOrderItemId: 'tea',
          quantityNumerator: '1',
          quantityDenominator: '2',
          postingQuantity: '0.500',
          grossAmount: '2.000',
        },
        {
          restaurantOrderItemId: 'tea',
          quantityNumerator: '1',
          quantityDenominator: '4',
          postingQuantity: '0.250',
          grossAmount: '1.000',
        },
      ],
    },
  ],
}

/**
 * The panel of the split of a bill, with the server of the bill behind it.
 */
function mockBillServer(bill: unknown, preview: unknown) {
  const original = global.fetch
  const fetchMock = jest.fn(async (_url: string, options?: RequestInit) => ({
    ok: true,
    json: async () => (options?.method ? preview : bill),
  }))
  global.fetch = fetchMock as unknown as typeof fetch
  return {
    fetchMock,
    restore: () => {
      global.fetch = original
      window.sessionStorage.removeItem(
        checkoutStorageKey({
          kind: 'sale',
          tenantId: 'company',
          userId: 'cashier',
          billId: 'split:t7',
        }),
      )
    },
  }
}

describe('the checkout of the register and the duplicate keys', () => {
  it('writes no key warning when the register holds the same method twice', () => {
    const watch = watchConsoleError()

    try {
      renderCheckout({ methods: DUPLICATE_METHODS })
      // The cashier types the amount: the dialog renders again and again, and
      // the warning of React would be written again with the same key.
      const amount = screen.getByRole('spinbutton')
      fireEvent.change(amount, { target: { value: '5' } })
      fireEvent.change(amount, { target: { value: '7.209' } })

      // One button per method: the cashier never sees two buttons of cash.
      expect(screen.getAllByRole('button', { name: 'Cash' })).toHaveLength(1)
      expect(screen.getAllByRole('button', { name: 'Card' })).toHaveLength(1)
      expect(watch.keyWarnings()).toEqual([])
    } finally {
      watch.restore()
    }
  })

  it('writes no key warning when a row of the register carries no id', () => {
    const watch = watchConsoleError()

    try {
      renderCheckout({ methods: METHODS_WITHOUT_ID })
      const amount = screen.getByRole('spinbutton')
      fireEvent.change(amount, { target: { value: '5' } })

      expect(screen.getAllByRole('button', { name: 'Cash' })).toHaveLength(1)
      expect(screen.getAllByRole('button', { name: 'Card' })).toHaveLength(1)
      expect(watch.keyWarnings()).toEqual([])
    } finally {
      watch.restore()
    }
  })

  it('merges the tenders of the same method of a refund into one share', () => {
    const watch = watchConsoleError()
    const onRefundSplitChangeSpy = jest.fn()

    try {
      renderCheckout({
        isReturnMode: true,
        total: -10,
        refundMoneyTotal: '10.000',
        refundableTenders: DUPLICATE_REFUND_TENDERS,
        initialRefundSplit: [
          { method: 'cash', amount: '8.000' },
          { method: 'card', amount: '2.000' },
        ],
        onRefundSplitChangeSpy,
      })

      // One field per method: the two rows of cash of the drawer are one
      // channel of the money, and the field carries what is left of it.
      const fields = screen.getAllByRole('spinbutton')
      expect(fields).toHaveLength(2)
      expect((fields[0] as HTMLInputElement).value).toBe('8.000')
      expect(screen.queryByText(/5\.000/)).toBeNull()
      expect(screen.getByText(/8\.000/)).toBeVisible()

      // The split adds up to the money that is paid back: the refund may go.
      expect(screen.queryByText('The split does not add up to the amount that is paid back')).toBeNull()
      expect(screen.getByTestId('pos-submit')).toBeEnabled()

      // A share of a method is written once: the server refuses a split that
      // names the same method twice.
      fireEvent.change(fields[0], { target: { value: '5' } })
      expect(onRefundSplitChangeSpy).toHaveBeenCalledWith([
        { method: 'cash', amount: '5' },
        { method: 'card', amount: '2.000' },
      ])

      // The split does not add up any more: the refund may not go.
      expect(
        screen.getByText('The split does not add up to the amount that is paid back'),
      ).toBeVisible()
      expect(screen.getByTestId('pos-submit')).toBeDisabled()
      expect(watch.keyWarnings()).toEqual([])
    } finally {
      watch.restore()
    }
  })
})

describe('the split of the bill and the shares of a part', () => {
  it('writes no key warning for the saved shares of a part', async () => {
    const watch = watchConsoleError()
    const server = mockBillServer(SAVED_BILL, PREVIEW_RESULT)

    try {
      render(<BillSplitPanel orderId="t7" currency="KWD" />, { locale: 'en' })
      fireEvent.click(screen.getByTestId('bill-split'))

      // The two shares of the same item of the part carry the id of their own
      // line: they are two shares, and the key of a share is never its place.
      const shares = await screen.findAllByTestId('split-share')
      expect(shares).toHaveLength(2)
      expect(watch.keyWarnings()).toEqual([])
    } finally {
      server.restore()
      watch.restore()
    }
  })

  it('writes no key warning for the shares of a preview', async () => {
    const watch = watchConsoleError()
    const bill = { ...SAVED_BILL, split: undefined }
    const server = mockBillServer(bill, PREVIEW_RESULT)

    try {
      render(<BillSplitPanel orderId="t7" currency="KWD" />, { locale: 'en' })
      fireEvent.click(screen.getByTestId('bill-split'))
      fireEvent.click(await screen.findByTestId('preview'))

      // The shares of a preview carry no id: the item, the fraction and the
      // money of the share are what tell one share from another.
      const shares = await screen.findAllByTestId('split-share')
      expect(shares).toHaveLength(2)
      expect(watch.keyWarnings()).toEqual([])
    } finally {
      server.restore()
      watch.restore()
    }
  })
})
