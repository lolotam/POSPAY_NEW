/**
 * The points of the loyalty program, computed in exact integers (R2).
 *
 * A point is a count, and a count is never a float: the money of a sale is
 * read in the minor units of the currency and the factors are read as the
 * exact decimals of the database, so the product is one exact rational and it
 * is floored once, at the very end.
 *
 * The float arithmetic it replaces lost a point whenever the product of the
 * amount, the collection factor and the rate landed just below an integer:
 * `1 × 0.29 × 100` is `28.999999999999996` in binary floating point and `29`
 * in decimal, so the customer earned one point less than the program gives
 * him.
 *
 * The reversal of the points of a return is cumulative: the points a sale
 * earned are reversed in proportion to the WHOLE of what was returned so far,
 * and only the part that was not reversed yet is taken now. Several partial
 * returns therefore reverse exactly the points the sale earned, and the
 * reversal never goes past them.
 *
 * Every amount is an exact decimal text at the decimals of the currency, and
 * every operation is one of the operations of `@/lib/money`.
 */

import { currencyDecimals, fromMinor, toMinor, type MoneyInput } from '@/lib/money'

/** An exact decimal: `units / 10^scale`. */
interface ExactDecimal {
  readonly units: bigint
  readonly scale: number
}

const ZERO = BigInt(0)
const ONE = BigInt(1)
const TEN = BigInt(10)

/** The text of a plain decimal. */
const DECIMAL_TEXT = /^[+-]?\d+(?:\.\d+)?$/

/**
 * Reads a decimal text as an exact decimal.
 *
 * A value that is not a decimal is no value: the caller decides what it means
 * (a factor of zero, a rate of one).
 */
function parseExactDecimal(text: string | null | undefined): ExactDecimal | null {
  if (text === null || text === undefined) return null
  const trimmed = String(text).trim()
  if (!DECIMAL_TEXT.test(trimmed)) return null

  const negative = trimmed.startsWith('-')
  const unsigned = trimmed.replace(/^[+-]/, '')
  const [intPart, fracPart = ''] = unsigned.split('.')
  const units = BigInt((intPart || '0') + fracPart)
  return { units: negative ? -units : units, scale: fracPart.length }
}

/** `10^exponent`, as a bigint. */
function pow10(exponent: number): bigint {
  return TEN ** BigInt(exponent)
}

/**
 * The points a sale earns, floored once.
 *
 * The points are `floor(amount × collectionFactor × earnRate)`, computed in
 * the minor units of the currency:
 *
 *   points = floor(minor × factor.units × rate.units / 10^(decimals + factor.scale + rate.scale))
 *
 * The product is exact: no decimal of it is ever lost, and the floor is taken
 * once, on the exact rational.
 *
 * The defaults are the ones of the program: a collection factor that is not a
 * number earns nothing, and a rate that is not a number earns at the base
 * rate of one. A rate of ZERO earns nothing: a tier that says "no points"
 * gives no points (the float arithmetic read a zero rate as "no rate at all"
 * and earned at the base rate of one instead).
 *
 * @param amount - The total of the sale, as money
 * @param collectionFactor - The points per currency unit of the program
 * @param earnRate - The rate of the tier of the customer
 * @param currency - The currency of the company
 */
export function earnedPoints(
  amount: MoneyInput,
  collectionFactor: string | null | undefined,
  earnRate: string | null | undefined,
  currency: string,
): number {
  const factor = parseExactDecimal(collectionFactor)
  if (!factor || factor.units === ZERO) return 0

  const rate = parseExactDecimal(earnRate)
  const effectiveRate = rate ?? { units: ONE, scale: 0 }

  const decimals = currencyDecimals(currency)
  const minor = toMinor(amount, currency)
  if (minor <= ZERO) return 0

  const numerator = minor * factor.units * effectiveRate.units
  const denominator = pow10(decimals + factor.scale + effectiveRate.scale)
  // The division of bigints truncates towards zero: the numerator is never
  // negative here, so the truncation is the floor.
  const points = numerator / denominator
  if (points <= ZERO) return 0
  return Number(points)
}

/**
 * The money a redemption is worth, in the decimals of the currency.
 *
 * The value is `points × redeemRate × conversionFactor`, computed as one exact
 * product and floored at the currency's minor unit.
 *
 * @param points - The points the customer redeems
 * @param redeemRate - The rate of the tier of the customer
 * @param conversionFactor - The money a point is worth
 * @param currency - The currency of the company
 */
export function redemptionValue(
  points: number,
  redeemRate: string,
  conversionFactor: string,
  currency: string,
): string {
  const rate = parseExactDecimal(redeemRate) ?? { units: ONE, scale: 0 }
  const factor = parseExactDecimal(conversionFactor) ?? { units: ZERO, scale: 0 }
  // BigInt division truncates toward zero: only non-negative inputs floor.
  if (points <= 0 || rate.units <= ZERO || factor.units <= ZERO) return fromMinor(ZERO, currency)
  const numerator = BigInt(points) * rate.units * factor.units * pow10(currencyDecimals(currency))
  const denominator = pow10(rate.scale + factor.scale)
  return fromMinor(numerator / denominator, currency)
}

/**
 * The points a return has to have reversed, counted from the whole of what
 * was returned so far.
 *
 * The target is `floor(earned × cumulativeReturned / originalTotal)`, capped
 * at the points the sale earned: a return never takes back more points than
 * the sale gave.
 *
 * The caller reverses the difference between this target and the points that
 * were already reversed by the earlier returns, so the sum of every reversal
 * of a sale is exactly the points it earned.
 *
 * @param earned - The points the sale earned
 * @param cumulativeReturned - The sum of the totals of every return against it
 * @param originalTotal - The total of the sale
 * @param currency - The currency of the company
 */
export function reversalTargetPoints(
  earned: number,
  cumulativeReturned: MoneyInput,
  originalTotal: MoneyInput,
  currency: string,
): number {
  if (earned <= 0) return 0

  const original = toMinor(originalTotal, currency)
  if (original <= ZERO) return 0

  const returned = toMinor(cumulativeReturned, currency)
  if (returned <= ZERO) return 0

  // floor(earned × returned / original): the numerator and the divisor are
  // never negative, so the truncation of the division is the floor.
  const target = (BigInt(earned) * returned) / original
  if (target <= ZERO) return 0
  return Number(target > BigInt(earned) ? BigInt(earned) : target)
}
