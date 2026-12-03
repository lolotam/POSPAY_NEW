/**
 * The plain decimal rounding helper for values that are not money.
 */

import { roundDecimalValue } from '../round'

describe('roundDecimalValue', () => {
  it('rounds half away from zero', () => {
    expect(roundDecimalValue(1.005, 2)).toBe(1.01)
    expect(roundDecimalValue(-1.005, 2)).toBe(-1.01)
    expect(roundDecimalValue(1.2345, 2)).toBe(1.23)
  })

  it('takes two decimals by default', () => {
    expect(roundDecimalValue(1.005)).toBe(1.01)
    expect(roundDecimalValue('2.345')).toBe(2.35)
  })

  it('reports a value that is not a number', () => {
    expect(Number.isNaN(roundDecimalValue('abc'))).toBe(true)
  })
})
