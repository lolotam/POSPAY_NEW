/**
 * Station 4.6: the exact monetary arithmetic of the salon commission statement
 * (specs/003-salon-commission-statement/data-model.md section 5).
 *
 * Every amount of the station is a decimal string at scale three. The sums run
 * on bigint thousandths, so no amount is ever read through a float and no third
 * decimal is rounded away because a currency happens to use two.
 *
 * The helpers take and return the text PostgreSQL gives back for a
 * `numeric(14,3)` column.
 */

// The project compiles to `ES2017`, where bigint literals do not exist, so every
// bigint here is built with a `BigInt(...)` call (src/lib/money/money.ts).
const THOUSANDTHS = BigInt(1000)
const ZERO = BigInt(0)

/** A decimal with at most three fractional digits, with an optional sign. */
const DECIMAL_PATTERN = /^([+-]?)(\d+)(?:\.(\d{1,3}))?$/

/** A statement amount that is not a decimal with at most three decimals. */
export class SalonStatementAmountError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SalonStatementAmountError'
  }
}

/** The exact value of a scale-three decimal string, in thousandths. */
export function toThousandths(value: string): bigint {
  const match = DECIMAL_PATTERN.exec(String(value).trim())
  if (!match) {
    throw new SalonStatementAmountError(
      `A statement amount is not a decimal with at most three decimals: "${String(value)}"`,
    )
  }

  const [, sign, whole, fraction = ''] = match
  const units = BigInt(whole) * THOUSANDTHS + BigInt(fraction.padEnd(3, '0'))
  return sign === '-' ? -units : units
}

/** The scale-three decimal string of a number of thousandths. */
export function fromThousandths(units: bigint): string {
  const negative = units < ZERO
  const absolute = negative ? -units : units
  const whole = absolute / THOUSANDTHS
  const fraction = (absolute % THOUSANDTHS).toString().padStart(3, '0')
  return `${negative ? '-' : ''}${whole.toString()}.${fraction}`
}

/** The exact sum of scale-three amounts; an empty list sums to `0.000`. */
export function sumThousandths(values: readonly string[]): string {
  let total = ZERO
  for (const value of values) total += toThousandths(value)
  return fromThousandths(total)
}

/** The exact sum of two scale-three amounts. */
export function addThousandths(a: string, b: string): string {
  return fromThousandths(toThousandths(a) + toThousandths(b))
}

/** The absolute value of a scale-three amount. */
export function absThousandths(value: string): string {
  const units = toThousandths(value)
  return fromThousandths(units < ZERO ? -units : units)
}

/** True when the amount is below zero. */
export function isNegativeThousandths(value: string): boolean {
  return toThousandths(value) < ZERO
}

/** True when the amount is exactly zero. */
export function isZeroThousandths(value: string): boolean {
  return toThousandths(value) === ZERO
}

/** True when the amount fits the eleven whole digits of `numeric(14,3)`. */
export function fitsStatementColumn(value: string): boolean {
  const whole = fromThousandths(toThousandths(value)).split('.')[0].replace('-', '')
  return whole.length <= 11
}
