import { discountedLineTotals, discountableSubtotal } from '@/lib/pos/gift-discount'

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
})