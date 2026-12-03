/**
 * Tax template calculation utility
 * Handles per-item tax calculation using multi-component tax templates
 * Supports mixed inclusive/exclusive tax components within a single template
 *
 * The arithmetic is exact: it goes through the shared money module, which holds the
 * amounts as decimal text at the currency's decimals (owner decision 3).
 *
 * - An inclusive tax is inside the price: the net is rounded once and the tax that was
 *   extracted is shared between the components by the largest remainder, so the
 *   components never add up to more than the tax.
 * - An exclusive tax is added to the net: each component is rounded once.
 */

import { addMoney, allocateInclusiveTaxes, percentOf, roundMoney, sumMoney } from '@/lib/money'
import { roundDecimalValue } from './round'

// ─── Types ───────────────────────────────────────────────────────────────────

export interface ResolvedTaxTemplate {
  id: string
  name: string
  items: ResolvedTaxTemplateItem[]
}

export interface ResolvedTaxTemplateItem {
  taxName: string
  rate: number       // percentage (e.g. 15 for 15%)
  accountId: string | null
  includedInPrice: boolean
}

export interface TaxBreakdownItem {
  taxName: string
  rate: number       // percentage
  amount: number     // calculated tax amount
  accountId: string | null
  includedInPrice: boolean
}

/** A tax breakdown as it is stored in a JSONB column: the amounts are decimal text. */
export interface TaxBreakdownJson {
  taxName: string
  rate: number
  amount: string
  accountId: string | null
  includedInPrice: boolean
}

export interface ItemTaxResult {
  /** Amount before any exclusive tax is added (inclusive tax extracted) */
  baseAmount: number
  /** Sum of all tax components */
  totalTax: number
  /** baseAmount + exclusive taxes (equals original amount when all components are inclusive) */
  totalAmount: number
  /** Per-component breakdown */
  breakdown: TaxBreakdownItem[]
  /** Combined effective tax rate as percentage */
  effectiveRate: number
}

// ─── Exact calculation ───────────────────────────────────────────────────────

/**
 * Calculate tax for a line amount using a tax template.
 *
 * @param amount - Line total (could include inclusive taxes already), decimal text
 * @param currency - The currency of the line; it decides the number of decimals
 * @param template - Resolved tax template (or null for zero tax)
 * @param taxExempt - If true, returns zero tax
 */
export function calculateItemTaxForCurrency(
  amount: string,
  currency: string,
  template: ResolvedTaxTemplate | null,
  taxExempt: boolean = false,
): ItemTaxResult {
  const zero = roundMoney('0', currency)

  // No template or tax exempt → zero tax
  if (!template || taxExempt || template.items.length === 0) {
    const rounded = roundMoney(amount, currency)
    return {
      baseAmount: Number(rounded),
      totalTax: Number(zero),
      totalAmount: Number(rounded),
      breakdown: [],
      effectiveRate: 0,
    }
  }

  const inclusiveItems = template.items.filter((item) => item.includedInPrice)
  const exclusiveItems = template.items.filter((item) => !item.includedInPrice)
  const breakdown: TaxBreakdownItem[] = []

  // Step 1: the inclusive taxes share one total. The net is rounded once and the tax
  // that was extracted is shared by the largest remainder, so the components are never
  // rounded apart from each other.
  const grossAmount = roundMoney(amount, currency)
  let baseAmount = grossAmount
  if (inclusiveItems.length > 0) {
    const inclusive = allocateInclusiveTaxes(
      amount,
      inclusiveItems.map((item) => item.rate),
      currency,
    )
    baseAmount = inclusive.net

    inclusiveItems.forEach((item, index) => {
      breakdown.push({
        taxName: item.taxName,
        rate: item.rate,
        amount: Number(inclusive.taxes[index]),
        accountId: item.accountId,
        includedInPrice: true,
      })
    })
  }

  // Step 2: the exclusive taxes are added to the net, each rounded once.
  let exclusiveTotal = zero
  for (const item of exclusiveItems) {
    const taxAmount = percentOf(baseAmount, item.rate, currency)
    exclusiveTotal = addMoney(exclusiveTotal, taxAmount, currency)
    breakdown.push({
      taxName: item.taxName,
      rate: item.rate,
      amount: Number(taxAmount),
      accountId: item.accountId,
      includedInPrice: false,
    })
  }

  const totalTax = sumMoney(breakdown.map((item) => String(item.amount)), currency)
  const totalAmount = addMoney(grossAmount, exclusiveTotal, currency)

  // The effective rate is a percentage, not money, so it is rounded as a plain decimal.
  const effectiveRate =
    Number(baseAmount) > 0
      ? roundDecimalValue((Number(totalTax) / Number(baseAmount)) * 100, 2)
      : 0

  return {
    baseAmount: Number(baseAmount),
    totalTax: Number(totalTax),
    totalAmount: Number(totalAmount),
    breakdown,
    effectiveRate,
  }
}

/**
 * Aggregate multiple per-item tax breakdowns into a single summary.
 * Groups by accountId and sums the amounts exactly. Useful for GL posting and
 * sale-level storage.
 */
export function aggregateTaxBreakdownForCurrency(
  breakdowns: TaxBreakdownItem[][],
  currency: string,
): TaxBreakdownItem[] {
  const map = new Map<string, TaxBreakdownItem>()

  for (const breakdown of breakdowns) {
    for (const item of breakdown) {
      const key = item.accountId || '__no_account__'
      const existing = map.get(key)
      if (existing) {
        existing.amount = Number(
          addMoney(String(existing.amount), String(item.amount), currency),
        )
      } else {
        map.set(key, { ...item })
      }
    }
  }

  return Array.from(map.values())
}

/**
 * The tax breakdown as it is written to a JSONB column: the amounts are decimal text,
 * so a reader gets the same value back whatever wrote it. Older payloads hold numbers
 * and are still read.
 */
export function toTaxBreakdownJson(
  breakdown: Array<{
    taxName: string
    rate: number
    amount: number | string
    accountId?: string | null
    includedInPrice: boolean
  }> | null
): TaxBreakdownJson[] | null {
  if (!breakdown) return null
  return breakdown.map((item) => ({
    taxName: item.taxName,
    rate: item.rate,
    amount: String(item.amount),
    accountId: item.accountId ?? null,
    includedInPrice: item.includedInPrice,
  }))
}

