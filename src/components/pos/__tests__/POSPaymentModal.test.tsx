import { useState } from 'react'
import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { POSPaymentModal } from '@/components/pos/POSPaymentModal'
import type { PaymentMethodConfig } from '@/components/pos/types'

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

interface HarnessProps {
  initialAmountPaid?: string
  initialPaymentMethod?: string
  overrides?: Partial<React.ComponentProps<typeof POSPaymentModal>>
  onAmountPaidSpy?: jest.Mock
  onPaymentMethodSpy?: jest.Mock
  locale?: 'en' | 'ar'
}

function renderPaymentModal({
  initialAmountPaid = '7.209',
  initialPaymentMethod = 'cash',
  overrides = {},
  onAmountPaidSpy = jest.fn(),
  onPaymentMethodSpy = jest.fn(),
  locale = 'en',
}: HarnessProps = {}) {
  const onClose = jest.fn()
  const onCompleteSale = jest.fn()

  function Harness() {
    const [amountPaid, setAmountPaid] = useState(initialAmountPaid)
    const [paymentMethod, setPaymentMethod] = useState(initialPaymentMethod)
    const [creditAmount, setCreditAmount] = useState('')
    const [refundMethod, setRefundMethod] = useState('cash')
    const [loyaltyPointsToRedeem, setLoyaltyPointsToRedeem] = useState('')
    const [showLoyaltyRedeem, setShowLoyaltyRedeem] = useState(false)
    const [giftCardNumber, setGiftCardNumber] = useState('')

    return (
      <CompanyContextProvider value={KWD_COMPANY}>
        <POSPaymentModal
          isOpen={true}
          onClose={onClose}
          onCompleteSale={onCompleteSale}
          isReturnMode={false}
          total={7.209}
          loyaltyRedeemValue={0}
          selectedCustomer={null}
          processing={false}
          paymentMethod={paymentMethod}
          setPaymentMethod={(method) => {
            onPaymentMethodSpy(method)
            setPaymentMethod(method)
          }}
          refundMethod={refundMethod}
          setRefundMethod={setRefundMethod}
          amountPaid={amountPaid}
          setAmountPaid={(value) => {
            onAmountPaidSpy(value)
            setAmountPaid(value)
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
  }
}

describe('POSPaymentModal', () => {
  it('shows KWD quick amount buttons for total 7.209 and Change Due KWD 2.791 when choosing 10', async () => {
    const user = userEvent.setup({ delay: null })
    const { onAmountPaidSpy } = renderPaymentModal()

    expect(await screen.findByText('Total Amount')).toBeInTheDocument()
    expect(screen.getByText('KWD 7.209')).toBeInTheDocument()

    // KWD note denominations [0.25, 0.5, 1, 5, 10, 20] generate Exact, 7.25, 7.5, 8, 10
    for (const label of ['Exact', '7.25', '7.5', '8', '10']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    }

    await user.click(screen.getByRole('button', { name: '10' }))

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

  it('shows Balance Due and keeps Complete Sale enabled for partial cash amount, while disabling Complete Sale for credit without customer', async () => {
    const user = userEvent.setup({ delay: null })
    renderPaymentModal({ initialAmountPaid: '5.000' })

    expect(await screen.findByText('Balance Due')).toBeInTheDocument()
    expect(screen.getByText('KWD 2.209')).toBeInTheDocument()

    // Current behaviour: partial cash payment keeps Complete Sale enabled
    const completeBtn = screen.getByRole('button', { name: 'Complete Sale' })
    expect(completeBtn).toBeEnabled()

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
    expect(screen.getByText('KWD 7.209')).toBeInTheDocument()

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
})
