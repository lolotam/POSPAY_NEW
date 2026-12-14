/**
 * Exact money arithmetic for the shared money module.
 *
 * The module is the only place that rounds, adds, multiplies, compares, parses or
 * formats money (contract: `docs/pospay/specs/money-3dp/contracts/money-module.md`).
 *
 * Inside, a value is an exact decimal: an integer `bigint` of unscaled units plus the
 * number of decimal places those units are scaled by (`units / 10^scale`). At the edges
 * a money value is a decimal string, so nothing is ever carried as a JS float.
 *
 * The project compiles to `ES2017`, where bigint literals (`12500n`) do not exist, so
 * every bigint here is built with a `BigInt(...)` call.
 */

import { currencyDecimals } from './currencies'

/**
 * The canonical money input: a decimal string ('12.500') from the database, a form or a
 * request body. A JS number is a compatibility input only: it is accepted when its
 * shortest round-trip text has at most 15 significant digits, and rejected otherwise.
 * Never NaN or Infinity.
 */
export type MoneyInput = string | number

/** The number of significant digits a JS number may have and still be the decimal that was written. */
const MAX_SIGNIFICANT_DIGITS = 15

/**
 * The scale the money columns have. It is 3 since the scale migration (PR 4) widened
 * them from two decimals to three.
 *
 * While it was 2, a value with a non-zero third decimal could not be written:
 * `toDbAmount` threw before any statement ran, so PostgreSQL never rounded a line and
 * its document total differently. It is 3 now, so the check below only fires if a
 * currency ever needs more decimals than the columns hold.
 */
export const MONEY_STORAGE_SCALE: 2 | 3 = 3

/** The scale every money string is written with, so the same string fits before and after the scale migration. */
const STORAGE_DECIMALS = 3

/** A money value does not fit the column it is written to. */
export class MoneyRangeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MoneyRangeError'
  }
}

/** A money value has more precision than the column it is written to can hold. */
export class MoneyScaleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MoneyScaleError'
  }
}

/** The whole-digit capacity of a money column, taken from the column inventory. */
export interface MoneyColumnCapacity {
  /** Whole digits the column can hold: 11 for `numeric(14,3)`, 13 for `numeric(16,3)`. */
  integerDigits: number
}

// ─── Internal decimal arithmetic ─────────────────────────────────────────────

/** An exact decimal: `units / 10^scale`. */
interface DecimalValue {
  readonly units: bigint
  readonly scale: number
}

const ZERO = BigInt(0)
const ONE = BigInt(1)
const TWO = BigInt(2)
const TEN = BigInt(10)
const HUNDRED = BigInt(100)

const DECIMAL_PATTERN = /^([+-]?)(\d*)(?:\.(\d*))?$/
const EXPONENT_PATTERN = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/

function pow10(exponent: number): bigint {
  return TEN ** BigInt(exponent)
}

function magnitudeOf(units: bigint): bigint {
  return units < ZERO ? -units : units
}

/** Parses a plain decimal text ('-12.500') into an exact decimal. */
function parseDecimalText(text: string): DecimalValue {
  const match = DECIMAL_PATTERN.exec(text.trim())
  if (!match) {
    throw new TypeError(`Invalid money value: ${JSON.stringify(text)}`)
  }

  const sign = match[1] === '-' ? '-' : ''
  const intPart = match[2] ?? ''
  const fracPart = match[3] ?? ''
  if (intPart === '' && fracPart === '') {
    throw new TypeError(`Invalid money value: ${JSON.stringify(text)}`)
  }

  const units = BigInt((intPart || '0') + fracPart)
  return { units: sign === '-' ? -units : units, scale: fracPart.length }
}

/** Writes an exponent form ('1e+21') as the plain decimal it stands for. */
function expandExponent(text: string): string {
  const match = EXPONENT_PATTERN.exec(text)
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

/** The significant digits of a plain decimal text. */
function significantDigits(text: string): number {
  const unsigned = text.replace(/^[+-]/, '')
  const [intPart, fracPart = ''] = unsigned.split('.')
  const intDigits = intPart.replace(/^0+/, '')
  const fracDigits = fracPart.replace(/0+$/, '')

  if (intDigits === '') return fracDigits.replace(/^0+/, '').length
  return intDigits.length + fracDigits.length
}

/** Converts a JS number through its shortest round-trip text, which must still be exact. */
function numberToDecimal(value: number): DecimalValue {
  if (!Number.isFinite(value)) {
    throw new TypeError(`Invalid money value: ${String(value)}`)
  }

  const text = String(value)
  const expanded = expandExponent(text)
  if (significantDigits(expanded) > MAX_SIGNIFICANT_DIGITS) {
    throw new TypeError(
      `Money value has more than ${MAX_SIGNIFICANT_DIGITS} significant digits and cannot be exact: ${text}`,
    )
  }

  return parseDecimalText(expanded)
}

/** Reads any accepted money input as an exact decimal. */
function toDecimal(value: MoneyInput): DecimalValue {
  return typeof value === 'number' ? numberToDecimal(value) : parseDecimalText(value)
}

/** Pads a decimal to a wider scale. The target scale is never narrower. */
function rescaleExact(value: DecimalValue, targetScale: number): DecimalValue {
  if (targetScale < value.scale) {
    throw new Error('Internal error: a decimal cannot be widened to a narrower scale')
  }
  if (targetScale === value.scale) return value
  return { units: value.units * pow10(targetScale - value.scale), scale: targetScale }
}

/**
 * Rounds a decimal to a scale, half away from zero. `0.0005` becomes `0.001` and
 * `-0.0005` becomes `-0.001`; a value that rounds to zero never keeps a minus sign.
 */
function rescaleHalfUp(value: DecimalValue, targetScale: number): DecimalValue {
  if (value.scale <= targetScale) {
    return { units: value.units * pow10(targetScale - value.scale), scale: targetScale }
  }

  const divisor = pow10(value.scale - targetScale)
  const negative = value.units < ZERO
  const magnitude = magnitudeOf(value.units)
  const quotient = magnitude / divisor
  const remainder = magnitude % divisor
  const rounded = remainder * TWO >= divisor ? quotient + ONE : quotient

  return { units: negative ? -rounded : rounded, scale: targetScale }
}

/** Renders a decimal as a plain decimal string with exactly `scale` decimals. */
function formatDecimal(value: DecimalValue, scale: number): string {
  const scaled = rescaleHalfUp(value, scale)
  const negative = scaled.units < ZERO
  let digits = magnitudeOf(scaled.units).toString()

  if (scale > 0) {
    if (digits.length <= scale) digits = digits.padStart(scale + 1, '0')
    const whole = digits.slice(0, digits.length - scale)
    const fraction = digits.slice(digits.length - scale)
    return `${negative ? '-' : ''}${whole}.${fraction}`
  }

  return `${negative ? '-' : ''}${digits}`
}

/** Brings two decimals to a common scale so they can be added exactly. */
function alignScales(left: DecimalValue, right: DecimalValue): [DecimalValue, DecimalValue] {
  const scale = Math.max(left.scale, right.scale)
  return [rescaleExact(left, scale), rescaleExact(right, scale)]
}

/** The exact sum of a list of decimals. */
function sumDecimalValues(values: readonly DecimalValue[]): DecimalValue {
  if (values.length === 0) return { units: ZERO, scale: 0 }

  const scale = values.reduce((max, value) => Math.max(max, value.scale), 0)
  const units = values.reduce((sum, value) => sum + rescaleExact(value, scale).units, ZERO)
  return { units, scale }
}

/**
 * Rounds the exact rational `numerator / denominator` to `scale` decimals, half away
 * from zero. Used where a division must happen in one step and be rounded once.
 */
function roundRationalHalfUp(numerator: bigint, denominator: bigint, scale: number): DecimalValue {
  const negative = (numerator < ZERO) !== (denominator < ZERO)
  const scaledNumerator = magnitudeOf(numerator) * pow10(scale)
  const divisor = magnitudeOf(denominator)

  const quotient = scaledNumerator / divisor
  const remainder = scaledNumerator % divisor
  const rounded = remainder * TWO >= divisor ? quotient + ONE : quotient

  return { units: negative ? -rounded : rounded, scale }
}

/** The number of whole digits of a decimal (0 for a value below one). */
function countWholeDigits(value: DecimalValue): number {
  const whole = magnitudeOf(value.units) / pow10(value.scale)
  return whole === ZERO ? 0 : whole.toString().length
}

/**
 * Splits `total` minor units across `weights` with the largest-remainder method: every
 * part is a whole minor unit and the parts always sum to the total. Ties in the
 * remainder go to the earlier weight. All-zero weights split the total equally.
 */
function allocateUnits(total: bigint, weights: bigint[], weightSum: bigint): bigint[] {
  const count = weights.length
  if (count === 0) return []

  if (weightSum === ZERO) {
    const base = total / BigInt(count)
    const leftover = total - base * BigInt(count)
    const step = leftover < ZERO ? -ONE : ONE
    const parts = new Array<bigint>(count).fill(base)

    for (let index = 0; index < count && index < Number(magnitudeOf(leftover)); index++) {
      parts[index] += step
    }
    return parts
  }

  const parts: bigint[] = []
  const remainders: bigint[] = []
  let assigned = ZERO

  for (const weight of weights) {
    const numerator = total * weight
    const part = numerator / weightSum
    parts.push(part)
    remainders.push(numerator - part * weightSum)
    assigned += part
  }

  const leftover = total - assigned
  const step = leftover < ZERO ? -ONE : ONE
  const order = remainders
    .map((remainder, index) => ({ index, remainder: magnitudeOf(remainder) }))
    .sort((left, right) => {
      if (left.remainder === right.remainder) return left.index - right.index
      return left.remainder > right.remainder ? -1 : 1
    })

  for (let position = 0; position < order.length && position < Number(magnitudeOf(leftover)); position++) {
    parts[order[position].index] += step
  }

  return parts
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * The minor units of a money value at the currency's decimals: the escape hatch for
 * code that must keep a running total. `toMinor('12.500', 'KWD')` is `BigInt(12500)`.
 */
export function toMinor(value: MoneyInput, currency: string): bigint {
  const decimals = currencyDecimals(currency)
  return rescaleHalfUp(toDecimal(value), decimals).units
}

/** The money value of a number of minor units, at the currency's decimals. */
export function fromMinor(minor: bigint, currency: string): string {
  const decimals = currencyDecimals(currency)
  return formatDecimal({ units: minor, scale: decimals }, decimals)
}

/**
 * Rounds a money value to the currency's decimals, half away from zero, and returns a
 * fixed-decimal string at those decimals.
 */
export function roundMoney(value: MoneyInput, currency: string): string {
  const decimals = currencyDecimals(currency)
  return formatDecimal(toDecimal(value), decimals)
}

export function absMoney(value: MoneyInput, currency: string): string {
  const minor = toMinor(value, currency)
  return fromMinor(minor < ZERO ? -minor : minor, currency)
}

/**
 * Rounds a plain decimal to a given number of decimals, half away from zero.
 *
 * This is the one rounding helper that is not tied to a currency: it serves values that
 * are not money (a tax percentage, a factor) and the compatibility layer, which has to
 * honour an explicit precision.
 */
export function roundDecimal(value: MoneyInput, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new RangeError(`Invalid number of decimals: ${String(decimals)}`)
  }
  return formatDecimal(toDecimal(value), decimals)
}

/** The exact sum of two money values, at the currency's decimals. */
export function addMoney(a: MoneyInput, b: MoneyInput, currency: string): string {
  const decimals = currencyDecimals(currency)
  const [left, right] = alignScales(toDecimal(a), toDecimal(b))
  return formatDecimal({ units: left.units + right.units, scale: left.scale }, decimals)
}

/** The exact difference of two money values, at the currency's decimals. */
export function subMoney(a: MoneyInput, b: MoneyInput, currency: string): string {
  const decimals = currencyDecimals(currency)
  const [left, right] = alignScales(toDecimal(a), toDecimal(b))
  return formatDecimal({ units: left.units - right.units, scale: left.scale }, decimals)
}

/**
 * The exact sum of plain decimals, at the widest scale of the values.
 *
 * The sum is not rounded: a value that is not money (a quantity, a factor)
 * keeps every decimal it was written with, and the presentation rounds it
 * once, at its own precision. `sumMoney` is the sum of money: it rounds at
 * the minor unit of the currency.
 */
export function sumDecimals(values: readonly MoneyInput[]): string {
  if (values.length === 0) return '0'

  const total = sumDecimalValues(values.map((value) => toDecimal(value)))
  return formatDecimal(total, total.scale)
}

/** The exact sum of money values; an empty list sums to zero. */
export function sumMoney(values: readonly MoneyInput[], currency: string): string {
  const decimals = currencyDecimals(currency)
  const total = sumDecimalValues(values.map((value) => toDecimal(value)))
  return formatDecimal(total, decimals)
}

/**
 * The exact product of a money amount and a factor (a quantity, a unit price with
 * sub-minor-unit precision, a percentage), rounded once at the end.
 */
export function mulMoney(amount: MoneyInput, factor: MoneyInput, currency: string): string {
  const decimals = currencyDecimals(currency)
  const left = toDecimal(amount)
  const right = toDecimal(factor)
  return formatDecimal({ units: left.units * right.units, scale: left.scale + right.scale }, decimals)
}

/** `amount × percent / 100`, rounded once. */
export function percentOf(amount: MoneyInput, percent: MoneyInput, currency: string): string {
  const decimals = currencyDecimals(currency)
  const left = toDecimal(amount)
  const right = toDecimal(percent)
  // Dividing by 100 is exact in decimal, so the division happens before the rounding.
  return formatDecimal(
    { units: left.units * right.units, scale: left.scale + right.scale + 2 },
    decimals,
  )
}

/**
 * Splits a gross amount that carries an inclusive tax: the net is
 * `round(gross × 100 / (100 + rate))` and the tax is `gross − net`, so the two always
 * add up to the gross.
 */
export function extractInclusiveTax(
  gross: MoneyInput,
  ratePercent: MoneyInput,
  currency: string,
): { net: string; tax: string } {
  const decimals = currencyDecimals(currency)
  const grossValue = rescaleHalfUp(toDecimal(gross), decimals)
  const rate = toDecimal(ratePercent)

  // net = gross × 100 / (100 + rate)
  //     = (gross.units × 100 × 10^rate.scale) / (10^gross.scale × (100 × 10^rate.scale + rate.units))
  const numeratorUnits = grossValue.units * HUNDRED * pow10(rate.scale)
  const denominatorUnits = pow10(grossValue.scale) * (HUNDRED * pow10(rate.scale) + rate.units)
  const net = roundRationalHalfUp(numeratorUnits, denominatorUnits, decimals)

  return {
    net: formatDecimal(net, decimals),
    tax: formatDecimal({ units: grossValue.units - net.units, scale: decimals }, decimals),
  }
}

/**
 * Splits a total across weights with the largest-remainder method: the parts always
 * sum to the total, and all-zero weights split the total equally.
 */
export function allocate(
  total: MoneyInput,
  weights: readonly MoneyInput[],
  currency: string,
): string[] {
  const decimals = currencyDecimals(currency)
  if (weights.length === 0) return []

  const parsed = weights.map((weight) => toDecimal(weight))
  const scale = parsed.reduce((max, weight) => Math.max(max, weight.scale), 0)
  const scaledWeights = parsed.map((weight) => rescaleExact(weight, scale).units)
  const weightSum = scaledWeights.reduce((sum, weight) => sum + weight, ZERO)

  const parts = allocateUnits(toMinor(total, currency), scaledWeights, weightSum)
  return parts.map((units) => formatDecimal({ units, scale: decimals }, decimals))
}

/**
 * Splits a gross amount that carries several inclusive taxes. The net is
 * `round(gross × 100 / (100 + sum of the rates))` and the total tax is `gross − net`;
 * the total tax is shared across the components by rate with the largest-remainder
 * method, so the components are never rounded independently and
 * `net + sum(taxes)` is always the gross.
 */
export function allocateInclusiveTaxes(
  gross: MoneyInput,
  ratesPercent: readonly MoneyInput[],
  currency: string,
): { net: string; taxes: string[] } {
  const decimals = currencyDecimals(currency)
  if (ratesPercent.length === 0) {
    return { net: roundMoney(gross, currency), taxes: [] }
  }

  const parsedRates = ratesPercent.map((rate) => toDecimal(rate))
  const rateSum = sumDecimalValues(parsedRates)
  const { net } = extractInclusiveTax(gross, formatDecimal(rateSum, rateSum.scale), currency)

  const scale = parsedRates.reduce((max, rate) => Math.max(max, rate.scale), 0)
  const scaledRates = parsedRates.map((rate) => rescaleExact(rate, scale).units)
  const rateTotal = scaledRates.reduce((sum, rate) => sum + rate, ZERO)

  const taxUnits = toMinor(gross, currency) - toMinor(net, currency)
  const parts = allocateUnits(taxUnits, scaledRates, rateTotal)

  return {
    net,
    taxes: parts.map((units) => formatDecimal({ units, scale: decimals }, decimals)),
  }
}

/**
 * Strips the trailing zeros of a decimal without changing its value.
 *
 * `1.2300` becomes `1.23`; the value it stands for is the same.
 */
function stripTrailingZeros(value: DecimalValue): DecimalValue {
  let units = value.units
  let scale = value.scale
  while (scale > 0 && units % TEN === ZERO) {
    units = units / TEN
    scale -= 1
  }
  return { units, scale }
}

/**
 * The amount of a currency written at the decimals of that currency.
 *
 * A provider sends the amount of a payment as text, and every provider writes it
 * its own way: Tap sends `1` for a Kuwaiti dinar and signs `1.000`. The scale of
 * the text is normalised here so two texts of one amount compare equal.
 *
 * The value is never rounded. An amount with more decimals than the currency
 * keeps them, so a payment of a wrong amount can never be rounded into the
 * amount of the order.
 */
export function normalizeMoneyScale(value: MoneyInput, currency: string): string {
  const decimals = currencyDecimals(currency)
  const parsed = stripTrailingZeros(toDecimal(value))
  if (parsed.scale > decimals) {
    return formatDecimal(parsed, parsed.scale)
  }
  return formatDecimal(rescaleExact(parsed, decimals), decimals)
}
/** Compares two money values after rounding each of them to the currency's decimals. */
export function compareMoney(a: MoneyInput, b: MoneyInput, currency: string): -1 | 0 | 1 {
  const left = toMinor(a, currency)
  const right = toMinor(b, currency)
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

/**
 * Compares two money values exactly, without rounding either of them: `'20.00'` and
 * `'20.000'` are the same amount, while `'19.999'` and `'20.000'` are not.
 *
 * A value that carries a third decimal is a different amount, not a rounded one, so a
 * comparison that decides whether money was paid in full uses this one and not
 * `compareMoney`, whose rounding lets `'19.999'` pass as `'20.000'`.
 *
 * The currency is not an argument because nothing is rounded here: the decimals of the
 * currency do not decide the result, only the two values do.
 */
export function compareMoneyExact(a: MoneyInput, b: MoneyInput): -1 | 0 | 1 {
  const [left, right] = alignScales(toDecimal(a), toDecimal(b))
  if (left.units < right.units) return -1
  if (left.units > right.units) return 1
  return 0
}

/** Whether a money value is zero at the currency's decimals. */
export function isZeroMoney(a: MoneyInput, currency: string): boolean {
  return toMinor(a, currency) === ZERO
}

/**
 * `amount × numerator / denominator` as one exact rational step, rounded once: payroll
 * pro-rating by `paymentDays / totalWorkingDays`, a partial-quantity refund. A zero
 * denominator is refused.
 */
export function mulDivMoney(
  amount: MoneyInput,
  numerator: MoneyInput,
  denominator: MoneyInput,
  currency: string,
): string {
  const decimals = currencyDecimals(currency)
  const value = toDecimal(amount)
  const num = toDecimal(numerator)
  const den = toDecimal(denominator)

  if (den.units === ZERO) {
    throw new RangeError('mulDivMoney: the denominator must not be zero')
  }

  // value × num / den = (value.units × num.units × 10^den.scale) / (den.units × 10^(value.scale + num.scale))
  const numeratorUnits = value.units * num.units * pow10(den.scale)
  const denominatorUnits = den.units * pow10(value.scale + num.scale)

  return formatDecimal(roundRationalHalfUp(numeratorUnits, denominatorUnits, decimals), decimals)
}

/**
 * The money value as a fixed-scale string for a numeric money column.
 *
 * The value is rounded to the currency's decimals first, then checked against the
 * column: a whole part that does not fit raises `MoneyRangeError`, and a non-zero digit
 * beyond `MONEY_STORAGE_SCALE` raises `MoneyScaleError`. The money columns hold three
 * decimals since the scale migration (PR 4), so a KWD amount keeps its third decimal;
 * the scale check only fires if a currency ever needs more decimals than the columns
 * hold, and it fires before any statement runs.
 *
 * `column` carries the whole-digit capacity of the column from the inventory
 * (`integerDigits`: 11 for `numeric(14,3)`, 13 for `numeric(16,3)`), so no width is
 * baked into the API.
 */
export function toDbAmount(
  value: MoneyInput,
  currency: string,
  column?: MoneyColumnCapacity | number,
): string {
  const decimals = currencyDecimals(currency)
  const rounded = rescaleHalfUp(toDecimal(value), decimals)

  const capacity = typeof column === 'number' ? { integerDigits: column } : column
  if (capacity) {
    const wholeDigits = countWholeDigits(rounded)
    if (wholeDigits > capacity.integerDigits) {
      throw new MoneyRangeError(
        `Money value ${formatDecimal(rounded, decimals)} does not fit a column with ${capacity.integerDigits} whole digits`,
      )
    }
  }

  const extraDigits =
    rounded.scale > MONEY_STORAGE_SCALE
      ? magnitudeOf(rounded.units) % pow10(rounded.scale - MONEY_STORAGE_SCALE)
      : ZERO
  if (extraDigits !== ZERO) {
    throw new MoneyScaleError(
      `Money value ${formatDecimal(rounded, decimals)} has more precision than the ${MONEY_STORAGE_SCALE}-decimal money columns can hold`,
    )
  }

  return formatDecimal(rounded, STORAGE_DECIMALS)
}

/** Split an accepted discount in stable caller order, without allocating to zero lines. */
export function allocateDiscount(
  lineTotals: readonly MoneyInput[],
  discount: MoneyInput,
  currency: string,
): string[] {
  const units = lineTotals.map(line => toMinor(line, currency))
  const amount = toMinor(discount, currency)
  const sum = units.reduce((total, line) => total + line, BigInt(0))
  if (units.some(line => line < BigInt(0)) || amount < BigInt(0) || amount > sum) {
    throw new RangeError('Discount outside bill bounds')
  }
  if (amount === BigInt(0)) return units.map(() => fromMinor(BigInt(0), currency))
  if (amount === sum) return units.map(line => fromMinor(line, currency))
  return allocate(fromMinor(amount, currency), units.map(line => fromMinor(line, currency)), currency)
}
