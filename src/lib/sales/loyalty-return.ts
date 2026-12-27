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
 * of the sale and of the returns, the tax that is not in the price included,
 * AND the delivery fee the sale charged. A delivery fee is a service charge
 * and not goods: it comes back only with the return that takes the last line,
 * the way the ordinary return gives it back, so it is part of the base of the
 * proportion and it is part of what comes back on the very same terms. The tip
 * is never part of it: a return of goods never gives a tip back.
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
 * with the same cumulative amounts). Where a historical physical fraction is
 * available, it can replace the line-value ratio for both money and points.
 *
 * Monetary amounts use exact decimal text or integer minor units, never JS floats.
 */

import { absMoney, addMoney, compareMoney, mulDivMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { amountFromMinor, minorFromAmount, roundHalfUpRatio } from '@/lib/uom/money'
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
  /**
   * Station 5.2: the accepted service of the invoice or of the return. It is
   * part of the total of the lines and is read on both sides of the
   * proportion of the points; a row without it carries no service.
   */
  serviceAmount?: string | number | null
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
  const goods = addMoney(
    subMoney(
      absMoney(moneyText(row.subtotal ?? '0', currency), currency),
      absMoney(moneyText(row.discountAmount ?? '0', currency), currency),
      currency,
    ),
    exclusiveTaxOf(row, currency),
    currency,
  )
  const service = absMoney(moneyText(row.serviceAmount ?? '0', currency), currency)
  return addMoney(goods, service, currency)
}

/**
 * The lines of THIS return, read in the space both sides of the proportion
 * are read in: the lines of the return without the discount of the invoice,
 * the tax that is not in the price included.
 *
 * The server of the return and the screen of the return run this one function
 * over the amount the return computed (computeReturnAmount), so the two never
 * read the lines of a return differently.
 */
export function returnedLineTotalOf(input: {
  /** The subtotal of the return: its lines without the discount and the tax. */
  subtotal: string | null | undefined
  /** The discount of the invoice the return takes off. */
  discount: string | null | undefined
  /** The tax of every line of the return that is not in the price. */
  exclusiveLineTaxRefunds: readonly (string | null | undefined)[]
  currency: string
}): string {
  const { currency } = input
  return addMoney(
    subMoney(
      absMoney(moneyText(input.subtotal ?? '0', currency), currency),
      absMoney(moneyText(input.discount ?? '0', currency), currency),
      currency,
    ),
    sumMoney(
      input.exclusiveLineTaxRefunds.map((amount) => absMoney(moneyText(amount ?? '0', currency), currency)),
      currency,
    ),
    currency,
  )
}

/** What the proportion of a return of a sale that redeemed points runs on. */
export interface LoyaltyReturnBasis {
  /** Whether the sale redeemed points and the proportion of the lines applies. */
  applies: boolean
  /**
   * The base both sides of the proportion are read in: the total of the lines
   * of the original sale before the redemption, the tax that is not in the
   * price and the delivery fee the sale charged included.
   */
  originalLineTotal: string
  /**
   * What the customer paid for the sale: the total of the invoice after
   * the redemption, without the tip. It is the money that can come back.
   */
  paidForLines: string
  /**
   * The delivery fee the original sale charged, and only when it charged one.
   *
   * The fee is a service charge and not goods: it comes back only with the
   * return that takes the last line, the way the ordinary return gives it
   * back. The points the sale redeemed are therefore spent on the fee first,
   * and the money of a return that does not take the last line is what the
   * customer paid for the goods that come back.
   */
  deliveryFee?: string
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
  /**
   * The delivery fee the original sale charged (`sales.delivery_fee_charged`).
   * A sale that charged none, or whose fee was never recorded, has no fee in
   * its base: the answer carries no `deliveryFee` at all.
   */
  originalDeliveryFee?: string | null | undefined
  /**
   * Station 5.2: the accepted service of the original sale. Like the
   * delivery fee it is a charge and not goods, and it is read on both sides
   * of the proportion of the points.
   */
  originalService?: string | null | undefined
  currency: string
}): LoyaltyReturnBasis {
  const { currency } = input
  const zero = roundMoney('0', currency)

  const goodsLineTotal = lineTotalOf(
    {
      subtotal: input.originalSubtotal,
      discountAmount: input.originalDiscount,
      taxBreakdown: input.originalTaxBreakdown,
    },
    currency,
  )
  // The fee is read on both sides of the proportion: it is part of the base of
  // the sale, and it comes back with the return that takes the last line.
  const feeRaw = absMoney(moneyText(input.originalDeliveryFee ?? '0', currency), currency)
  const fee = compareMoney(feeRaw, zero, currency) > 0 ? feeRaw : zero
  const serviceRaw = absMoney(moneyText(input.originalService ?? '0', currency), currency)
  const service = compareMoney(serviceRaw, zero, currency) > 0 ? serviceRaw : zero
  const originalLineTotal = addMoney(addMoney(goodsLineTotal, fee, currency), service, currency)
  const total = absMoney(moneyText(input.originalTotal ?? '0', currency), currency)
  const tip = absMoney(moneyText(input.originalTip ?? '0', currency), currency)
  const paidRaw = subMoney(total, tip, currency)
  const paidForLines = compareMoney(paidRaw, zero, currency) > 0 ? paidRaw : zero

  return {
    applies: input.redeemedPoints > 0 && compareMoney(originalLineTotal, zero, currency) > 0,
    originalLineTotal,
    paidForLines,
    ...(compareMoney(fee, zero, currency) > 0 ? { deliveryFee: fee } : {}),
  }
}

/** The share of a return of a sale that was paid partly with points. */
export interface LoyaltyReturnShare {
  /** The lines that came back so far, this return included. */
  cumulativeLineTotal: string
  /** The money this return pays back. */
  money: string
}

function validateHistoricalFraction(cumulativeBaseMills: bigint, originalBaseMills: bigint): void {
  if (originalBaseMills <= BigInt(0) || cumulativeBaseMills < BigInt(0)) {
    throw new RangeError('Invalid historical return fraction')
  }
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
  /** The historical physical fraction, when available instead of the line-value ratio. */
  historicalFraction?: { readonly cumulativeBaseMills: bigint; readonly originalBaseMills: bigint }
  currency: string
}): LoyaltyReturnShare {
  const { currency, basis, historicalFraction } = input
  if (historicalFraction) {
    validateHistoricalFraction(historicalFraction.cumulativeBaseMills, historicalFraction.originalBaseMills)
  }
  const zero = roundMoney('0', currency)
  const smaller = (a: string, b: string) => (compareMoney(a, b, currency) <= 0 ? a : b)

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

  // The value the customer gave for the sale, in the space of the base: the
  // money he paid plus the points he redeemed that were spent on the delivery
  // fee. The fee is the part of the sale that never comes back while goods are
  // still out, so the points that paid for it are read against it first, and a
  // return that does not take the last line gives back what the customer paid
  // for the goods that come back.
  const redeemedValue = compareMoney(basis.originalLineTotal, basis.paidForLines, currency) > 0
    ? subMoney(basis.originalLineTotal, basis.paidForLines, currency)
    : zero
  const paidValue = basis.deliveryFee
    ? addMoney(basis.paidForLines, smaller(basis.deliveryFee, redeemedValue), currency)
    : basis.paidForLines

  // A return that takes the last of the lines settles the balance of the
  // money: the lines that came back are then the whole of the lines of the
  // sale, and the money is the whole of what the customer paid for them.
  //
  // A return that does not take the last line never pays more than the money
  // the customer really paid: the points he redeemed come back as points.
  let target = basis.paidForLines
  if (historicalFraction) {
    const { cumulativeBaseMills, originalBaseMills } = historicalFraction
    if (!input.allOriginalLinesReturned && cumulativeBaseMills < originalBaseMills) {
      const originalMinor = minorFromAmount(basis.originalLineTotal, currency)
      if (originalMinor > BigInt(0)) {
        const feeMinor = basis.deliveryFee ? minorFromAmount(basis.deliveryFee, currency) : BigInt(0)
        const nonFeeMinor = originalMinor > feeMinor ? originalMinor - feeMinor : BigInt(0)
        const targetMinor = roundHalfUpRatio(
          minorFromAmount(paidValue, currency) * nonFeeMinor * cumulativeBaseMills,
          originalMinor * originalBaseMills,
        )
        const paidMinor = minorFromAmount(basis.paidForLines, currency)
        const cappedMinor = targetMinor > paidMinor ? paidMinor : targetMinor
        target = amountFromMinor(cappedMinor < BigInt(0) ? BigInt(0) : cappedMinor, currency)
      }
    }
  } else if (!input.allOriginalLinesReturned && compareMoney(basis.originalLineTotal, zero, currency) > 0) {
    target = smaller(
      mulDivMoney(paidValue, cumulativeLineTotal, basis.originalLineTotal, currency),
      basis.paidForLines,
    )
  }

  const share = subMoney(target, alreadyPaid, currency)
  return {
    cumulativeLineTotal,
    money: compareMoney(share, zero, currency) > 0 ? share : zero,
  }
}

export function allocateLoyaltyPointsByFraction(input: {
  readonly originalPoints: number
  readonly cumulativeBaseMills: bigint
  readonly originalBaseMills: bigint
  readonly alreadyReversedPoints?: number
  readonly settleRemaining?: boolean
}): { readonly targetPoints: number; readonly deltaPoints: number } {
  const { originalPoints, cumulativeBaseMills, originalBaseMills } = input
  if (!Number.isInteger(originalPoints) || originalPoints < 0) {
    throw new RangeError('Original points must be a nonnegative integer')
  }
  validateHistoricalFraction(cumulativeBaseMills, originalBaseMills)

  const targetPoints = input.settleRemaining || cumulativeBaseMills >= originalBaseMills
    ? originalPoints
    : Math.max(0, Math.min(originalPoints, Number(roundHalfUpRatio(
        BigInt(originalPoints) * cumulativeBaseMills,
        originalBaseMills,
      ))))
  const already = input.alreadyReversedPoints ?? 0
  if (!Number.isInteger(already) || already < 0) {
    throw new RangeError('Already reversed points must be a nonnegative integer')
  }
  return { targetPoints, deltaPoints: Math.max(0, targetPoints - already) }
}
