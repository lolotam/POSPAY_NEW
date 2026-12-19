/**
 * Cash rounding for the quick "round up" buttons of the payment dialogs.
 *
 * The steps are whole notes of the currency: one and five for the three-decimal
 * currencies (KWD, BHD and OMR), ten and fifty for the two-decimal currencies
 * (SAR, AED and QAR). The arithmetic runs in minor units, so the result is exact.
 */

import { currencyDecimals } from './currencies'
import { moneyInputStep } from './format'
import { fromMinor, toMinor } from './money'

const ZERO = BigInt(0)
const ONE = BigInt(1)

/**
 * Rounds finite non-integers to 15 significant digits before conversion to
 * minor units. Integers and non-finite values pass through unchanged.
 */
export function exactAmount(value: number): number {
  if (!Number.isFinite(value) || Number.isInteger(value)) return value
  return Number(value.toPrecision(15))
}

/**
 * The two cash-rounding steps, in units of the currency, for the quick buttons:
 * [1, 5] for a three-decimal currency (KWD, BHD, OMR) and [10, 50] for a
 * two-decimal currency (SAR, AED, QAR, and any unknown code, which has two
 * decimals).
 */
export function cashRoundSteps(currencyCode: string): readonly [number, number] {
  return currencyDecimals(currencyCode) === 3 ? [1, 5] : [10, 50]
}

/**
 * Throws RangeError if the raw step is non-finite or below one minor unit.
 * Applies exactAmount to both inputs, then rounds each to minor units with
 * ties away from zero. Returns the smallest multiple of the rounded step
 * at or above the rounded amount, formatted at the currency's precision.
 */
export function roundUpToStep(amount: number, step: number, currencyCode: string): string {
  if (!Number.isFinite(step) || step <= 0) {
    throw new RangeError(`Invalid rounding step: ${String(step)}`)
  }

  if (step < Number(moneyInputStep(currencyCode))) {
    throw new RangeError(`Rounding step is smaller than the minor unit of ${currencyCode}: ${String(step)}`)
  }

  const minor = toMinor(exactAmount(amount), currencyCode)
  const stepMinor = toMinor(exactAmount(step), currencyCode)
  let units = minor / stepMinor
  // BigInt division truncates toward zero: for a positive remainder the quotient
  // is the floor and needs one more step, while for a negative amount the
  // truncation is already the ceiling.
  if (minor > ZERO && minor % stepMinor !== ZERO) {
    units += ONE
  }

  return fromMinor(units * stepMinor, currencyCode)
}
