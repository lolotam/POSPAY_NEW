import {
  parseExactDecimal,
  pow10,
  DecimalParseError,
  formatScaledFixed,
} from './decimal'
import { uomError } from './errors'
import type { BaseQuantity, ConversionFactor, ExactDecimal, ExactRatio, QuantityIncrement } from './types'

export const QUANTITY_STORAGE_SCALE = 3
export const MAX_BASE_MILLS: bigint = BigInt('999999999999')

const ZERO = BigInt(0)
const ONE = BigInt(1)
const THOUSAND = BigInt(1000)
const TEN_THOUSAND = BigInt(10000)

export function gcd(a: bigint, b: bigint): bigint {
  let x = a < ZERO ? -a : a
  let y = b < ZERO ? -b : b
  while (y !== ZERO) {
    const remainder = x % y
    x = y
    y = remainder
  }
  return x === ZERO ? ONE : x
}

export function reduceRatio(numerator: bigint, denominator: bigint): ExactRatio {
  if (denominator === ZERO) throw new RangeError('A ratio denominator must not be zero')
  if (denominator < ZERO) return reduceRatio(-numerator, -denominator)
  if (numerator === ZERO) return { numerator: ZERO, denominator: ONE }
  const divisor = gcd(numerator, denominator)
  return { numerator: numerator / divisor, denominator: denominator / divisor }
}

export interface ParseQuantityOptions {
  allowZero?: boolean
  allowNegative?: boolean
}

/** Parses a commercial quantity; invalid, zero or prohibited sign is UOM_QTY_INVALID. */
export function parseQuantity(value: unknown, options: ParseQuantityOptions = {}): ExactDecimal {
  let parsed: ExactDecimal
  try {
    parsed = parseExactDecimal(value, {
      allowZero: true,
      allowNegative: options.allowNegative ?? false,
      maxIntegerDigits: 15,
      maxScale: 12,
      maxLength: 40,
    })
  } catch (error) {
    if (error instanceof DecimalParseError && error.reason === 'SIGN') {
      throw uomError('UOM_QTY_INVALID', 'The quantity sign is not allowed')
    }
    throw uomError('UOM_QTY_INVALID')
  }
  if (parsed.coefficient === ZERO && !options.allowZero) {
    throw uomError('UOM_QTY_INVALID', 'The quantity must not be zero')
  }
  return parsed
}

/** Exact base quantity = entered quantity × direct conversion factor. */
export function convertToBaseExact(quantity: ExactDecimal, factor: ConversionFactor): ExactRatio {
  return reduceRatio(quantity.coefficient * factor.scaled9, pow10(quantity.scale + 9))
}

/** Exact sum of compatible rational quantities without intermediate rounding. */
export function sumExactQuantities(values: readonly ExactRatio[]): ExactRatio {
  let numerator = ZERO
  let denominator = ONE
  for (const value of values) {
    if (value.denominator === ZERO) throw new RangeError('A ratio denominator must not be zero')
    const divisor = gcd(denominator, value.denominator)
    const leftFactor = value.denominator / divisor
    const rightFactor = denominator / divisor
    numerator = numerator * leftFactor + value.numerator * rightFactor
    denominator = denominator * leftFactor
    const reduced = reduceRatio(numerator, denominator)
    numerator = reduced.numerator
    denominator = reduced.denominator
  }
  return { numerator, denominator }
}

export function exactRatioOfDecimal(value: ExactDecimal): ExactRatio {
  return reduceRatio(value.coefficient, pow10(value.scale))
}

export interface RequireInventoryOptions {
  whole?: boolean
  allowNegative?: boolean
  message?: string
}

/**
 * Validates divisibility (whole items), three-decimal representability and the
 * numeric(12,3) range. Never rounds or truncates a quantity.
 */
export function requireInventoryQuantity(
  exact: ExactRatio,
  options: RequireInventoryOptions = {},
): BaseQuantity {
  if (exact.denominator === ZERO) throw new RangeError('A ratio denominator must not be zero')
  const numerator = exact.denominator < ZERO ? -exact.numerator : exact.numerator
  const denominator = exact.denominator < ZERO ? -exact.denominator : exact.denominator

  if (numerator < ZERO && !options.allowNegative) {
    throw uomError('UOM_QTY_INVALID', 'The quantity must not be negative')
  }

  let mills: bigint
  if (options.whole) {
    if (numerator % denominator !== ZERO) {
      throw uomError('UOM_QTY_NOT_DIVISIBLE', 'The converted quantity is not a whole physical unit')
    }
    mills = (numerator / denominator) * THOUSAND
  } else {
    const scaled = numerator * THOUSAND
    if (scaled % denominator !== ZERO) {
      throw uomError(
        'UOM_QTY_NOT_REPRESENTABLE',
        options.message ?? 'The final quantity cannot be stored at three decimals; choose a smaller base unit',
      )
    }
    mills = scaled / denominator
  }

  if ((mills < ZERO ? -mills : mills) > MAX_BASE_MILLS) {
    throw uomError('UOM_QTY_OVERFLOW')
  }
  return { mills }
}

/** Validates a resulting stock, reservation or cumulative quantity against the storage range. */
export function assertResultingBalance(currentMills: bigint, deltaMills: bigint): BaseQuantity {
  const resulting = currentMills + deltaMills
  if ((resulting < ZERO ? -resulting : resulting) > MAX_BASE_MILLS) {
    throw uomError('UOM_QTY_OVERFLOW')
  }
  return { mills: resulting }
}

export function formatBaseQuantity(mills: bigint): string {
  return formatScaledFixed(mills, QUANTITY_STORAGE_SCALE)
}

export function parseBaseQuantityText(value: unknown, options: { allowNegative?: boolean } = {}): BaseQuantity {
  let parsed: ExactDecimal
  try {
    parsed = parseExactDecimal(value, {
      allowNegative: options.allowNegative ?? true,
      allowZero: true,
      maxIntegerDigits: 12,
      maxScale: 6,
    })
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The stored base quantity is not a valid decimal')
  }
  try {
    return requireInventoryQuantity(exactRatioOfDecimal(parsed), { allowNegative: options.allowNegative ?? true })
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The stored base quantity is not representable')
  }
}

/**
 * Parses a stored aggregate base quantity — a SUM over many rows of the same
 * tenant — into exact base mills. Unlike the single-row snapshot parser, the
 * accepted integer range is wide (the aggregate spans rows, not one column)
 * and the numeric(12,3) storage cap is not applied: an aggregate is a reading,
 * not a storable balance. Corruption still refuses through UOM_SNAPSHOT_INVALID.
 */
export function parseAggregateBaseQuantityMills(value: unknown, options: { allowNegative?: boolean } = {}): bigint {
  let parsed: ExactDecimal
  try {
    parsed = parseExactDecimal(value, {
      allowNegative: options.allowNegative ?? true,
      allowZero: true,
      maxIntegerDigits: 30,
      maxScale: 6,
      maxLength: 45,
    })
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The stored aggregate base quantity is not a valid decimal')
  }
  const exact = exactRatioOfDecimal(parsed)
  const numerator = exact.denominator < ZERO ? -exact.numerator : exact.numerator
  const denominator = exact.denominator < ZERO ? -exact.denominator : exact.denominator
  if (numerator < ZERO && !(options.allowNegative ?? true)) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The stored aggregate base quantity must not be negative')
  }
  const scaled = numerator * THOUSAND
  if (scaled % denominator !== ZERO) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The stored aggregate base quantity is not representable')
  }
  return scaled / denominator
}

/** Checks that the entered quantity is an exact multiple of the selected increment. */
export function assertQuantityIncrement(quantity: ExactDecimal, increment: QuantityIncrement): void {
  const numerator = quantity.coefficient * TEN_THOUSAND
  const denominator = pow10(quantity.scale) * increment.scaled4
  if (denominator === ZERO || numerator % denominator !== ZERO) {
    throw uomError('UOM_QTY_INCREMENT')
  }
}

export function baseQuantityMills(base: BaseQuantity): bigint {
  return base.mills
}
