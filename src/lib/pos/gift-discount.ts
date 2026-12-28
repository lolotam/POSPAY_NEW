/**
 * Gift-card discount eligibility.
 *
 * A gift card is sold at its face value: its line never carries a line
 * discount, and an invoice discount is computed, bounded and allocated over
 * the ordinary lines only. The helpers stay pure and exact; callers guard the
 * request bounds before calling them.
 */

import {
  allocate,
  compareMoney,
  subMoney,
  sumMoney,
} from '@/lib/money'

function assertLineShape(totals: readonly string[], gifts: readonly boolean[]): void {
  if (totals.length !== gifts.length) {
    throw new RangeError('The gift flags must match the line totals')
  }
}

/**
 * The invoice subtotal eligible for discounts: the ordinary lines only, after
 * their line discounts and excluding gift-card issuance lines.
 */
export function discountableSubtotal(
  totals: readonly string[],
  gifts: readonly boolean[],
  currency: string,
): string {
  assertLineShape(totals, gifts)
  return sumMoney(
    totals.filter((_, index) => !gifts[index]),
    currency,
  )
}

/**
 * The line totals after an invoice discount.
 *
 * The remaining amount (ordinary subtotal less the discount) is allocated with
 * the existing largest-remainder allocation over the ordinary lines only, so a
 * cart without gift cards keeps the exact rounding it had before. Gift-card
 * lines keep their face value and receive no discount or rounding remainder.
 */
export function discountedLineTotals(
  totals: readonly string[],
  gifts: readonly boolean[],
  discount: string,
  currency: string,
): string[] {
  assertLineShape(totals, gifts)
  const eligible = totals.filter((_, index) => !gifts[index])
  const eligibleSubtotal = discountableSubtotal(totals, gifts, currency)

  if (compareMoney(discount, '0', currency) < 0) {
    throw new RangeError('Discount cannot be negative')
  }
  if (compareMoney(discount, eligibleSubtotal, currency) > 0) {
    throw new RangeError('Discount exceeds the discountable subtotal')
  }
  if (compareMoney(discount, '0', currency) === 0) {
    return [...totals]
  }

  const discountedEligible = allocate(
    subMoney(eligibleSubtotal, discount, currency),
    eligible,
    currency,
  )
  let eligibleIndex = 0
  return totals.map((total, index) => {
    if (gifts[index]) return total
    const discounted = discountedEligible[eligibleIndex]
    eligibleIndex += 1
    return discounted ?? total
  })
}

/**
 * The exact per-line share of an invoice discount, allocated by the same
 * remaining-total rule as discountedLineTotals. Gift-card lines receive no
 * share and no rounding remainder.
 */
export function invoiceDiscountShares(
  totals: readonly string[],
  gifts: readonly boolean[],
  discount: string,
  currency: string,
): string[] {
  const discounted = discountedLineTotals(totals, gifts, discount, currency)
  return totals.map((total, index) =>
    gifts[index] ? subMoney(total, total, currency) : subMoney(total, discounted[index], currency),
  )
}
