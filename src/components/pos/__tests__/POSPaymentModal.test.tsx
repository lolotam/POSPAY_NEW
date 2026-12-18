import { useState } from 'react'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { POSPaymentModal } from '@/components/pos/POSPaymentModal'
import type { Customer, LoyaltyProgram, PaymentMethodConfig, PosTender } from '@/components/pos/types'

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

const PAYMENT_METHODS: PaymentMethodConfig[] = [
  { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
  { paymentMethod: 'card', isDefault: false, allowInReturns: true, sortOrder: 2 },
  { paymentMethod: 'credit', isDefault: false, allowInReturns: false, sortOrder: 3 },
]

// The program of the loyalty tests: 100 points are the minimum, a point is
// worth 0.0100.
const LOYALTY_PROGRAM: LoyaltyProgram = {
  id: 'program-1',
  name: 'Rewards',
  collectionFactor: '1.0000',
  conversionFactor: '0.0100',
  minRedemptionPoints: 100,
  status: 'active',
  tiers: [{
    id: 'tier-1', name: 'Bronze', tier: 'bronze', minPoints: 0,
    earnRate: '1.00', redeemRate: '1.00', isActive: true,
  }],
}

const LOYALTY_CUSTOMER: Customer = {
  id: 'customer-1',
  name: 'Nadia',
  phone: null,
  loyaltyPoints: 500,
  loyaltyTier: 'bronze',
}

interface HarnessProps {
  initialAmountPaid?: string
  initialPaymentMethod?: string
  /** The tenders the screen starts with (station 3.4). */
  initialTenders?: PosTender[]
  initialRefundMethod?: string
  initialCreditAmount?: string
  overrides?: Partial<React.ComponentProps<typeof POSPaymentModal>>
  /** The split of the refund the screen starts with (station 3.4, D3). */
  initialRefundSplit?: { method: string; amount: string }[]
  onAmountPaidSpy?: jest.Mock
  onPaymentMethodSpy?: jest.Mock
  onRefundMethodSpy?: jest.Mock
  onTendersChangeSpy?: jest.Mock
  onRefundSplitChangeSpy?: jest.Mock
  locale?: 'en' | 'ar'
  /** The company of the screen: its currency decides the decimals of the money. */
  company?: CompanyContext
}

function renderPaymentModal({
  initialAmountPaid = '7.209',
  initialPaymentMethod = 'cash',
  initialTenders,
  initialRefundMethod = 'cash',
  initialCreditAmount = '',
  overrides = {},
  onAmountPaidSpy = jest.fn(),
  onPaymentMethodSpy = jest.fn(),
  onRefundMethodSpy = jest.fn(),
  onTendersChangeSpy = jest.fn(),
  onRefundSplitChangeSpy = jest.fn(),
  initialRefundSplit = [],
  locale = 'en',
  company = KWD_COMPANY,
}: HarnessProps = {}) {
  const onClose = jest.fn()
  const onCompleteSale = jest.fn()

  function Harness() {
    // Station 3.4: the screen works with the list of the tenders. The last
    // one of the list is the tender the screen edits.
    const [tenders, setTenders] = useState<PosTender[]>(
      initialTenders ?? [
        { id: 'tender-1', method: initialPaymentMethod, amount: initialAmountPaid },
      ],
    )
    const activeTender = tenders[tenders.length - 1]
    const [creditAmount, setCreditAmount] = useState(initialCreditAmount)
    const [refundMethod, setRefundMethod] = useState(initialRefundMethod)
    // The split of the refund is a state of the screen: the cashier edits it.
    const [refundSplit, setRefundSplit] = useState(initialRefundSplit)
    const [loyaltyPointsToRedeem, setLoyaltyPointsToRedeem] = useState('')
    const [showLoyaltyRedeem, setShowLoyaltyRedeem] = useState(false)
    const [giftCardNumber, setGiftCardNumber] = useState('')

    return (
      <CompanyContextProvider value={company}>
        <POSPaymentModal
          isOpen={true}
          onClose={onClose}
          onCompleteSale={onCompleteSale}
          isReturnMode={false}
          total={7.209}
          loyaltyRedeemValue={0}
          selectedCustomer={null}
          processing={false}
          paymentMethod={activeTender?.method ?? initialPaymentMethod}
          setPaymentMethod={(method) => {
            onPaymentMethodSpy(method)
            setTenders(list =>
              list.map((tender, index) =>
                index === list.length - 1 ? { ...tender, method } : tender,
              ),
            )
          }}
          tenders={tenders}
          onTendersChange={(list) => {
            onTendersChangeSpy(list)
            setTenders(list)
          }}
          // Station 3.4 (decision D3): the split of the refund.
          refundableTenders={[]}
          refundSplit={refundSplit}
          onRefundSplitChange={(next) => {
            onRefundSplitChangeSpy(next)
            setRefundSplit(next)
          }}
          refundMethod={refundMethod}
          setRefundMethod={(method) => {
            onRefundMethodSpy(method)
            setRefundMethod(method)
          }}
          amountPaid={activeTender?.amount ?? initialAmountPaid}
          setAmountPaid={(value) => {
            onAmountPaidSpy(value)
            setTenders(list =>
              list.map((tender, index) =>
                index === list.length - 1 ? { ...tender, amount: value } : tender,
              ),
            )
          }}
          creditAmount={creditAmount}
          setCreditAmount={setCreditAmount}
          customerCredit={0}
          enabledPaymentMethods={PAYMENT_METHODS}
          enabledRefundMethods={['cash', 'card']}
          loyaltyProgram={null}
          loyaltyPointsToRedeem={loyaltyPointsToRedeem}
          setLoyaltyPointsToRedeem={setLoyaltyPointsToRedeem}
          showLoyaltyRedeem={showLoyaltyRedeem}
          setShowLoyaltyRedeem={setShowLoyaltyRedeem}
          tierRedeemRate={1}
          loyaltyRedeemPoints={0}
          currency="KWD"
          giftCardNumber={giftCardNumber}
          setGiftCardNumber={setGiftCardNumber}
          giftCardInfo={null}
          giftCardLookupLoading={false}
          onLookupGiftCard={jest.fn()}
          {...overrides}
        />
      </CompanyContextProvider>
    )
  }

  return {
    ...render(<Harness />, { locale }),
    onClose,
    onCompleteSale,
    onAmountPaidSpy,
    onPaymentMethodSpy,
    onRefundMethodSpy,
    onTendersChangeSpy,
    onRefundSplitChangeSpy,
  }
}

describe('POSPaymentModal', () => {
  it('requires the delivery fee in the tender and gives change from the fee-inclusive total', async () => {
    const user = userEvent.setup({ delay: null })
    const { onAmountPaidSpy } = renderPaymentModal({
      initialAmountPaid: '7.209',
      overrides: { total: 8.459, confirmedRestaurantTotal: '8.459', confirmedDeliveryFee: '1.250' },
    })
    const complete = await screen.findByRole('button', { name: 'Complete Sale' })
    expect(complete).toBeDisabled()
    expect(screen.getByText('Balance Due')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '10.000' }))
    expect(complete).toBeEnabled()
    expect(await screen.findByText('Change Due')).toBeInTheDocument()
    expect(screen.getByText('KWD 1.541')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Exact' }))
    expect(onAmountPaidSpy).toHaveBeenLastCalledWith('8.459')
    expect(screen.queryByText('Change Due')).not.toBeInTheDocument()
  })

  it('prefills a gift card with what is still due after the other tenders (Codex P2 #2)', async () => {
    const withGiftCard: PaymentMethodConfig[] = [
      { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
      { paymentMethod: 'gift_card', isDefault: false, allowInReturns: false, sortOrder: 2 },
    ]

    const { onTendersChangeSpy } = renderPaymentModal({
      initialPaymentMethod: 'gift_card',
      // The customer already paid 4.000 in cash: the card may only carry the
      // 3.209 that are still due, never the whole 7.209 of the sale.
      initialTenders: [
        { id: 'tender-1', method: 'cash', amount: '4.000' },
        { id: 'tender-2', method: 'gift_card', amount: '0.000' },
      ],
      overrides: {
        enabledPaymentMethods: withGiftCard,
        giftCardInfo: {
          id: 'gc-1',
          cardNumber: 'GC-001',
          currentBalance: 10,
          status: 'active',
          expiryDate: null,
          customerName: null,
        },
      },
    })

    await waitFor(() => expect(onTendersChangeSpy).toHaveBeenCalled())
    const lastCall = onTendersChangeSpy.mock.calls[onTendersChangeSpy.mock.calls.length - 1][0]
    expect(lastCall[0].amount).toBe('4.000')
    expect(lastCall[1].amount).toBe('3.209')
  })

  it('prefills a gift card with the balance of the card when it is the smaller of the two', async () => {
    const withGiftCard: PaymentMethodConfig[] = [
      { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
      { paymentMethod: 'gift_card', isDefault: false, allowInReturns: false, sortOrder: 2 },
    ]

    const { onTendersChangeSpy } = renderPaymentModal({
      initialPaymentMethod: 'gift_card',
      initialTenders: [
        { id: 'tender-1', method: 'cash', amount: '4.000' },
        { id: 'tender-2', method: 'gift_card', amount: '0.000' },
      ],
      overrides: {
        enabledPaymentMethods: withGiftCard,
        giftCardInfo: {
          id: 'gc-2',
          cardNumber: 'GC-002',
          currentBalance: 1.5,
          status: 'active',
          expiryDate: null,
          customerName: null,
        },
      },
    })

    await waitFor(() => expect(onTendersChangeSpy).toHaveBeenCalled())
    const lastCall = onTendersChangeSpy.mock.calls[onTendersChangeSpy.mock.calls.length - 1][0]
    expect(lastCall[1].amount).toBe('1.500')
  })

  it('shows KWD quick amount buttons for total 7.209 and Change Due KWD 2.791 when choosing 10', async () => {
    const user = userEvent.setup({ delay: null })
    const { onAmountPaidSpy } = renderPaymentModal()

    expect(await screen.findByText('Total Amount')).toBeInTheDocument()
    expect(screen.getByText('KWD 7.209')).toBeInTheDocument()

    // KWD note denominations [0.25, 0.5, 1, 5, 10, 20] generate Exact, 7.250, 7.500, 8.000, 10.000
    for (const label of ['Exact', '7.250', '7.500', '8.000', '10.000']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    }

    await user.click(screen.getByRole('button', { name: '10.000' }))

    await waitFor(() => {
      expect(onAmountPaidSpy).toHaveBeenCalledWith('10.000')
      expect(screen.getByText('Change Due')).toBeInTheDocument()
      expect(screen.getByText('KWD 2.791')).toBeInTheDocument()
    })
  })

  it('calls onCompleteSale on Complete Sale and onClose on Cancel', async () => {
    const user = userEvent.setup({ delay: null })
    const { onCompleteSale, onClose } = renderPaymentModal()

    const completeBtn = await screen.findByRole('button', { name: 'Complete Sale' })
    expect(completeBtn).toBeEnabled()

    await user.click(completeBtn)
    expect(onCompleteSale).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('cannot be dismissed while the sale is processing', async () => {
    const user = userEvent.setup({ delay: null })
    const { onClose, onCompleteSale } = renderPaymentModal({ overrides: { processing: true } })

    expect(await screen.findByRole('button', { name: /Processing/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Close dialog' })).not.toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()
    expect(onCompleteSale).not.toHaveBeenCalled()
  })

  it('shows Balance Due and disables Complete Sale for a partial cash amount, while disabling Complete Sale for credit without customer', async () => {
    const user = userEvent.setup({ delay: null })
    renderPaymentModal({ initialAmountPaid: '5.000' })

    expect(await screen.findByText('Balance Due')).toBeInTheDocument()
    expect(screen.getByText('KWD 2.209')).toBeInTheDocument()

    // Station 3.4: the sale is confirmed when nothing remains due. A partial
    // cash amount leaves a balance, so the sale cannot be confirmed.
    const completeBtn = screen.getByRole('button', { name: 'Complete Sale' })
    expect(completeBtn).toBeDisabled()

    // Credit without a selected customer disables Complete Sale
    await user.click(screen.getByRole('button', { name: 'Credit' }))
    await waitFor(() => {
      expect(screen.getByText('Please select a customer for credit sales')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Complete Sale' })).toBeDisabled()
    })
  })

  it('shows the Arabic labels beside the unchanged payment values', async () => {
    renderPaymentModal({ locale: 'ar' })

    expect(await screen.findByText('إجمالي المبلغ')).toBeInTheDocument()
    expect(screen.getByText('د.ك 7.209')).toBeInTheDocument()

    // The checkout tenders keep their own Arabic names.
    expect(screen.getByRole('button', { name: 'نقداً' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'بطاقة' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ائتمان' })).toBeInTheDocument()
  })

  it('keeps the Exact quick amount behaviour in both languages', async () => {
    const user = userEvent.setup({ delay: null })
    const english = renderPaymentModal({ initialAmountPaid: '0.000' })
    await user.click(await screen.findByRole('button', { name: 'Exact' }))
    expect(english.onAmountPaidSpy).toHaveBeenCalledWith('7.209')
    english.unmount()

    const arabic = renderPaymentModal({ initialAmountPaid: '0.000', locale: 'ar' })
    await user.click(await screen.findByRole('button', { name: 'المبلغ بالضبط' }))
    expect(arabic.onAmountPaidSpy).toHaveBeenCalledWith('7.209')
  })

  it('keeps the raw code of a tender the profile does not know', async () => {
    const unknown: PaymentMethodConfig[] = [
      { paymentMethod: 'cod_bacs', isDefault: false, allowInReturns: true, sortOrder: 4 },
    ]
    renderPaymentModal({ overrides: { enabledPaymentMethods: unknown } })

    // The caption of an unknown tender is its raw code, in both languages.
    expect(await screen.findByRole('button', { name: 'cod_bacs' })).toBeInTheDocument()
  })

  it('keeps a gift card guard in Arabic', async () => {
    const user = userEvent.setup({ delay: null })
    const withGiftCard: PaymentMethodConfig[] = [
      { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
      { paymentMethod: 'gift_card', isDefault: false, allowInReturns: false, sortOrder: 2 },
      { paymentMethod: 'credit', isDefault: false, allowInReturns: false, sortOrder: 3 },
    ]
    renderPaymentModal({
      locale: 'ar',
      initialPaymentMethod: 'gift_card',
      overrides: { enabledPaymentMethods: withGiftCard },
    })

    expect(await screen.findByText('بطاقة الهدايا')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('أدخل رقم البطاقة')).toBeInTheDocument()
    // Without an active card the sale cannot be completed.
    expect(screen.getByRole('button', { name: 'إتمام البيع' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'ائتمان' }))
    await waitFor(() => {
      expect(screen.getByText('يرجى اختيار عميل لعمليات البيع الآجلة')).toBeInTheDocument()
    })
  })

  it('emits unchanged raw tender codes when Arabic payment buttons are clicked', async () => {
    const user = userEvent.setup({ delay: null })
    const allMethods: PaymentMethodConfig[] = [
      { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
      { paymentMethod: 'card', isDefault: false, allowInReturns: true, sortOrder: 2 },
      { paymentMethod: 'bank_transfer', isDefault: false, allowInReturns: true, sortOrder: 3 },
      { paymentMethod: 'credit', isDefault: false, allowInReturns: false, sortOrder: 4 },
      { paymentMethod: 'gift_card', isDefault: false, allowInReturns: false, sortOrder: 5 },
      { paymentMethod: 'mobile_payment', isDefault: false, allowInReturns: true, sortOrder: 6 },
    ]
    const { onPaymentMethodSpy } = renderPaymentModal({
      locale: 'ar',
      overrides: { enabledPaymentMethods: allMethods },
    })

    const pairs: [string, string][] = [
      ['بطاقة', 'card'],
      ['تحويل', 'bank_transfer'],
      ['ائتمان', 'credit'],
      ['بطاقة هدايا', 'gift_card'],
      ['دفع عبر الجوال', 'mobile_payment'],
      ['نقداً', 'cash'],
    ]

    for (const [label, expectedCode] of pairs) {
      await user.click(await screen.findByRole('button', { name: label }))
      expect(onPaymentMethodSpy).toHaveBeenLastCalledWith(expectedCode)
    }
  })

  it('keeps the raw code of an unknown tender in Arabic and emits it unchanged', async () => {
    const user = userEvent.setup({ delay: null })
    const unknown: PaymentMethodConfig[] = [
      { paymentMethod: 'cod_bacs', isDefault: false, allowInReturns: true, sortOrder: 4 },
    ]
    const { onPaymentMethodSpy } = renderPaymentModal({
      locale: 'ar',
      overrides: { enabledPaymentMethods: unknown },
    })

    const btn = await screen.findByRole('button', { name: 'cod_bacs' })
    await user.click(btn)
    expect(onPaymentMethodSpy).toHaveBeenCalledWith('cod_bacs')
  })

  it.each([
    [1.125, '7.084'],
    [0, '8.209'],
  ] as const)('takes an exact confirmed restaurant payment with loyalty %s and the tip already included', async (loyaltyRedeemValue, due) => {
    const user = userEvent.setup({ delay: null })
    const { onAmountPaidSpy, onCompleteSale } = renderPaymentModal({
      initialAmountPaid: due,
      overrides: { confirmedRestaurantTotal: '8.209', tipAmount: 1, loyaltyRedeemValue },
    })
    const complete = await screen.findByRole('button', { name: 'Complete Sale' })
    expect(complete).toBeEnabled()
    expect(screen.queryByText('Balance Due')).toBeNull()
    expect(screen.queryByText('Change Due')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Exact' }))
    expect(onAmountPaidSpy).toHaveBeenLastCalledWith(due)
    await user.click(complete)
    expect(onCompleteSale).toHaveBeenCalledTimes(1)
  })

  it('keeps Exact and note quick-amount calculations identical in English and Arabic with credit and tip', async () => {
    const user = userEvent.setup({ delay: null })

    const english = renderPaymentModal({
      initialAmountPaid: '0.000',
      initialCreditAmount: '2.000',
      overrides: { tipAmount: 1 },
      locale: 'en',
    })
    // total 7.209 + tip 1.000 - credit 2.000 = 6.209 remaining
    await user.click(await screen.findByRole('button', { name: 'Exact' }))
    expect(english.onAmountPaidSpy).toHaveBeenLastCalledWith('6.209')
    await user.click(screen.getByRole('button', { name: '10.000' }))
    expect(english.onAmountPaidSpy).toHaveBeenLastCalledWith('10.000')
    expect(screen.getByText('Change Due')).toBeInTheDocument()
    expect(screen.getByText('KWD 3.791')).toBeInTheDocument()
    english.unmount()

    const arabic = renderPaymentModal({
      initialAmountPaid: '0.000',
      initialCreditAmount: '2.000',
      overrides: { tipAmount: 1 },
      locale: 'ar',
    })
    await user.click(await screen.findByRole('button', { name: 'المبلغ بالضبط' }))
    expect(arabic.onAmountPaidSpy).toHaveBeenLastCalledWith('6.209')
    await user.click(screen.getByRole('button', { name: '10.000' }))
    expect(arabic.onAmountPaidSpy).toHaveBeenLastCalledWith('10.000')
    expect(screen.getByText('المبلغ المستحق للعميل')).toBeInTheDocument()
    expect(screen.getByText('د.ك 3.791')).toBeInTheDocument()
  })

  it('enforces gift card unusable and partial-balance guards in Arabic', async () => {
    const withGiftCard: PaymentMethodConfig[] = [
      { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
      { paymentMethod: 'gift_card', isDefault: false, allowInReturns: false, sortOrder: 2 },
    ]

    const blocked = renderPaymentModal({
      locale: 'ar',
      initialPaymentMethod: 'gift_card',
      overrides: {
        enabledPaymentMethods: withGiftCard,
        giftCardInfo: {
          id: 'gc-1',
          cardNumber: 'GC-BLOCKED',
          currentBalance: 10,
          status: 'blocked',
          expiryDate: null,
          customerName: null,
        },
      },
    })
    expect(await screen.findByText('حالة البطاقة blocked — لا يمكن استخدامها')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إتمام البيع' })).toBeDisabled()
    blocked.unmount()

    renderPaymentModal({
      locale: 'ar',
      initialPaymentMethod: 'gift_card',
      overrides: {
        enabledPaymentMethods: withGiftCard,
        giftCardInfo: {
          id: 'gc-2',
          cardNumber: 'GC-001',
          currentBalance: 3,
          status: 'active',
          expiryDate: null,
          customerName: null,
        },
      },
    })
    expect(await screen.findByText('بطاقة فعّالة')).toBeInTheDocument()
    const cardNumber = screen.getByText('GC-001')
    expect(cardNumber.tagName).toBe('BDI')
    expect(cardNumber).toHaveAttribute('dir', 'ltr')
    expect(screen.getByText('د.ك 3.000')).toBeInTheDocument()
    expect(
      screen.getByText('رصيد البطاقة أقل من الإجمالي. المتبقي د.ك 4.209 يحتاج إلى دفعة أخرى.'),
    ).toBeInTheDocument()
    // The card carries its balance only: a card of 3.000 does not settle a
    // sale of 7.209, so the sale waits for another tender.
    expect(screen.getByRole('button', { name: 'إتمام البيع' })).toBeDisabled()
  })

  it.each([
    ['en', 'Cash', 'Card'],
    ['ar', 'نقداً', 'بطاقة'],
  ] as const)('disables card refunds for a cash invoice in %s', async (locale, cash, card) => {
    const user = userEvent.setup({ delay: null })
    const { onRefundMethodSpy } = renderPaymentModal({
      locale,
      initialRefundMethod: 'cash',
      overrides: {
        isReturnMode: true,
        total: -5,
        enabledRefundMethods: ['cash', 'card'],
        refundableTenders: [{ method: 'cash', amount: '5.000', refunded: '0.000', refundable: '5.000' }],
        refundMoneyTotal: '5.000',
      },
    })

    const cardButton = await screen.findByRole('button', { name: card })
    expect(cardButton).toBeDisabled()
    expect(screen.getByRole('button', { name: cash })).toBeEnabled()
    await user.click(cardButton)
    expect(onRefundMethodSpy).not.toHaveBeenCalled()
  })

  it('enforces refund credit guard and emits raw refund method codes in Arabic', async () => {
    const user = userEvent.setup({ delay: null })

    const noCustomer = renderPaymentModal({
      locale: 'ar',
      initialRefundMethod: 'credit',
      overrides: {
        isReturnMode: true,
        total: -7.209,
        selectedCustomer: null,
        enabledRefundMethods: ['cash', 'card', 'bank_transfer', 'credit'],
      },
    })

    expect(await screen.findByRole('heading', { name: 'تنفيذ الاسترداد' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ائتمان' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'تنفيذ الاسترداد' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'بطاقة' }))
    expect(noCustomer.onRefundMethodSpy).toHaveBeenLastCalledWith('card')
    await user.click(screen.getByRole('button', { name: 'تحويل' }))
    expect(noCustomer.onRefundMethodSpy).toHaveBeenLastCalledWith('bank_transfer')
    expect(screen.getByRole('button', { name: 'تنفيذ الاسترداد' })).toBeEnabled()
    noCustomer.unmount()

    const withCustomer = renderPaymentModal({
      locale: 'ar',
      initialRefundMethod: 'credit',
      overrides: {
        isReturnMode: true,
        total: -7.209,
        selectedCustomer: { id: 'cust-1', name: 'Noura', phone: null },
        enabledRefundMethods: ['cash', 'card', 'credit'],
      },
    })
    expect(await screen.findByRole('button', { name: 'ائتمان' })).toBeEnabled()
    const submitBtn = screen.getByRole('button', { name: 'تنفيذ الاسترداد' })
    expect(submitBtn).toBeEnabled()
    await user.click(submitBtn)
    expect(withCustomer.onCompleteSale).toHaveBeenCalledTimes(1)
  })

  it('adds a second tender, keeps the order of the list and shows the change of the two tenders', async () => {
    const user = userEvent.setup({ delay: null })
    const { onTendersChangeSpy } = renderPaymentModal({ initialAmountPaid: '5.000' })

    await user.click(await screen.findByRole('button', { name: 'Add another payment method' }))

    // Both tenders are listed, in the order they were made.
    const rows = await screen.findAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('Cash')
    expect(rows[0]).toHaveTextContent('5.000')
    expect(rows[1]).toHaveTextContent('Cash')

    // The exact amount is what the second tender still owes: the two tenders
    // cover the sale, so nothing is due and nothing is changed back.
    await user.click(screen.getByRole('button', { name: 'Exact' }))
    expect(rows[1]).toHaveTextContent('2.209')
    expect(screen.queryByText('Change Due')).not.toBeInTheDocument()

    // Too much on the second tender: the change is shown.
    await user.click(screen.getByRole('button', { name: '10.000' }))
    expect(await screen.findByText('Change Due')).toBeInTheDocument()
    expect(screen.getByText('KWD 7.791')).toBeInTheDocument()
    expect(onTendersChangeSpy).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: 'tender-1', method: 'cash', amount: '5.000' }),
      expect.objectContaining({ id: 'tender-2', method: 'cash' }),
    ])
  })

  it('removes a tender by its own name and keeps the last one', async () => {
    const user = userEvent.setup({ delay: null })
    renderPaymentModal({ initialAmountPaid: '5.000' })

    await user.click(await screen.findByRole('button', { name: 'Add another payment method' }))
    expect(await screen.findAllByRole('listitem')).toHaveLength(2)

    // Every tender of the list names itself, so the second one is removed.
    const removeButtons = screen.getAllByRole('button', { name: 'Remove Cash' })
    await user.click(removeButtons[removeButtons.length - 1])
    expect(await screen.findAllByRole('listitem')).toHaveLength(1)
  })

  it('offers no typed reference on a terminal leg: the terminal evidence is the reference', async () => {
    renderPaymentModal({ initialPaymentMethod: 'card' })

    // The reference of a card or a KNET payment is the reference of the terminal
    // evidence (the terminal dialog records it). A typed one would be a second
    // reference, and the server refuses the sale when the two differ.
    expect(screen.queryByLabelText('Terminal Reference')).not.toBeInTheDocument()
  })

  it('refuses the sale when the points are below the minimum of the program', async () => {
    renderPaymentModal({
      overrides: {
        loyaltyProgram: LOYALTY_PROGRAM,
        selectedCustomer: LOYALTY_CUSTOMER,
        loyaltyRedeemPoints: 50,
      },
    })

    const complete = await screen.findByRole('button', { name: 'Complete Sale' })
    expect(complete).toBeDisabled()
    expect(await screen.findByRole('alert')).toHaveTextContent('Redeem at least 100 points')
  })

  it('refuses the sale when the points are worth more than the amount payable before the tip', async () => {
    renderPaymentModal({
      overrides: {
        loyaltyProgram: LOYALTY_PROGRAM,
        selectedCustomer: LOYALTY_CUSTOMER,
        // 1000 points are worth 10.000, more than the 7.209 that are payable
        // before the tip.
        loyaltyRedeemPoints: 1000,
      },
    })

    const complete = await screen.findByRole('button', { name: 'Complete Sale' })
    expect(complete).toBeDisabled()
    expect(await screen.findByRole('alert')).toHaveTextContent('worth more than the amount payable before the tip')
  })

  it('reads a cleared share of the refund split as zero and blocks the refund that does not add up', async () => {
    const user = userEvent.setup({ delay: null })
    const { onRefundSplitChangeSpy } = renderPaymentModal({
      initialRefundSplit: [
        { method: 'cash', amount: '5.000' },
        { method: 'card', amount: '5.000' },
      ],
      overrides: {
        isReturnMode: true,
        total: -10.000,
        refundableTenders: [
          { method: 'cash', amount: '5.000', refunded: '0.000', refundable: '5.000' },
          { method: 'card', amount: '5.000', refunded: '0.000', refundable: '5.000' },
        ],
        refundMoneyTotal: '10.000',
      },
    })

    const inputs = await screen.findAllByRole('spinbutton')
    expect(inputs).toHaveLength(2)

    // The cashier clears the card share: it is a share of zero, not an
    // invalid amount.
    await user.clear(inputs[1])
    expect(onRefundSplitChangeSpy).toHaveBeenLastCalledWith([
      { method: 'cash', amount: '5.000' },
      { method: 'card', amount: '' },
    ])

    // The split does not add up to the money that is paid back: the refund is
    // blocked and the cashier reads why.
    expect(screen.getByRole('button', { name: 'Process Refund' })).toBeDisabled()
    expect(
      screen.getByText('The split does not add up to the amount that is paid back'),
    ).toBeInTheDocument()
  })

  it('shows the money, the receivable and the store credit of a return in one place', async () => {
    renderPaymentModal({
      overrides: {
        isReturnMode: true,
        total: -10.000,
        selectedCustomer: { id: 'cust-1', name: 'Noura', phone: null },
        refundableTenders: [],
        refundMoneyTotal: '4.000',
        refundReceivableTotal: '6.000',
        refundStoreCreditTotal: '0.000',
      },
    })

    expect(await screen.findByText('Paid back in money')).toBeInTheDocument()
    expect(screen.getByText('KWD 4.000')).toBeInTheDocument()
    expect(screen.getByText('Reduces what the customer owes')).toBeInTheDocument()
    expect(screen.getByText('KWD 6.000')).toBeInTheDocument()
  })

  // Station QA (append_cash_uses_all_lines): the new tender takes what is
  // still due on the WHOLE list, the line the screen edits included. It used to
  // take the amount of the line before it, because the remaining of the active
  // line leaves that line out so it can be edited.
  it('append_cash_uses_all_lines', async () => {
    const user = userEvent.setup({ delay: null })
    const { onTendersChangeSpy } = renderPaymentModal({
      initialTenders: [{ id: 'tender-1', method: 'card', amount: '4.125' }],
      initialCreditAmount: '1.000',
      overrides: { total: 10 },
    })

    await user.click(await screen.findByRole('button', { name: 'Add another payment method' }))

    // 10.000 less the card 4.125 and the store credit 1.000 is 4.875.
    expect(onTendersChangeSpy).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: 'tender-1', method: 'card', amount: '4.125' }),
      expect.objectContaining({ id: 'tender-2', method: 'cash', amount: '4.875' }),
    ])

    // The amount is a default: the cashier may still hand over more cash, and
    // the change of the whole list is shown.
    const amount = screen.getByDisplayValue('4.875')
    await user.clear(amount)
    await user.type(amount, '10')
    expect(await screen.findByText('Change Due')).toBeInTheDocument()
    expect(screen.getByText('KWD 5.125')).toBeInTheDocument()
  })

  it('append_cash_uses_all_lines starts a new tender at zero when the list already covers the sale', async () => {
    const user = userEvent.setup({ delay: null })

    // The tenders cover the sale exactly.
    const covered = renderPaymentModal({
      initialTenders: [{ id: 'tender-1', method: 'card', amount: '10.000' }],
      overrides: { total: 10 },
    })
    await user.click(await screen.findByRole('button', { name: 'Add another payment method' }))
    expect(covered.onTendersChangeSpy).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: 'tender-1', method: 'card', amount: '10.000' }),
      expect.objectContaining({ id: 'tender-2', method: 'cash', amount: '0.000' }),
    ])

    cleanup()

    // The tenders are more than the sale: the new tender never goes negative.
    const overpaid = renderPaymentModal({
      initialTenders: [{ id: 'tender-1', method: 'card', amount: '12.000' }],
      overrides: { total: 10 },
    })
    await user.click(await screen.findByRole('button', { name: 'Add another payment method' }))
    expect(overpaid.onTendersChangeSpy).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: 'tender-1', method: 'card', amount: '12.000' }),
      expect.objectContaining({ id: 'tender-2', method: 'cash', amount: '0.000' }),
    ])
  })

  it('writes the money of the payment with the exact decimals of the money module', async () => {
    renderPaymentModal({
      initialAmountPaid: '4.005',
      overrides: { total: 7.209 },
    })

    expect(await screen.findByText('Total Amount')).toBeInTheDocument()
    // 7.209 less 4.005 is 3.204 exactly: the money of the module carries no
    // noise of a float.
    expect(screen.getByText('KWD 3.204')).toBeInTheDocument()
    expect(screen.queryByText('KWD 3.203')).toBeNull()
    expect(screen.queryByText('KWD 3.2040000000000005')).toBeNull()
  })

  it('writes the money of a refund with the exact decimals of the money module', async () => {
    renderPaymentModal({
      overrides: {
        isReturnMode: true,
        total: -10.005,
        selectedCustomer: { id: 'cust-1', name: 'Noura', phone: null },
        refundableTenders: [
          { method: 'cash', amount: '10.005', refunded: '0.000', refundable: '10.005' },
        ],
        refundMoneyTotal: '10.005',
        refundReceivableTotal: '0.000',
        refundStoreCreditTotal: '0.000',
      },
    })

    // The money that is paid back is the money of the server.
    expect(await screen.findByText('Paid back in money')).toBeInTheDocument()
    expect(screen.getAllByText('KWD 10.005').length).toBeGreaterThan(0)
  })
})

describe('POSPaymentModal quick cash (T005 and T009)', () => {
  it('gives every quick amount a 44px target that does not shrink and wraps in its row', async () => {
    renderPaymentModal()

    expect(await screen.findByText('Total Amount')).toBeInTheDocument()

    for (const label of ['Exact', '7.250', '7.500', '8.000', '10.000']) {
      const button = screen.getByRole('button', { name: label })
      expect(button).toHaveAttribute('type', 'button')
      expect(button).toHaveClass('min-h-[44px]', 'min-w-[44px]', 'shrink-0')
      // The row of the quick amounts wraps instead of clipping.
      expect(button.parentElement).toHaveClass('flex-wrap')
    }
  })

  it('keeps the Latin digits of the quick amounts in Arabic', async () => {
    const original = Number.prototype.toLocaleString
    // A call without a locale behaves like an Arabic-digit browser; a call
    // with a locale keeps the digits of that locale.
    const spy = jest
      .spyOn(Number.prototype, 'toLocaleString')
      .mockImplementation(function (this: number, ...args: unknown[]) {
        if (args.length === 0) return '٧٫٢٥'
        return (original as (...a: unknown[]) => string).apply(this, args)
      })

    try {
      renderPaymentModal({ locale: 'ar' })

      expect(await screen.findByRole('button', { name: 'المبلغ بالضبط' })).toBeInTheDocument()
      // The captions are written by the money module at the decimals of the
      // currency, so they keep the Latin digits of the language of the screen
      // and no float is ever formatted.
      expect(spy).not.toHaveBeenCalled()
      for (const label of ['7.250', '7.500', '8.000', '10.000']) {
        expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
        expect(label).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9]/)
      }
    } finally {
      spy.mockRestore()
      expect(Number.prototype.toLocaleString).toBe(original)
    }
  })

  it('pays the same amount and change from the quick amounts in both languages', async () => {
    const user = userEvent.setup({ delay: null })

    const english = renderPaymentModal()
    await user.click(await screen.findByRole('button', { name: '10.000' }))
    await waitFor(() => {
      expect(english.onAmountPaidSpy).toHaveBeenCalledWith('10.000')
      expect(screen.getByText('KWD 2.791')).toBeInTheDocument()
    })
    english.unmount()

    const arabic = renderPaymentModal({ locale: 'ar' })
    await user.click(await screen.findByRole('button', { name: '10.000' }))
    await waitFor(() => {
      expect(arabic.onAmountPaidSpy).toHaveBeenCalledWith('10.000')
      expect(screen.getByText('د.ك 2.791')).toBeInTheDocument()
    })
  })
})

describe('POSPaymentModal money precision', () => {
  it('writes every quick amount at the three decimals of KWD', async () => {
    renderPaymentModal()

    expect(await screen.findByText('Total Amount')).toBeInTheDocument()
    // The notes of KWD are 0.25, 0.5, 1, 5, 10 and 20: a total of 7.209 gives
    // 7.250, 7.500, 8.000 and 10.000, every one of them at the decimals of the
    // currency and never at the two decimals of a float.
    for (const label of ['Exact', '7.250', '7.500', '8.000', '10.000']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    }
  })

  it('keeps the two decimals of a currency that has two', async () => {
    renderPaymentModal({
      company: { ...KWD_COMPANY, currency: 'SAR' },
      overrides: { currency: 'SAR' },
    })

    expect(await screen.findByText('Total Amount')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Exact' })).toBeInTheDocument()
    for (const label of ['8.00', '10.00']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    }
  })

  it('reads a grouped and an Arabic-Indic amount with the parser of the money module', async () => {
    const user = userEvent.setup({ delay: null })

    // '1,000' is a thousand: a float parser reads the digits in front of the
    // comma and calls it a one.
    const grouped = renderPaymentModal({ overrides: { total: 5000 }, initialCreditAmount: '1,000' })
    await user.click(await screen.findByRole('button', { name: 'Exact' }))
    expect(grouped.onAmountPaidSpy).toHaveBeenLastCalledWith('4000.000')
    grouped.unmount()

    const arabicDigits = renderPaymentModal({ initialCreditAmount: '١٫٥٠٠' })
    await user.click(await screen.findByRole('button', { name: 'Exact' }))
    expect(arabicDigits.onAmountPaidSpy).toHaveBeenLastCalledWith('5.709')
  })
})

/** The widths of a phone and of a tablet. */
const TOUCH_WIDTHS = [390, 820, 1024]

/** The breakpoints of Tailwind. */
const TAILWIND_BREAKPOINTS: Record<string, number> = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 }

/**
 * The minimum a utility class of Tailwind sets for a property at a width: the
 * value of the class that applies at that width and that comes last in the
 * cascade. A class that does not apply at the width is ignored, so `xl:min-h-0`
 * never hides the minimum of a tablet.
 */
function minimumAt(className: string, property: 'min-h' | 'min-w', width: number): number {
  let rank = -1
  let value = 0
  for (const token of className.split(/\s+/).filter(Boolean)) {
    const parts = token.split(':')
    const utility = parts.length > 1 ? parts.slice(1).join(':') : token
    const variant = parts.length > 1 ? parts[0] : null
    if (!utility.startsWith(property + '-')) continue
    const raw = utility.slice(property.length + 1)
    const pixels = raw.startsWith('[') && raw.endsWith('px]')
      ? Number(raw.slice(1, -3))
      : /^\d+$/.test(raw) ? Number(raw) * 4 : null
    if (pixels === null || !Number.isFinite(pixels)) continue

    let applies = true
    let order = 0
    if (variant) {
      const isMax = variant.startsWith('max-')
      const name = isMax ? variant.slice(4) : variant
      const breakpoint = TAILWIND_BREAKPOINTS[name]
      if (breakpoint === undefined) continue
      applies = isMax ? width < breakpoint : width >= breakpoint
      const index = Object.keys(TAILWIND_BREAKPOINTS).indexOf(name)
      order = isMax ? index + 1 : index + 6
    }
    if (!applies) continue
    if (order >= rank) {
      rank = order
      value = pixels
    }
  }
  return value
}

/** Every target a finger can hit in the modal. */
function touchTargets(): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea'))
}

/** The targets that are smaller than 44 by 44 CSS pixels at a width. */
function targetsBelow44(width: number) {
  return touchTargets()
    .map((target) => ({
      target: target.getAttribute('aria-label') ?? target.textContent?.trim() ?? target.tagName,
      minHeight: minimumAt(target.getAttribute('class') ?? '', 'min-h', width),
      minWidth: minimumAt(target.getAttribute('class') ?? '', 'min-w', width),
    }))
    .filter((row) => row.minHeight < 44 || row.minWidth < 44)
}

describe('POSPaymentModal touch targets', () => {
  it('keeps every target of a sale at 44 by 44 px on a phone and on a tablet', async () => {
    const user = userEvent.setup({ delay: null })
    renderPaymentModal({
      initialPaymentMethod: 'gift_card',
      overrides: {
        selectedCustomer: LOYALTY_CUSTOMER,
        loyaltyProgram: LOYALTY_PROGRAM,
        customerCredit: 5,
        enabledPaymentMethods: [
          ...PAYMENT_METHODS,
          { paymentMethod: 'gift_card', isDefault: false, allowInReturns: false, sortOrder: 4 },
        ],
      },
    })

    // The form of the redemption is opened, so its field and its buttons are targets too.
    await user.click(await screen.findByRole('button', { name: 'Redeem Points' }))

    // The modal really offers targets to a finger: a screen without any would
    // pass a check of nothing.
    expect(touchTargets().length).toBeGreaterThan(4)

    for (const width of TOUCH_WIDTHS) {
      expect({ width, small: targetsBelow44(width) }).toEqual({ width, small: [] })
    }
  })

  it('keeps every target of a return at 44 by 44 px on a phone and on a tablet', async () => {
    renderPaymentModal({
      initialRefundSplit: [{ method: 'cash', amount: '10.005' }],
      overrides: {
        isReturnMode: true,
        total: -10.005,
        selectedCustomer: { id: 'cust-1', name: 'Noura', phone: null },
        refundableTenders: [
          { method: 'cash', amount: '10.005', refunded: '0.000', refundable: '10.005' },
        ],
        refundMoneyTotal: '10.005',
        refundReceivableTotal: '0.000',
        refundStoreCreditTotal: '0.000',
      },
    })

    expect(await screen.findByText('Paid back in money')).toBeInTheDocument()

    // The modal really offers targets to a finger: a screen without any would
    // pass a check of nothing.
    expect(touchTargets().length).toBeGreaterThan(4)

    for (const width of TOUCH_WIDTHS) {
      expect({ width, small: targetsBelow44(width) }).toEqual({ width, small: [] })
    }
  })
})
