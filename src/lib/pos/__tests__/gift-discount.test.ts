import { discountedLineTotals, discountableSubtotal, invoiceDiscountShares } from '@/lib/pos/gift-discount'

describe('SAL-P06-GIFT: the discountable base excludes gift-card issuance lines', () => {
  it('sums only the ordinary totals into the discountable base', () => {
    expect(discountableSubtotal(['10.999', '2.000'], [true, false], 'KWD')).toBe('2.000')
    expect(discountableSubtotal(['6.000', '4.000', '10.999'], [false, false, true], 'KWD')).toBe('10.000')
    expect(discountableSubtotal(['10.999'], [true], 'KWD')).toBe('0.000')
    expect(discountableSubtotal([], [], 'KWD')).toBe('0.000')
  })

  it('allocates the discount across the ordinary lines only with the exact rounding', () => {
    // The whole ordinary net is discounted: the ordinary line goes to zero and
    // the face keeps its full gross value.
    expect(discountedLineTotals(['10.999', '2.000'], [true, false], '2.000', 'KWD'))
      .toEqual(['10.999', '0.000'])
    // A partial discount reduces only the ordinary line.
    expect(discountedLineTotals(['10.999', '2.000'], [true, false], '0.500', 'KWD'))
      .toEqual(['10.999', '1.500'])
    // Two ordinary lines share the discount by the same largest-remainder
    // allocation the ordinary-only path uses.
    expect(discountedLineTotals(['6.000', '4.000', '10.999'], [false, false, true], '1.000', 'KWD'))
      .toEqual(['5.400', '3.600', '10.999'])
    // A zero discount changes nothing.
    expect(discountedLineTotals(['10.999', '2.000'], [true, false], '0.000', 'KWD'))
      .toEqual(['10.999', '2.000'])
  })

  it('keeps the previewed 1.800 of a discounted ordinary line exact in the execution allocation', () => {
    // The screen of a cart that carries the face 10.999 and an ordinary line
    // of 2.000 shows the ordinary line at 1.800 under the 0.200 invoice
    // discount. The server allocates the same 1.800 as the execution base of
    // the line (its tax and its commission follow it), and the return of that
    // line refunds exactly 1.800 (return-amount-quantity.test.ts).
    expect(discountableSubtotal(['10.999', '2.000'], [true, false], 'KWD')).toBe('2.000')
    expect(discountedLineTotals(['10.999', '2.000'], [true, false], '0.200', 'KWD'))
      .toEqual(['10.999', '1.800'])
  })

  it('lands the sequential rounding mill on the ordinary lines, never on the face', () => {
    // The discounted net 3.999 over the ordinary weights 2.000 + 1.000 +
    // 1.000 is one largest-remainder allocation over the ordinary lines in
    // their stored order: the 2.000 line rounds down to 1.999 and the two
    // 1.000 lines carry the mill whole. The face keeps its full 10.999 and
    // never receives a share or a remainder.
    expect(discountedLineTotals(
      ['10.999', '2.000', '1.000', '1.000'],
      [true, false, false, false],
      '0.001',
      'KWD',
    )).toEqual(['10.999', '1.999', '1.000', '1.000'])
  })

  it('keeps equal ordinary lines on one fil of parity with the return engine (Sol R6 P2 / Neon R6 P3)', () => {
    // Two equal ordinary lines of 0.011 under a 0.001 invoice discount: the
    // remaining-total allocation leaves [0.011, 0.010], so the shares are
    // [0.000, 0.001] — the mill of the discount sits on line B alone, and
    // restaurant-bill pricing, the commission basis and computeReturnAmount
    // all read the same allocator. The return of line A refunds the whole
    // 0.011 and the return of line B refunds exactly 0.010: zero 1-fils
    // divergence between the bill and the return.
    expect(discountedLineTotals(['0.011', '0.011'], [false, false], '0.001', 'KWD'))
      .toEqual(['0.011', '0.010'])
    expect(invoiceDiscountShares(['0.011', '0.011'], [false, false], '0.001', 'KWD'))
      .toEqual(['0.000', '0.001'])
  })
})