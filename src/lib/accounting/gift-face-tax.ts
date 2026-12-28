/**
 * The GL tax projection of a sale whose gift-card face is carried as a
 * liability. The face is posted gross, so an inclusive tax already contained
 * in that face is not tax of the sale voucher; exclusive tax of the gift line
 * remains tax of the sale voucher, and ordinary line components stay as the
 * server priced them.
 */

import { sumMoney } from '@/lib/money'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { aggregateTaxBreakdownForCurrency, type TaxBreakdownJson } from '@/lib/utils/tax-template'

export interface GiftFaceTaxComponent {
  taxName: string
  rate: number
  amount: string | number
  accountId?: string | null
  includedInPrice: boolean
}

export interface GiftFaceTaxLine {
  taxBreakdown?: readonly GiftFaceTaxComponent[] | null
}

/**
 * Removes the inclusive tax components of gift-card lines from the sale
 * voucher's tax breakdown. The persisted sale tax is not changed here.
 */
export function giftFaceSeparatedSaleGlTax(
  perItemTax: readonly (GiftFaceTaxLine | null | undefined)[] | null | undefined,
  giftFlags: readonly boolean[],
  currency: string,
): { tax: number; taxBreakdown: TaxBreakdownJson[] | null } | null {
  if (!perItemTax || perItemTax.length !== giftFlags.length) return null
  const kept: TaxBreakdownJson[][] = perItemTax.map((line, index) => {
    const components = line?.taxBreakdown ?? []
    const keptComponents = giftFlags[index]
      ? components.filter((component) => !component.includedInPrice)
      : components
    return keptComponents.map((component) => ({
      taxName: component.taxName,
      rate: component.rate,
      amount: moneyText(component.amount, currency),
      accountId: component.accountId ?? null,
      includedInPrice: component.includedInPrice,
    }))
  })
  const taxBreakdown = aggregateTaxBreakdownForCurrency(kept, currency, 'exact')
  const taxText = sumMoney(taxBreakdown.map((component) => component.amount), currency)
  return {
    tax: moneyNumber(taxText, currency),
    taxBreakdown: taxBreakdown.length > 0 ? taxBreakdown : null,
  }
}
