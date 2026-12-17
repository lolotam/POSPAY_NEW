import { compareMoneyExact } from '@/lib/money'

export function includedDeliveryFee(sale: { deliveryFeeCharged: string | null }): string {
  const fee = sale.deliveryFeeCharged
  return fee != null && compareMoneyExact(fee, '0') > 0 ? fee : '0'
}
