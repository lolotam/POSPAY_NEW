/**
 * The refund of a stored line for a partial quantity, in integer thousandths
 * (station 4.5, section 1.6).
 *
 * The quantity decides two things: the proration of the stored line and the
 * moment the last return takes what is left of it. Both are comparisons of
 * quantities, so both run on the integer thousandths of the quantity and never
 * on a float: 0.200 + 0.100 has to reach 0.300 exactly.
 */

import { addMoney, sumMoney } from '@/lib/money'
import { proratedRefundMills } from '../money-values'
import { parseQuantityMills } from '../quantity-values'

describe('proratedRefundMills', () => {
  it('prorates the stored line by the returned thousandths', () => {
    const stored = '1.000'
    const sold = parseQuantityMills('3.000')
    const one = parseQuantityMills('1.000')

    const first = proratedRefundMills(stored, sold, one, '0.000', 0, 'KWD')
    const second = proratedRefundMills(stored, sold, one, first, one, 'KWD')
    const third = proratedRefundMills(
      stored,
      sold,
      one,
      addMoney(first, second, 'KWD'),
      one * 2,
      'KWD',
    )

    expect([first, second, third]).toEqual(['0.333', '0.333', '0.334'])
    expect(sumMoney([first, second, third], 'KWD')).toBe(stored)
  })

  it('takes the remainder of the stored line on the return that exhausts the quantity', () => {
    const stored = '0.010'
    const sold = parseQuantityMills('0.300')

    const first = proratedRefundMills(stored, sold, parseQuantityMills('0.200'), '0.000', 0, 'KWD')
    const second = proratedRefundMills(
      stored,
      sold,
      parseQuantityMills('0.100'),
      first,
      parseQuantityMills('0.200'),
      'KWD',
    )

    // The second return is the last one: 0.200 + 0.100 is exactly 0.300, so it
    // takes what is left of the stored line instead of a second proration.
    expect([first, second]).toEqual(['0.007', '0.003'])
    expect(sumMoney([first, second], 'KWD')).toBe(stored)
  })

  it('never lets an intermediate return take more than what is left of the line', () => {
    const stored = '0.02'
    const sold = parseQuantityMills('7.000')
    const two = parseQuantityMills('2.000')
    const one = parseQuantityMills('1.000')

    const r1 = proratedRefundMills(stored, sold, two, '0.000', 0, 'SAR')
    const after1 = addMoney('0', r1, 'SAR')
    const r2 = proratedRefundMills(stored, sold, two, after1, two, 'SAR')
    const after2 = addMoney(after1, r2, 'SAR')
    const r3 = proratedRefundMills(stored, sold, two, after2, two * 2, 'SAR')
    const after3 = addMoney(after2, r3, 'SAR')
    const r4 = proratedRefundMills(stored, sold, one, after3, two * 3, 'SAR')

    expect([r1, r2, r3, r4]).toEqual(['0.01', '0.01', '0.00', '0.00'])
    expect(sumMoney([r1, r2, r3, r4], 'SAR')).toBe(stored)
  })

  it('takes nothing for a return of nothing', () => {
    expect(proratedRefundMills('1.000', 300, 0, '0.000', 0, 'KWD')).toBe('0.000')
  })
})
