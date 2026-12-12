import { isRepresentableQuantity } from '@/lib/utils/quantity-values'
import { addCartQuantity, normalizeCartQuantity, sumCartQuantities } from '../cart-quantity'

/**
 * Station 4.5, P2 (Codex review): the quantity of a cart line is adjusted in
 * integer thousandths, the scale of the numeric(12,3) column. A float addition
 * drifts: -1.100 + 1 is -0.10000000000000009, and the strict check of the
 * checkout refuses that quantity as "not storable", so a valid return is
 * blocked.
 */
describe('POS cart quantity arithmetic', () => {
  it('reproduces the drift the cart must not store', () => {
    // The float sum is the bug: it carries a digit beyond the third decimal.
    expect(-1.1 + 1).toBe(-0.10000000000000009)
    expect(isRepresentableQuantity(-1.1 + 1)).toBe(false)
  })

  it('adds a step to a return line exactly: -1.100 + 0.1 is -1.000', () => {
    expect(addCartQuantity(-1.1, 0.1)).toBe(-1)
  })

  it('adds the + button step to a return line exactly: -1.100 + 1 is -0.100 and storable', () => {
    const next = addCartQuantity(-1.1, 1)
    expect(next).toBe(-0.1)
    expect(isRepresentableQuantity(next as number)).toBe(true)
  })

  it('subtracts twice without drift: 0.300 - 0.1 - 0.1 is 0.100', () => {
    const once = addCartQuantity(0.3, -0.1)
    expect(once).toBe(0.2)
    const twice = addCartQuantity(once as number, -0.1)
    expect(twice).toBe(0.1)
    expect(isRepresentableQuantity(twice as number)).toBe(true)
  })

  it('adds a step to a sale line exactly: 0.300 + 1 is 1.300', () => {
    expect(addCartQuantity(0.3, 1)).toBe(1.3)
  })

  it('refuses an adjustment whose result cannot be stored', () => {
    // A quantity that already carries a fourth decimal is refused, not rounded.
    expect(addCartQuantity(-0.10000000000000009, 1)).toBeNull()
    expect(addCartQuantity(1, 0.0001)).toBeNull()
  })

  it('reads a quantity typed by the cashier without rounding it', () => {
    expect(normalizeCartQuantity(-1.1)).toBe(-1.1)
    expect(normalizeCartQuantity(0.3)).toBe(0.3)
    expect(normalizeCartQuantity(1.2345)).toBeNull()
    expect(normalizeCartQuantity(Number.NaN)).toBeNull()
  })

  it('sums the quantities of the cart exactly', () => {
    expect(sumCartQuantities([0.1, 0.2])).toBe(0.3)
    expect(sumCartQuantities([-1.1, 0.1, 1])).toBe(0)
    expect(sumCartQuantities([])).toBe(0)
  })

  it('refuses a sum that cannot be stored', () => {
    expect(sumCartQuantities([0.1, 0.10000000000000009])).toBeNull()
  })
})
