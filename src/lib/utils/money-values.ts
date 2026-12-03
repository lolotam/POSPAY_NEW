/**
 * The money values the server code passes around.
 *
 * A money amount is decimal text at the currency's decimals. The helpers here take
 * the legacy float shapes that still travel through the request and the rows, drop
 * their representation noise and hand the amount to the money module, so every
 * rounding happens in one place at the currency's decimals.
 */

import { mulDivMoney, roundMoney, subMoney, type MoneyInput } from '@/lib/money'

/**
 * The decimal text of a legacy float amount.
 *
 * A number that was computed with floats carries representation noise below the sixth
 * decimal; it is dropped here so the money module can read the amount exactly. An
 * amount that is already text is kept as it is.
 */
export function toAmountText(value: number | string): string {
  if (typeof value === 'string') return value
  return String(Number(value.toFixed(6)))
}

/**
 * The money value as decimal text at the currency's decimals.
 */
export function moneyText(value: MoneyInput, currency: string): string {
  return roundMoney(toAmountText(value), currency)
}

/**
 * The money value as a number at the currency's decimals.
 *
 * A number is exact up to `Number.MAX_SAFE_INTEGER` minor units; the money itself
 * stays text (the module's string API) wherever it is stored.
 */
export function moneyNumber(value: MoneyInput, currency: string): number {
  return Number(moneyText(value, currency))
}

/**
 * The refund of a stored money line for a partial quantity.
 *
 * A partial refund is the stored line prorated by the returned quantity, rounded once.
 * The return that brings the returned quantity to the sold quantity takes what is left
 * of the stored line, so repeated partial returns sum exactly to the stored line and
 * never exceed it (owner decision 3).
 *
 * @param stored - The stored line amount
 * @param soldQuantity - The quantity that was sold
 * @param returnedQuantity - The quantity returned by this return
 * @param alreadyRefunded - The part of the stored line that earlier returns took
 * @param alreadyReturnedQuantity - The quantity earlier returns took
 */
export function proratedRefund(
  stored: MoneyInput,
  soldQuantity: number,
  returnedQuantity: number,
  alreadyRefunded: MoneyInput,
  alreadyReturnedQuantity: number,
  currency: string,
): string {
  if (alreadyReturnedQuantity + returnedQuantity >= soldQuantity) {
    // The last return takes the remainder of the stored line.
    return subMoney(stored, alreadyRefunded, currency)
  }

  return mulDivMoney(stored, String(returnedQuantity), String(soldQuantity), currency)
}
