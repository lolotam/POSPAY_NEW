/**
 * B9 (HIGH6): the reserved references of the payment rows.
 *
 * Two rules, one on each side of the write:
 *
 * - a tender can never CARRY a reserved reference: the schema of the Orders
 *   drawer refuses it, the way every other payment of a sale is refused;
 * - the engine of the shift leaves a row out only when it is the row of the
 *   SYSTEM (the reserved reference AND no receiver at all), never because of
 *   the words of the reference alone: a receipt a cashier typed the same
 *   words on is money of the drawer like any other.
 */

import {
  computeShiftKeptByMethod,
  LEGACY_HEADER_PRIOR_ROWS_REFERENCE,
  LEGACY_HEADER_REFERENCE,
  type ShiftPaymentRowInput,
  type ShiftSaleInput,
} from '../pos-calculations'
import { updateRestaurantOrderSchema } from '@/lib/validation/schemas/restaurant'

const RESERVED = LEGACY_HEADER_PRIOR_ROWS_REFERENCE

/** A sale of 5.000 that carries one payment row of 5.000 in cash. */
function saleWith(row: ShiftPaymentRowInput): ShiftSaleInput {
  return {
    status: 'completed',
    isReturn: false,
    total: '5.000',
    paidAmount: '5.000',
    paymentMethod: 'cash',
    payments: [row],
  }
}

describe('the reserved reference of a payment row in the drawer of a shift', () => {
  it('leaves the row of the system out: the reserved reference AND no receiver', () => {
    const result = computeShiftKeptByMethod({
      sales: [saleWith({ method: 'cash', amount: '5.000', reference: RESERVED, receivedBy: null })],
      currency: 'KWD',
    })

    expect(result.keptByMethod.cash).toBe('0.000')
    expect(result.methodTotals.cash.sales).toBe('0.000')
  })

  it('counts a receipt of a person that carries the very same words', () => {
    const result = computeShiftKeptByMethod({
      sales: [saleWith({ method: 'cash', amount: '5.000', reference: RESERVED, receivedBy: 'user-1' })],
      currency: 'KWD',
    })

    expect(result.keptByMethod.cash).toBe('5.000')
    expect(result.methodTotals.cash.sales).toBe('5.000')
  })

  it('leaves the system row out of the money collected against a sale of another shift, and counts the receipt of a person', () => {
    const systemRow = computeShiftKeptByMethod({
      sales: [],
      extraPayments: [{ method: 'cash', amount: '2.000', reference: RESERVED, receivedBy: null }],
      currency: 'KWD',
    })
    const receiptOfAPerson = computeShiftKeptByMethod({
      sales: [],
      extraPayments: [{ method: 'cash', amount: '2.000', reference: RESERVED, receivedBy: 'user-1' }],
      currency: 'KWD',
    })

    expect(systemRow.keptByMethod.cash).toBe('0.000')
    expect(receiptOfAPerson.keptByMethod.cash).toBe('2.000')
  })
})

describe('the tenders of the Orders drawer', () => {
  it('refuses a tender that carries a reserved reference', () => {
    for (const reference of [RESERVED, LEGACY_HEADER_REFERENCE]) {
      const parsed = updateRestaurantOrderSchema.safeParse({
        status: 'completed',
        payments: [{ method: 'cash', amount: '5.000', reference }],
      })
      expect(parsed.success).toBe(false)
    }
  })

  it('accepts an ordinary reference and a tender without one', () => {
    expect(
      updateRestaurantOrderSchema.safeParse({
        status: 'completed',
        payments: [{ method: 'cash', amount: '5.000', reference: 'Receipt 12' }],
      }).success,
    ).toBe(true)
    expect(
      updateRestaurantOrderSchema.safeParse({
        status: 'completed',
        payments: [{ method: 'card', amount: '5.000' }],
      }).success,
    ).toBe(true)
  })
})