/**
 * The proportion of a return of a sale that was paid partly with loyalty
 * points (station 3.4, loyalty returns).
 *
 * A sale that redeemed points is refunded in the proportion of the LINE TOTALS
 * that come back, and not in the proportion of the money that was left once
 * the points were redeemed. Without it a return of one item of three would
 * take the whole of the money that was left and restore every point the sale
 * redeemed, and no later return would be possible.
 *
 * The two sides of the proportion are read in the SAME space: the line totals
 * of the sale and of the returns, the tax that is not in the price included.
 * The tip is never part of it: a return of goods never gives a tip back.
 *
 * The money is what the customer really paid for those lines: the total of the
 * invoice after the redemption, without the tip. It is therefore the money
 * tenders AND the store credit the customer spent AND what was put on the
 * account of the customer: a sale that was paid with the store credit of the
 * customer gives that credit back, and a sale that was put on the account
 * reduces what the customer still owes. The plan of the return
 * (computeReturnRefundPlan) decides which of the three it is.
 *
 * The proportion is CUMULATIVE over the returns of a sale: every return pays
 * the rounded target of everything that came back SO FAR, minus what the
 * earlier returns already paid. The sum of the returns of a sale is therefore
 * exactly what the customer paid, and no rounding fil is ever created or lost.
 * The points follow the same rule (reversalTargetPoints, which the route reads
 * with the same cumulative amounts).
 *
 * Every amount is an exact decimal text at the decimals of the currency of
 * the company, and every operation is one of the operations of
 * `@/lib/money`. No amount is ever carried as a JS float.
 */

import { absMoney, addMoney, compareMoney, mulDivMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'

/** A row of a sale or of a return, as far as the total of its lines goes. */
export interface LineTotalRow {
  subtotal?: string | null
  discountAmount?: string | null
  /**
   * The tax of the row, split over the components of the template. Only the
   * components that are not in the price are read: the tax that is in the
   * price is already inside the subtotal.
   */
  taxBreakdown?: unknown
}

type StoredTaxComponent = { amount?: unknown; includedInPrice?: unknown }

/**
 * The tax of a sale or of a return that is NOT in the price.
 *
 * A row that carries no breakdown has no tax that can be told apart, so it
 * reads as none: the proportion then runs on the lines alone, the way it did
 * before the breakdown existed.
 */
export function exclusiveTaxOf(row: LineTotalRow, currency: string): string {
  const breakdown = Array.isArray(row.taxBreakdown) ? (row.taxBreakdown as StoredTaxComponent[]) : []
  const amounts = breakdown
    .filter((component) => component && typeof component === 'object' && component.includedInPrice !== true)
    .map((component) => {
      const amount = component.amount
      const text = typeof amount === 'string' || typeof amount === 'number' ? amount : '0'
      return absMoney(moneyText(text, currency), currency)
    })
  return amounts.length > 0 ? sumMoney(amounts, currency) : roundMoney('0', currency)
}

/**
 * The total of the lines of a sale or of a return: the lines without the
 * discount of the invoice, the tax that is not in the price included.
 *
 * This is the space both sides of the proportion are read in.
 */
export function lineTotalOf(row: LineTotalRow, currency: string): string {
  return addMoney(
    subMoney(
      absMoney(moneyText(row.subtotal ?? '0', currency), currency),
      absMoney(moneyText(row.discountAmount ?? '0', currency), currency),
      currency,
    ),
    exclusiveTaxOf(row, currency),
    currency,
  )
}

/** What the proportion of a return of a sale that redeemed points runs on. */
export interface LoyaltyReturnBasis {
  /** Whether the sale redeemed points and the proportion of the lines applies. */
  applies: boolean
  /** The total of the lines of the original sale, before the redemption. */
  originalLineTotal: string
  /**
   * What the customer paid for those lines: the total of the invoice after
   * the redemption, without the tip.
   */
  paidForLines: string
}

/**
 * Reads the basis of the proportion of a return of a sale that was paid
 * partly with points.
 *
 * A sale that redeemed no point keeps every rule its return had before, and
 * a sale whose lines are worth nothing has no proportion to run.
 */
export function loyaltyReturnBasis(input: {
  /** The points the original sale redeemed. */
  redeemedPoints: number
  /** The subtotal of the original sale. */
  originalSubtotal: string | null | undefined
  /** The discount of the invoice of the original sale. */
  originalDiscount: string | null | undefined
  /** The tax breakdown of the original sale. */
  originalTaxBreakdown?: unknown
  /** The total of the original sale: after the redemption, with the tip. */
  originalTotal: string | null | undefined
  /** The tip the original sale charged. */
  originalTip?: string | null | undefined
  currency: string
}): LoyaltyReturnBasis {
  const { currency } = input
  const zero = roundMoney('0', currency)

  const originalLineTotal = lineTotalOf(
    {
      subtotal: input.originalSubtotal,
      discountAmount: input.originalDiscount,
      taxBreakdown: input.originalTaxBreakdown,
    },
    currency,
  )
  const total = absMoney(moneyText(input.originalTotal ?? '0', currency), currency)
  const tip = absMoney(moneyText(input.originalTip ?? '0', currency), currency)
  const paidRaw = subMoney(total, tip, currency)
  const paidForLines = compareMoney(paidRaw, zero, currency) > 0 ? paidRaw : zero

  return {
    applies: input.redeemedPoints > 0 && compareMoney(originalLineTotal, zero, currency) > 0,
    originalLineTotal,
    paidForLines,
  }
}

/** The share of a return of a sale that was paid partly with points. */
export interface LoyaltyReturnShare {
  /** The lines that came back so far, this return included. */
  cumulativeLineTotal: string
  /** The money this return pays back. */
  money: string
}

/**
 * The money a return gives back, in the proportion of the lines that come
 * back.
 *
 * The target is the rounded value of the lines that came back SO FAR, and this
 * return only pays the part that the earlier returns did not pay: the sum of
 * the returns of a sale is therefore exactly what the customer paid for them,
 * and a rounding fil is never created and never lost. A return that takes the
 * last of the lines settles the whole of the money.
 */
export function loyaltyReturnMoney(input: {
  /** The basis of the proportion (loyaltyReturnBasis). */
  basis: LoyaltyReturnBasis
  /** The lines of the returns that were already posted against the sale. */
  priorReturnedLineTotals: readonly string[]
  /** The money the returns that were already posted paid back (their totals). */
  priorReturnedMoney: readonly string[]
  /** The lines of this return: the tax that is not in the price included. */
  returnedLineTotal: string
  /** Whether this return takes the last of the lines of the original sale. */
  allOriginalLinesReturned: boolean
  currency: string
}): LoyaltyReturnShare {
  const { currency, basis } = input
  const zero = roundMoney('0', currency)

  const cumulativeLineTotal = sumMoney(
    [
      ...input.priorReturnedLineTotals.map((total) => absMoney(moneyText(total, currency), currency)),
      absMoney(moneyText(input.returnedLineTotal, currency), currency),
    ],
    currency,
  )
  const alreadyPaid = sumMoney(
    input.priorReturnedMoney.map((money) => absMoney(moneyText(money, currency), currency)),
    currency,
  )

  // A return that takes the last of the lines settles the balance of the
  // money: the lines that came back are then the whole of the lines of the
  // sale, and the money is the whole of what the customer paid for them.
  const target = input.allOriginalLinesReturned || compareMoney(basis.originalLineTotal, zero, currency) <= 0
    ? basis.paidForLines
    : mulDivMoney(basis.paidForLines, cumulativeLineTotal, basis.originalLineTotal, currency)

  const share = subMoney(target, alreadyPaid, currency)
  return {
    cumulativeLineTotal,
    money: compareMoney(share, zero, currency) > 0 ? share : zero,
  }
}
