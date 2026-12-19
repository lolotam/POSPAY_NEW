import { requireInventoryQuantity, sumExactQuantities } from './quantity'
import { uomError } from './errors'
import type { BaseQuantity, ConversionDirection, ExactRatio } from './types'

const MAX_BASE_MILLS = BigInt('999999999999')

export interface IndependentLineDemand {
  key?: string
  exact: ExactRatio
  whole?: boolean
}

/**
 * Validates each independently returnable/reservable line on its own before any
 * aggregation. Two unrepresentable lines fail together even if their sum fits.
 */
export function aggregateIndependentLines(
  lines: readonly IndependentLineDemand[],
): Array<{ key?: string; base: BaseQuantity }> {
  return lines.map((line) => ({
    key: line.key,
    base: requireInventoryQuantity(line.exact, { whole: line.whole ?? false }),
  }))
}

export interface ConsumptionContribution {
  tenantId: string
  operationId: string
  locationId: string
  itemId: string
  direction: ConversionDirection
  exact: ExactRatio
  whole?: boolean
}

/**
 * Aggregates ingredient contributions by the five keys of the plan (tenant,
 * stock-posting operation, location, item and direction), checking precision
 * once per resulting movement. Opposite directions are never netted.
 */
export function aggregateConsumptionContributions(
  contributions: readonly ConsumptionContribution[],
): Array<ConsumptionContribution & { base: BaseQuantity }> {
  const groups = new Map<string, { first: ConsumptionContribution; values: ExactRatio[] }>()
  for (const contribution of contributions) {
    const key = [
      contribution.tenantId,
      contribution.operationId,
      contribution.locationId,
      contribution.itemId,
      contribution.direction,
    ].join('|')
    const group = groups.get(key)
    if (group) group.values.push(contribution.exact)
    else groups.set(key, { first: contribution, values: [contribution.exact] })
  }

  const result: Array<ConsumptionContribution & { base: BaseQuantity }> = []
  for (const { first, values } of groups.values()) {
    const total = sumExactQuantities(values)
    const base = requireInventoryQuantity(total, { whole: first.whole ?? false })
    result.push({ ...first, base })
  }
  return result
}

export function checkAvailability(availableMills: bigint, demandMills: bigint): void {
  if (demandMills < BigInt(0) || availableMills < demandMills) {
    throw uomError('INSUFFICIENT_STOCK')
  }
  if (demandMills > MAX_BASE_MILLS) throw uomError('UOM_QTY_OVERFLOW')
}
