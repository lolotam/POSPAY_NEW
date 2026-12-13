/**
 * The totals of the work order the screen shows (review round 2, P2-7).
 *
 * The route of the parts stores the total of the line, and the route of the
 * work order adds the tax that is not in the price to the subtotal. The screen
 * has to show the same numbers:
 *
 * - a part that comes from a converted insurance estimate carries the
 *   approved amount, which is not the price times the quantity: a part of
 *   three pieces at 0.411 is 1.234 and not 1.233;
 * - the total of the work order is the subtotal and the tax that is not in
 *   the price, the way the route computes it.
 *
 * Every amount goes through the shared money module, so the screen and the
 * route read the same number.
 */

import { addMoney, mulMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import {
  aggregateTaxBreakdownForCurrency,
  calculateItemTaxForCurrency,
  type ResolvedTaxTemplate,
  type TaxBreakdownItem,
} from '@/lib/utils/tax-template'

/** A line of the parts of the work order, as the screen holds it. */
export interface WorkOrderPartLine {
  /** The quantity of the line. */
  quantity: number | string
  /** The price of one unit of the line. */
  unitPrice: number | string
  /** The total the server stored for the line. */
  total?: number | string | null
  discount?: number | string | null
  /** Whether the line was edited on the screen. */
  isDirty?: boolean
  /** Whether the line was added on the screen. */
  isNew?: boolean
  /** The template of the item of the line, when it carries one. */
  taxTemplateId?: string | null
}

/** A line of the labour of the work order, as the screen holds it. */
export interface WorkOrderServiceLine {
  /** The hours of the line. */
  hours: number | string
  /** The rate of the hour of the line. */
  rate: number | string
  /** The amount the server stored for the line. */
  amount?: number | string | null
  /** Whether the line was edited on the screen. */
  isDirty?: boolean
  /** Whether the line was added on the screen. */
  isNew?: boolean
}

/**
 * The total of one line of the parts.
 *
 * A line that was not edited keeps the total the server stored: a line of a
 * converted insurance estimate carries the approved amount, and the price
 * times the quantity is another amount. A line that was edited is priced
 * again, the way the route of the parts prices it.
 */
export function workOrderPartTotal(part: WorkOrderPartLine, currency: string): string {
  if (!part.isDirty && !part.isNew && part.total !== undefined && part.total !== null) {
    return roundMoney(part.total, currency)
  }
  return subMoney(mulMoney(part.unitPrice, part.quantity, currency), part.discount ?? '0', currency)
}

/** The total of one line of the labour. */
export function workOrderServiceTotal(service: WorkOrderServiceLine, currency: string): string {
  if (!service.isDirty && !service.isNew && service.amount !== undefined && service.amount !== null) {
    return roundMoney(service.amount, currency)
  }
  return mulMoney(service.hours, service.rate, currency)
}

/**
 * The totals of the work order the screen shows.
 *
 * The tax of the parts is the tax of every part with the template of its
 * item, else with the default template of the company; the tax of the labour
 * is the tax of the labour with the default template. The total is the
 * subtotal and the tax that is not in the price, the way the route of the
 * work order computes it.
 */
export function workOrderScreenTotals(input: {
  services: readonly WorkOrderServiceLine[]
  parts: readonly WorkOrderPartLine[]
  currency: string
  /** The templates of the company, by their id. */
  templates?: Map<string, ResolvedTaxTemplate>
  /** The default template of the company. */
  defaultTemplate?: ResolvedTaxTemplate | null
}): {
  servicesTotal: string
  partsTotal: string
  subtotal: string
  tax: string
  exclusiveTax: string
  total: string
  taxBreakdown: TaxBreakdownItem[]
} {
  const { currency } = input
  const templates = input.templates ?? new Map<string, ResolvedTaxTemplate>()
  const defaultTemplate = input.defaultTemplate ?? null

  const servicesTotal = sumMoney(
    input.services.map((service) => workOrderServiceTotal(service, currency)),
    currency,
  )
  const partsTotal = sumMoney(
    input.parts.map((part) => workOrderPartTotal(part, currency)),
    currency,
  )
  const subtotal = addMoney(servicesTotal, partsTotal, currency)

  const breakdowns: TaxBreakdownItem[][] = []
  for (const part of input.parts) {
    const lineTotal = workOrderPartTotal(part, currency)
    if (Number(lineTotal) <= 0) continue
    const template =
      (part.taxTemplateId ? templates.get(part.taxTemplateId) : undefined) ?? defaultTemplate
    const result = calculateItemTaxForCurrency(
      lineTotal,
      currency,
      template,
      false,
    )
    if (result.breakdown.length > 0) breakdowns.push(result.breakdown)
  }
  if (servicesTotal !== roundMoney('0', currency)) {
    const result = calculateItemTaxForCurrency(servicesTotal, currency, defaultTemplate, false)
    if (result.breakdown.length > 0) breakdowns.push(result.breakdown)
  }

  const breakdown = aggregateTaxBreakdownForCurrency(breakdowns, currency)
  const tax = sumMoney(
    breakdown.map((component) => String(component.amount)),
    currency,
  )
  const exclusiveTax = sumMoney(
    breakdown
      .filter((component) => !component.includedInPrice)
      .map((component) => String(component.amount)),
    currency,
  )

  return {
    servicesTotal,
    partsTotal,
    subtotal,
    tax,
    exclusiveTax,
    total: addMoney(subtotal, exclusiveTax, currency),
    taxBreakdown: breakdown,
  }
}
