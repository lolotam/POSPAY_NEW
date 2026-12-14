/**
 * What is left of a line of a sale after the returns that were already
 * posted (station QA, P3).
 *
 * The screen of the return prefills its lines with the quantity that is left
 * of every line of the invoice, so a line that was returned before is never
 * offered again in full. The computation is the one of the amount of a
 * return: the lines of the returns are matched on the line of the original
 * sale they come from.
 *
 * Every quantity here is an integer number of thousandths: the last 0.100 of
 * a line of 0.300 is 0.100, and never 0.09999999999999998.
 */

import { computeRemainingReturnQuantities, type ReturnSourceLine } from '../return-amount'

const LINE_ID = 'a0000000-0000-4000-8000-000000000001'
const OTHER_LINE_ID = 'a0000000-0000-4000-8000-000000000002'
const ITEM_ID = 'b0000000-0000-4000-8000-000000000001'

/** A line of the original sale. */
function originalLine(
  quantity: string,
  options: { id?: string; unitPrice?: string } = {},
): ReturnSourceLine {
  return {
    id: options.id ?? LINE_ID,
    itemId: ITEM_ID,
    itemName: 'Service',
    unitPrice: options.unitPrice ?? '1.000',
    quantity,
    total: quantity,
    discount: '0.000',
    taxAmount: '0.000',
    taxBreakdown: null,
    originalSaleItemId: null,
  }
}

/** A line of a return that was already posted against the line. */
function postedReturnLine(
  quantity: string,
  options: { originalSaleItemId?: string | null; unitPrice?: string } = {},
): ReturnSourceLine {
  return {
    id: 'c0000000-0000-4000-8000-000000000001',
    itemId: ITEM_ID,
    itemName: 'Service',
    unitPrice: options.unitPrice ?? '1.000',
    quantity: `-${quantity}`,
    total: `-${quantity}`,
    discount: '0.000',
    taxAmount: '0.000',
    taxBreakdown: null,
    originalSaleItemId:
      options.originalSaleItemId === undefined ? LINE_ID : options.originalSaleItemId,
  }
}

describe('the quantity that is left of a line after the returns that were posted', () => {
  it('keeps the whole quantity of a line that was never returned', () => {
    const remaining = computeRemainingReturnQuantities({
      originalLines: [originalLine('3.000')],
      existingReturnLines: [],
      currency: 'KWD',
    })

    expect(remaining).toHaveLength(1)
    expect(remaining[0].remaining).toBe('3.000')
    expect(remaining[0].id).toBe(LINE_ID)
  })

  it('takes the quantity of the returns that were already posted', () => {
    const remaining = computeRemainingReturnQuantities({
      originalLines: [originalLine('3.000')],
      existingReturnLines: [postedReturnLine('1.000')],
      currency: 'KWD',
    })

    expect(remaining[0].remaining).toBe('2.000')
  })

  it('leaves nothing of a line that was returned in full', () => {
    const remaining = computeRemainingReturnQuantities({
      originalLines: [originalLine('2.000')],
      existingReturnLines: [postedReturnLine('2.000')],
      currency: 'KWD',
    })

    expect(remaining[0].remaining).toBe('0.000')
  })

  it('adds up the returns that were posted one after the other', () => {
    const remaining = computeRemainingReturnQuantities({
      originalLines: [originalLine('0.300')],
      existingReturnLines: [postedReturnLine('0.200'), postedReturnLine('0.100')],
      currency: 'KWD',
    })

    // The last 0.100 of a line of 0.300 is exactly 0.100.
    expect(remaining[0].remaining).toBe('0.000')
  })

  it('takes the quantity of the line the return names, and leaves the other line alone', () => {
    const remaining = computeRemainingReturnQuantities({
      originalLines: [
        originalLine('2.000', { id: LINE_ID, unitPrice: '1.000' }),
        originalLine('5.000', { id: OTHER_LINE_ID, unitPrice: '2.000' }),
      ],
      existingReturnLines: [
        postedReturnLine('2.000', { originalSaleItemId: OTHER_LINE_ID, unitPrice: '2.000' }),
      ],
      currency: 'KWD',
    })

    expect(remaining[0].remaining).toBe('2.000')
    expect(remaining[1].remaining).toBe('3.000')
  })

  it('never returns more than what was sold', () => {
    const remaining = computeRemainingReturnQuantities({
      originalLines: [originalLine('1.000')],
      existingReturnLines: [postedReturnLine('4.000')],
      currency: 'KWD',
    })

    expect(remaining[0].remaining).toBe('0.000')
  })
})
