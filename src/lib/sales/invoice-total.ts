import { addMoney, compareMoney, roundMoney, subMoney } from '@/lib/money'

export function invoiceAfterRedemption(subtotal:string, discount:string, exclusiveTax:string,
  redemption:string, tip:string, currency:string, service:string = '0') {
  const base = addMoney(addMoney(subMoney(subtotal,discount,currency),exclusiveTax,currency),service,currency)
  const total = addMoney(subMoney(base,redemption,currency),tip,currency)
  return compareMoney(total,'0',currency)<0 ? roundMoney('0',currency) : total
}
