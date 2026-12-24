/**
 * Station 6.1 — the shared consumption engine (plan §5.7, FR-077–FR-084).
 *
 * Recipes and waste are the two consumption contexts of the station. This
 * module:
 *
 *   1. parses an entered consumption quantity at the exact four-decimal input
 *      precision of the recipe ingredient column (FR-080),
 *   2. resolves the compatible consumption mapping of a line into a full unit
 *      snapshot (FR-077, FR-084 — a unit label alone never invents a
 *      conversion between incompatible measurements),
 *   3. converts the entered quantity into its exact physical base equivalent
 *      with the recipe yield, portions and waste applied exactly once
 *      (plan §5.7), and
 *   4. plans the physical demand: exact sums grouped by company, posting
 *      location, item and direction, with the numeric(12,3) inventory
 *      precision checked once per grouped movement (plan §3.5).
 *
 * Every refusal carries the stable contract of `./errors`; no quantity is ever
 * rounded before the single per-group precision boundary.
 */

import {
  DecimalParseError,
  exactDecimalToString,
  formatConversionFactor,
  formatQuantityIncrement,
  formatScaledFixed,
  parseConversionFactor,
  parseExactDecimal,
  parseQuantityIncrement,
  pow10,
} from './decimal'
import { uomError } from './errors'
import {
  assertQuantityIncrement,
  exactRatioOfDecimal,
  formatBaseQuantity,
  reduceRatio,
  requireInventoryQuantity,
  sumExactQuantities,
} from './quantity'
import { amountFromMinor, minorFromAmount, roundHalfUpRatio } from './money'
import { isValidUuid, parseUnitVersion } from './snapshot'
import type { UomQueryable } from './resolve'
import type { ExactDecimal, ExactRatio } from './types'

/** The ingredient input precision: numeric(12,4) (FR-080). */
const INPUT_INTEGER_DIGITS = 8
const INPUT_SCALE = 4

/** The base-equivalent column precision: numeric(32,13). */
const BASE_SCALE = 13
const BASE_INTEGER_DIGITS = 19

const ZERO = BigInt(0)
const HUNDRED = BigInt(100)

/**
 * Any queryable the consumption engine reads through: a raw pool client with
 * `query(text, params)`, or a drizzle database whose session keeps that
 * transaction client on `_.session.client` — both node-postgres and PGlite
 * expose it there (the same escape `purchaseTransaction` uses).
 */
export interface UomDbClient {
  readonly _?: unknown
  readonly query?: unknown
}

/** The full unit snapshot of one resolved consumption line. */
export interface ConsumptionUnitSnapshot {
  itemUnitId: string
  unitId: string
  unitCode: string
  unitNameEn: string
  unitNameAr: string
  quantity: string
  conversionFactor: string
  baseQuantity: string
  baseUnitCode: string
  unitVersion: number
  quantityIncrement: string
  baseRatio: ExactRatio
}

export interface ResolveConsumptionLineInput {
  itemId: string
  quantity: string | number
  itemUnitId?: string | null
  unit?: string | null
  unitCode?: string | null
  conversionFactor?: string | number | null
  baseQuantity?: string | number | null
  unitVersion?: number | null
  uomContractVersion?: string | null
}

/** One physical demand of a recipe or waste line, before grouping. */
export interface IngredientConsumptionContribution {
  itemId: string
  warehouseId: string
  lineRef?: string
  direction: 'deduct' | 'restore'
  quantity: string | number
  conversionFactor?: string | number | null
  baseQuantity?: string | number | null
  itemUnitId?: string | null
  orderedPortions?: string | number
  recipeYield?: string | number
  wastePercentage?: string | number
  /** Whole-item units only: a fractional grouped total refuses (UOM_QTY_NOT_DIVISIBLE). */
  whole?: boolean
}

/** One grouped physical movement of the plan, at the inventory precision. */
export interface PlannedConsumptionLine {
  itemId: string
  warehouseId: string
  direction: 'deduct' | 'restore'
  baseRatio: ExactRatio
  baseQuantityMills: bigint
  baseQuantityText: string
}

export interface ConsumptionPlanResult {
  groups: PlannedConsumptionLine[]
  lockItemIds: string[]
  stockPairs: Array<{ itemId: string; warehouseId: string }>
}

interface ConsumptionMappingSqlRow {
  id: string
  item_id: string
  unit_id: string
  conversion_factor: string
  quantity_increment: string
  is_base: boolean
  allow_consumption: boolean
  is_active: boolean
  version: number
  unit_code: string
  unit_name_en: string
  unit_name_ar: string
  unit_active: boolean
}

const MAPPING_SELECT = `
  SELECT m.id, m.item_id, m.unit_id,
         m.conversion_factor::text AS conversion_factor,
         m.quantity_increment::text AS quantity_increment,
         m.is_base, m.allow_consumption, m.is_active, m.version,
         u.code AS unit_code, u.name_en AS unit_name_en, u.name_ar AS unit_name_ar,
         u.is_active AS unit_active
  FROM item_units m
  JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
`

function queryableOf(client: UomDbClient): UomQueryable {
  const direct = client as { query?: unknown }
  if (typeof direct.query === 'function') {
    return client as unknown as UomQueryable
  }
  const session = (client as { _?: { session?: unknown } })._?.session
  const nested = (session as { client?: unknown } | undefined)?.client
  if (nested && typeof (nested as { query?: unknown }).query === 'function') {
    return nested as UomQueryable
  }
  throw new Error('The consumption engine requires a raw transaction client or a drizzle database session')
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Parses the entered quantity of a consumption line: positive, exact, at the
 * numeric(12,4) input precision of the ingredient column (FR-080). A value
 * with more decimals is not storable exactly and is refused before any
 * conversion; the sign and shape refusals keep the stable codes.
 */
function parseConsumptionDecimal(value: string | number): ExactDecimal {
  let parsed: ExactDecimal
  try {
    parsed = parseExactDecimal(value, {
      allowNegative: false,
      allowZero: false,
      maxIntegerDigits: INPUT_INTEGER_DIGITS,
      maxScale: INPUT_SCALE,
    })
  } catch (error) {
    if (error instanceof DecimalParseError) {
      if (error.reason === 'SCALE') {
        throw uomError('UOM_QTY_NOT_REPRESENTABLE', 'The quantity carries more decimals than the four-decimal ingredient input precision')
      }
      if (error.reason === 'RANGE') {
        throw uomError('UOM_QTY_OVERFLOW')
      }
    }
    throw uomError('UOM_QTY_INVALID')
  }
  return parsed
}

/** Parses the entered quantity of a consumption line as an exact rational. */
export function parseConsumptionQuantity(value: string | number): ExactRatio {
  return exactRatioOfDecimal(parseConsumptionDecimal(value))
}

/** Formats an exact base quantity at the numeric(32,13) scale of the column. */
export function formatConsumptionBaseQuantity(ratio: ExactRatio): string {
  const negativeDenominator = ratio.denominator < ZERO
  const numerator = negativeDenominator ? -ratio.numerator : ratio.numerator
  const denominator = negativeDenominator ? -ratio.denominator : ratio.denominator
  if (numerator < ZERO) {
    throw uomError('UOM_QTY_INVALID', 'A base quantity must not be negative')
  }
  const scaled = numerator * pow10(BASE_SCALE)
  if (scaled % denominator !== ZERO) {
    throw uomError('UOM_QTY_NOT_REPRESENTABLE')
  }
  const scaledValue = scaled / denominator
  if ((scaledValue / pow10(BASE_SCALE)).toString().length > BASE_INTEGER_DIGITS) {
    throw uomError('UOM_QTY_NOT_REPRESENTABLE')
  }
  return formatScaledFixed(scaledValue, BASE_SCALE)
}

/** Parses a bounded nonnegative share (portions, yield, waste percentage). */
function parseShare(value: string | number): ExactDecimal {
  try {
    return parseExactDecimal(value, {
      allowNegative: false,
      allowZero: true,
      maxIntegerDigits: 12,
      maxScale: 6,
    })
  } catch {
    throw uomError('UOM_QTY_INVALID')
  }
}

/**
 * Applies the recipe multipliers of one consumption line to a per-batch base
 * ratio (plan §5.7):
 *
 *     perBatchRatio × orderedPortions / recipeYield × 100 / (100 − wastePercentage)
 *
 * The yield, portion and waste rules each apply exactly once; the result stays
 * an exact rational until the grouped inventory precision check. A negative or
 * malformed share refuses in `parseShare`, a zero portions or yield value and
 * a waste percentage of 100% or more refuse here.
 */
function applyRecipeMultipliers(
  perBatchRatio: ExactRatio,
  params: {
    orderedPortions?: string | number
    recipeYield?: string | number
    wastePercentage?: string | number
  },
): ExactRatio {
  const portions = exactRatioOfDecimal(parseShare(params.orderedPortions ?? 1))
  const recipeYield = exactRatioOfDecimal(parseShare(params.recipeYield ?? 1))
  const waste = exactRatioOfDecimal(parseShare(params.wastePercentage ?? 0))
  if (portions.numerator === ZERO) {
    throw uomError('UOM_QTY_INVALID', 'The ordered portions must be positive')
  }
  if (recipeYield.numerator === ZERO) {
    throw uomError('UOM_QTY_INVALID', 'The recipe yield must be positive')
  }
  if (waste.numerator >= waste.denominator * HUNDRED) {
    throw uomError('UOM_DEFINITION_INVALID', 'The waste percentage must stay below 100')
  }
  let total = reduceRatio(
    perBatchRatio.numerator * portions.numerator,
    perBatchRatio.denominator * portions.denominator,
  )
  total = reduceRatio(total.numerator * recipeYield.denominator, total.denominator * recipeYield.numerator)
  // × 100 / (100 − wastePercentage), as one exact rational step.
  const multiplierNumerator = HUNDRED * waste.denominator
  const multiplierDenominator = HUNDRED * waste.denominator - waste.numerator
  return reduceRatio(total.numerator * multiplierNumerator, total.denominator * multiplierDenominator)
}

/**
 * The exact physical demand of one contribution (plan §5.7):
 *
 *     quantity × conversionFactor × orderedPortions / recipeYield
 *       × 100 / (100 − wastePercentage)
 */
export function calculateConsumptionBaseRatio(params: {
  quantity: string | number
  conversionFactor: string | number
  orderedPortions?: string | number
  recipeYield?: string | number
  wastePercentage?: string | number
}): ExactRatio {
  const quantity = parseConsumptionQuantity(params.quantity)
  const factor = parseConversionFactor(params.conversionFactor)
  const perBatchRatio = reduceRatio(quantity.numerator * factor.scaled9, quantity.denominator * pow10(9))
  return applyRecipeMultipliers(perBatchRatio, {
    orderedPortions: params.orderedPortions,
    recipeYield: params.recipeYield,
    wastePercentage: params.wastePercentage,
  })
}

/**
 * The exact cost of a base quantity valued at the base-unit cost of the
 * currency: one exact rational product, rounded once, half-up, at the minor
 * unit of the currency (FR-078).
 */
export function calculateConsumptionCost(
  baseRatio: ExactRatio,
  baseUnitCost: string | number,
  currency: string,
): { amount: string; minor: bigint } {
  const costMinor = minorFromAmount(baseUnitCost, currency)
  const minor = roundHalfUpRatio(baseRatio.numerator * costMinor, baseRatio.denominator)
  return { minor, amount: amountFromMinor(minor, currency) }
}

function assertConsumptionContractVersion(value: string | number | null | undefined): void {
  if (value == null) return
  const version = typeof value === 'number' ? value : Number(value.trim())
  if (!Number.isInteger(version) || version !== 1) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The only supported uomContractVersion is the integer 1')
  }
}

/** The first non-empty unit label of the line, trimmed. */
function consumptionLabel(
  unitCode: string | null | undefined,
  unit: string | null | undefined,
): string {
  for (const candidate of [unitCode, unit]) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate.trim()
  }
  return ''
}

function parseBaseQuantityAssertion(value: string | number): ExactRatio {
  let parsed: ExactDecimal
  try {
    parsed = parseExactDecimal(value, {
      allowNegative: false,
      allowZero: true,
      maxIntegerDigits: BASE_INTEGER_DIGITS,
      maxScale: BASE_SCALE,
    })
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The base quantity assertion must be an exact decimal text')
  }
  return exactRatioOfDecimal(parsed)
}

function ratiosEqual(left: ExactRatio, right: ExactRatio): boolean {
  const first = reduceRatio(left.numerator, left.denominator)
  const second = reduceRatio(right.numerator, right.denominator)
  return first.numerator === second.numerator && first.denominator === second.denominator
}

/**
 * Parses the stored base quantity of a historical contribution: a strictly
 * positive exact decimal at the numeric(32,13) scale. Zero, a negative value
 * and a malformed text refuse through UOM_SNAPSHOT_INVALID.
 */
function storedBaseQuantityRatio(value: string | number): ExactRatio {
  let parsed: ExactDecimal
  try {
    parsed = parseExactDecimal(value, {
      allowNegative: false,
      allowZero: false,
      maxIntegerDigits: BASE_INTEGER_DIGITS,
      maxScale: BASE_SCALE,
    })
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The stored base quantity must be a positive exact decimal')
  }
  return exactRatioOfDecimal(parsed)
}

/**
 * Resolves one consumption line into its full unit snapshot (FR-077).
 *
 * An explicit `itemUnitId` selects the mapping itself; a non-empty unit label
 * must name a unit the item actually maps, and is never completed by an
 * inferred density or by the base unit (FR-084). Without either, the line
 * resolves on the item's active base unit. The result carries the exact base
 * equivalent at the numeric(32,13) scale and refuses every client assertion
 * (factor, version, base quantity) that disagrees with the authoritative
 * mapping.
 */
export async function resolveConsumptionLineSnapshot(
  client: UomDbClient,
  tenantId: string,
  input: ResolveConsumptionLineInput,
): Promise<ConsumptionUnitSnapshot> {
  const queryable = queryableOf(client)
  assertConsumptionContractVersion(input.uomContractVersion)
  const quantity = parseConsumptionDecimal(input.quantity)
  if (!isValidUuid(tenantId)) {
    throw uomError('UOM_REFERENCE_INVALID', 'The company scope is not a valid identifier')
  }
  if (!isValidUuid(input.itemId)) {
    throw uomError('UOM_REFERENCE_INVALID', 'The item is not a valid identifier')
  }
  const itemRows = await queryable.query<{ id: string; is_active: boolean }>(
    'SELECT id, is_active FROM items WHERE tenant_id = $1 AND id = $2',
    [tenantId, input.itemId],
  )
  const item = itemRows.rows[0]
  if (!item || !item.is_active) throw uomError('UOM_REFERENCE_INVALID')

  let row: ConsumptionMappingSqlRow
  if (input.itemUnitId != null) {
    if (!isValidUuid(input.itemUnitId)) throw uomError('UOM_REFERENCE_INVALID')
    const result = await queryable.query<ConsumptionMappingSqlRow>(
      `${MAPPING_SELECT} WHERE m.tenant_id = $1 AND m.id = $2`,
      [tenantId, input.itemUnitId],
    )
    const found = result.rows[0]
    if (!found) throw uomError('UOM_REFERENCE_INVALID')
    if (found.item_id.toLowerCase() !== input.itemId.toLowerCase()) {
      throw uomError('UOM_ITEM_MISMATCH')
    }
    row = found
  } else {
    const label = consumptionLabel(input.unitCode, input.unit)
    if (label !== '') {
      // A label may only name a unit the item maps; a compatible mapping is
      // never inferred from the measurement dimension (FR-084).
      const result = await queryable.query<ConsumptionMappingSqlRow>(
        `${MAPPING_SELECT}
         WHERE m.tenant_id = $1 AND m.item_id = $2 AND lower(btrim(u.code)) = lower(btrim($3))`,
        [tenantId, input.itemId, label],
      )
      const found = result.rows[0]
      if (!found) throw uomError('UOM_INCOMPATIBLE_UNIT')
      row = found
    } else {
      const result = await queryable.query<ConsumptionMappingSqlRow>(
        `${MAPPING_SELECT}
         WHERE m.tenant_id = $1 AND m.item_id = $2 AND m.is_base AND m.is_active
         ORDER BY m.id
         LIMIT 1`,
        [tenantId, input.itemId],
      )
      const found = result.rows[0]
      if (!found) throw uomError('UOM_INCOMPATIBLE_UNIT')
      row = found
    }
  }

  if (!row.is_active || !row.unit_active) throw uomError('UOM_UNIT_INACTIVE')
  if (!row.allow_consumption) throw uomError('UOM_CONTEXT_NOT_ALLOWED')
  const factor = parseConversionFactor(row.conversion_factor)
  if (input.conversionFactor != null) {
    const asserted = parseConversionFactor(input.conversionFactor)
    if (asserted.scaled9 !== factor.scaled9) throw uomError('UOM_FACTOR_MISMATCH')
  }
  const increment = parseQuantityIncrement(row.quantity_increment)
  if (input.unitVersion != null) {
    const expected = parseUnitVersion(input.unitVersion)
    if (expected !== Number(row.version)) throw uomError('UOM_CONFIG_STALE')
  }
  assertQuantityIncrement(quantity, increment)

  const quantityRatio = exactRatioOfDecimal(quantity)
  const factorRatio = reduceRatio(factor.scaled9, pow10(9))
  const baseRatio = reduceRatio(
    quantityRatio.numerator * factorRatio.numerator,
    quantityRatio.denominator * factorRatio.denominator,
  )
  const baseQuantity = formatConsumptionBaseQuantity(baseRatio)
  if (input.baseQuantity != null) {
    if (!ratiosEqual(parseBaseQuantityAssertion(input.baseQuantity), baseRatio)) {
      throw uomError('UOM_BASE_QTY_MISMATCH')
    }
  }

  const baseRows = await queryable.query<{ code: string }>(
    `SELECT u.code FROM item_units m
     JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
     WHERE m.tenant_id = $1 AND m.item_id = $2 AND m.is_base AND m.is_active AND u.is_active
     ORDER BY m.id
     LIMIT 1`,
    [tenantId, input.itemId],
  )
  const baseUnitCode = (baseRows.rows[0]?.code ?? row.unit_code).trim()

  return {
    itemUnitId: row.id,
    unitId: row.unit_id,
    unitCode: row.unit_code.trim(),
    unitNameEn: row.unit_name_en,
    unitNameAr: row.unit_name_ar,
    quantity: exactDecimalToString(quantity),
    conversionFactor: formatConversionFactor(factor),
    baseQuantity,
    baseUnitCode,
    unitVersion: Number(row.version),
    quantityIncrement: formatQuantityIncrement(increment),
    baseRatio,
  }
}

/**
 * Plans the physical demand of consumption contributions (plan §3.5, §5.7).
 *
 * Contributions without any unit evidence — no mapping, no base quantity and
 * no factor — are refused: a posting never guesses a physical equivalent
 * (FR-084). Every contribution converts exactly, the exact sums group
 * strictly by item, posting location and direction (opposite directions are
 * never netted), and the numeric(12,3) inventory precision is checked once
 * per grouped total: two 2.5000 g contributions plan 0.005 kg together and
 * one alone refuses with UOM_QTY_NOT_REPRESENTABLE. The item and stock lock
 * sets are deterministic and sorted per `docs/pospay/LOCK_ORDER.md` (11a,
 * 11c).
 */
export function planIngredientConsumption(
  contributions: readonly IngredientConsumptionContribution[],
): ConsumptionPlanResult {
  interface ConsumptionGroup {
    itemId: string
    warehouseId: string
    direction: 'deduct' | 'restore'
    ratios: ExactRatio[]
    whole: boolean
  }
  const groups = new Map<string, ConsumptionGroup>()
  for (const contribution of contributions) {
    if (
      contribution.itemUnitId == null
      && contribution.baseQuantity == null
      && contribution.conversionFactor == null
    ) {
      throw uomError('UOM_INCOMPATIBLE_UNIT', 'A historical line without a unit mapping or a base quantity cannot be planned')
    }
    let baseRatio: ExactRatio
    if (contribution.baseQuantity != null) {
      // A historical line converts from its stored base equivalent; the
      // recipe multipliers still apply exactly once here, never twice.
      baseRatio = applyRecipeMultipliers(storedBaseQuantityRatio(contribution.baseQuantity), {
        orderedPortions: contribution.orderedPortions,
        recipeYield: contribution.recipeYield,
        wastePercentage: contribution.wastePercentage,
      })
    } else if (contribution.conversionFactor != null) {
      baseRatio = calculateConsumptionBaseRatio({
        quantity: contribution.quantity,
        conversionFactor: contribution.conversionFactor,
        orderedPortions: contribution.orderedPortions,
        recipeYield: contribution.recipeYield,
        wastePercentage: contribution.wastePercentage,
      })
    } else if (contribution.itemUnitId != null) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Stored unit snapshot is missing conversion data')
    } else {
      throw uomError('UOM_INCOMPATIBLE_UNIT', 'Cannot plan consumption without unit conversion data')
    }
    const itemId = contribution.itemId.toLowerCase()
    const warehouseId = contribution.warehouseId.toLowerCase()
    const key = `${itemId}|${warehouseId}|${contribution.direction}`
    const group = groups.get(key)
    if (group) {
      group.ratios.push(baseRatio)
      group.whole = group.whole || contribution.whole === true
    } else {
      groups.set(key, {
        itemId,
        warehouseId,
        direction: contribution.direction,
        ratios: [baseRatio],
        whole: contribution.whole === true,
      })
    }
  }

  const planned: PlannedConsumptionLine[] = []
  for (const group of groups.values()) {
    const total = sumExactQuantities(group.ratios)
    const base = requireInventoryQuantity(total, { whole: group.whole })
    planned.push({
      itemId: group.itemId,
      warehouseId: group.warehouseId,
      direction: group.direction,
      baseRatio: total,
      baseQuantityMills: base.mills,
      baseQuantityText: formatBaseQuantity(base.mills),
    })
  }
  planned.sort((left, right) =>
    compareText(left.itemId, right.itemId)
    || compareText(left.warehouseId, right.warehouseId)
    || compareText(left.direction, right.direction))

  const lockItemIds = [...new Set(planned.map((line) => line.itemId))].sort(compareText)
  const stockPairs = [...new Map(planned.map((line): [string, { itemId: string; warehouseId: string }] => [
    `${line.itemId}|${line.warehouseId}`,
    { itemId: line.itemId, warehouseId: line.warehouseId },
  ])).values()].sort((left, right) =>
    compareText(left.itemId, right.itemId) || compareText(left.warehouseId, right.warehouseId))

  return { groups: planned, lockItemIds, stockPairs }
}
