/**
 * Exact cart money helpers for POS client calculations.
 *
 * Keeps weighted-item pricing, exclusive-tax total accumulation, and held-sale price
 * normalization on the shared money module so display, cart merging, and checkout
 * payloads all agree on the exact rounded decimal value.
 */

import { addMoney, compareMoney, mulMoney, sumMoney, type MoneyInput } from '@/lib/money'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'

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
