import { absMoney, addMoney, compareMoney, fromMinor, subMoney, toDbAmount, toMinor } from '@/lib/money'

// The statuses of a purchase, matching purchaseStatusEnum in
// src/lib/db/schema.ts.
export type PurchaseStatus = 'draft' | 'pending' | 'partial' | 'paid' | 'cancelled'

type PurchaseBalanceFields = {
  total: string
  paidAmount: string
}

type OverpaymentError = {
  error: string
  code: 'AMOUNT_OVER_OUTSTANDING'
  outstanding: string
}

// Historic rows may hold three decimals even for two-decimal currencies, so
// each operand is rounded independently to minor units before subtracting.
export function purchaseBalanceDue(purchase: PurchaseBalanceFields, currency: string): string {
  const totalMinor = toMinor(purchase.total, currency)
  const paidMinor = toMinor(purchase.paidAmount, currency)
  const difference = totalMinor - paidMinor
  return fromMinor(difference > BigInt(0) ? difference : BigInt(0), currency)
}

export function purchaseOverpayment(
  purchase: PurchaseBalanceFields,
  amount: string,
  currency: string
): OverpaymentError | null {
  const outstanding = purchaseBalanceDue(purchase, currency)
  if (compareMoney(amount, outstanding, currency) <= 0) return null

  return {
    error: `Payment amount exceeds remaining balance. Maximum payment: ${outstanding}`,
    code: 'AMOUNT_OVER_OUTSTANDING',
    outstanding,
  }
}

export function purchasePaymentState(
  purchase: PurchaseBalanceFields & { status: string; isReturn?: boolean },
  currency: string,
) {
  if (purchase.isReturn) {
    const unrefunded = purchaseReturnBalanceDue(purchase, currency)
    const hasUnrefunded = compareMoney(unrefunded, '0', currency) > 0
    const outstanding = hasUnrefunded && compareMoney(purchase.total, '0', currency) < 0
      ? subMoney('0', unrefunded, currency)
      : unrefunded
    // Older payments could mark a return paid with a few fils still unrefunded.
    const status = purchase.status === 'paid' && hasUnrefunded ? 'partial' : purchase.status
    return { outstanding, status }
  }
  const outstanding = purchaseBalanceDue(purchase, currency)
  // Older payments could mark a purchase paid with a few fils still due.
  const status = purchase.status === 'paid' && compareMoney(outstanding, '0', currency) > 0
    ? 'partial'
    : purchase.status
  return { outstanding, status }
}

// A purchase return is written with negative money, so its balance is the
// absolute total minus the absolute paid amount: what has not been refunded
// yet. Every operand is rounded to minor units on its own, like
// purchaseBalanceDue does, so a historic three-decimal row is measured at the
// decimals of the currency.
export function purchaseReturnBalanceDue(purchase: PurchaseBalanceFields, currency: string): string {
  const totalMinor = toMinor(absMoney(purchase.total, currency), currency)
  const paidMinor = toMinor(absMoney(purchase.paidAmount, currency), currency)
  const difference = totalMinor - paidMinor
  return fromMinor(difference > BigInt(0) ? difference : BigInt(0), currency)
}

// The status a purchase takes after a payment moves its paid amount to
// nextPaidAmount. A cancelled or draft purchase never changes its status: a
// reversal or a late payment must not resurrect it. A paid amount of zero
// (or less) leaves nothing paid, and the rest is decided on the currency-
// rounded balance, so a total of 10.004 with 10.00 paid in a two-decimal
// currency counts as paid, not partial.
export function purchaseStatusAfterPayment(
  purchase: Pick<PurchaseBalanceFields, 'total'> & { status: string; isReturn?: boolean },
  nextPaidAmount: string,
  currency: string,
): PurchaseStatus {
  if (purchase.status === 'cancelled' || purchase.status === 'draft') {
    return purchase.status
  }
  if (purchase.isReturn && compareMoney(purchase.total, '0', currency) < 0) {
    if (compareMoney(absMoney(nextPaidAmount, currency), '0', currency) <= 0) {
      return 'pending'
    }
    const remaining = purchaseReturnBalanceDue({ total: purchase.total, paidAmount: nextPaidAmount }, currency)
    return compareMoney(remaining, '0', currency) <= 0 ? 'paid' : 'partial'
  }
  if (compareMoney(nextPaidAmount, '0', currency) <= 0) {
    return 'pending'
  }
  const remaining = purchaseBalanceDue({ total: purchase.total, paidAmount: nextPaidAmount }, currency)
  return compareMoney(remaining, '0', currency) <= 0 ? 'paid' : 'partial'
}

// The balance still to settle on a purchase row: a return is written with
// negative money, so its remaining balance is the absolute total minus the
// absolute paid amount; any other purchase uses the ordinary balance.
export function purchaseSettlementBalanceDue(
  purchase: PurchaseBalanceFields & { isReturn?: boolean },
  currency: string,
): string {
  return purchase.isReturn
    ? purchaseReturnBalanceDue(purchase, currency)
    : purchaseBalanceDue(purchase, currency)
}

export function purchaseSettlementOverpayment(
  purchase: PurchaseBalanceFields & { isReturn?: boolean },
  amount: string,
  currency: string,
): OverpaymentError | null {
  const outstanding = purchaseSettlementBalanceDue(purchase, currency)
  if (compareMoney(amount, outstanding, currency) <= 0) return null

  return {
    error: `Payment amount exceeds remaining balance. Maximum payment: ${outstanding}`,
    code: 'AMOUNT_OVER_OUTSTANDING',
    outstanding,
  }
}

// Both applyPurchasePayment and reversePurchasePayment preserve the exact
// numeric(14,3) storage precision at three decimals, while
// purchaseStatusAfterPayment uses the tenant currency.
const STORAGE_CURRENCY = 'KWD'

// Applies an allocation to a purchase: a return settles toward its negative
// total, so its paid amount moves deeper into negative money, while any other
// purchase adds to a non-negative paid amount.
export function applyPurchasePayment(
  purchase: PurchaseBalanceFields & { status: string; isReturn?: boolean },
  allocated: string,
  currency: string,
): { paidAmount: string; status: PurchaseStatus } {
  const delta = toDbAmount(allocated, STORAGE_CURRENCY, { integerDigits: 13 })
  let nextPaid: string
  if (purchase.isReturn && compareMoney(purchase.total, '0', currency) < 0) {
    const settledAbs = absMoney(purchase.paidAmount, STORAGE_CURRENCY)
    const nextAbs = addMoney(settledAbs, delta, STORAGE_CURRENCY)
    nextPaid = toDbAmount(subMoney('0', nextAbs, STORAGE_CURRENCY), STORAGE_CURRENCY, { integerDigits: 11 })
  } else {
    nextPaid = toDbAmount(addMoney(purchase.paidAmount, delta, STORAGE_CURRENCY), STORAGE_CURRENCY, { integerDigits: 11 })
  }
  return { paidAmount: nextPaid, status: purchaseStatusAfterPayment(purchase, nextPaid, currency) }
}

// Reverses an allocation from a purchase with the same sign conventions as
// applyPurchasePayment: a return's paid amount moves back toward zero and is
// capped at zero, while any other purchase subtracts from its paid amount and
// floors at zero.
export function reversePurchasePayment(
  purchase: PurchaseBalanceFields & { status: string; isReturn?: boolean },
  allocated: string,
  currency: string,
): { paidAmount: string; status: PurchaseStatus } {
  // Reversals run at the three-decimal storage precision of numeric(14,3),
  // matching payment_entries.total_allocated_amount so reversing historic
  // three-decimal allocations leaves the same paidAmount regardless of path
  // (cancel, unreconcile, or mixed); status is still decided at the tenant
  // currency's decimals.
  const delta = toDbAmount(allocated, STORAGE_CURRENCY, { integerDigits: 13 })
  const zero = toDbAmount('0', STORAGE_CURRENCY, { integerDigits: 11 })
  let nextPaid: string
  if (purchase.isReturn && compareMoney(purchase.total, '0', currency) < 0) {
    const settledAbs = absMoney(purchase.paidAmount, STORAGE_CURRENCY)
    const rawAbs = subMoney(settledAbs, delta, STORAGE_CURRENCY)
    nextPaid = compareMoney(rawAbs, '0', STORAGE_CURRENCY) > 0
      ? toDbAmount(subMoney('0', rawAbs, STORAGE_CURRENCY), STORAGE_CURRENCY, { integerDigits: 11 })
      : zero
  } else {
    const rawNext = subMoney(purchase.paidAmount, delta, STORAGE_CURRENCY)
    nextPaid = compareMoney(rawNext, '0', STORAGE_CURRENCY) > 0
      ? toDbAmount(rawNext, STORAGE_CURRENCY, { integerDigits: 11 })
      : zero
  }
  return { paidAmount: nextPaid, status: purchaseStatusAfterPayment(purchase, nextPaid, currency) }
}
