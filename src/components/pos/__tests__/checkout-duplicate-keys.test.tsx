import { useState } from 'react'
import { renderWithIntl as render } from '@/test-utils/intl'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { POSPaymentModal } from '@/components/pos/POSPaymentModal'
import type { PaymentMethodConfig, PosTender } from '@/components/pos/types'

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
 * twice stays. The checkout would show `نقداً` twice.
 */
const DUPLICATE_METHODS: PaymentMethodConfig[] = [
  { id: 'pm-row-1', paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 },
  { id: 'pm-row-2', paymentMethod: 'cash', isDefault: false, allowInReturns: true, sortOrder: 2 },
  { id: 'pm-row-3', paymentMethod: 'card', isDefault: false, allowInReturns: true, sortOrder: 3 },
]

const KEY_WARNING = /same key|unique `?key/i

function renderCheckout(methods: PaymentMethodConfig[]) {
  function Harness() {
    const [tenders, setTenders] = useState<PosTender[]>([
      { id: 'tender-1', method: 'cash', amount: '7.209' },
    ])
    return (
      <CompanyContextProvider value={KWD_COMPANY}>
        <POSPaymentModal
          isOpen={true}
          onClose={jest.fn()}
          onCompleteSale={jest.fn()}
          isReturnMode={false}
          total={7.209}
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
          refundableTenders={[]}
          refundSplit={[]}
          onRefundSplitChange={jest.fn()}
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

  return render(<Harness />, { locale: 'ar' })
}

describe('the checkout of the register and the duplicate keys', () => {
  it('writes no key warning when the register holds the same method twice', () => {
    const errors: string[] = []
    const spy = jest.spyOn(console, 'error').mockImplementation((...args) => {
      errors.push(args.map((arg) => String(arg)).join(' '))
    })

    try {
      renderCheckout(DUPLICATE_METHODS)
      // The cashier types the amount: the dialog renders again and again, and
      // the warning of React would be written again with the same key.
      const amount = screen.getByRole('spinbutton')
      fireEvent.change(amount, { target: { value: '5' } })
      fireEvent.change(amount, { target: { value: '7.209' } })

      expect(errors.filter((message) => KEY_WARNING.test(message))).toEqual([])
    } finally {
      spy.mockRestore()
    }
  })
})
