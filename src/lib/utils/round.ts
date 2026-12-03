/**
 * Plain decimal rounding for values that are not money.
 *
 * A tax percentage, a factor or a ratio is not money and has no currency: it must not
 * be rounded with the money module's currency decimals. The rounding itself is the
 * money module's, so there is exactly one implementation of half-up rounding in the
 * product.
 */

import { roundDecimal } from '@/lib/money'

export { toAmountText } from './money-values'

/**
 * Rounds a plain decimal to a number of decimals, half away from zero.
 *
 * @param value - The value to round
 * @param decimals - Number of decimal places (default: 2)
 */
export function roundDecimalValue(value: number | string, decimals: number = 2): number {
  try {
    return Number(roundDecimal(value, decimals))
  } catch {
    return Number.NaN
  }
}
