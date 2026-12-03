// Volume discount logic for multi-company billing
// NOTE: For server-side code that can be async, prefer using
// getVolumeDiscountPercentAsync() from '@/lib/billing/settings'
// which reads dynamic tiers from the database.

import { percentOf, subMoney, sumMoney } from '@/lib/money'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { toAmountText } from '@/lib/utils/round'

/**
 * Volume discount tiers (hardcoded fallback):
 * 1 company: 0% discount
 * 2-5 companies: 15% discount
 * 6-10 companies: 25% discount
 * 11+ companies: 30% discount
 */

export interface VolumeDiscountResult {
  companyCount: number
  discountPercent: number
  subtotal: number
  discountAmount: number
  total: number
}

/** Synchronous fallback - uses hardcoded tiers. Prefer async version for server code. */
export function getVolumeDiscountPercent(companyCount: number): number {
  if (companyCount >= 11) return 30
  if (companyCount >= 6) return 25
  if (companyCount >= 2) return 15
  return 0
}

/**
 * The volume discount on a set of plan prices.
 *
 * The prices are platform billing money, so they are discounted in the platform billing
 * currency (owner decision 1.1): the discount is rounded once and the total is the
 * subtotal minus it.
 */
export function calculateVolumeDiscount(
  companies: Array<{ planPrice: number }>
): VolumeDiscountResult {
  const companyCount = companies.length
  const currency = PLATFORM_BILLING_CURRENCY
  const subtotalText = sumMoney(
    companies.map((company) => toAmountText(company.planPrice)),
    currency
  )
  const discountPercent = getVolumeDiscountPercent(companyCount)
  const discountText = percentOf(subtotalText, discountPercent, currency)
  const totalText = subMoney(subtotalText, discountText, currency)

  return {
    companyCount,
    discountPercent,
    subtotal: Number(subtotalText),
    discountAmount: Number(discountText),
    total: Number(totalText),
  }
}

/**
 * Get descriptive text for the volume discount tier
 */
export function getVolumeDiscountLabel(companyCount: number): string {
  const discount = getVolumeDiscountPercent(companyCount)
  if (discount === 0) return 'No volume discount'
  return `${discount}% volume discount (${companyCount} companies)`
}

/**
 * Get the next discount tier info
 */
export function getNextDiscountTier(companyCount: number): {
  companiesNeeded: number
  nextDiscount: number
} | null {
  if (companyCount >= 11) return null
  if (companyCount >= 6) return { companiesNeeded: 11 - companyCount, nextDiscount: 30 }
  if (companyCount >= 2) return { companiesNeeded: 6 - companyCount, nextDiscount: 25 }
  return { companiesNeeded: 2 - companyCount, nextDiscount: 15 }
}
