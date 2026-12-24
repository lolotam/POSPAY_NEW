/**
 * The cost of the lines of a recipe.
 *
 * The route of the recipe and the screen of the recipe read the same lines
 * with this module, so the cost the screen shows and the cost the route
 * answers are the same number.
 */

import { mulDivMoney, mulMoney, roundDecimal, subMoney, sumMoney, fromMinor, toMinor, type MoneyInput } from '@/lib/money'
import { parseExactDecimal, pow10 } from '@/lib/uom/decimal'
import { roundHalfUpRatio } from '@/lib/uom/money'

/** A line of a recipe: the price of the ingredient and the waste of it. */
export interface RecipeCostLine {
  /** The price of one unit of the ingredient. */
  costPrice: MoneyInput
  /** The quantity of the ingredient the recipe needs. */
  quantity: MoneyInput
  /** The share of the quantity that is lost, as a percentage. */
  wastePercent: MoneyInput
  /**
   * Station 6.1: the exact stored base equivalent of the quantity
   * (numeric(32,13)) when the line carries a resolved unit snapshot. When it
   * is present the line is priced on it exactly (FR-078); a legacy unresolved
   * line keeps `baseQuantity` absent and is priced on the entered quantity.
   */
  baseQuantity?: MoneyInput | null
}

/** The decimals of the quantity of an ingredient (the column of the line). */
const QUANTITY_DECIMALS = 4

/** The decimals of the waste of an ingredient (the column of the line). */
const WASTE_DECIMALS = 2

/**
 * The exact cost of a line that carries a resolved base quantity (FR-078,
 * FR-079): the stored base equivalent valued at the base-unit cost with the
 * waste share of the line applied exactly once, rounded once at the decimals
 * of the currency:
 *
 *     cost = costPrice × baseQuantity × 100 / (100 − waste)
 *
 * The stored base equivalent is the physical quantity the line entered, before
 * the waste share, so the waste is applied here and nowhere else. A waste of
 * 100% (or beyond) leaves nothing of the ingredient to buy: the line is priced
 * at the exact base quantity, the way the column-precision path prices it at
 * the entered quantity. An unreadable stored value falls back to the
 * column-precision calculation instead of failing the read.
 */
function exactBaseQuantityLineCost(line: RecipeCostLine, currency: string): string | null {
  let baseCoefficient: bigint
  let baseScale: number
  let wasteCoefficient: bigint
  let wasteScale: number
  try {
    const base = parseExactDecimal(line.baseQuantity, {
      allowNegative: false,
      allowZero: true,
      maxIntegerDigits: 19,
      maxScale: 13,
    })
    baseCoefficient = base.coefficient
    baseScale = base.scale
    const waste = parseExactDecimal(line.wastePercent ?? '0', {
      allowNegative: true,
      allowZero: true,
      maxIntegerDigits: 5,
      maxScale: 6,
    })
    wasteCoefficient = waste.coefficient
    wasteScale = waste.scale
  } catch {
    return null
  }
  const costMinor = toMinor(line.costPrice, currency)
  const baseDenominator = pow10(baseScale)
  const wasteDenominator = pow10(wasteScale)
  const remainder = wasteDenominator * BigInt(100) - wasteCoefficient
  if (remainder <= BigInt(0)) {
    return fromMinor(roundHalfUpRatio(costMinor * baseCoefficient, baseDenominator), currency)
  }
  const minor = roundHalfUpRatio(
    costMinor * baseCoefficient * BigInt(100) * wasteDenominator,
    baseDenominator * remainder,
  )
  return fromMinor(minor, currency)
}

/**
 * The cost of one line of a recipe.
 *
 * The quantity that has to be bought is the quantity the recipe needs divided
 * by the share of it that is left after the waste, and the line costs what
 * that quantity costs.
 *
 * Station 6.1: a line that carries a resolved base quantity is priced exactly
 * on it (see `exactBaseQuantityLineCost`); a legacy unresolved line keeps the
 * column-precision calculation below.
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
  if (line.baseQuantity != null) {
    const exact = exactBaseQuantityLineCost(line, currency)
    if (exact !== null) return exact
  }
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
