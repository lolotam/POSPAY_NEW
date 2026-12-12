/**
 * The money a shift collected against a sale of ANOTHER shift (owner decision B
 * of 2026-12-11) is money of the drawer, but it is not a sale of the shift.
 *
 * The doc of `extraPayments` says so: such a row never touches the total of
 * the sales, the total of the returns or the number of the transactions of the
 * shift. The engine used to count it as a transaction of its method.
 */

import { computeShiftKeptByMethod } from '@/lib/utils/pos-calculations'

const KWD = 'KWD'

describe('a later collection counted in the drawer of a shift', () => {
  it('is money of the drawer and not a transaction of the shift', () => {
    const result = computeShiftKeptByMethod({
      currency: KWD,
      sales: [],
      extraPayments: [
        { method: 'cash', amount: '5.000', voidedAt: null, reference: null },
      ],
    })

    // The money is in the drawer...
    expect(result.keptByMethod.cash).toBe('5.000')
    // ...but the shift has no transaction of its own.
    expect(result.transactionCount).toBe(0)
    expect(result.methodTotals.cash.transactionCount).toBe(0)
  })

  it('does not raise the count of a method the shift already sold with', () => {
    const result = computeShiftKeptByMethod({
      currency: KWD,
      sales: [
        {
          status: 'completed',
          isReturn: false,
          total: '10.000',
          paidAmount: '10.000',
          paymentMethod: 'cash',
          payments: [{ method: 'cash', amount: '10.000', voidedAt: null, reference: null }],
        },
      ],
      extraPayments: [
        { method: 'cash', amount: '5.000', voidedAt: null, reference: null },
      ],
    })

    expect(result.keptByMethod.cash).toBe('15.000')
    expect(result.methodTotals.cash.transactionCount).toBe(1)
    expect(result.transactionCount).toBe(1)
  })
})
