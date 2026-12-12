/**
 * The quantity of a line as signed integer thousandths (station 4.5, section 1.6).
 *
 * A quantity is not money, but it is an exact decimal that has to survive the whole
 * way from the request to the column and back: it is compared with what is left of a
 * line, it is accumulated over the returns that were already posted, and it decides
 * when a line is exhausted. A float cannot carry that: 0.300 - 0.200 is
 * 0.09999999999999998, so the last 0.100 of a line of 0.300 looks like more than what
 * is left and the return is refused.
 *
 * So a quantity is read here as decimal text and held as an integer number of
 * thousandths, the scale of the `numeric(12,3)` column it is stored in. A value that
 * the column cannot store is refused on the way in and never rounded: a non-zero
 * fourth fractional digit is a different quantity, not a rounding of one.
 */

/** The number of thousandths in one unit of quantity. */
export const QUANTITY_SCALE = 1000

/** The largest quantity the `numeric(12,3)` column holds, in thousandths. */
export const QUANTITY_MAX_MILLS = 999_999_999_999

/** Why a quantity was refused. */
export type QuantityErrorCode = 'QUANTITY_NOT_A_NUMBER' | 'QUANTITY_SCALE' | 'QUANTITY_RANGE'

/** A quantity that cannot be read or cannot be stored. */
export class QuantityError extends Error {
  readonly code: QuantityErrorCode

  constructor(code: QuantityErrorCode, message: string) {
    super(message)
    this.name = 'QuantityError'
    this.code = code
  }
}

const PLAIN_DECIMAL = /^([+-]?)(\d+)(?:\.(\d+))?$/
const EXPONENT = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/

/** Writes an exponent form ('1e-7') as the plain decimal it stands for. */
function expandExponent(text: string): string {
  const match = EXPONENT.exec(text)
  if (!match) return text

  const sign = match[1] === '-' ? '-' : ''
  const intPart = match[2]
  const fracPart = match[3] ?? ''
  const exponent = Number(match[4])
  const digits = intPart + fracPart
  const pointPosition = intPart.length + exponent

  if (pointPosition <= 0) return `${sign}0.${'0'.repeat(-pointPosition)}${digits}`
  if (pointPosition >= digits.length) return `${sign}${digits}${'0'.repeat(pointPosition - digits.length)}`
  return `${sign}${digits.slice(0, pointPosition)}.${digits.slice(pointPosition)}`
}

/**
 * Reads a quantity as an integer number of thousandths.
 *
 * A number is read through its shortest round-trip text, so the quantity a request
 * carries is the quantity that was typed. Trailing zeroes beyond the third decimal
 * are accepted ('0.1000' is 0.100); a non-zero digit there is refused.
 *
 * @param value The quantity as a number or as decimal text
 * @returns The quantity in thousandths, signed
 * @throws {QuantityError} When the value is not a finite plain decimal, carries a
 *   non-zero digit beyond the third decimal, or does not fit the column
 */
export function parseQuantityMills(value: number | string): number {
  let text: string
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new QuantityError('QUANTITY_NOT_A_NUMBER', `Quantity must be a finite number, got ${String(value)}`)
    }
    text = expandExponent(String(value))
  } else if (typeof value === 'string') {
    text = expandExponent(value.trim())
  } else {
    throw new QuantityError('QUANTITY_NOT_A_NUMBER', 'Quantity must be a number or decimal text')
  }

  const match = PLAIN_DECIMAL.exec(text)
  if (!match) {
    throw new QuantityError('QUANTITY_NOT_A_NUMBER', `Quantity must be a plain decimal, got ${JSON.stringify(value)}`)
  }

  const [, sign = '', whole, fraction = ''] = match
  const beyond = fraction.slice(3)
  if (/[1-9]/.test(beyond)) {
    throw new QuantityError(
      'QUANTITY_SCALE',
      `Quantity ${text} carries more than three decimals and cannot be stored`,
    )
  }

  const mills = Number(whole) * QUANTITY_SCALE + Number(fraction.slice(0, 3).padEnd(3, '0'))
  if (!Number.isSafeInteger(mills) || mills > QUANTITY_MAX_MILLS) {
    throw new QuantityError(
      'QUANTITY_RANGE',
      `Quantity ${text} does not fit the numeric(12,3) column`,
    )
  }

  return sign === '-' ? -mills : mills
}

/**
 * Writes a quantity in thousandths as the decimal text the column stores.
 *
 * @param mills The quantity in thousandths, signed
 * @returns The quantity with three decimals, like '0.300' or '-0.100'
 */
export function quantityMillsToText(mills: number): string {
  if (!Number.isSafeInteger(mills)) {
    throw new QuantityError('QUANTITY_NOT_A_NUMBER', `Quantity in thousandths must be an integer, got ${String(mills)}`)
  }
  const negative = mills < 0
  const magnitude = negative ? -mills : mills
  const whole = Math.floor(magnitude / QUANTITY_SCALE)
  const fraction = String(magnitude % QUANTITY_SCALE).padStart(3, '0')
  return `${negative ? '-' : ''}${whole}.${fraction}`
}

/**
 * Writes a quantity in thousandths as the number the request and the row carry.
 *
 * @param mills The quantity in thousandths, signed
 * @returns The quantity as a number, like 0.3
 */
export function quantityMillsToNumber(mills: number): number {
  return Number(quantityMillsToText(mills))
}

/**
 * Whether a value is a quantity the column can store.
 *
 * @param value Any value that arrives from a request
 * @returns True when the value reads as thousandths without a refusal
 */
export function isRepresentableQuantity(value: unknown): boolean {
  if (typeof value !== 'number' && typeof value !== 'string') return false
  try {
    parseQuantityMills(value)
    return true
  } catch {
    return false
  }
}
