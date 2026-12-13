import { compareMoney, roundMoney, subMoney, type MoneyInput } from '@/lib/money'

export function salePresentationTotal(total: MoneyInput, isReturn: boolean, currency: string): string {
  const amount = roundMoney(total, currency)
  // Return headers store the magnitude. Legacy signed headers already have the display sign.
  return isReturn && compareMoney(amount, '0', currency) > 0 ? subMoney('0', amount, currency) : amount
}
