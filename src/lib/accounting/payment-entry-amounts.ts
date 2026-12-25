/**
 * The amounts the payment entry screen computes from its draft.
 *
 * The screen and the route that posts the entry take the amounts and the
 * amount that is left by the same money rules, and their texts stay decimal
 * text at the decimals of the currency.
 */

import { compareMoney, subMoney, sumAmounts, unallocatedPaymentAmount } from '@/lib/money'

/** The draft amounts the payment entry screen holds. */
export interface PaymentEntryDraftAmountsInput {
  paymentType: string
  paidAmount: string | number
  allocatedAmounts: ReadonlyArray<string | number>
  deductionAmounts: ReadonlyArray<string | number>
  currency: string
}

/** The totals, the amount that is left and the received amount of a draft. */
export interface PaymentEntryDraftAmounts {
  paidAmountText: string
  totalAllocated: string
  totalDeductions: string
  unallocated: string
  derivedReceived: string
  receivedAmountPayload: string | undefined
}

/**
 * The amount totals of a payment entry draft.
 *
 * A supplier payment is the received amount of the paid amount. A receipt or
 * an internal transfer takes its deductions from the received amount, and a
 * negative received amount is not sent.
 */
export function computePaymentEntryDraftAmounts(
  input: PaymentEntryDraftAmountsInput,
): PaymentEntryDraftAmounts {
  const paidAmountText = sumAmounts([input.paidAmount], input.currency)
  const totalAllocated = sumAmounts(input.allocatedAmounts, input.currency)
  const totalDeductions = sumAmounts(input.deductionAmounts, input.currency)

  if (input.paymentType === 'pay') {
    return {
      paidAmountText,
      totalAllocated,
      totalDeductions,
      unallocated: unallocatedPaymentAmount(
        input.paidAmount,
        input.allocatedAmounts,
        input.deductionAmounts,
        input.currency,
      ),
      derivedReceived: paidAmountText,
      receivedAmountPayload: paidAmountText,
    }
  }

  const unallocated = unallocatedPaymentAmount(
    input.paidAmount,
    input.allocatedAmounts,
    [],
    input.currency,
  )
  const derivedReceived = subMoney(paidAmountText, totalDeductions, input.currency)
  return {
    paidAmountText,
    totalAllocated,
    totalDeductions,
    unallocated,
    derivedReceived,
    receivedAmountPayload:
      compareMoney(derivedReceived, '0', input.currency) >= 0 ? derivedReceived : undefined,
  }
}
