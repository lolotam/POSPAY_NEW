/**
 * The commission of an amount (owner decision 3).
 */

import { calculateCommissionAmount } from '../commission'

describe('calculateCommissionAmount', () => {
  it('takes a share of the amount for a percentage', () => {
    expect(calculateCommissionAmount(500, 5, 'percentage', 'KWD')).toBe(25)
    expect(calculateCommissionAmount(10.999, 5, 'percentage', 'KWD')).toBe(0.55)
  })

  it('keeps a fixed commission as the rate itself', () => {
    expect(calculateCommissionAmount(500, 7.5, 'fixed', 'KWD')).toBe(7.5)
    expect(calculateCommissionAmount(500, 0.005, 'fixed', 'KWD')).toBe(0.005)
  })

  it('rounds a fixed commission at the currency decimals', () => {
    expect(calculateCommissionAmount(500, 1.2345, 'fixed', 'KWD')).toBe(1.235)
    expect(calculateCommissionAmount(500, 1.2345, 'fixed', 'SAR')).toBe(1.23)
  })
})
