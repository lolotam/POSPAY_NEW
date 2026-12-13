import { compareMoney, roundMoney, subMoney, type MoneyInput } from '@/lib/money'

export function salePresentationTotal(total: MoneyInput, isReturn: boolean, currency: string): string {
  const amount = roundMoney(total, currency)
  // Return headers store the magnitude. Legacy signed headers already have the display sign.
  return isReturn && compareMoney(amount, '0', currency) > 0 ? subMoney('0', amount, currency) : amount
}

export function returnReceiptSummary(sale: {
  subtotal: MoneyInput
  taxAmount?: MoneyInput | null
  discountAmount?: MoneyInput | null
  total: MoneyInput
  changeAmount?: MoneyInput | null
}, currency: string) {
  return {
    subtotal: salePresentationTotal(sale.subtotal, true, currency),
    taxAmount: salePresentationTotal(sale.taxAmount ?? '0', true, currency),
    discountAmount: salePresentationTotal(sale.discountAmount ?? '0', true, currency),
    total: salePresentationTotal(sale.total, true, currency),
    changeAmount: salePresentationTotal(sale.changeAmount ?? '0', true, currency),
  }
}
