/**
 * The balance of a set of double-entry lines and the amount a payment leaves.
 *
 * The amounts of a line are decimal text, and the sums are exact: every
 * amount is read at the decimals of the currency and the sums are taken there
 * too, so a thousandth of a dinar is a difference in Kuwait and no
 * difference in Riyal.
 *
 * The screens and the routes that post these lines read the same rule from
 * here, so the screen never lets through a line that the route refuses, and
 * never refuses a line that the route posts.
 */

import { addMoney, isZeroMoney, roundMoney, subMoney, sumMoney, type MoneyInput } from './money'

/** The text of a decimal amount. */
const DECIMAL_TEXT = /^[+-]?\d+(?:\.\d+)?$/

/**
 * The amount of a line as the text the money module reads, at the decimals of
 * the currency.
 *
 * An amount that is not a decimal is no amount: it reads as zero, the way
 * the screens read an empty field.
 */
function amountText(value: MoneyInput | null | undefined, currency: string): string {
  if (value === null || value === undefined || value === '') return roundMoney('0', currency)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return roundMoney('0', currency)
    return roundMoney(value, currency)
  }

  const trimmed = value.trim()
  if (!DECIMAL_TEXT.test(trimmed)) return roundMoney('0', currency)

  return roundMoney(trimmed, currency)
}

/**
 * The sum of a list of amounts, at the decimals of the currency.
 *
 * An amount that is not a decimal is no amount: it reads as zero, the way
 * the screens read an empty field.
 */
export function sumAmounts(values: readonly MoneyInput[], currency: string): string {
  return sumMoney(values.map((value) => amountText(value, currency)), currency)
}

/**
 * The difference between the debits and the credits of a set of lines, at the
 * decimals of the currency.
 */
export function balanceDifference(
  debits: readonly MoneyInput[],
  credits: readonly MoneyInput[],
  currency: string,
): string {
  const totalDebit = sumAmounts(debits, currency)
  const totalCredit = sumAmounts(credits, currency)
  return subMoney(totalDebit, totalCredit, currency)
}

/**
 * Whether the debits and the credits of a set of lines are equal, at the
 * decimals of the currency.
 *
 * A difference that the currency cannot hold is not a difference: the sums
 * are taken at the decimals of the currency, so a thousandth of a dinar is a
 * difference in Kuwait and no difference in Riyal.
 */
export function isBalancedAmounts(
  debits: readonly MoneyInput[],
  credits: readonly MoneyInput[],
  currency: string,
): boolean {
  return isZeroMoney(balanceDifference(debits, credits, currency), currency)
}

/**
 * The amount of a payment that no invoice and no deduction took.
 *
 * The paid amount, the allocations and the deductions are read at the
 * decimals of the currency, and the difference is taken once, the way the
 * route that posts the entry takes it.
 */
export function unallocatedPaymentAmount(
  paidAmount: MoneyInput | null | undefined,
  allocatedAmounts: readonly MoneyInput[],
  deductionAmounts: readonly MoneyInput[],
  currency: string,
): string {
  const totalAllocated = sumAmounts(allocatedAmounts, currency)
  const totalDeductions = sumAmounts(deductionAmounts, currency)

  return subMoney(
    amountText(paidAmount, currency),
    addMoney(totalAllocated, totalDeductions, currency),
    currency,
  )
}
