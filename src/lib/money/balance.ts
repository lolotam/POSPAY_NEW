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

import { currencyDecimals } from './currencies'
import { addMoney, compareMoney, isZeroMoney, roundMoney, subMoney, sumMoney, type MoneyInput } from './money'

/** The text of a decimal amount. */
const DECIMAL_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/

/**
 * The amount of a line as the text the money module reads, at the decimals of
 * the currency.
 *
 * An amount that is not a decimal is no amount: it reads as zero, the way
 * the screens read an empty field.
 */
function amountText(value: MoneyInput | null | undefined, currency: string): string {
  const text = decimalText(value)
  if (text === null) return roundMoney('0', currency)
  try {
    return roundMoney(text, currency)
  } catch {
    // An amount with more digits than the money module reads is no amount.
    return roundMoney('0', currency)
  }
}

/** The text of an amount that is a decimal, or null when it is not one. */
function decimalText(value: MoneyInput | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null
  const trimmed = value.trim()
  return DECIMAL_TEXT.test(trimmed) ? trimmed : null
}

/**
 * Whether an amount carries a digit beyond the decimals of the currency, or
 * more digits than the money module reads.
 *
 * The routes refuse such an amount, so a screen that rounds it to the currency
 * must not tell the person that the lines balance: nine point nine nine five
 * is no amount in Riyal.
 */
function hasExcessDigits(value: MoneyInput | null | undefined, currency: string): boolean {
  const text = decimalText(value)
  if (text === null) return typeof value === 'number' && Number.isFinite(value)
  const fraction = text.split('.')[1] ?? ''
  if (/[^0]/.test(fraction.slice(currencyDecimals(currency)))) return true
  try {
    roundMoney(text, currency)
    return false
  } catch {
    return true
  }
}

/**
 * Whether an amount is more than zero at the decimals of the currency.
 *
 * The screens that pick the lines they post read this one rule for the lines
 * they total, so the lines that are totalled are the lines that are posted.
 */
export function isPositiveAmount(value: MoneyInput | null | undefined, currency: string): boolean {
  const text = decimalText(value)
  if (text === null || text.startsWith('-')) return false
  // An amount with a digit the currency cannot hold is still a line: it is the
  // line the route refuses, and dropping it would post the entry without it.
  return hasExcessDigits(value, currency) || compareMoney(amountText(value, currency), '0', currency) > 0
}

/** Whether any of the amounts carries more precision than the currency holds. */
export function hasExcessPrecision(
  values: readonly (MoneyInput | null | undefined)[],
  currency: string,
): boolean {
  return values.some((value) => hasExcessDigits(value, currency))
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
  if (hasExcessPrecision(debits, currency) || hasExcessPrecision(credits, currency)) return false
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
