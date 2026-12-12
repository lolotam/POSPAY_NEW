/**
 * Station 2.7 (2.7b, T020) — the K1 calculation matrix of the money module.
 *
 * The matrix of the specification (spec.md — Storage and calculation
 * precision) characterizes the financial behavior the station has to keep:
 * the storage preparation of an amount and the subtraction of two amounts,
 * for the six GCC currencies, with the original operands of the matrix.
 *
 * The expectations of this file are computed with plain bigint arithmetic and
 * never with the module under test, so a change of the module cannot change
 * its own contract.
 */

import { roundMoney, subMoney, sumMoney, toDbAmount } from '../money'

/** The matrix of the specification: the currency and its minor unit. */
const MATRIX: ReadonlyArray<readonly [string, 2 | 3]> = [
  ['KWD', 3],
  ['BHD', 3],
  ['OMR', 3],
  ['SAR', 2],
  ['AED', 2],
  ['QAR', 2],
]

/** The canonical input of the matrix. */
const INPUT = '1234.567'

/** The operand of the subtraction of the matrix. */
const OPERAND = '0.001'

/**
 * The value of a decimal text as a bigint of thousandths.
 *
 * The expectation is built without the money module: the thousandths of the
 * text are read by hand, so the number is exact and independent.
 */
function thousandths(text: string): bigint {
  const negative = text.trim().startsWith('-')
  const body = negative ? text.trim().slice(1) : text.trim()
  const [whole, fraction = ''] = body.split('.')
  const units = BigInt(whole || '0') * BigInt(1000) + BigInt(fraction.padEnd(3, '0').slice(0, 3))
  return negative ? -units : units
}

/**
 * A value of thousandths, rounded at the minor unit of a currency.
 *
 * The rounding is half away from zero, and it is written here by hand so the
 * expectation does not come from the module under test. The result is the
 * value in units of the minor unit of the currency.
 */
function roundAtMinorUnit(units: bigint, decimals: number): bigint {
  const negative = units < BigInt(0)
  const magnitude = negative ? -units : units
  const divisor = BigInt(10) ** BigInt(3 - decimals)
  const quotient = magnitude / divisor
  const remainder = magnitude % divisor
  const rounded = remainder * BigInt(2) >= divisor ? quotient + BigInt(1) : quotient

  return negative ? -rounded : rounded
}

/** The decimal text of a value in units of the minor unit of a currency. */
function asDecimal(units: bigint, decimals: number): string {
  const negative = units < BigInt(0)
  const magnitude = negative ? -units : units
  const digits = magnitude.toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  const fraction = decimals > 0 ? '.' + digits.slice(digits.length - decimals) : ''

  return (negative ? '-' : '') + whole + fraction
}

/**
 * The scale-3 text of a value, rounded at the minor unit of the currency.
 *
 * The money columns hold three decimals, so a two-minor-digit currency keeps
 * its value at two decimals and writes it at the scale of the column.
 */
function asStored(units: bigint, decimals: number): string {
  const divisor = BigInt(10) ** BigInt(3 - decimals)
  const thousandthsValue = roundAtMinorUnit(units, decimals) * divisor

  return asDecimal(thousandthsValue, 3)
}

describe('Station 2.7: the K1 calculation matrix', () => {
  it.each(MATRIX)('prepares %s for the scale-3 column as the matrix says', (currency, decimals) => {
    const expected = asStored(thousandths(INPUT), decimals)

    expect(toDbAmount(INPUT, currency, { integerDigits: 11 })).toBe(expected)
  })

  it.each(MATRIX)('subtracts %s as the matrix says', (currency, decimals) => {
    // The subtraction uses the original operands, not the rounded database value.
    const expected = asDecimal(
      roundAtMinorUnit(thousandths(INPUT) - thousandths(OPERAND), decimals),
      decimals,
    )

    expect(subMoney(INPUT, OPERAND, currency)).toBe(expected)
  })

  it.each(MATRIX)('keeps the canonical input of %s unchanged', (currency) => {
    const input = INPUT

    toDbAmount(input, currency, { integerDigits: 11 })
    subMoney(input, OPERAND, currency)

    expect(input).toBe(INPUT)
  })

  it.each(MATRIX)('rounds %s half away from zero at its minor unit', (currency, decimals) => {
    const half = decimals === 3 ? '1234.5665' : '1234.565'
    const below = decimals === 3 ? '1234.5664' : '1234.564'
    const expectedHalf = decimals === 3 ? '1234.567' : '1234.57'
    const expectedBelow = decimals === 3 ? '1234.566' : '1234.56'

    expect(roundMoney(half, currency)).toBe(expectedHalf)
    expect(roundMoney(below, currency)).toBe(expectedBelow)
    expect(roundMoney('-' + half, currency)).toBe('-' + expectedHalf)
  })

  it.each(MATRIX)('keeps the small non-zero third decimal of %s', (currency, decimals) => {
    if (decimals === 3) {
      expect(roundMoney('0.001', currency)).toBe('0.001')
      expect(roundMoney('-0.001', currency)).toBe('-0.001')
      return
    }

    // The amount rounds to zero, and a zero never keeps a minus sign.
    expect(roundMoney('0.001', currency)).toBe('0.00')
    expect(roundMoney('-0.001', currency)).toBe('0.00')
  })

  it.each(MATRIX)('sums the amounts of %s exactly', (currency, decimals) => {
    const expected = asDecimal(
      roundAtMinorUnit(thousandths(INPUT) * BigInt(3), decimals),
      decimals,
    )

    expect(sumMoney([INPUT, INPUT, INPUT], currency)).toBe(expected)
  })
})
