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
  /**
   * The id of the row in tax_template_items: the stable identity of the
   * component. Two components may share a taxName (the table has no unique
   * taxName), so the id is what tells them apart. Absent on a legacy row.
   */
  taxComponentId?: string | null
  taxName: string
  rate: number       // percentage (e.g. 15 for 15%)
  accountId: string | null
  includedInPrice: boolean
}

export interface TaxBreakdownItem {
  /** The stable id of the component the amount belongs to; null on a legacy row. */
  taxComponentId?: string | null
  taxName: string
  rate: number       // percentage
  amount: number     // calculated tax amount
  accountId: string | null
  includedInPrice: boolean
}

/** A tax breakdown as it is stored in a JSONB column: the amounts are decimal text. */
export interface TaxBreakdownJson {
  /** The stable id of the component; the key is absent on a legacy row. */
  taxComponentId?: string | null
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
export interface ExactItemTaxResult {
  baseAmount: string
  totalTax: string
  totalAmount: string
  exclusiveTax: string
  breakdown: TaxBreakdownJson[]
  effectiveRate: number
}

export function calculateItemTaxForCurrency(
  amount: string, currency: string, template: ResolvedTaxTemplate | null, taxExempt: boolean, mode: 'exact',
): ExactItemTaxResult
export function calculateItemTaxForCurrency(
  amount: string, currency: string, template: ResolvedTaxTemplate | null, taxExempt?: boolean,
): ItemTaxResult
export function calculateItemTaxForCurrency(
  amount: string, currency: string, template: ResolvedTaxTemplate | null, taxExempt = false, mode?: 'exact',
): ExactItemTaxResult | ItemTaxResult {
  const line = exactLine(amount, currency, template, taxExempt)
  if (mode === 'exact') return line
  return {
    baseAmount: Number(line.baseAmount), totalAmount: Number(line.totalAmount),
    totalTax: Number(line.totalTax), effectiveRate: line.effectiveRate,
    breakdown: line.breakdown.map(item => ({ ...item, amount: Number(item.amount) })),
  }
}

function exactLine(
  amount: string,
  currency: string,
  template: ResolvedTaxTemplate | null,
  taxExempt: boolean = false,
): ExactItemTaxResult {
  const zero = roundMoney('0', currency)

  // No template or tax exempt → zero tax
  if (!template || taxExempt || template.items.length === 0) {
    const rounded = roundMoney(amount, currency)
    return {
      baseAmount: rounded,
      totalTax: zero,
      exclusiveTax: zero,
      totalAmount: rounded,
      breakdown: [],
      effectiveRate: 0,
    }
  }

  const inclusiveItems = template.items.filter((item) => item.includedInPrice)
  const exclusiveItems = template.items.filter((item) => !item.includedInPrice)
  const breakdown: TaxBreakdownJson[] = []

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
        taxComponentId: item.taxComponentId ?? null,
        taxName: item.taxName,
        rate: item.rate,
        amount: inclusive.taxes[index],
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
      taxComponentId: item.taxComponentId ?? null,
      taxName: item.taxName,
      rate: item.rate,
      amount: taxAmount,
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
    baseAmount,
    totalTax,
    totalAmount,
    exclusiveTax: exclusiveTotal,
    breakdown,
    effectiveRate,
  }
}

/**
 * Aggregate multiple per-item tax breakdowns into a single summary.
 * Groups by account and price inclusion and sums the amounts exactly.
 * The summary supports GL posting and sale-level storage.
 *
 * The summary is the tax of the DOCUMENT, not of one component: several
 * components of several lines can share one entry, so an
 * entry has no component of its own. The stable id of a component is therefore
 * never written here — it belongs to the breakdown of the line, where every
 * amount still names its own component.
 */
export function aggregateTaxBreakdownForCurrency(
  breakdowns: TaxBreakdownJson[][], currency: string, mode: 'exact',
): TaxBreakdownJson[]
export function aggregateTaxBreakdownForCurrency(
  breakdowns: TaxBreakdownItem[][], currency: string,
): TaxBreakdownItem[]
export function aggregateTaxBreakdownForCurrency(
  breakdowns: TaxBreakdownItem[][] | TaxBreakdownJson[][], currency: string, mode?: 'exact',
): TaxBreakdownItem[] | TaxBreakdownJson[] {
  const map = new Map<string, TaxBreakdownJson>()

  for (const breakdown of breakdowns) {
    for (const item of breakdown) {
      const key = `${item.accountId ?? '__no_account__'}:${item.includedInPrice}`
      const existing = map.get(key)
      if (existing) {
        existing.amount = addMoney(existing.amount, String(item.amount), currency)
      } else {
        map.set(key, {
          taxName: item.taxName,
          rate: item.rate,
          amount: roundMoney(String(item.amount), currency),
          accountId: item.accountId,
          includedInPrice: item.includedInPrice,
        })
      }
    }
  }

  const totals = Array.from(map.values())
  return mode === 'exact' ? totals : totals.map(row => ({ ...row, amount: Number(row.amount) }))
}

/**
 * The tax breakdown as it is written to a JSONB column: the amounts are decimal text,
 * so a reader gets the same value back whatever wrote it. Older payloads hold numbers
 * and are still read.
 */
export function toTaxBreakdownJson(
  breakdown: Array<{
    taxComponentId?: string | null
    taxName: string
    rate: number
    amount: number | string
    accountId?: string | null
    includedInPrice: boolean
  }> | null
): TaxBreakdownJson[] | null {
  if (!breakdown) return null
  return breakdown.map((item) => ({
    // A legacy row carries no id and keeps none: the key is written only when
    // the component has one.
    ...(item.taxComponentId ? { taxComponentId: item.taxComponentId } : {}),
    taxName: item.taxName,
    rate: item.rate,
    amount: String(item.amount),
    accountId: item.accountId ?? null,
    includedInPrice: item.includedInPrice,
  }))
}

