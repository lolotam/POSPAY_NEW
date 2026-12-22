import { compareMoney, fromMinor, toMinor } from '@/lib/money'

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
