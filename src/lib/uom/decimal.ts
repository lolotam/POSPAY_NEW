import { uomError } from './errors'
import type { ConversionFactor, ExactDecimal, QuantityIncrement } from './types'

/** Maximum conversion factor: 99999999999.999999999 at scale 9. */
export const MAX_FACTOR_SCALED9: bigint = BigInt('99999999999999999999')
/** Maximum quantity increment: 99999999.9999 at scale 4. */
export const MAX_INCREMENT_SCALED4: bigint = BigInt('999999999999')

export type DecimalParseReason = 'MALFORMED' | 'NON_FINITE' | 'TOO_LONG' | 'SIGN' | 'ZERO' | 'SCALE' | 'RANGE'

export class DecimalParseError extends Error {
  readonly reason: DecimalParseReason

  constructor(reason: DecimalParseReason, message: string) {
    super(message)
    this.name = 'DecimalParseError'
    this.reason = reason
  }
}

export interface ParseDecimalOptions {
  allowNegative?: boolean
  allowZero?: boolean
  maxIntegerDigits?: number
  maxScale?: number
  maxLength?: number
}

const ZERO = BigInt(0)
const ONE = BigInt(1)
const TEN = BigInt(10)
const PLAIN = /^([+-]?)(\d+)(?:\.(\d+))?$/
const EXPONENT = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/
const NON_FINITE = /^[+-]?(nan|inf(inity)?)$/i

export function pow10(exponent: number): bigint {
  if (!Number.isInteger(exponent) || exponent < 0) {
    throw new RangeError('pow10 requires a non-negative integer')
  }
  return TEN ** BigInt(exponent)
}

function expandExponent(text: string): string {
  const match = EXPONENT.exec(text)
  if (!match) return text
  const sign = match[1] === '-' ? '-' : ''
  const intPart = match[2]
  const fracPart = match[3] ?? ''
  const exponent = Number(match[4])
  const digits = intPart + fracPart
  const pointPosition = intPart.length + exponent
  if (pointPosition <= 0) return sign + '0.' + '0'.repeat(-pointPosition) + digits
  if (pointPosition >= digits.length) return sign + digits + '0'.repeat(pointPosition - digits.length)
  return sign + digits.slice(0, pointPosition) + '.' + digits.slice(pointPosition)
}

/**
 * Parses bounded exact decimal text (or a finite compatibility number) into a
 * bigint coefficient and scale. Exponents are rejected in strings.
 */
export function parseExactDecimal(value: unknown, options: ParseDecimalOptions = {}): ExactDecimal {
  const allowNegative = options.allowNegative ?? true
  const allowZero = options.allowZero ?? true
  const maxIntegerDigits = options.maxIntegerDigits ?? 30
  const maxScale = options.maxScale ?? 30
  const maxLength = options.maxLength ?? 80

  let text: string
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new DecimalParseError('NON_FINITE', 'Value is not finite')
    text = expandExponent(String(value))
  } else if (typeof value === 'string') {
    text = value.trim()
  } else {
    throw new DecimalParseError('MALFORMED', 'Value must be a decimal string')
  }

  if (text.length === 0) throw new DecimalParseError('MALFORMED', 'Value is empty')
  if (text.length > maxLength) throw new DecimalParseError('TOO_LONG', 'Value is too long')
  if (NON_FINITE.test(text)) throw new DecimalParseError('NON_FINITE', 'Value is not finite')

  const match = PLAIN.exec(text)
  if (!match) throw new DecimalParseError('MALFORMED', 'Value is not a plain decimal: ' + text)

  const sign = match[1] === '-' ? '-' : ''
  const intPart = match[2]
  const fracPart = match[3] ?? ''
  if (fracPart.length > maxScale) {
    throw new DecimalParseError('SCALE', 'Value carries too many decimals: ' + text)
  }
  const significantInt = intPart.replace(/^0+/, '')
  if (significantInt.length > maxIntegerDigits) {
    throw new DecimalParseError('RANGE', 'Value has too many integer digits: ' + text)
  }

  const magnitude = BigInt(intPart + fracPart)
  const coefficient = sign === '-' ? -magnitude : magnitude
  if (coefficient === ZERO && !allowZero) throw new DecimalParseError('ZERO', 'Value must not be zero')
  if (coefficient < ZERO && !allowNegative) throw new DecimalParseError('SIGN', 'Value must not be negative')

  return { coefficient, scale: fracPart.length }
}

export function normalizeExactDecimal(value: ExactDecimal): ExactDecimal {
  let coefficient = value.coefficient
  let scale = value.scale
  while (scale > 0 && coefficient % TEN === ZERO) {
    coefficient /= TEN
    scale -= 1
  }
  return { coefficient, scale }
}

export function exactDecimalsEqual(left: ExactDecimal, right: ExactDecimal): boolean {
  const a = normalizeExactDecimal(left)
  const b = normalizeExactDecimal(right)
  return a.scale === b.scale && a.coefficient === b.coefficient
}

function formatScaledInteger(scaled: bigint, scale: number): string {
  const negative = scaled < ZERO
  const digits = (negative ? -scaled : scaled).toString().padStart(scale + 1, '0')
  const integer = digits.slice(0, digits.length - scale)
  const fraction = scale > 0 ? '.' + digits.slice(digits.length - scale) : ''
  return (negative ? '-' : '') + integer + fraction
}

export function exactDecimalToString(value: ExactDecimal, options: { fixedScale?: number } = {}): string {
  if (options.fixedScale !== undefined) {
    const scale = options.fixedScale
    if (scale < value.scale) throw new RangeError('Cannot format at a narrower scale')
    return formatScaledInteger(value.coefficient * pow10(scale - value.scale), scale)
  }
  const normalized = normalizeExactDecimal(value)
  return formatScaledInteger(normalized.coefficient, normalized.scale)
}

export function formatScaledFixed(scaled: bigint, scale: number): string {
  return formatScaledInteger(scaled, scale)
}

/** Parses a conversion factor, enforcing the numeric(20,9) positive exact range. */
export function parseConversionFactor(value: unknown): ConversionFactor {
  if (value === null || value === undefined) throw uomError('UOM_FACTOR_INVALID')
  if (typeof value === 'number' && !Number.isFinite(value)) throw uomError('UOM_FACTOR_INVALID')
  if (typeof value !== 'string' && typeof value !== 'number') throw uomError('UOM_FACTOR_INVALID')

  let parsed: ExactDecimal
  try {
    parsed = parseExactDecimal(value, { allowNegative: true, allowZero: true, maxIntegerDigits: 40, maxScale: 40 })
  } catch {
    throw uomError('UOM_FACTOR_INVALID')
  }
  if (parsed.coefficient <= ZERO) throw uomError('UOM_FACTOR_INVALID')

  const normalized = normalizeExactDecimal(parsed)
  if (normalized.scale > 9) throw uomError('UOM_FACTOR_NOT_REPRESENTABLE')
  const scaled9 = normalized.coefficient * pow10(9 - normalized.scale)
  if (scaled9 > MAX_FACTOR_SCALED9) throw uomError('UOM_FACTOR_NOT_REPRESENTABLE')
  return { scaled9 }
}

/** Parses a quantity increment, enforcing the numeric(12,4) positive exact range. */
export function parseQuantityIncrement(value: unknown): QuantityIncrement {
  if (value === null || value === undefined) throw uomError('UOM_INCREMENT_INVALID')
  if (typeof value === 'number' && !Number.isFinite(value)) throw uomError('UOM_INCREMENT_INVALID')
  if (typeof value !== 'string' && typeof value !== 'number') throw uomError('UOM_INCREMENT_INVALID')

  let parsed: ExactDecimal
  try {
    parsed = parseExactDecimal(value, { allowNegative: true, allowZero: true, maxIntegerDigits: 30, maxScale: 30 })
  } catch {
    throw uomError('UOM_INCREMENT_INVALID')
  }
  if (parsed.coefficient <= ZERO) throw uomError('UOM_INCREMENT_INVALID')

  const normalized = normalizeExactDecimal(parsed)
  if (normalized.scale > 4) throw uomError('UOM_INCREMENT_INVALID')
  const scaled4 = normalized.coefficient * pow10(4 - normalized.scale)
  if (scaled4 > MAX_INCREMENT_SCALED4) throw uomError('UOM_INCREMENT_INVALID')
  return { scaled4 }
}

export function factorToExactDecimal(factor: ConversionFactor): ExactDecimal {
  return { coefficient: factor.scaled9, scale: 9 }
}

export function incrementToExactDecimal(increment: QuantityIncrement): ExactDecimal {
  return { coefficient: increment.scaled4, scale: 4 }
}

export function formatConversionFactor(factor: ConversionFactor): string {
  return formatScaledInteger(factor.scaled9, 9)
}

export function formatQuantityIncrement(increment: QuantityIncrement): string {
  return formatScaledInteger(increment.scaled4, 4)
}

export function parseNonNegativeInteger(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new RangeError('Expected a non-negative integer')
  }
  return value
}

export const DECIMAL_ONE: ExactDecimal = { coefficient: ONE, scale: 0 }
