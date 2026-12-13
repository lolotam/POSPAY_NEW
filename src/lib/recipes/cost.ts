/**
 * The cost of the lines of a recipe.
 *
 * The route of the recipe and the screen of the recipe read the same lines
 * with this module, so the cost the screen shows and the cost the route
 * answers are the same number.
 */

import { mulDivMoney, mulMoney, roundDecimal, subMoney, sumMoney, type MoneyInput } from '@/lib/money'

/** A line of a recipe: the price of the ingredient and the waste of it. */
export interface RecipeCostLine {
  /** The price of one unit of the ingredient. */
  costPrice: MoneyInput
  /** The quantity of the ingredient the recipe needs. */
  quantity: MoneyInput
  /** The share of the quantity that is lost, as a percentage. */
  wastePercent: MoneyInput
}

/** The decimals of the quantity of an ingredient (the column of the line). */
const QUANTITY_DECIMALS = 4

/** The decimals of the waste of an ingredient (the column of the line). */
const WASTE_DECIMALS = 2

/**
 * The cost of one line of a recipe.
 *
 * The quantity that has to be bought is the quantity the recipe needs divided
 * by the share of it that is left after the waste, and the line costs what
 * that quantity costs.
 *
 * The waste is worked out on exact decimals, never on floats (review round 2,
 * P1-3): the float of a waste of 0.1% is `0.9990000000000001`, a value with
 * more digits than a decimal can hold exactly, and the money module refuses
 * it. The line is worked out as one exact step instead:
 *
 *     cost = costPrice x quantity x 100 / (100 - waste)
 *
 * The numerator and the denominator are exact decimals: the quantity is read
 * at the decimals of its column, the waste at the decimals of its column, and
 * the difference of 100 and the waste is exact at the decimals of the
 * currency.
 *
 * A waste of 100% leaves nothing of the ingredient: the quantity that has to
 * be bought is not finite. The line is then priced at the quantity the recipe
 * needs — the lowest finite amount — and the screen never falls over.
 */
export function recipeLineCost(line: RecipeCostLine, currency: string): string {
  const quantity = roundDecimal(line.quantity ?? '0', QUANTITY_DECIMALS)
  const waste = roundDecimal(line.wastePercent ?? '0', WASTE_DECIMALS)

  // What is left of the hundred percent, as an exact decimal. A waste that is
  // not a number (or not finite) leaves the whole quantity.
  const remainder = subMoney('100', waste, currency)
  if (!Number.isFinite(Number(remainder)) || Number(remainder) <= 0) {
    return mulMoney(line.costPrice, quantity, currency)
  }

  // The numerator is the quantity scaled by the hundred percent, so the
  // division happens in one exact step and is rounded once.
  const numerator = mulMoney(quantity, '100', currency)

  return mulDivMoney(line.costPrice, numerator, remainder, currency)
}

/** The cost of every line of a recipe, added up at the decimals of the currency. */
export function recipeTotalCost(lines: readonly RecipeCostLine[], currency: string): string {
  return sumMoney(
    lines.map((line) => recipeLineCost(line, currency)),
    currency,
  )
}
