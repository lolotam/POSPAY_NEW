/**
 * The quantity of a return line, from the request to the exhaustion of the line
 * of the original sale (station 4.5, section 1.6, prior critique finding 3).
 *
 * Every quantity here is an integer number of thousandths. A float cannot carry
 * the last 0.100 of a line of 0.300: 0.300 - 0.200 is 0.09999999999999998, so
 * the last return of a fractional line was refused as more than what was left.
 */

import { computeReturnAmount, type ReturnCartLine, type ReturnSourceLine } from '../return-amount'

const LINE_ID = 'a0000000-0000-4000-8000-000000000001'
const ITEM_ID = 'b0000000-0000-4000-8000-000000000001'

function originalLine(quantity: string): ReturnSourceLine {
  return {
    id: LINE_ID,
    itemId: ITEM_ID,
    itemName: 'Service',
    unitPrice: '1.000',
    quantity,
    // The stored total of the line is what the line was sold for, not the price of
    // one unit: a return prorates the stored line by the quantity.
    total: quantity,
    discount: '0.000',
    taxAmount: '0.000',
    taxBreakdown: null,
    originalSaleItemId: null,
  }
}

function postedReturnLine(quantity: string): ReturnSourceLine {
  return {
    id: 'c0000000-0000-4000-8000-000000000001',
    itemId: ITEM_ID,
    itemName: 'Service',
    unitPrice: '1.000',
    quantity: `-${quantity}`,
    total: `-${quantity}`,
    discount: '0.000',
    taxAmount: '0.000',
    taxBreakdown: null,
    originalSaleItemId: LINE_ID,
  }
}

function cartLine(quantity: number): ReturnCartLine {
  return {
    itemId: ITEM_ID,
    name: 'Service',
    unitPrice: '1.000',
    quantity,
    originalSaleItemId: LINE_ID,
  }
}

describe('computeReturnAmount with fractional quantities', () => {
  it('accepts the last 0.100 of a line of 0.300 after a return of 0.200', () => {
    const result = computeReturnAmount({
      originalTotal: '0.300',
      originalSubtotal: '0.300',
      originalDiscount: '0.000',
      originalLines: [originalLine('0.300')],
      existingReturns: [{ total: '0.200', discountAmount: '0.000' }],
      existingReturnLines: [postedReturnLine('0.200')],
      cartLines: [cartLine(-0.1)],
      currency: 'KWD',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.amount.lines[0].expanded.quantity).toBe(-0.1)
    expect(result.amount.subtotal).toBe('0.100')
  })

  it('accepts the third return of 0.100 of a line of 0.300', () => {
    const result = computeReturnAmount({
      originalTotal: '0.300',
      originalSubtotal: '0.300',
      originalDiscount: '0.000',
      originalLines: [originalLine('0.300')],
      existingReturns: [
        { total: '0.100', discountAmount: '0.000' },
        { total: '0.100', discountAmount: '0.000' },
      ],
      existingReturnLines: [postedReturnLine('0.100'), postedReturnLine('0.100')],
      cartLines: [cartLine(-0.1)],
      currency: 'KWD',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.amount.lines[0].expanded.quantity).toBe(-0.1)
  })

  it('attributes a posted return that carries no original line by item and price', () => {
    const historical = postedReturnLine('0.200')
    historical.originalSaleItemId = null

    const result = computeReturnAmount({
      originalTotal: '0.300',
      originalSubtotal: '0.300',
      originalDiscount: '0.000',
      originalLines: [originalLine('0.300')],
      existingReturns: [{ total: '0.200', discountAmount: '0.000' }],
      existingReturnLines: [historical],
      cartLines: [cartLine(-0.1)],
      currency: 'KWD',
    })

    expect(result.ok).toBe(true)
  })

  it('still refuses a return of more than what is left of the line', () => {
    const result = computeReturnAmount({
      originalTotal: '0.300',
      originalSubtotal: '0.300',
      originalDiscount: '0.000',
      originalLines: [originalLine('0.300')],
      existingReturns: [{ total: '0.200', discountAmount: '0.000' }],
      existingReturnLines: [postedReturnLine('0.200')],
      cartLines: [cartLine(-0.2)],
      currency: 'KWD',
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('RETURN_ITEM_OVER_QUANTITY')
  })

  it('refuses a quantity that the column cannot store', () => {
    const result = computeReturnAmount({
      originalTotal: '0.300',
      originalSubtotal: '0.300',
      originalDiscount: '0.000',
      originalLines: [originalLine('0.300')],
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [cartLine(-0.0001)],
      currency: 'KWD',
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('RETURN_QUANTITY_NOT_REPRESENTABLE')
  })

  it('reads the stored quantity as decimal text and keeps the quantity a number', () => {
    const result = computeReturnAmount({
      originalTotal: '0.300',
      originalSubtotal: '0.300',
      originalDiscount: '0.000',
      originalLines: [originalLine('0.300')],
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [cartLine(-0.1)],
      currency: 'KWD',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(typeof result.amount.lines[0].expanded.quantity).toBe('number')
    expect(result.amount.lines[0].expanded.quantity).toBe(-0.1)
  })
})
