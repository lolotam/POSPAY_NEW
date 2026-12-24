import type { NextResponse } from 'next/server'
import type { TenantDb } from '@/lib/db'
import { mills } from './cost'
import {
  formatConversionFactor,
  formatQuantityIncrement,
  parseConversionFactor,
  parseQuantityIncrement,
} from './decimal'
import { uomError } from './errors'
import { uomErrorResponse } from './http'
import { lockItems } from './purchase'
import {
  exactRatioOfDecimal,
  formatBaseQuantity,
  parseBaseQuantityText,
  parseQuantity,
  requireInventoryQuantity,
} from './quantity'
import { parseCommercialUomRequestWithClient, resolveItemUnits, type UomQueryable } from './resolve'
import {
  assertBaseQuantityAssertion,
  buildStructuredSnapshot,
  hasOwnKey,
  hasUomMetadata,
  isValidUuid,
  parseStructuredLineSelection,
  UOM_METADATA_KEYS,
  validateAcceptedSnapshot,
} from './snapshot'
import type { StructuredUnitSnapshot } from './types'

/**
 * Station 6.1 (T072/T073) helpers of the layaway routes: the raw UOM request
 * contract, the accepted line snapshots of a draft create, and the physical
 * completion plan of a stored layaway.
 *
 * A layaway stores the conversion snapshot of every catalogue line but neither
 * reserves nor deducts stock: the goods leave the store when the layaway is
 * completed, and the completion settles that physical demand against the shared
 * availability of the stock location in the canonical lock order.
 */

/** One request line of a layaway create, as the validated body carries it. */
export interface LayawayItemLineInput {
  itemId?: string | null
  quantity: number | string
}

/** One stored layaway line, with the complete snapshot or none of it. */
export interface LayawayStoredLine {
  id: string
  itemId: string | null
  itemName: string
  quantity: string
  itemUnitId?: string | null
  unitCode?: string | null
  baseUnitCode?: string | null
  conversionFactor?: string | null
  quantityIncrement?: string | null
  unitVersion?: number | null
  baseQuantity?: string | null
  pricingBaseAmount?: string | null
}

/** One line of the physical demand of a completed layaway. */
export interface PlannedLayawayLine<T extends LayawayStoredLine> {
  line: T
  /** The accepted snapshot of the line; null falls back to legacy factor one. */
  snapshot: StructuredUnitSnapshot | null
  /** The exact physical demand in base mills. */
  baseMills: bigint
  pricingBaseAmount: string | null
}

/** The grouped physical demand of one completion, grouped by lowercase item id. */
export interface LayawayCompletionPlan<T extends LayawayStoredLine> {
  lines: Array<PlannedLayawayLine<T>>
  stockDemand: Map<string, { label: string; demandMills: bigint }>
}

/**
 * The fields the server owns: a client that claims a stored unit identity, a
 * measurement or a price basis is refused before any parse, because the
 * snapshot of a layaway is built from the authorised catalogue alone.
 */
const LAYAWAY_UOM_OWNED_FIELDS = [
  'unitCode',
  'baseUnitCode',
  'quantityIncrement',
  'measurementUnitCode',
  'measuredQuantity',
  'pricingBaseAmount',
] as const

/**
 * The body options of the layaway create route. The UOM keys survive the
 * null/blank preprocessing, so an explicit null or blank mapping reference
 * stays distinguishable from an omission, and the raw contract marker is
 * checked before coercion.
 */
export const layawayBodyOptions = {
  preserveIdentifierFields: [...UOM_METADATA_KEYS, 'uomContractVersion'],
  checkRaw(raw: unknown): NextResponse | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const root = raw as Record<string, unknown>
    const itemRows = (Array.isArray(root.items) ? root.items : [])
      .filter((value): value is Record<string, unknown> => value != null && typeof value === 'object' && !Array.isArray(value))
    if ('itemUnitId' in root) {
      return uomErrorResponse(uomError('UOM_REFERENCE_INVALID'))
    }
    if (root.uomContractVersion === 1 && Array.isArray(root.items) &&
      itemRows.some((row) =>
        isValidUuid(row.itemId) &&
        (!('itemUnitId' in row) || row.itemUnitId === undefined))) {
      return uomErrorResponse(uomError('UOM_UNIT_REQUIRED'))
    }
    const rows = [root, ...itemRows]
    if (itemRows.some((row) => 'itemUnitId' in row && !isValidUuid(row.itemUnitId))) {
      return uomErrorResponse(uomError('UOM_REFERENCE_INVALID'))
    }
    if (rows.some((row) => 'uomContractVersion' in row && (row !== root || row.uomContractVersion !== 1))) {
      return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID'))
    }
    const hasDeferredLegacyRef = !('uomContractVersion' in root) && itemRows.some((row) => 'itemUnitId' in row)
    if (!hasDeferredLegacyRef) {
      if (rows.some((row) => LAYAWAY_UOM_OWNED_FIELDS.some((key) => key in row))) {
        return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID'))
      }
      if (UOM_METADATA_KEYS.some((key) => key in root)) {
        return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID'))
      }
    }
    return null
  },
}

/**
 * Resolves and validates the UOM contract of a layaway create and builds the
 * accepted snapshot of every catalogue line: a v1 request locks the item rows
 * and resolves the selected mapping with its version and assertions, a legacy
 * metadata-free request resolves the active base mapping at factor one.
 * Non-catalogue lines keep their unit-less behaviour and may carry no unit
 * metadata. The caller must run this before the first write, so a refused
 * request leaves no partial layaway behind.
 */
export async function resolveLayawayLineSnapshots(
  db: TenantDb,
  client: UomQueryable,
  tenantId: string,
  root: unknown,
  lines: readonly LayawayItemLineInput[],
): Promise<Array<StructuredUnitSnapshot | null>> {
  const snapshots: Array<StructuredUnitSnapshot | null> = lines.map(() => null)
  const rootObject = root as Record<string, unknown>
  const versioned = rootObject != null && 'uomContractVersion' in rootObject
  if (versioned) {
    const missingItemUnitId = lines.some((line) =>
      isValidUuid(line.itemId) &&
      (!hasOwnKey(line, 'itemUnitId') || (line as Record<string, unknown>).itemUnitId === undefined))
    if (missingItemUnitId) throw uomError('UOM_UNIT_REQUIRED')
  } else {
    // Validate every explicit legacy mapping reference before any metadata refusal.
    await parseCommercialUomRequestWithClient(client, tenantId, { ...rootObject, items: lines })
  }
  for (const line of lines) {
    if (!line.itemId) {
      if (hasUomMetadata(line)) throw uomError('UOM_SNAPSHOT_INVALID')
      // layaway_items.quantity is numeric(12,3), so the commercial quantity
      // itself must fit three decimals without rounding even when a conversion
      // factor makes the base quantity representable.
      requireInventoryQuantity(exactRatioOfDecimal(parseQuantity(String(line.quantity))))
    }
  }
  const itemIndexes = lines.map((line, index) => (line.itemId ? index : -1)).filter((index) => index >= 0)
  const itemLines = itemIndexes.map((index) => lines[index])
  if (itemLines.length === 0) return snapshots
  const uomRequest = versioned
    ? await parseCommercialUomRequestWithClient(client, tenantId, { ...rootObject, items: itemLines })
    : null
  const catalogue = await lockItems(db, client, tenantId, itemLines.map((line) => line.itemId as string))
  for (const line of itemLines) {
    const item = catalogue.get((line.itemId as string).toLowerCase())
    if (item?.trackSerialNumbers === true) {
      throw uomError('UOM_SERIAL_INVALID', 'Serial-tracked items cannot be placed on layaway without serial allocation')
    }
  }
  const units = await resolveItemUnits(client, itemLines.map((line, position) => ({
    tenantId,
    itemId: line.itemId,
    context: 'sale' as const,
    itemUnitId: versioned ? uomRequest?.lines[position]?.itemUnitId ?? null : null,
    expectedVersion: versioned ? uomRequest?.lines[position]?.unitVersion ?? null : null,
    assertedFactor: versioned ? uomRequest?.lines[position]?.conversionFactor ?? null : null,
    allowLegacyOmission: !versioned,
  })))
  itemLines.forEach((line, position) => {
    const item = catalogue.get((line.itemId as string).toLowerCase())
    if (!item) throw uomError('UOM_REFERENCE_INVALID')
    const snapshot = buildStructuredSnapshot({
      ...units[position],
      quantity: String(line.quantity),
      whole: item.requiresWholeQuantity || item.trackSerialNumbers,
    })
    // Running after buildStructuredSnapshot preserves UOM_QTY_INCREMENT /
    // UOM_QTY_NOT_DIVISIBLE precedence.
    requireInventoryQuantity(exactRatioOfDecimal(parseQuantity(String(line.quantity))))
    if (versioned && !uomRequest?.lines[position]?.legacy) {
      const selection = parseStructuredLineSelection(line)
      assertBaseQuantityAssertion(selection.baseQuantity, mills(snapshot.baseQuantity))
    }
    snapshots[itemIndexes[position]] = snapshot
  })
  return snapshots
}

/**
 * Plans the physical completion of a stored layaway. Every line carries either
 * all seven snapshot fields or none: a snapshot-less line is historical at
 * factor one, while a complete snapshot is validated against its own quantity
 * and factor and its stored base quantity is authoritative — the current
 * catalogue factor is never consulted. The grouped stock demand sums the
 * physical demand of repeated lines of the same item.
 */
export function planLayawayCompletion<T extends LayawayStoredLine>(
  lines: readonly T[],
): LayawayCompletionPlan<T> {
  const planned: Array<PlannedLayawayLine<T>> = []
  const stockDemand = new Map<string, { label: string; demandMills: bigint }>()

  for (const line of lines) {
    const {
      itemId,
      itemName,
      quantity,
      itemUnitId,
      unitCode,
      baseUnitCode,
      conversionFactor,
      quantityIncrement,
      unitVersion,
      baseQuantity,
      pricingBaseAmount,
    } = line
    const values = [
      itemUnitId,
      unitCode,
      baseUnitCode,
      conversionFactor,
      quantityIncrement,
      unitVersion,
      baseQuantity,
    ]
    const hasAnySnapshot = values.some((value) => value !== null && value !== undefined)
    let snapshot: StructuredUnitSnapshot | null = null
    let baseMills = BigInt(0)

    if (!hasAnySnapshot) {
      if (itemId != null) {
        baseMills = parseBaseQuantityText(quantity, { allowNegative: false }).mills
      }
    } else {
      if (
        itemId == null ||
        values.some((value) => value === null || value === undefined) ||
        !isValidUuid(itemUnitId) ||
        typeof unitCode !== 'string' || unitCode.trim().length === 0 ||
        typeof baseUnitCode !== 'string' || baseUnitCode.trim().length === 0 ||
        typeof conversionFactor !== 'string' ||
        typeof quantityIncrement !== 'string' ||
        typeof unitVersion !== 'number' || !Number.isInteger(unitVersion) || unitVersion <= 0 ||
        typeof baseQuantity !== 'string'
      ) {
        throw uomError('UOM_SNAPSHOT_INVALID')
      }
      let normalized: StructuredUnitSnapshot | null = null
      let parsedBaseMills = BigInt(0)
      try {
        const factor = parseConversionFactor(conversionFactor)
        const increment = parseQuantityIncrement(quantityIncrement)
        parsedBaseMills = parseBaseQuantityText(baseQuantity, { allowNegative: false }).mills
        const candidate: StructuredUnitSnapshot = {
          itemUnitId,
          unitCode: unitCode.trim(),
          baseUnitCode: baseUnitCode.trim(),
          conversionFactor: formatConversionFactor(factor),
          quantityIncrement: formatQuantityIncrement(increment),
          unitVersion,
          baseQuantity: formatBaseQuantity(parsedBaseMills),
        }
        validateAcceptedSnapshot(candidate, { quantity })
        normalized = candidate
      } catch {
        throw uomError('UOM_SNAPSHOT_INVALID')
      }
      if (normalized === null) throw uomError('UOM_SNAPSHOT_INVALID')
      baseMills = parsedBaseMills
      snapshot = normalized
    }

    if (itemId != null && baseMills <= BigInt(0)) {
      throw uomError('UOM_SNAPSHOT_INVALID')
    }

    planned.push({
      line,
      snapshot,
      baseMills,
      pricingBaseAmount: pricingBaseAmount ?? null,
    })

    if (itemId != null) {
      const key = itemId.toLowerCase()
      const current = stockDemand.get(key)
      stockDemand.set(key, {
        label: current?.label ?? itemName,
        demandMills: (current?.demandMills ?? BigInt(0)) + baseMills,
      })
    }
  }

  return { lines: planned, stockDemand }
}
