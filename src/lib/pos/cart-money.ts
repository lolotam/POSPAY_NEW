/**
 * Exact cart money helpers for POS client calculations.
 *
 * Keeps weighted-item pricing, exclusive-tax total accumulation, and held-sale price
 * normalization on the shared money module so display, cart merging, and checkout
 * payloads all agree on the exact rounded decimal value.
 */

import { addMoney, compareMoney, fromMinor, mulMoney, sumMoney, toMinor, type MoneyInput } from '@/lib/money'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'
import { parseConversionFactor } from '@/lib/uom/decimal'
import { lineTotalFromRate, resolveUnitPrice } from '@/lib/uom/money'
import { parseQuantity } from '@/lib/uom/quantity'
import type { ExactRatio } from '@/lib/uom/types'

/**
 * Computes the rounded line price for a weighted item (`sellingPrice * weight`) at the
 * tenant currency's decimals.
 */
export function computeWeightedLinePrice(
  sellingPrice: MoneyInput,
  weight: number,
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
