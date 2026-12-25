/**
 * Shared document tax recalculation utility
 * Centralizes the tax template resolution + per-item calculation pattern
 * used by work orders, restaurant orders, insurance estimates,
 * purchases, purchase orders, sales orders, layaways, and supplier quotations.
 *
 * The arithmetic is exact: the currency of the tenant decides the number of decimals
 * and every operation goes through the shared money module (owner decision 3).
 */

import { compareMoney, addMoney, roundMoney, sumMoney } from '@/lib/money'
import {
  calculateItemTaxForCurrency,
  aggregateTaxBreakdownForCurrency,
  type TaxBreakdownItem,
  type TaxBreakdownJson,
} from './tax-template'
import { getTenantCurrency } from './tenant-currency'
import {
  resolveTaxTemplatesForItems,
  getDefaultTaxTemplate,
  getDefaultPurchaseTaxTemplate,
  getEffectiveTaxTemplate,
  resolveTransactionTaxTemplate,
} from './tax-template-resolver'

// Accept any drizzle DB or transaction instance
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbLike = any

export interface LineItemInput {
  /** Item ID from the items table (null for services or non-inventory items) */
  itemId: string | null
  /** Line total (qty * unitPrice) before tax */
  lineTotal: number | string
}

export interface PerItemTaxResult {
  itemId: string | null
  /** The template the server priced the line with (review round 2, P1-1). */
  taxTemplateId: string | null
  taxRate: number       // effective combined rate as percentage
  taxAmount: number     // total tax for this line
  taxBreakdown: TaxBreakdownItem[] | null
  baseAmount: number    // amount before exclusive tax
  totalAmount: number   // baseAmount + exclusive taxes
}

export interface DocumentTaxResult {
  /** The currency of the tenant the document belongs to */
  currency: string
  /** Sum of line totals before tax */
  subtotal: number
  /** Total tax across all items */
  totalTax: number
  /** Aggregated tax breakdown for GL posting */
  taxBreakdown: TaxBreakdownItem[] | null
  /** Only exclusive tax (not included in prices) */
  exclusiveTax: number
  /** subtotal + exclusive tax */
  total: number
  /** Per-item tax details */
  perItemTax: PerItemTaxResult[]
}

export interface RecalculateOptions {
  /** 'sales' uses defaultTaxTemplate, 'purchase' uses defaultPurchaseTaxTemplate */
  type: 'sales' | 'purchase'
  /** Transaction-level template override ID (takes priority over item + default) */
  transactionTaxTemplateId?: string | null
  /**
   * Caller-supplied default template ID from an already-read or locked
   * `accounting_settings` snapshot. When provided (including `null`), skips
   * re-querying `accounting_settings` while preserving item-level template priority.
   */
  defaultTaxTemplateId?: string | null
  /** Customer or supplier tax exempt flag */
  taxExempt?: boolean
}

/**
 * The decimal text of a line total.
 *
 * A line total that was computed as a float (the legacy request shape) carries
 * representation noise below the sixth decimal; it is dropped here so the money module
 * can read the amount exactly. A line total that is already text is kept as it is.
 */
function amountText(value: number | string): string {
  if (typeof value === 'string') return value
  return String(Number(value.toFixed(6)))
}

/**
 * Recalculate tax for a document's line items using the tax template system.
 *
 * Resolution priority per item:
 * 1. Transaction-level template (if provided)
 * 2. Item-level template (from items.taxTemplateId)
 * 3. Default tenant template (sales or purchase based on type)
 * 4. null → zero tax
 */
export interface ExactDocumentTax {
  currency: string
  subtotal: string
  totalTax: string
  exclusiveTax: string
  total: string
  taxBreakdown: TaxBreakdownJson[] | null
  perItemTax: Array<{
    itemId: string | null
    taxTemplateId: string | null
    taxRate: number
    taxAmount: string
    taxBreakdown: TaxBreakdownJson[] | null
    baseAmount: string
    totalAmount: string
  }>
}

export function recalculateDocumentTax(
  db: DbLike, tenantId: string, lineItems: LineItemInput[], options: RecalculateOptions & { result: 'exact' },
): Promise<ExactDocumentTax>
export function recalculateDocumentTax(
  db: DbLike, tenantId: string, lineItems: LineItemInput[], options: RecalculateOptions,
): Promise<DocumentTaxResult>
export async function recalculateDocumentTax(
  db: DbLike,
  tenantId: string,
  lineItems: LineItemInput[],
  options: RecalculateOptions & { result?: 'exact' },
): Promise<DocumentTaxResult | ExactDocumentTax> {
  const { type, transactionTaxTemplateId, taxExempt = false } = options

  // The currency of the tenant decides the number of decimals of every amount below.
  const currency = await getTenantCurrency(db, tenantId)

  // 1. Resolve transaction-level template (if specified)
  const txTemplate = await resolveTransactionTaxTemplate(db, transactionTaxTemplateId, tenantId)

  // 2. Resolve default template based on document type (or caller-supplied snapshot)
  const defaultTemplate = txTemplate
    ? null // If transaction template is set, no need for default
    : options.defaultTaxTemplateId !== undefined
      ? await resolveTransactionTaxTemplate(db, options.defaultTaxTemplateId, tenantId)
      : type === 'purchase'
        ? await getDefaultPurchaseTaxTemplate(db, tenantId)
        : await getDefaultTaxTemplate(db, tenantId)

  // 3. Batch-resolve item-level templates (only if no transaction override)
  const itemIds = txTemplate
    ? [] // Transaction template overrides everything, skip item lookup
    : lineItems.map((li) => li.itemId).filter((id): id is string => !!id)
  const itemTemplateMap = itemIds.length > 0
    ? await resolveTaxTemplatesForItems(db, itemIds, tenantId)
    : new Map<string, null>()

  // 4. Calculate per-item tax
  const allBreakdowns: TaxBreakdownJson[][] = []
  const perItemTax: ExactDocumentTax['perItemTax'] = []
  const lineTotals: string[] = []

  for (const lineItem of lineItems) {
    const lineTotal = roundMoney(amountText(lineItem.lineTotal), currency)
    lineTotals.push(lineTotal)

    if (compareMoney(lineTotal, '0', currency) <= 0) {
      perItemTax.push({
        itemId: lineItem.itemId,
        taxTemplateId: null,
        taxRate: 0,
        taxAmount: roundMoney('0', currency),
        taxBreakdown: null,
        baseAmount: lineTotal,
        totalAmount: lineTotal,
      })
      continue
    }

    // Resolution: transaction template > item template > default template
    const template = txTemplate
      || getEffectiveTaxTemplate(itemTemplateMap, lineItem.itemId, defaultTemplate)

    const taxResult = calculateItemTaxForCurrency(lineTotal, currency, template, taxExempt, 'exact')

    if (taxResult.breakdown.length > 0) {
      allBreakdowns.push(taxResult.breakdown)
    }

    perItemTax.push({
      itemId: lineItem.itemId,
      taxTemplateId: template?.id ?? null,
      taxRate: taxResult.effectiveRate,
      taxAmount: taxResult.totalTax,
      taxBreakdown: taxResult.breakdown.length > 0 ? taxResult.breakdown : null,
      baseAmount: taxResult.baseAmount,
      totalAmount: taxResult.totalAmount,
    })
  }

  const subtotal = sumMoney(lineTotals, currency)
  const taxBreakdown = allBreakdowns.length > 0
    ? aggregateTaxBreakdownForCurrency(allBreakdowns, currency, 'exact')
    : null

  // Only exclusive tax is added to total (inclusive is already in subtotal)
  const exclusiveTax = sumMoney(
    (taxBreakdown || [])
      .filter((item) => !item.includedInPrice)
      .map((item) => String(item.amount)),
    currency,
  )
  const totalTax = sumMoney(
    (taxBreakdown || []).map((item) => String(item.amount)),
    currency,
  )
  const total = addMoney(subtotal, exclusiveTax, currency)

  if (options.result === 'exact') {
    return { currency, subtotal, totalTax, taxBreakdown, exclusiveTax, total, perItemTax }
  }
  const numeric = (rows: TaxBreakdownJson[] | null) =>
    rows?.map(row => ({ ...row, amount: Number(row.amount) })) ?? null
  return {
    currency,
    subtotal: Number(subtotal),
    totalTax: Number(totalTax),
    taxBreakdown: numeric(taxBreakdown),
    exclusiveTax: Number(exclusiveTax),
    total: Number(total),
    perItemTax: perItemTax.map(line => ({
      ...line, taxAmount: Number(line.taxAmount), baseAmount: Number(line.baseAmount),
      totalAmount: Number(line.totalAmount), taxBreakdown: numeric(line.taxBreakdown),
    })),
  }
}
