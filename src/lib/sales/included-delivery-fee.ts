import { compareMoneyExact } from '@/lib/money'
import { salePresentationTotal } from './presentation-total'

export function includedDeliveryFee(sale: { deliveryFeeCharged: string | null }): string {
  const fee = sale.deliveryFeeCharged
  return fee != null && compareMoneyExact(fee, '0') > 0 ? fee : '0'
}

export function receiptDeliveryFee(sale: {
  deliveryFeeCharged?: string | null
  restaurantDeliveryFee?: string
  isReturn?: boolean | null
}, currency: string) {
  const fee = sale.deliveryFeeCharged === undefined ? sale.restaurantDeliveryFee : sale.deliveryFeeCharged
  if (fee == null || (sale.isReturn && compareMoneyExact(fee, '0') === 0)) return undefined
  return salePresentationTotal(fee, !!sale.isReturn, currency)
}
