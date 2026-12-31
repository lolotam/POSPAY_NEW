/**
 * The persisted historical cost of the sale lines the profitability reports read
 * (specs/018-units-of-measure FR-037 and FR-109, specs/028-fifo-cogs FR-062).
 *
 * Both reports share these expressions, so the same signed line is counted once:
 * a sale line carries its saved `line_cogs` (a stored zero is a known zero, not a
 * missing cost); a return line carries the `returned_cogs` it reversed and takes
 * the opposite sign; and the quantity is the saved base quantity when the line
 * has one, else its commercial quantity. A saved cost is never repriced from the
 * current catalogue price. A line with no saved cost at all (the legacy shape)
 * keeps the earlier estimate of its quantity at the current catalogue cost,
 * apart from the recognized money.
 */

import { sql } from 'drizzle-orm'
import { items, saleItems } from '@/lib/db/schema'
import { roundMoney, subMoney, sumMoney } from '@/lib/money'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'

/** The signed quantity of the group: the saved base quantity when present, else the commercial quantity. */
export const profitQuantitySql = sql<string>`SUM(CAST(COALESCE(${saleItems.baseQuantity}, ${saleItems.quantity}) AS numeric))`

/** The signed revenue of the group: a return line carries its negative total. */
export const profitRevenueSql = sql<string>`SUM(CAST(${saleItems.total} AS numeric))`

/**
 * The signed cost of the group. A saved cost follows the direction of the line:
 * a line with a negative quantity reverses its saved cost too. A line with no
 * saved cost (both columns NULL) keeps the legacy estimate of its quantity at
 * the item's current cost price.
 */
export const profitCostSql = sql<string>`SUM(CASE
    WHEN ${saleItems.returnedCogs} IS NOT NULL OR ${saleItems.lineCogs} IS NOT NULL THEN
      CASE WHEN CAST(${saleItems.quantity} AS numeric) < 0
        THEN -COALESCE(CAST(${saleItems.returnedCogs} AS numeric), CAST(${saleItems.lineCogs} AS numeric))
        ELSE COALESCE(CAST(${saleItems.returnedCogs} AS numeric), CAST(${saleItems.lineCogs} AS numeric))
      END
    ELSE CAST(COALESCE(${saleItems.baseQuantity}, ${saleItems.quantity}) AS numeric) * CAST(COALESCE(${items.costPrice}, '0') AS numeric)
  END)`

/**
 * The signed stored-cost subtotal of the group: the same signed expression as
 * {@link profitCostSql}, counted only for the lines that carry a saved cost in
 * either column. A measured zero stays a recognized line.
 */
export const profitRecognizedCostSql = sql<string>`SUM(CASE
    WHEN ${saleItems.returnedCogs} IS NOT NULL OR ${saleItems.lineCogs} IS NOT NULL THEN
      CASE WHEN CAST(${saleItems.quantity} AS numeric) < 0
        THEN -COALESCE(CAST(${saleItems.returnedCogs} AS numeric), CAST(${saleItems.lineCogs} AS numeric))
        ELSE COALESCE(CAST(${saleItems.returnedCogs} AS numeric), CAST(${saleItems.lineCogs} AS numeric))
      END
    ELSE 0
  END)`

/** The legacy estimate of the group: only the lines with no saved cost at all (both columns NULL). */
export const profitEstimatedCostSql = sql<string>`SUM(CASE
    WHEN ${saleItems.returnedCogs} IS NULL AND ${saleItems.lineCogs} IS NULL THEN
      CAST(COALESCE(${saleItems.baseQuantity}, ${saleItems.quantity}) AS numeric) * CAST(COALESCE(${items.costPrice}, '0') AS numeric)
    ELSE 0
  END)`

/** How many lines of the group carry a saved cost, and how many are legacy lines without one. */
export const profitRecognizedLineCountSql = sql<string>`SUM(CASE
    WHEN ${saleItems.returnedCogs} IS NOT NULL OR ${saleItems.lineCogs} IS NOT NULL THEN 1 ELSE 0 END)`

export const profitEstimatedLineCountSql = sql<string>`SUM(CASE
    WHEN ${saleItems.returnedCogs} IS NULL AND ${saleItems.lineCogs} IS NULL THEN 1 ELSE 0 END)`

export type CostAvailability = 'recognized' | 'estimated' | 'mixed'

export interface RawCostAvailability {
  recognizedCost?: string | number | null
  estimatedCost?: string | number | null
  recognizedLines?: string | number | null
  estimatedLines?: string | number | null
}

/** Classified by the presence of its contributing lines, never by whether an amount is zero. */
function availabilityOf(recognizedLines: unknown, estimatedLines: unknown): CostAvailability | null {
  const recognized = Number(recognizedLines ?? 0) > 0
  const estimated = Number(estimatedLines ?? 0) > 0
  if (recognized && estimated) return 'mixed'
  if (recognized) return 'recognized'
  if (estimated) return 'estimated'
  return null
}

/** One group: each subtotal rounded once at the currency's decimals. */
export function costAvailabilityOf(row: RawCostAvailability, currency: string): {
  recognizedCost: number
  estimatedCost: number
  costAvailability: CostAvailability | null
} {
  return {
    recognizedCost: moneyNumber(roundMoney(row.recognizedCost ?? '0', currency), currency),
    estimatedCost: moneyNumber(roundMoney(row.estimatedCost ?? '0', currency), currency),
    costAvailability: availabilityOf(row.recognizedLines, row.estimatedLines),
  }
}

/** A rollup over raw group subtotals: summed exactly, rounded once at the currency's decimals. An empty rollup is unclassified. */
export function costAvailabilityTotals(rows: readonly RawCostAvailability[], currency: string): {
  recognizedCost: number
  estimatedCost: number
  costAvailability: CostAvailability | null
} {
  const recognized = sumMoney(rows.map((row) => String(row.recognizedCost ?? '0')), currency)
  const estimated = sumMoney(rows.map((row) => String(row.estimatedCost ?? '0')), currency)
  const recognizedLines = rows.reduce((count, row) => count + Number(row.recognizedLines ?? 0), 0)
  const estimatedLines = rows.reduce((count, row) => count + Number(row.estimatedLines ?? 0), 0)
  return {
    recognizedCost: moneyNumber(recognized, currency),
    estimatedCost: moneyNumber(estimated, currency),
    costAvailability: availabilityOf(recognizedLines, estimatedLines),
  }
}

/**
 * The group's quantity (not money: it keeps its own precision) and its money,
 * rounded once at the tenant's currency decimals.
 */
export function profitTotals(
  line: {
    quantity?: string | number | null
    revenue?: string | number | null
    cost?: string | number | null
  },
  currency: string,
): { quantity: number; revenue: number; cost: number; profit: number } {
  const revenue = roundMoney(line.revenue ?? '0', currency)
  const cost = roundMoney(line.cost ?? '0', currency)
  return {
    quantity: Math.round(Number(line.quantity ?? 0) * 1000) / 1000,
    revenue: moneyNumber(revenue, currency),
    cost: moneyNumber(cost, currency),
    profit: moneyNumber(subMoney(revenue, cost, currency), currency),
  }
}
