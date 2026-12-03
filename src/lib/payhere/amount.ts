// Exact amount comparison for PayHere notifications

import { compareMoneyExact } from '@/lib/money'
import { currencyDecimals } from '@/lib/money/currencies'

// The minor-unit digits come from the shared currency module: the Gulf dinars are
// 1/1000, everything else the provider bills in is 1/100.
export { currencyDecimals }

// A payment is only genuine when it equals the order amount to the last decimal it
// carries: any tolerance would let an underpayment through, and rounding to the
// currency's decimals would let a different amount through with it. `'20.00'` and
// `'20.000'` are the same amount, while `'19.999'` is not `'20.000'`.
//
// Both amounts are compared through the money module, so the comparison is exact
// decimal arithmetic on the strings and not a float rounding.
export function isExactPaidAmount(paidAmount: string, expectedAmount: string): boolean {
  try {
    return compareMoneyExact(paidAmount, expectedAmount) === 0
  } catch {
    // An amount that is not a decimal is not a payment.
    return false
  }
}
