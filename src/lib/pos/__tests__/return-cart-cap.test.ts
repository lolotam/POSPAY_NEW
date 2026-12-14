/**
 * Station QA (fix round 1, item 3): the rule that caps the quantity of a
 * line of the cart of a return.
 *
 * The invoice holds the line once, and the returns that were already posted
 * took part of it away: the quantity of the line of the cart can never be
 * more than what is left of it. The rule works in thousandths, the scale of
 * the column, so it is exact.
 */

import { capReturnQuantity } from '@/lib/pos/return-cart'

describe('the cap of the quantity of a line of the cart of a return', () => {
  it('keeps a quantity that is inside what is left of the line', () => {
    expect(
      capReturnQuantity({ wanted: -1, alreadyInCart: 0, remaining: '2.000' }),
    ).toBe(-1)
  })

  it('caps a quantity that is more than what is left of the line', () => {
    expect(
      capReturnQuantity({ wanted: -2, alreadyInCart: 0, remaining: '1.000' }),
    ).toBe(-1)
  })

  it('counts the other lines of the same line of the invoice', () => {
    // A serial line is one line per serial, and all of them come from the
    // same line of the invoice.
    expect(
      capReturnQuantity({ wanted: -1, alreadyInCart: 1, remaining: '1.000' }),
    ).toBe(0)
    expect(
      capReturnQuantity({ wanted: -2, alreadyInCart: 1, remaining: '2.000' }),
    ).toBe(-1)
  })

  it('never caps a line that does not come from an invoice', () => {
    expect(
      capReturnQuantity({ wanted: -5, alreadyInCart: 0, remaining: null }),
    ).toBe(-5)
    expect(
      capReturnQuantity({ wanted: -5, alreadyInCart: 0, remaining: undefined }),
    ).toBe(-5)
  })

  it('works in thousandths, never in a float', () => {
    expect(
      capReturnQuantity({ wanted: -1.1, alreadyInCart: 0, remaining: '1.000' }),
    ).toBe(-1)
    expect(
      capReturnQuantity({ wanted: -1.001, alreadyInCart: 0, remaining: '1.000' }),
    ).toBe(-1)
  })
})
