/**
 * Cash rounding for the quick "round up" buttons of the payment dialogs.
 *
 * The steps are whole notes of the currency: one and five for the three-decimal
 * currencies (KWD, BHD and OMR), ten and fifty for the two-decimal currencies
 * (SAR, AED and QAR). The arithmetic runs in minor units, so the result is exact.
 */

import { currencyDecimals } from './currencies'
import { fromMinor, toMinor } from './money'

const ZERO = BigInt(0)
const ONE = BigInt(1)

/** The decimals below which a JS number carries the noise of its own representation. */
const NOISE_DECIMALS = 12

/**
 * The number with the float representation noise below the twelfth decimal
 * removed, so 0.1 + 0.2 reads as 0.3 before it reaches the money module.
 * An integer or a short decimal is returned unchanged.
 */
function exactAmount(value: number): number {
  if (!Number.isFinite(value) || Number.isInteger(value)) return value

  const text = String(value)
  if (!text.includes('.')) return value

  const fraction = text.split('.')[1] ?? ''
  if (fraction.length <= NOISE_DECIMALS) return value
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
 * The smallest multiple of `step` that is greater than or equal to `amount`,
 * returned as a money string at the currency's decimals ("13.000" for 12.345
 * KWD with step 1). An amount that is already a multiple returns itself and
 * zero returns "0.000" or "0.00" per currency. `step` must be positive and at
 * least one minor unit of the currency, otherwise a RangeError is thrown.
 */
export function roundUpToStep(amount: number, step: number, currencyCode: string): string {
  if (!Number.isFinite(step) || step <= 0) {
    throw new RangeError(`Invalid rounding step: ${String(step)}`)
  }

  const minor = toMinor(exactAmount(amount), currencyCode)
  const stepMinor = toMinor(exactAmount(step), currencyCode)
  if (stepMinor <= ZERO) {
    throw new RangeError(`Rounding step is smaller than the minor unit of ${currencyCode}: ${String(step)}`)
  }

  let units = minor / stepMinor
  // BigInt division truncates toward zero: for a positive remainder the quotient
  // is the floor and needs one more step, while for a negative amount the
  // truncation is already the ceiling.
  if (minor > ZERO && minor % stepMinor !== ZERO) {
    units += ONE
  }

  return fromMinor(units * stepMinor, currencyCode)
}
