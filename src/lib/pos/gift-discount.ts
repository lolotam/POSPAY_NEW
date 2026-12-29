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
  allocateDiscount,
  compareMoney,
  fromMinor,
  subMoney,
  sumMoney,
  toMinor,
} from '@/lib/money'

export type InvoiceDiscountPolicy = 'retail' | 'restaurant'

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
 * The line totals after an invoice discount for the retail POS and historical
 * retail sales: the remaining ordinary subtotal is allocated with the existing
 * largest-remainder helper over the ordinary lines only. Gift-card lines keep
 * their face value and receive no discount or rounding remainder.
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
 * The exact per-line share of a retail invoice discount, derived from the
 * remaining-total allocation of discountedLineTotals. Gift-card lines receive
 * no share and no rounding remainder.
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

/**
 * The approved restaurant/offline direct invoice-discount shares: the
 * canonical allocateDiscount largest remainder over the ordinary line totals
 * in their stable persisted row order. Gift-card lines carry no share.
 */
export function directDiscountShares(
  totals: readonly string[],
  gifts: readonly boolean[],
  discount: string,
  currency: string,
): string[] {
  assertLineShape(totals, gifts)
  const eligibleSubtotal = discountableSubtotal(totals, gifts, currency)
  if (compareMoney(discount, '0', currency) < 0) {
    throw new RangeError('Discount cannot be negative')
  }
  if (compareMoney(discount, eligibleSubtotal, currency) > 0) {
    throw new RangeError('Discount exceeds the discountable subtotal')
  }
  const ordinaryTotals = totals.filter((_, index) => !gifts[index])
  const shares = allocateDiscount(ordinaryTotals, discount, currency)
  let eligibleIndex = 0
  return totals.map((total, index) => {
    if (gifts[index]) return subMoney(total, total, currency)
    const share = shares[eligibleIndex]
    eligibleIndex += 1
    return share ?? subMoney(total, total, currency)
  })
}

/**
 * Splits a prior-return invoice discount over the lines a history already
 * returned, proportional to their remaining accepted shares, never assigning
 * more to a line than the share it still carries. Any excess beyond a cap is
 * redistributed to the other returned lines that still have capacity. The
 * redistribution uses the canonical money allocate helper.
 */
export function allocateCappedMinorTotal(
  total: bigint,
  weights: readonly bigint[],
  caps: readonly bigint[],
  currency: string,
): bigint[] {
  const zero = BigInt(0)
  const result = weights.map(() => zero)
  if (total <= zero || weights.length === 0) return result
  const capacity = caps.map((cap) => (cap > zero ? cap : zero))

  const positiveWeights = weights.map((weight, index) =>
    weight > zero && capacity[index] > zero ? weight : zero,
  )
  let remaining = total
  for (let pass = 0; pass < weights.length + 1 && remaining > zero; pass += 1) {
    const activeWeights = positiveWeights.map((weight, index) =>
      capacity[index] > result[index] ? weight : zero,
    )
    if (activeWeights.every((weight) => weight === zero)) break
    const proposed = allocate(
      fromMinor(remaining, currency),
      activeWeights.map((weight) => fromMinor(weight, currency)),
      currency,
    ).map((share) => toMinor(share, currency))
    let assigned = zero
    for (let index = 0; index < proposed.length; index += 1) {
      if (proposed[index] <= zero) continue
      const available = capacity[index] - result[index]
      if (available <= zero) continue
      const take = proposed[index] < available ? proposed[index] : available
      result[index] += take
      assigned += take
    }
    if (assigned === zero) break
    remaining -= assigned
  }
  return result
}

/**
 * The per-line shares of a discount already stored on a sale.
 *
 * New checkouts stay strict through `invoiceDiscountShares`. A historical
 * invoice (before gift cards were excluded from discounts) or an item later
 * reclassified as a gift card can carry a stored discount larger than the
 * eligible ordinary subtotal. Reading such a sale must never fail: the
 * discount is clamped to the positive subtotal and spread over all positive
 * lines as the historical fallback.
 */
export function storedInvoiceDiscountShares(
  totals: readonly string[],
  gifts: readonly boolean[],
  discount: string,
  currency: string,
  policy?: InvoiceDiscountPolicy,
): string[]
export function storedInvoiceDiscountShares(
  totals: readonly string[],
  discount: string,
  currency: string,
  policy?: InvoiceDiscountPolicy,
): string[]
export function storedInvoiceDiscountShares(
  totals: readonly string[],
  giftsOrDiscount: readonly boolean[] | string,
  discountOrCurrency: string,
  currencyOrPolicy: string = 'retail',
  maybePolicy?: InvoiceDiscountPolicy,
): string[] {
  let gifts: readonly boolean[]
  let discount: string
  let currency: string
  let policy: InvoiceDiscountPolicy
  if (typeof giftsOrDiscount === 'string') {
    gifts = totals.map(() => false)
    discount = giftsOrDiscount
    currency = discountOrCurrency
    policy = (currencyOrPolicy as InvoiceDiscountPolicy) ?? 'retail'
  } else {
    gifts = giftsOrDiscount
    discount = discountOrCurrency
    currency = currencyOrPolicy
    policy = maybePolicy ?? 'retail'
  }
  const allocateShares = (
    shareTotals: readonly string[],
    shareGifts: readonly boolean[],
    shareDiscount: string,
  ) => policy === 'restaurant'
    ? directDiscountShares(shareTotals, shareGifts, shareDiscount, currency)
    : invoiceDiscountShares(shareTotals, shareGifts, shareDiscount, currency)
  assertLineShape(totals, gifts)
  const eligibleSubtotal = discountableSubtotal(totals, gifts, currency)
  if (compareMoney(discount, eligibleSubtotal, currency) <= 0) {
    return allocateShares(totals, gifts, discount)
  }

  const zero = subMoney('0', '0', currency)
  const positiveSubtotal = sumMoney(
    totals.filter((total) => compareMoney(total, '0', currency) > 0),
    currency,
  )
  const boundedDiscount = compareMoney(discount, positiveSubtotal, currency) > 0
    ? positiveSubtotal
    : discount
  const fallbackTotals = totals.map((total) =>
    compareMoney(total, '0', currency) > 0 ? total : zero,
  )
  return allocateShares(
    fallbackTotals,
    fallbackTotals.map(() => false),
    boundedDiscount,
  )
}
