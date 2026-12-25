/**
 * Exact cart money helpers for POS client calculations.
 *
 * Keeps weighted-item pricing, exclusive-tax total accumulation, and held-sale price
 * normalization on the shared money module so display, cart merging, and checkout
 * payloads all agree on the exact rounded decimal value.
 */

import {
  addMoney,
  compareMoney,
  fromMinor,
  mulMoney,
  percentOf,
  roundMoney,
  sumMoney,
  toMinor,
  type MoneyInput,
} from '@/lib/money'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'
import { parseConversionFactor, parseExactDecimal, pow10 } from '@/lib/uom/decimal'
import { uomError } from '@/lib/uom/errors'
import { lineTotalFromRate, minorFromAmount, resolveUnitPrice, roundHalfUpRatio } from '@/lib/uom/money'
import { parseQuantity } from '@/lib/uom/quantity'
import type { ExactDecimal, ExactRatio } from '@/lib/uom/types'

/**
 * Computes the rounded line price for a weighted item (`sellingPrice * weight`) at the
 * tenant currency's decimals.
 *
 * The weight is a number or exact decimal text: a scale reading that arrives as
 * text keeps every digit, and no float stands between the scale and the price.
 */
export function computeWeightedLinePrice(
  sellingPrice: MoneyInput,
  weight: MoneyInput,
  currency: string,
): string {
  return mulMoney(toAmountText(sellingPrice), toAmountText(weight), currency)
}

/**
 * Sums only exclusive tax components from a breakdown, ignoring inclusive components
 * that are already inside the line gross.
 */
export function computePosExclusiveTax(
  breakdown: ReadonlyArray<{ amount: MoneyInput; includedInPrice: boolean }>,
  currency: string,
): string {
  const exclusiveAmounts = breakdown
    .filter((item) => !item.includedInPrice)
    .map((item) => toAmountText(item.amount))
  return sumMoney(exclusiveAmounts, currency)
}

/**
 * Computes the payable POS total as `afterDiscount + exclusiveTax`, so mixed carts
 * with both inclusive and exclusive tax items never drop the exclusive tax.
 */
export function computePosTotal(
  afterDiscount: MoneyInput,
  breakdown: ReadonlyArray<{ amount: MoneyInput; includedInPrice: boolean }>,
  currency: string,
  service: MoneyInput = '0',
): string {
  return addMoney(addMoney(toAmountText(afterDiscount), computePosExclusiveTax(breakdown, currency), currency), toAmountText(service), currency)
}

/**
 * Normalizes a legacy numeric or canonical string price into a currency-rounded number.
 */
export function normalizeCartPrice(price: MoneyInput, currency: string): number {
  return moneyNumber(toAmountText(price), currency)
}

/**
 * Compares two cart prices canonically at the tenant currency's decimals.
 */
export function cartPricesEqual(a: MoneyInput, b: MoneyInput, currency: string): boolean {
  return compareMoney(toAmountText(a), toAmountText(b), currency) === 0
}

// ==================== Exact unit-line money (station 6.1, T116) ====================

export interface UnitLineTotalInput {
  /** The explicit unit price of the selected mapping (the lookup `resolvedPrice`); wins over the base price. */
  unitPrice?: MoneyInput | null
  /** The base-unit price used when the line has no explicit unit price (the item selling or cost price). */
  baseUnitPrice?: MoneyInput | null
  /** The conversion factor of the selected mapping ('24' = 24 base units per unit); absent or blank means 1. */
  conversionFactor?: string | null
  /** The entered line quantity, in the selected unit; a negative quantity is a return line. */
  quantity: MoneyInput
  currency: string
}

export interface UnitLineTotal {
  /** The line total as currency-rounded decimal text. */
  total: string
  /** The exact line total in integer minor units. */
  totalMinor: bigint
  /** The exact minor-unit rate per selected unit the total was rounded from. */
  rate: ExactRatio
}

/**
 * The charge of one scanned unit line: the exact minor-unit rate per selected
 * unit (explicit mapping price, or base price × conversion factor) times the
 * entered quantity, rounded half-up ONCE to the currency's minor unit. No
 * float ever decides a total.
 */
export function computeUnitLineTotal(input: UnitLineTotalInput): UnitLineTotal {
  const factorText = typeof input.conversionFactor === 'string' && input.conversionFactor.trim() !== ''
    ? input.conversionFactor
    : '1'
  const resolved = resolveUnitPrice({
    baseUnitPrice: input.baseUnitPrice ?? 0,
    explicitUnitPrice: input.unitPrice ?? undefined,
    currency: input.currency,
    factor: parseConversionFactor(factorText),
  })
  const quantity = parseQuantity(input.quantity, { allowNegative: true, allowZero: true })
  const { minor, amount } = lineTotalFromRate(resolved.rate, quantity, input.currency)
  return { total: amount, totalMinor: minor, rate: resolved.rate }
}

/** One line amount of a cart total: raw money text/number, or a computed unit line. */
export type UnitCartLineAmount = MoneyInput | Pick<UnitLineTotal, 'total'> | Pick<UnitLineTotal, 'totalMinor'>

/**
 * The payable sum of the unit lines of a cart: every line is read as integer
 * minor units and the summation itself is exact bigint, so the cart total is
 * the sum of the line charges with no intermediate rounding.
 */
export function sumUnitCartTotals(
  lines: ReadonlyArray<UnitCartLineAmount>,
  currency: string,
): { total: string; totalMinor: bigint } {
  let totalMinor = BigInt(0)
  for (const line of lines) {
    if (typeof line === 'object' && line !== null && 'totalMinor' in line) {
      totalMinor += line.totalMinor
    } else if (typeof line === 'object' && line !== null && 'total' in line) {
      totalMinor += toMinor(line.total, currency)
    } else {
      totalMinor += toMinor(line, currency)
    }
  }
  return { total: fromMinor(totalMinor, currency), totalMinor }
}

// ==================== Measured and selected-unit line pricing (station 6.1, 018 T087) ====================

const ZERO = BigInt(0)
const ONE = BigInt(1)
const HUNDRED = BigInt(100)

/** The conversion factor of a line: the text the caller sent, or 1 when it is absent or blank. */
function lineFactorText(conversionFactor: string | null | undefined): string {
  return typeof conversionFactor === 'string' && conversionFactor.trim() !== ''
    ? conversionFactor
    : '1'
}

/** The trimmed decimal text of an optional amount: '' when it is absent or blank. */
function optionalAmountText(value: MoneyInput | null | undefined): string {
  if (value === null || value === undefined) return ''
  return toAmountText(value).trim()
}

/** The refusal of a measured line whose commercial quantity is not one unit. */
const MEASURED_UNIT_MESSAGE = 'Measured lines must use a commercial quantity of 1'

/**
 * True when the magnitude of a quantity is exactly 1: the one commercial unit
 * of a measured line.
 */
function isOneCommercialUnit(quantity: ExactDecimal): boolean {
  const magnitude = quantity.coefficient < ZERO ? -quantity.coefficient : quantity.coefficient
  return magnitude === pow10(quantity.scale)
}

interface ResolvedLineRate {
  priceSource: 'proportional' | 'explicit'
  /** The exact rate, in currency minor units per selected or measured unit. */
  rate: ExactRatio
  /**
   * The base unit price at the decimals of the currency when the rate is the base
   * price times the conversion factor; null for an explicit price, an explicit
   * zero included.
   */
  pricingBaseAmount: string | null
}

/** Resolves the rate of one unit: the explicit price of the unit, or the base price times the factor. */
function resolveLineRate(input: {
  baseUnitPrice: MoneyInput
  explicitUnitPrice?: MoneyInput | null
  conversionFactor?: string | null
  currency: string
}): ResolvedLineRate {
  const resolved = resolveUnitPrice({
    baseUnitPrice: input.baseUnitPrice,
    explicitUnitPrice: input.explicitUnitPrice ?? undefined,
    currency: input.currency,
    factor: parseConversionFactor(lineFactorText(input.conversionFactor)),
  })
  return {
    priceSource: resolved.source,
    rate: resolved.rate,
    pricingBaseAmount: resolved.source === 'proportional'
      ? roundMoney(toAmountText(input.baseUnitPrice), input.currency)
      : null,
  }
}

export interface MeasuredLineChargeInput {
  /** The price of one base unit of the item (the item price per kilogram). */
  baseUnitPrice: MoneyInput
  /** The price of one measurement unit, when the unit has one; it wins over the base price. */
  explicitUnitPrice?: MoneyInput | null
  /** Base units per measurement unit ('0.001' = a gram of a kilogram); absent or blank means 1. */
  conversionFactor?: string | null
  /** The reading of the scale, in the measurement unit. */
  measuredQuantity: MoneyInput
  currency: string
  /** True for a return line: the charge is negative. */
  isReturn?: boolean
}

export interface MeasuredLineCharge {
  priceSource: 'proportional' | 'explicit'
  pricingBaseAmount: string | null
  /** The exact rate, in currency minor units per measurement unit. */
  rate: ExactRatio
  /** The charge of the measured line, at the decimals of the currency. */
  charge: string
  /** The charge in integer minor units; negative for a return line. */
  chargeMinor: bigint
  /**
   * The unit price of the line. A measured line is one commercial unit (station
   * 6.1, section 3.9), so its unit price is its charge.
   */
  unitPrice: string
}

/**
 * The charge of a measured (weighed) line: the exact rate per measurement unit
 * (an explicit price, or the base price times the conversion factor) times the
 * reading of the scale, rounded half-up ONCE to the currency's minor unit.
 *
 * The rate is never rounded before it meets the measurement: 350 g at 2.400 KWD/kg
 * with a factor of '0.001' is 2.4 fils a gram, and 350 g are 0.840 KWD. Rounding
 * the rate to 2 fils first would sell the same 350 g for 0.700 KWD.
 *
 * Refusals: `UOM_MEASUREMENT_INVALID` for a missing, non-positive or unreadable
 * measurement, `UOM_PRICE_INVALID` for a price the currency cannot hold and
 * `UOM_FACTOR_INVALID` for a factor that is not a positive exact decimal.
 */
export function computeMeasuredLineCharge(input: MeasuredLineChargeInput): MeasuredLineCharge {
  let measured: ExactDecimal
  try {
    measured = parseQuantity(input.measuredQuantity, { allowNegative: false, allowZero: false })
  } catch {
    throw uomError('UOM_MEASUREMENT_INVALID', 'The scale measurement is missing or invalid')
  }
  const resolved = resolveLineRate({
    baseUnitPrice: input.baseUnitPrice,
    explicitUnitPrice: input.explicitUnitPrice,
    conversionFactor: input.conversionFactor,
    currency: input.currency,
  })
  const { minor, amount } = lineTotalFromRate(resolved.rate, measured, input.currency)
  if (input.isReturn !== true) {
    return {
      priceSource: resolved.priceSource,
      pricingBaseAmount: resolved.pricingBaseAmount,
      rate: resolved.rate,
      charge: amount,
      chargeMinor: minor,
      unitPrice: amount,
    }
  }
  // A return takes the charge back. The amounts are written from the signed minor
  // units, so a free line is '0.000' and never '-0.000'.
  const chargeMinor = minor === ZERO ? ZERO : -minor
  const charge = fromMinor(chargeMinor, input.currency)
  return {
    priceSource: resolved.priceSource,
    pricingBaseAmount: resolved.pricingBaseAmount,
    rate: resolved.rate,
    charge,
    chargeMinor,
    unitPrice: charge,
  }
}

export interface SelectedUnitPriceInput {
  baseUnitPrice: MoneyInput
  explicitUnitPrice?: MoneyInput | null
  conversionFactor?: string | null
  /** The commercial quantity, in the selected unit; a negative quantity is a return line. */
  quantity: MoneyInput
  /**
   * The reading of the scale for a measured (weighed) line. A line that carries
   * one is charged by its measurement and is one commercial unit.
   */
  measuredQuantity?: MoneyInput | null
  currency: string
  /**
   * The price of the modifiers of ONE commercial unit: money at the decimals
   * of the currency, as exact decimal text. A price that is negative, that
   * carries more decimals than the currency or that is not a decimal is
   * refused, never rounded.
   */
  modifiersTotal?: MoneyInput | null
  /**
   * The discount of the line: a non-negative amount at the decimals of the
   * currency (a fixed discount; one that carries more decimals is refused,
   * never rounded), or a percentage of the line.
   */
  discount?: MoneyInput | null
  discountType?: 'fixed' | 'percentage' | null
  /** The tax rate of the line, in percent. */
  taxRate?: MoneyInput | null
  /** True when the tax is inside the price of the line. */
  taxInclusive?: boolean
}

export interface SelectedUnitPriceResult {
  priceSource: 'proportional' | 'explicit'
  pricingBaseAmount: string | null
  /** The exact rate, in currency minor units per selected or measured unit. */
  exactRate: ExactRatio
  /** The price of one unit: the rounded rate, or the charge of a measured line. */
  displayUnitPrice: string
  /** The charge of the quantity, rounded once from the exact rate. */
  lineSubtotal: string
  lineSubtotalMinor: bigint
  /** The modifiers of the whole line (the price of one unit times the quantity). */
  modifiersAmount: string
  modifiersMinor: bigint
  discountAmount: string
  discountMinor: bigint
  taxableAmount: string
  taxableMinor: bigint
  taxAmount: string
  taxMinor: bigint
  total: string
  totalMinor: bigint
}

/**
 * The whole money of one cart line sold in a selected unit or by the scale: the
 * charge of the quantity, the modifiers, the discount and the tax, every amount
 * an exact decimal at the decimals of the currency.
 *
 * - An ordinary line is charged `exact rate × quantity`, rounded once. The unit
 *   price it shows is the exact rate rounded once, and is never what the line is
 *   computed from.
 * - A measured line (`measuredQuantity`) is charged by `computeMeasuredLineCharge`
 *   and is one commercial unit: its quantity is 1, or -1 for a return line, and
 *   any other quantity is refused.
 * - A negative quantity is a return line: every amount of the line is negative.
 * - The modifiers are the price of one unit times the quantity (once for a
 *   measured line). The discount is an amount or a percentage of the line with
 *   its modifiers. An exclusive tax is added on top of what is left; an
 *   inclusive tax is extracted from it, so `taxable + tax` is exactly that money.
 *
 * Refusals: `UOM_QTY_INVALID` for an unreadable quantity of an ordinary line,
 * `UOM_MEASUREMENT_INVALID` for an unreadable measurement or for a measured
 * line whose quantity is not one unit, and `UOM_PRICE_INVALID` for a modifiers
 * total or a fixed discount that is negative, malformed or carries more
 * decimals than the currency, for a negative or malformed percentage or tax
 * rate, for a percentage over 100, or for a discount that is over the money of
 * the line.
 */
export function resolveSelectedUnitLinePricing(input: SelectedUnitPriceInput): SelectedUnitPriceResult {
  const { currency } = input
  const measured = input.measuredQuantity != null
  let quantity: ExactDecimal
  try {
    quantity = parseQuantity(input.quantity, { allowNegative: true, allowZero: true })
  } catch (error) {
    // A measured line is ONE commercial unit: a quantity that cannot be read
    // is not one.
    if (measured) throw uomError('UOM_MEASUREMENT_INVALID', MEASURED_UNIT_MESSAGE)
    throw error
  }
  if (measured && !isOneCommercialUnit(quantity)) {
    throw uomError('UOM_MEASUREMENT_INVALID', MEASURED_UNIT_MESSAGE)
  }
  const isReturn = quantity.coefficient < ZERO
  /** The quantity without the sign of the line: what the price of one unit of modifiers is multiplied by. */
  const quantityMagnitude: ExactDecimal = {
    coefficient: isReturn ? -quantity.coefficient : quantity.coefficient,
    scale: quantity.scale,
  }

  let priceSource: 'proportional' | 'explicit'
  let pricingBaseAmount: string | null
  let exactRate: ExactRatio
  let displayUnitPrice: string
  let lineSubtotal: string
  let lineSubtotalMinor: bigint

  if (input.measuredQuantity != null) {
    const charge = computeMeasuredLineCharge({
      baseUnitPrice: input.baseUnitPrice,
      explicitUnitPrice: input.explicitUnitPrice,
      conversionFactor: input.conversionFactor,
      measuredQuantity: input.measuredQuantity,
      currency,
      isReturn,
    })
    priceSource = charge.priceSource
    pricingBaseAmount = charge.pricingBaseAmount
    exactRate = charge.rate
    displayUnitPrice = charge.charge
    lineSubtotal = charge.charge
    lineSubtotalMinor = charge.chargeMinor
  } else {
    const rate = resolveLineRate(input)
    priceSource = rate.priceSource
    pricingBaseAmount = rate.pricingBaseAmount
    exactRate = rate.rate
    displayUnitPrice = fromMinor(roundHalfUpRatio(rate.rate.numerator, rate.rate.denominator), currency)
    const line = lineTotalFromRate(rate.rate, quantity, currency)
    lineSubtotal = line.amount
    lineSubtotalMinor = line.minor
  }

  // The modifiers are the price of ONE commercial unit, and it is money at the
  // decimals of the currency: a price that is negative, that carries more
  // decimals than the currency or that is not a decimal is refused, never
  // rounded. The line carries it once (a measured line) or once per unit of
  // its quantity (that product is rounded once), and the sign of the line is
  // put on it once.
  let modifiersMinor = ZERO
  if (input.modifiersTotal != null) {
    let unitMinor: bigint
    try {
      unitMinor = minorFromAmount(input.modifiersTotal, currency)
    } catch {
      throw uomError('UOM_PRICE_INVALID', 'Modifiers total is invalid')
    }
    modifiersMinor = measured
      ? unitMinor
      : lineTotalFromRate({ numerator: unitMinor, denominator: ONE }, quantityMagnitude, currency).minor
    if (isReturn) modifiersMinor = -modifiersMinor
  }

  // The discount is a share of the line with its modifiers, and it may not be
  // over that money. It is measured as a magnitude and signed with the line.
  const grossMinor = lineSubtotalMinor + modifiersMinor
  const grossMagnitude = grossMinor < ZERO ? -grossMinor : grossMinor
  let discountMagnitude = ZERO
  const discountText = optionalAmountText(input.discount)
  if (discountText !== '') {
    if (input.discountType === 'percentage') {
      let discount: ExactDecimal
      try {
        discount = parseExactDecimal(discountText, {
          allowNegative: false,
          allowZero: true,
          maxIntegerDigits: 11,
          maxScale: 4,
        })
      } catch {
        throw uomError('UOM_PRICE_INVALID', 'The discount of the line is negative or invalid')
      }
      const hundred = HUNDRED * pow10(discount.scale)
      if (discount.coefficient > hundred) {
        throw uomError('UOM_PRICE_INVALID', 'A percentage discount may not be over 100')
      }
      discountMagnitude = roundHalfUpRatio(grossMagnitude * discount.coefficient, hundred)
    } else {
      // A fixed discount is money at the decimals of the currency: an amount
      // with more decimals, a negative one or a malformed one is refused, and
      // is never rounded into a discount.
      try {
        discountMagnitude = minorFromAmount(input.discount, currency)
      } catch {
        throw uomError('UOM_PRICE_INVALID', 'Line discount is invalid')
      }
    }
  }
  if (discountMagnitude > grossMagnitude) {
    throw uomError('UOM_PRICE_INVALID', 'The discount of the line is over the money of the line')
  }
  const discountMinor = isReturn ? -discountMagnitude : discountMagnitude

  const afterDiscountMinor = grossMinor - discountMinor
  let taxableMinor = afterDiscountMinor
  let taxMinor = ZERO
  let totalMinor = afterDiscountMinor

  const taxRateText = optionalAmountText(input.taxRate)
  if (taxRateText !== '') {
    let taxRate: ExactDecimal
    try {
      taxRate = parseExactDecimal(taxRateText, {
        allowNegative: false,
        allowZero: true,
        maxIntegerDigits: 3,
        maxScale: 4,
      })
    } catch {
      throw uomError('UOM_PRICE_INVALID', 'The tax rate of the line is invalid')
    }
    if (taxRate.coefficient > ZERO) {
      const hundred = HUNDRED * pow10(taxRate.scale)
      if (taxRate.coefficient > hundred) {
        throw uomError('UOM_PRICE_INVALID', 'A tax rate may not be over 100')
      }
      if (input.taxInclusive === true) {
        // The tax is inside the money of the line: tax = money × rate / (100 + rate),
        // an exact ratio rounded once, so taxable + tax is exactly that money.
        const afterMagnitude = afterDiscountMinor < ZERO ? -afterDiscountMinor : afterDiscountMinor
        const taxMagnitude = roundHalfUpRatio(
          afterMagnitude * taxRate.coefficient,
          hundred + taxRate.coefficient,
        )
        taxMinor = isReturn ? -taxMagnitude : taxMagnitude
        taxableMinor = afterDiscountMinor - taxMinor
      } else {
        taxMinor = toMinor(percentOf(fromMinor(afterDiscountMinor, currency), taxRateText, currency), currency)
        totalMinor = afterDiscountMinor + taxMinor
      }
    }
  }

  return {
    priceSource,
    pricingBaseAmount,
    exactRate,
    displayUnitPrice,
    lineSubtotal,
    lineSubtotalMinor,
    modifiersAmount: fromMinor(modifiersMinor, currency),
    modifiersMinor,
    discountAmount: fromMinor(discountMinor, currency),
    discountMinor,
    taxableAmount: fromMinor(taxableMinor, currency),
    taxableMinor,
    taxAmount: fromMinor(taxMinor, currency),
    taxMinor,
    total: fromMinor(totalMinor, currency),
    totalMinor,
  }
}
