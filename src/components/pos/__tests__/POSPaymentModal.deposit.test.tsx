import { useState } from 'react'
import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { POSPaymentModal } from '@/components/pos/POSPaymentModal'
import { DepositExcess } from '@/components/pos/DepositExcess'
import type { Customer, LoyaltyProgram, PaymentMethodConfig, PosTender } from '@/components/pos/types'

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
  initialCreditAmount?: string
  overrides?: Partial<React.ComponentProps<typeof POSPaymentModal>>
  onAmountPaidSpy?: jest.Mock
  locale?: 'en' | 'ar'
}

function renderPaymentModal({
  initialAmountPaid = '7.209',
  initialCreditAmount = '',
  overrides = {},
  onAmountPaidSpy = jest.fn(),
  locale = 'en',
}: HarnessProps = {}) {
  const onClose = jest.fn()
  const onCompleteSale = jest.fn()

  function Harness() {
    const [tenders, setTenders] = useState<PosTender[]>([
      { id: 'tender-1', method: 'cash', amount: initialAmountPaid },
    ])
    const activeTender = tenders[tenders.length - 1]
    const [creditAmount, setCreditAmount] = useState(initialCreditAmount)
    const [loyaltyPointsToRedeem, setLoyaltyPointsToRedeem] = useState('')
    const [showLoyaltyRedeem, setShowLoyaltyRedeem] = useState(false)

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
          paymentMethod={activeTender?.method ?? 'cash'}
          setPaymentMethod={jest.fn()}
          tenders={tenders}
          onTendersChange={setTenders}
          refundableTenders={[]}
          refundSplit={[]}
          onRefundSplitChange={jest.fn()}
          refundMethod="cash"
          setRefundMethod={jest.fn()}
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
          giftCardNumber=""
          setGiftCardNumber={jest.fn()}
          giftCardInfo={null}
          giftCardLookupLoading={false}
          onLookupGiftCard={jest.fn()}
          {...overrides}
        />
      </CompanyContextProvider>
    )
  }

  return { ...render(<Harness />, { locale }), onClose, onCompleteSale, onAmountPaidSpy }
}

it('takes the deposit and the store credit off the bill when the points are cleared (P2-9)', async () => {
  const user = userEvent.setup({ delay: null })
  const { onAmountPaidSpy } = renderPaymentModal({
    initialAmountPaid: '8.000',
    // The customer uses 1.000 of the store credit of the salon.
    initialCreditAmount: '1.000',
    overrides: {
      total: 8,
      // The deposit of the appointment paid 2.000 of the bill: it is not paid
      // at the till.
      appliedDeposit: '2.000',
      loyaltyProgram: LOYALTY_PROGRAM,
      selectedCustomer: LOYALTY_CUSTOMER,
      loyaltyRedeemPoints: 200,
    },
  })

  // The store credit of the salon is not on screen, so the only Clear button
  // is the one of the points of the loyalty.
  const clears = await screen.findAllByRole('button', { name: 'Clear' })
  expect(clears).toHaveLength(1)

  await user.click(clears[0])

  // 8.000 of the bill, less the 2.000 of the deposit and the 1.000 of the
  // store credit: 5.000 are still due at the till.
  await waitFor(() => expect(onAmountPaidSpy).toHaveBeenLastCalledWith('5.000'))
})

it('never asks for less than nothing when the clear button of the points runs past the bill (P2-9)', async () => {
  const user = userEvent.setup({ delay: null })
  const { onAmountPaidSpy } = renderPaymentModal({
    initialAmountPaid: '1.000',
    overrides: {
      total: 1,
      appliedDeposit: '2.000',
      loyaltyProgram: LOYALTY_PROGRAM,
      selectedCustomer: LOYALTY_CUSTOMER,
      loyaltyRedeemPoints: 200,
    },
  })

  const clears = await screen.findAllByRole('button', { name: 'Clear' })
  await user.click(clears[0])

  // The bill is smaller than the deposit that paid for it: the cashier owes
  // nothing, and the amount is never negative.
  await waitFor(() => expect(onAmountPaidSpy).toHaveBeenLastCalledWith('0.000'))
})

it('shows the part of the return that goes back to the deposit (P0-2)', async () => {
  renderPaymentModal({
    initialAmountPaid: '0.000',
    overrides: {
      isReturnMode: true,
      total: -8.000,
      selectedCustomer: { id: 'customer-1', name: 'Nadia', phone: null },
      refundableTenders: [{ method: 'cash', amount: '7.000', refunded: '0.000', refundable: '7.000' }],
      refundMoneyTotal: '7.000',
      refundReceivableTotal: '0.000',
      refundStoreCreditTotal: '0.000',
      // The deposit of the appointment funded 1.000 of the return.
      depositRefundTotal: '1.000',
    },
  })

  expect(await screen.findByText('Returned to the deposit')).toBeInTheDocument()
  expect(screen.getByText('KWD 1.000')).toBeInTheDocument()
})

/**
 * Station 4.11: the server refuses the sale when the excess of the deposit has
 * to be chosen (a 422 with DEPOSIT_EXCESS_REQUIRED). The screen keeps the
 * prompt of the choice on screen, and the sale waits for the choice of the
 * cashier.
 */
it('waits for the choice of the cashier before the sale of a deposit with an excess', async () => {
  const user = userEvent.setup({ delay: null })
  const choose = jest.fn()
  renderPaymentModal({
    initialAmountPaid: '0.000',
    overrides: {
      total: 5,
      // The deposit of the appointment paid the whole bill of 5.000 and left
      // 2.000 that has to leave the salon in a way the cashier chooses.
      appliedDeposit: '5.000',
      needsExcessChoice: true,
      excessControl: <DepositExcess amount="2.000" currency="KWD" methods={['cash', 'credit']} choose={choose} />,
    },
  })

  // The prompt of the choice is on screen: the cashier reads what to do with
  // the excess of the deposit.
  expect(screen.getByRole('group', { name: /2\.000 KWD excess deposit/ })).toBeVisible()

  // The sale waits for the choice: the cashier may not confirm the sale
  // before the excess has its way out of the salon.
  expect(screen.getByTestId('pos-submit')).toBeDisabled()

  await user.click(screen.getByRole('button', { name: 'Cash refund' }))
  expect(choose).toHaveBeenCalledWith({ amount: '2.000', method: 'cash' })
})
