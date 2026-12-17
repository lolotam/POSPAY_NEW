import { addMoney, compareMoneyExact, roundMoney } from '@/lib/money'
import { computePosExclusiveTax } from '@/lib/pos/cart-money'
import type { TaxBreakdownJson } from '@/lib/utils/tax-template'
import { invoiceAfterRedemption } from './invoice-total'

export function includedDeliveryFee(sale: {
  subtotal: string
  discountAmount: string | null
  taxBreakdown: unknown
  tipAmount: string | null
  restaurantLoyaltyReduction: string | null
  total: string
  isReturn: boolean
}, linkedOrder: { orderType: string; deliveryFee: string | null } | null | undefined, currency: string): string {
  const fee = linkedOrder?.deliveryFee
  if (sale.isReturn || linkedOrder?.orderType !== 'delivery' || !fee || compareMoneyExact(fee, '0') <= 0) {
    return '0'
  }

  const exclusiveTax = computePosExclusiveTax(
    Array.isArray(sale.taxBreakdown) ? sale.taxBreakdown as TaxBreakdownJson[] : [],
    currency,
  )
  const discount = sale.discountAmount ?? '0'
  const redemption = sale.restaurantLoyaltyReduction ?? '0'
  const tip = sale.tipAmount ?? '0'
  const withoutFee = invoiceAfterRedemption(sale.subtotal, discount, exclusiveTax, redemption, tip, currency)
  // Redemption can floor both candidates at zero. That does not establish a fee.
  if (compareMoneyExact(sale.total, withoutFee) === 0) return '0'

  const withFee = invoiceAfterRedemption(
    addMoney(sale.subtotal, fee, currency), discount, exclusiveTax, redemption, tip, currency,
  )
  return compareMoneyExact(sale.total, withFee) === 0 ? roundMoney(fee, currency) : '0'
}
