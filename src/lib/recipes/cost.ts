/**
 * The cost of the lines of a recipe.
 *
 * The route of the recipe and the screen of the recipe read the same lines
 * with this module, so the cost the screen shows and the cost the route
 * answers are the same number.
 */

import { mulDivMoney, mulMoney, roundDecimal, sumMoney, type MoneyInput } from '@/lib/money'

/** A line of a recipe: the price of the ingredient and the waste of it. */
export interface RecipeCostLine {
  /** The price of one unit of the ingredient. */
  costPrice: MoneyInput
  /** The quantity of the ingredient the recipe needs. */
  quantity: MoneyInput
  /** The share of the quantity that is lost, as a percentage. */
  wastePercent: MoneyInput
}

/** The decimals of the share that is left of an ingredient. */
const SHARE_DECIMALS = 6

/**
 * The cost of one line of a recipe.
 *
 * The quantity that has to be bought is the quantity the recipe needs divided
 * by the share of it that is left after the waste, and the line costs what
 * that quantity costs. The division is one exact step: the share is written
 * as a decimal, so the line never carries the noise of a float.
 *
 * A waste of 100% leaves nothing of the ingredient: the quantity that has to
 * be bought is not finite. The line is then priced at the quantity the recipe
 * needs — the lowest finite amount — and the screen never falls over.
 */
export function recipeLineCost(line: RecipeCostLine, currency: string): string {
  const quantity = String(line.quantity ?? '0')
  const waste = Number(line.wastePercent ?? 0)
  if (!Number.isFinite(waste)) {
    return mulMoney(line.costPrice, quantity, currency)
  }

  // The share that is left of the ingredient, as an exact decimal.
  const remaining = roundDecimal((100 - waste) / 100, SHARE_DECIMALS)
  if (Number(remaining) <= 0) {
    return mulMoney(line.costPrice, quantity, currency)
  }

  return mulDivMoney(line.costPrice, quantity, remaining, currency)
}

/** The cost of every line of a recipe, added up at the decimals of the currency. */
export function recipeTotalCost(lines: readonly RecipeCostLine[], currency: string): string {
  return sumMoney(
    lines.map((line) => recipeLineCost(line, currency)),
    currency,
  )
}
