/**
 * The arithmetic of the quantity of a cart line (station 4.5, section 1.6).
 *
 * A quantity is a decimal with three decimals, the scale of the `numeric(12,3)`
 * column it is stored in. A float addition does not keep it: -1.100 + 1 is
 * -0.10000000000000009, a value the column cannot hold, so the strict check of
 * the checkout refuses the line as "not storable" and a valid return is blocked.
 *
 * So every adjustment of the cart is done in integer thousandths, through the
 * helpers of `src/lib/utils/quantity-values.ts`, and the result is written back
 * as the decimal it stands for. A value that cannot be read as a storable
 * quantity is refused with `null` and never rounded: the caller keeps the line
 * as it was.
 */

import { parseQuantityMills, quantityMillsToNumber } from '@/lib/utils/quantity-values'
import { parseConversionFactor, parseQuantityIncrement, pow10 } from '@/lib/uom/decimal'
import { uomError } from '@/lib/uom/errors'
import {
  assertQuantityIncrement,
  convertToBaseExact,
  formatBaseQuantity,
  parseQuantity,
  requireInventoryQuantity,
} from '@/lib/uom/quantity'
import type { ConversionFactor } from '@/lib/uom/types'

/**
 * Adds a step to the quantity of a line.
 *
 * @param current The quantity of the line
 * @param delta The step, positive or negative
 * @returns The new quantity, or null when it cannot be stored
 */
export function addCartQuantity(current: number, delta: number): number | null {
  try {
    return quantityMillsToNumber(parseQuantityMills(current) + parseQuantityMills(delta))
  } catch {
    return null
  }
}

/**
 * Reads a quantity the cashier typed into the line.
 *
 * @param value The quantity as it was read from the field
 * @returns The quantity the column stores, or null when it cannot be stored
 */
export function normalizeCartQuantity(value: number): number | null {
  try {
    return quantityMillsToNumber(parseQuantityMills(value))
  } catch {
    return null
  }
}

/**
 * Adds the quantities of the lines of one item in the cart.
 *
 * @param quantities The quantities of the lines
 * @returns The total, or null when one of them cannot be stored
 */
export function sumCartQuantities(quantities: number[]): number | null {
  try {
    return quantityMillsToNumber(quantities.reduce((sum, quantity) => sum + parseQuantityMills(quantity), 0))
  } catch {
    return null
  }
}

// ==================== Exact scan selection (station 6.1, T116) ====================

/**
 * The commercial identity of one scanned cart line (station 6.1, T116).
 *
 * Two packagings of the same item are two commercially significant lines and
 * never merge: a carton line and a piece line of one item keep separate
 * quantities, prices and availability. `unitVersion` rides with the identity
 * for display and staleness checks but is deliberately NOT part of the line
 * key — a catalogue edit that bumps the version must not split the line the
 * cashier is already holding.
 */
export interface CartUnitLineIdentity {
  itemId: string
  /** The unit mapping of the packaging; null/undefined for a legacy line without a mapping. */
  itemUnitId?: string | null
  /** The unit label of a line that carries no mapping id (a historical or manual line). */
  unitCode?: string | null
  /** The mapping version the line was scanned at. */
  unitVersion?: number | null
}

/**
 * The stable key that keeps distinct commercially significant lines apart:
 * a mapped line is keyed by its mapping, an unmapped line that names a unit
 * label by that label, and a bare legacy line by the item alone. Identifiers
 * are normalised (trim + lower case) so the same row always produces the same
 * key whatever way the client spelled it.
 */
export function commercialCartLineKey(identity: CartUnitLineIdentity): string {
  const itemId = identity.itemId.trim().toLowerCase()
  const itemUnitId = identity.itemUnitId?.trim().toLowerCase() ?? ''
  if (itemUnitId !== '') return `u|${itemId}|${itemUnitId}`
  const unitCode = identity.unitCode?.trim().toLowerCase() ?? ''
  if (unitCode !== '') return `c|${itemId}|${unitCode}`
  return `i|${itemId}`
}

/** The conversion factor of a legacy line: the item is its own base unit. */
const CART_FACTOR_ONE: ConversionFactor = { scaled9: BigInt(1_000_000_000) }

export interface ScannedLineQuantityInput {
  /** The quantity the scan adds, in the selected unit: decimal text or a number. */
  quantity: string | number
  /** The conversion factor of the selected mapping ('24' = 24 base units per unit). */
  conversionFactor?: string | null
  /** The quantity increment of the selected mapping. */
  quantityIncrement?: string | null
  /** True when the line must be a whole number of base units (serial items). */
  wholeBaseUnits?: boolean
}

export interface ScannedLineQuantity {
  /** The exact base quantity as decimal text at the storage scale ('24.000'). */
  baseQuantity: string
  /** The exact base quantity in integer thousandths. */
  baseMills: bigint
}

/**
 * The exact base quantity of a scanned line: entered quantity × conversion
 * factor, all in integer arithmetic through the shared quantity module, with
 * the increment and the whole-unit rule checked before anything is stored.
 * Refusals carry the stable codes (`UOM_QTY_INVALID`, `UOM_QTY_INCREMENT`,
 * `UOM_QTY_NOT_DIVISIBLE`, `UOM_QTY_NOT_REPRESENTABLE`, `UOM_QTY_OVERFLOW`).
 */
export function computeScannedLineBaseQuantity(input: ScannedLineQuantityInput): ScannedLineQuantity {
  const quantity = parseQuantity(input.quantity, { allowNegative: false, allowZero: false })
  const factor = typeof input.conversionFactor === 'string' && input.conversionFactor.trim() !== ''
    ? parseConversionFactor(input.conversionFactor)
    : CART_FACTOR_ONE
  const incrementText = typeof input.quantityIncrement === 'string' ? input.quantityIncrement.trim() : ''
  if (incrementText !== '') {
    assertQuantityIncrement(quantity, parseQuantityIncrement(incrementText))
  }
  const base = requireInventoryQuantity(convertToBaseExact(quantity, factor), {
    whole: input.wholeBaseUnits ?? false,
  })
  return { baseQuantity: formatBaseQuantity(base.mills), baseMills: base.mills }
}

export interface ScanCartEligibilityInput {
  /** The commercial context of the scan; sale is the legacy default. */
  context?: 'sale' | 'purchase'
  item?: {
    isActive?: boolean
    isWeighable?: boolean
    trackSerialNumbers?: boolean
    requiresWholeQuantity?: boolean
  } | null
  /** The unit mapping the scan resolved; null/undefined for a legacy line. */
  mapping?: {
    isActive?: boolean
    unitActive?: boolean
    allowSale?: boolean
    allowPurchase?: boolean
    conversionFactor?: string | null
    quantityIncrement?: string | null
  } | null
  /** The quantity the scan adds, in the selected unit. */
  quantity?: string | number
  /** The serials picked with this scan, for a serial item. */
  serialCount?: number
  /** A scale measurement for a weighable item, in the item's selling unit. */
  measuredQuantity?: string | number | null
}

/**
 * Validates that a scan may enter the cart, without touching any cart state:
 * the item is visible, the mapping and its unit are active, the context flags
 * allow the transaction (a purchase-only barcode never authorises a sale,
 * FR-076), a weighable item carries its scale measurement, and the quantity
 * honours the increment and the whole-base-unit rule with the serial count
 * matching the exact physical demand. Refusals carry the stable codes.
 */
export function assertScanEligibleForCart(input: ScanCartEligibilityInput): void {
  const { item, mapping } = input
  // A hidden item stays indistinguishable from an unknown code (FR-070).
  if (item?.isActive === false) throw uomError('UOM_BARCODE_NOT_FOUND')
  if (mapping && (mapping.isActive === false || mapping.unitActive === false)) {
    throw uomError('UOM_UNIT_INACTIVE')
  }
  const context = input.context ?? 'sale'
  if (mapping) {
    const allowed = context === 'purchase' ? mapping.allowPurchase : mapping.allowSale
    if (allowed === false) throw uomError('UOM_CONTEXT_NOT_ALLOWED')
  }
  // A scale measurement belongs to a weighable item only: a non-weighable
  // item is priced from its typed quantity and refuses a measured one.
  if (item?.isWeighable === false && input.measuredQuantity != null) {
    throw uomError('UOM_NOT_WEIGHABLE')
  }
  // A weighable item is priced from the scale, never from a typed quantity:
  // the scan waits for the scale reading.
  if (item?.isWeighable === true && input.quantity != null && input.measuredQuantity == null) {
    throw uomError('UOM_MEASUREMENT_INVALID', 'A scale measurement is required for this weighable item')
  }
  if (input.measuredQuantity != null) {
    try {
      parseQuantity(input.measuredQuantity, { allowNegative: false, allowZero: false })
    } catch {
      throw uomError('UOM_MEASUREMENT_INVALID', 'The scale measurement is missing or invalid')
    }
  }
  if (input.quantity != null) {
    const scanned = computeScannedLineBaseQuantity({
      quantity: input.quantity,
      conversionFactor: mapping?.conversionFactor ?? null,
      quantityIncrement: mapping?.quantityIncrement ?? null,
      // Serial items are discrete base pieces: they enforce whole base units
      // even when the caller omits the serial count of the scan.
      wholeBaseUnits: item?.requiresWholeQuantity === true || item?.trackSerialNumbers === true,
    })
    if (item?.trackSerialNumbers === true && input.serialCount != null) {
      // Serials are discrete base pieces: a fractional base demand can never
      // match a serial count, and a whole one must match it exactly.
      if (scanned.baseMills % BigInt(1000) !== BigInt(0)
        || !Number.isInteger(input.serialCount)
        || BigInt(input.serialCount) !== scanned.baseMills / BigInt(1000)) {
        throw uomError('UOM_SERIAL_COUNT_MISMATCH')
      }
    }
  }
}

// ==================== Packaging-unit scan gate (station 6.1 review fix) ====================

/**
 * The fields of an exact barcode lookup (`GET /api/items/barcode-lookup`)
 * that decide how a scan enters the cart. They ride beside the legacy `Item`
 * shape of the response, so a caller types its item as `Item &
 * BarcodeScanLookupResult`.
 */
export interface BarcodeScanLookupResult {
  isBase?: boolean | null
  conversionFactor?: string | null
  allowSale?: boolean | null
  isActive?: boolean | null
  itemUnitId?: string | null
  unitCode?: string | null
  quantityIncrement?: string | null
  isWeighable?: boolean | null
  trackSerialNumbers?: boolean | null
  requiresWholeQuantity?: boolean | null
}

/**
 * True when a scan resolved to a packaging unit of the item (a carton of 24,
 * a box of 12) rather than the base item itself. Until unit-aware checkout
 * exists the POS must not add such a scan as its own cart line: the price
 * and the stock of a packaging unit are not the price and the stock of one
 * base piece (station 6.1, FR-073). A base-unit scan — or a legacy lookup
 * that names no factor at all — returns false. A factor that cannot be read
 * exactly is never trusted as the base unit: the scan fails closed as a
 * packaging unit.
 */
export function isNonBasePackagingScan(
  lookup: Pick<BarcodeScanLookupResult, 'isBase' | 'conversionFactor'>,
): boolean {
  if (lookup.isBase === false) return true
  if (lookup.conversionFactor === undefined || lookup.conversionFactor === null) return false
  if (typeof lookup.conversionFactor !== 'string') return true
  const factor = lookup.conversionFactor.trim()
  if (factor === '') return true
  try {
    return parseConversionFactor(factor).scaled9 !== pow10(9)
  } catch {
    return true
  }
}
