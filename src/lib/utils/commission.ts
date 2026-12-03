/**
 * The commission of an amount.
 *
 * A percentage is a share of the amount, rounded once at the currency's decimals. A
 * fixed rate is an amount of its own and is kept as it is (owner decision 3).
 */

import { percentOf, roundMoney } from '@/lib/money'
import { toAmountText } from './money-values'

/**
 * The commission of an amount.
 *
 * @param amount - The amount the commission is calculated on
 * @param rate - The rate: a percentage, or the amount of a fixed commission
 * @param rateType - 'percentage' or 'fixed'
 * @param currency - The currency of the commission
 */
export function calculateCommissionAmount(
  amount: number,
  rate: number,
  rateType: string,
  currency: string,
): number {
  if (rateType === 'percentage') {
    return Number(percentOf(toAmountText(amount), rate, currency))
  }

  // A fixed commission is the rate itself, rounded to the currency's decimals.
  return Number(roundMoney(toAmountText(rate), currency))
}
