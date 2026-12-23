import { useState } from 'react'
import { renderWithIntl as render } from '@/test-utils/intl'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { POSPaymentModal } from '@/components/pos/POSPaymentModal'
import {
  auditPaymentMethodDuplicates,
  type PosProfilePaymentMethodInventoryRow,
} from '@/lib/pos/payment-method-duplicates-audit'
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

const CONFLICTING_INVENTORY_ROWS: readonly PosProfilePaymentMethodInventoryRow[] = Object.freeze([
  Object.freeze({
    id: 'pm-cash-1',
    tenantId: 'tenant-1',
    posProfileId: 'profile-1',
    paymentMethod: 'cash',
    isDefault: false,
    allowInReturns: true,
    sortOrder: 1,
    accountId: 'acct-cash-1',
  }),
  Object.freeze({
    id: 'pm-cash-2',
    tenantId: 'tenant-1',
    posProfileId: 'profile-1',
    paymentMethod: 'cash',
    isDefault: true,
    allowInReturns: false,
    sortOrder: 5,
    accountId: null,
  }),
  Object.freeze({
    id: 'pm-card-1',
    tenantId: 'tenant-1',
    posProfileId: 'profile-1',
    paymentMethod: 'card',
    isDefault: false,
    allowInReturns: true,
    sortOrder: 2,
    accountId: 'acct-card-1',
  }),
])

// Keep `card` before the duplicate `cash` rows so addTender choosing `cash`
// proves the second duplicate row's `isDefault: true` was preserved (not just
// fallback to the first button in the list).
const FROZEN_MODAL_METHODS: readonly PaymentMethodConfig[] = Object.freeze([
  Object.freeze({
    id: 'pm-card-1',
    paymentMethod: 'card',
    isDefault: false,
    allowInReturns: true,
    sortOrder: 2,
  }),
  Object.freeze({
    id: 'pm-cash-1',
    paymentMethod: 'cash',
    isDefault: false,
    allowInReturns: true,
    sortOrder: 1,
  }),
  Object.freeze({
    id: 'pm-cash-2',
    paymentMethod: 'cash',
    isDefault: true,
    allowInReturns: false,
    sortOrder: 5,
  }),
])

const KEY_WARNING = /same key|unique .?key/i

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

function renderCheckout(methods: readonly PaymentMethodConfig[]) {
  const onTendersChangeSpy = jest.fn()

  function Harness() {
    const [tenders, setTenders] = useState<PosTender[]>([
      { id: 'tender-1', method: 'card', amount: '7.209' },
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
          paymentMethod={tenders[tenders.length - 1]?.method ?? 'card'}
          setPaymentMethod={(method) =>
            setTenders((current) =>
              current.map((tender, index) =>
                index === current.length - 1 ? { ...tender, method } : tender,
              ),
            )
          }
          tenders={tenders}
          onTendersChange={(next) => {
            onTendersChangeSpy(next)
            setTenders(next)
          }}
          refundableTenders={[]}
          refundSplit={[]}
          onRefundSplitChange={jest.fn()}
          refundMethod="cash"
          setRefundMethod={jest.fn()}
          amountPaid={tenders[tenders.length - 1]?.amount ?? '7.209'}
          setAmountPaid={(value) =>
            setTenders((current) =>
              current.map((tender, index) =>
                index === current.length - 1 ? { ...tender, amount: value } : tender,
              ),
            )
          }
          creditAmount=""
          setCreditAmount={jest.fn()}
          customerCredit={0}
          enabledPaymentMethods={methods as PaymentMethodConfig[]}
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

  return { ...render(<Harness />, { locale: 'en' }), onTendersChangeSpy }
}

describe('PAYMENT-METHOD-DUPLICATES inventory and POSPaymentModal (#349 regression)', () => {
  it('flags all four commercial conflicts while retaining both original rows verbatim', () => {
    const inventoryBefore = JSON.stringify(CONFLICTING_INVENTORY_ROWS)

    const report = auditPaymentMethodDuplicates(CONFLICTING_INVENTORY_ROWS)

    expect(report.totalRowsScanned).toBe(3)
    expect(report.duplicateGroupCount).toBe(1)
    expect(report.duplicateRowCount).toBe(2)
    expect(report.conflictingGroupCount).toBe(1)
    expect(report.conflictCounts).toEqual({
      isDefault: 1,
      accountId: 1,
      allowInReturns: 1,
      sortOrder: 1,
    })
    expect(report.groups[0]).toEqual({
      tenantId: 'tenant-1',
      posProfileId: 'profile-1',
      paymentMethod: 'cash',
      rowCount: 2,
      conflicts: {
        isDefault: true,
        accountId: true,
        allowInReturns: true,
        sortOrder: true,
        hasAnyConflict: true,
      },
      distinctValues: {
        isDefault: [false, true],
        accountId: ['acct-cash-1', null],
        allowInReturns: [false, true],
        sortOrder: [1, 5],
      },
      rows: [
        CONFLICTING_INVENTORY_ROWS[0],
        CONFLICTING_INVENTORY_ROWS[1],
      ],
    })
    expect(JSON.stringify(CONFLICTING_INVENTORY_ROWS)).toBe(inventoryBefore)
  })

  it('renders frozen conflicting duplicates with zero React key warnings and preserves default behavior without mutation', () => {
    const watch = watchConsoleError()

    try {
      // FROZEN_MODAL_METHODS is deeply frozen with Object.freeze, so any
      // mutation attempt during render throws a TypeError in strict mode.
      const { onTendersChangeSpy } = renderCheckout(FROZEN_MODAL_METHODS)

      // Repeated amount edits re-render the modal with the same frozen duplicate rows.
      const amount = screen.getByRole('spinbutton')
      fireEvent.change(amount, { target: { value: '5' } })
      fireEvent.change(amount, { target: { value: '7.209' } })
      fireEvent.change(amount, { target: { value: '4.000' } })

      // One button per payment method: never two Cash buttons.
      expect(screen.getAllByRole('button', { name: 'Cash' })).toHaveLength(1)
      expect(screen.getAllByRole('button', { name: 'Card' })).toHaveLength(1)

      // Default method preserved: even with Card first and the first Cash row
      // marked `isDefault: false`, adding a tender selects Cash because the
      // second conflicting Cash row carries `isDefault: true`.
      fireEvent.click(screen.getByRole('button', { name: 'Add another payment method' }))
      expect(onTendersChangeSpy).toHaveBeenLastCalledWith([
        { id: 'tender-1', method: 'card', amount: '4.000' },
        { id: 'tender-2', method: 'cash', amount: '3.209' },
      ])

      expect(watch.keyWarnings()).toEqual([])
    } finally {
      watch.restore()
    }
  })
})
