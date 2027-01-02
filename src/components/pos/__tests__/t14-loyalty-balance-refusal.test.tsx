import { useState } from 'react'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { POSPaymentModal } from '@/components/pos/POSPaymentModal'
import type { Customer, LoyaltyProgram, PaymentMethodConfig, PosTender } from '@/components/pos/types'
import { renderWithIntl } from '@/test-utils/intl'
import ar from '../../../../messages/ar/posCheckout.json'
import en from '../../../../messages/en/posCheckout.json'

jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: jest.fn() }))

const paymentLabels = { ar: ar.payment, en: en.payment }
type Locale = keyof typeof paymentLabels

const company: CompanyContext = {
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
const program: LoyaltyProgram = {
  id: 'program-1',
  name: 'Rewards',
  collectionFactor: '1.0000',
  conversionFactor: '0.0100',
  minRedemptionPoints: 40,
  status: 'active',
  tiers: [{
    id: 'tier-1', name: 'Bronze', tier: 'bronze', minPoints: 0,
    earnRate: '1.00', redeemRate: '1.00', isActive: true,
  }],
}
const customer: Customer = {
  id: 'customer-1',
  name: 'Nadia',
  phone: null,
  loyaltyPoints: 165,
  loyaltyTier: 'bronze',
}
const tunableAmount = '7.209'
const paymentMethods: PaymentMethodConfig[] = [
  { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
  { paymentMethod: 'card', isDefault: false, allowInReturns: true, sortOrder: 2 },
  { paymentMethod: 'credit', isDefault: false, allowInReturns: false, sortOrder: 3 },
]
const tenders: PosTender[] = [{ id: 'tender-1', method: 'cash', amount: tunableAmount }]
const ignore = () => {}

beforeAll(() => {
  if (!HTMLElement.prototype.checkVisibility) {
    HTMLElement.prototype.checkVisibility = function checkVisibility() {
      if (this.closest('[hidden]')) return false
      const style = getComputedStyle(this)
      return style.display !== 'none' && style.visibility !== 'hidden'
    }
  }
  global.CSS = { ...global.CSS, supports: () => false } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

function renderPaymentModal(locale: Locale) {
  const onCompleteSale = jest.fn()
  const onPointsChange = jest.fn()
  const onAmountPaid = jest.fn()
  function Harness({ balance }: { balance: number }) {
    const [points, setPoints] = useState('')
    const [showRedeem, setShowRedeem] = useState(false)
    return (
      <CompanyContextProvider value={company}>
        <POSPaymentModal
          isOpen
          onClose={ignore}
          onCompleteSale={onCompleteSale}
          isReturnMode={false}
          total={Number(tunableAmount)}
          loyaltyRedeemValue={0}
          selectedCustomer={{ ...customer, loyaltyPoints: balance }}
          processing={false}
          paymentMethod="cash"
          setPaymentMethod={ignore}
          tenders={tenders}
          onTendersChange={ignore}
          refundableTenders={[]}
          refundSplit={[]}
          onRefundSplitChange={ignore}
          refundMethod="cash"
          setRefundMethod={ignore}
          amountPaid={tunableAmount}
          setAmountPaid={onAmountPaid}
          creditAmount=""
          setCreditAmount={ignore}
          customerCredit={0}
          enabledPaymentMethods={paymentMethods}
          enabledRefundMethods={['cash', 'card']}
          loyaltyProgram={program}
          loyaltyPointsToRedeem={points}
          setLoyaltyPointsToRedeem={(value) => {
            onPointsChange(value)
            setPoints(value)
          }}
          showLoyaltyRedeem={showRedeem}
          setShowLoyaltyRedeem={setShowRedeem}
          tierRedeemRate={1}
          loyaltyRedeemPoints={Number(points) || 0}
          currency="KWD"
          giftCardNumber=""
          setGiftCardNumber={ignore}
          giftCardInfo={null}
          giftCardLookupLoading={false}
          onLookupGiftCard={ignore}
        />
      </CompanyContextProvider>
    )
  }
  const { rerender } = renderWithIntl(<Harness balance={165} />, { locale })
  return {
    onCompleteSale,
    onPointsChange,
    onAmountPaid,
    changeBalance: (balance: number) => rerender(<Harness balance={balance} />),
  }
}

it.each(['ar', 'en'] as const)('refuses points above the selected customer balance in %s', async locale => {
  const labels = paymentLabels[locale]
  const user = userEvent.setup({ delay: null })
  const { onCompleteSale } = renderPaymentModal(locale)
  await user.click(await screen.findByRole('button', { name: labels.redeemPoints }))
  const entry = screen.getByPlaceholderText(labels.pointsToRedeem)
  await user.type(entry, '166')
  const submit = screen.getByTestId('pos-submit')
  expect({
    entered: (entry as HTMLInputElement).value,
    feedback: screen.queryByRole('alert') !== null,
    submitDisabled: (submit as HTMLButtonElement).disabled,
  }).toEqual({ entered: '166', feedback: true, submitDisabled: true })
  expect(onCompleteSale).not.toHaveBeenCalled()
})

it.each(['ar', 'en'] as const)('allows the exact balance and clearing the redemption in %s', async locale => {
  const labels = paymentLabels[locale]
  const user = userEvent.setup({ delay: null })
  renderPaymentModal(locale)
  await user.click(await screen.findByRole('button', { name: labels.redeemPoints }))
  const entry = screen.getByPlaceholderText(labels.pointsToRedeem)
  const submit = screen.getByTestId('pos-submit')

  await user.type(entry, '165')
  expect(entry).toHaveValue(165)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(submit).toBeEnabled()

  await user.clear(entry)
  expect(entry).toHaveValue(null)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(submit).toBeEnabled()
})

it('keeps the invalid draft outside checkout and recovers after clearing it', async () => {
  const labels = paymentLabels.en
  const user = userEvent.setup({ delay: null })
  const { onCompleteSale, onPointsChange, onAmountPaid } = renderPaymentModal('en')
  await user.click(await screen.findByRole('button', { name: labels.redeemPoints }))
  const entry = screen.getByPlaceholderText(labels.pointsToRedeem)
  const apply = screen.getByRole('button', { name: labels.apply })
  const submit = screen.getByTestId('pos-submit')
  onAmountPaid.mockClear()

  await user.type(entry, '166')
  expect(entry).toHaveAccessibleDescription(labels.loyaltyError)
  expect(apply).toBeDisabled()
  expect(submit).toBeDisabled()
  await user.click(apply)
  await user.click(submit)
  expect(onPointsChange).not.toHaveBeenCalledWith('166')
  expect(onPointsChange).toHaveBeenLastCalledWith('')
  expect(onAmountPaid).not.toHaveBeenCalled()
  expect(onCompleteSale).not.toHaveBeenCalled()

  await user.clear(entry)
  expect(entry).toHaveValue(null)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(submit).toBeEnabled()
})

it('blocks and lets the cashier clear applied points after the balance drops below the minimum', async () => {
  const labels = paymentLabels.en
  const user = userEvent.setup({ delay: null })
  const { changeBalance, onCompleteSale, onPointsChange } = renderPaymentModal('en')
  await user.click(await screen.findByRole('button', { name: labels.redeemPoints }))
  const entry = screen.getByPlaceholderText(labels.pointsToRedeem)
  await user.type(entry, '80')
  await user.click(screen.getByRole('button', { name: labels.apply }))
  expect(entry).not.toBeInTheDocument()
  expect(onPointsChange).toHaveBeenLastCalledWith('80')

  changeBalance(39)
  const submit = screen.getByTestId('pos-submit')
  const clear = screen.queryByRole('button', { name: labels.clear })
  expect({
    feedback: screen.queryByRole('alert')?.textContent ?? null,
    clearAvailable: clear?.isConnected ?? false,
    submitDisabled: (submit as HTMLButtonElement).disabled,
  }).toEqual({ feedback: labels.loyaltyError, clearAvailable: true, submitDisabled: true })
  await user.click(submit)
  expect(onCompleteSale).not.toHaveBeenCalled()

  await user.click(screen.getByRole('button', { name: labels.clear }))
  expect(onPointsChange).toHaveBeenLastCalledWith('')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(submit).toBeEnabled()
})
