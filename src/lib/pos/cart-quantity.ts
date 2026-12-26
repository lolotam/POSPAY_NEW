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
import {
  DECIMAL_ONE,
  exactDecimalToString,
  exactDecimalsEqual,
  formatConversionFactor,
  parseConversionFactor,
  parseExactDecimal,
  parseQuantityIncrement,
  pow10,
} from '@/lib/uom/decimal'
import { uomError } from '@/lib/uom/errors'
import {
  assertQuantityIncrement,
  convertToBaseExact,
  formatBaseQuantity,
  parseQuantity,
  requireInventoryQuantity,
} from '@/lib/uom/quantity'
import type { ConversionFactor, ExactDecimal } from '@/lib/uom/types'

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

// ==================== Complete commercial identity (station 6.1, section 5.2, 018 T087) ====================

const ZERO = BigInt(0)
const ONE = BigInt(1)
const THOUSAND = BigInt(1000)
const DECIMAL_MINUS_ONE: ExactDecimal = { coefficient: -ONE, scale: 0 }

export interface CartLineModifierIdentity {
  id?: string | null
  optionId?: string | null
  name: string
  /** The price of the modifier as the line carries it. */
  price?: string | number | null
  /** The price of the database, when it is known; it wins over `price`. */
  serverPrice?: string | null
  /** How many of the modifier one commercial unit carries; 1 when it says nothing. */
  quantity?: string | number | null
}

export interface CartLinePerformerIdentity {
  userId: string
  shareBps: number
}

export interface CartLineRestaurantIdentity {
  restaurantOrderId?: string | null
  restaurantOrderItemId?: string | null
  restaurantBillPartId?: string | null
  restaurantBillPartLineId?: string | null
  quantityShare?: string | null
}

/**
 * Every property of a cart line that makes the line what the customer is
 * charged for (station 6.1, section 5.2). Two lines that agree on all of them
 * are the same commercial line and may be merged; two that differ on any of
 * them are two lines and never merge.
 */
export interface CompleteCartLineIdentity {
  itemId?: string | null
  itemUnitId?: string | null
  unitCode?: string | null
  conversionFactor?: string | null
  unitVersion?: number | null
  measuredQuantity?: string | number | null
  measurementUnitCode?: string | null
  /** The weight of a weighed line of the legacy register, in kilograms. */
  weight?: string | number | null
  unitPrice?: string | number | null
  pricingBaseAmount?: string | number | null
  modifiers?: readonly CartLineModifierIdentity[] | null
  discount?: string | number | null
  discountType?: 'fixed' | 'percentage' | null
  isReturn?: boolean
  taxTemplateId?: string | null
  taxRate?: string | number | null
  taxInclusive?: boolean
  serialNumberIds?: readonly string[] | null
  performers?: readonly CartLinePerformerIdentity[] | null
  restaurant?: CartLineRestaurantIdentity | null
  originalSaleItemId?: string | null
  salesOrderItemId?: string | null
  lineKind?: string | null
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/** An identifier of a line key: trimmed and lower case; null when it says nothing. */
function identityText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed.toLowerCase()
}

/** An amount or a quantity of a line key: its shortest exact text, so '7.800' and '7.8' are one value. */
function identityDecimal(value: string | number | null | undefined, fallback: string): string {
  if (value === null || value === undefined) return fallback
  const text = typeof value === 'string' ? value.trim() : String(value)
  if (text.length === 0) return fallback
  try {
    return exactDecimalToString(
      parseExactDecimal(text, { allowNegative: true, allowZero: true, maxIntegerDigits: 18, maxScale: 12 }),
    )
  } catch {
    // A value that is not an exact decimal keeps its own text: it is never read as another value.
    return text
  }
}

function identityNullableDecimal(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const text = typeof value === 'string' ? value.trim() : String(value)
  return text.length === 0 ? null : identityDecimal(text, '')
}

/** A conversion factor of a line key: its exact text at nine decimals; null when the line names none. */
function identityFactor(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  try {
    return formatConversionFactor(parseConversionFactor(trimmed))
  } catch {
    // A factor that cannot be read exactly keeps its own text: it never equals a readable one.
    return trimmed
  }
}

/**
 * The key of a cart line over every commercially significant property.
 *
 * It is the identity the CART merges its lines by (`canMergeCartLines`): two
 * lines of the cart that give the same key are the same commercial line. The
 * server builds the identity of a sale line from the same properties and
 * normalises them the same way (`saleCartLineIdentity` in
 * `src/lib/uom/sale.ts`), so the two agree on what makes two lines the same.
 * The two keys are not one serialization, though: this one carries the
 * `weight` a weighed line of the legacy register holds in the cart, which the
 * line of a sale does not carry. A key of the cart is compared with a key of
 * the cart only: it is never stored, sent or read as the key of the server.
 *
 * The values are normalised before they are written, so the same line always
 * gives the same key whatever way the caller spelled it: identifiers are
 * trimmed and lower case, amounts are their shortest exact decimal ('7.800'
 * and '7.8'), the conversion factor is written at nine decimals ('24' and
 * '24.000000000'), and the modifiers, the performers and the serial numbers
 * are sorted, so their order in the line changes nothing. The fields are
 * written in the order of the server, and `weight` comes right after the
 * measurement of the line.
 *
 * The key never throws: a value that cannot be read keeps its own text and is
 * only equal to the same text.
 */
export function completeCommercialCartLineKey(identity: CompleteCartLineIdentity): string {
  const modifiers = (identity.modifiers ?? [])
    .map((modifier) => ({
      id: identityText(modifier.id),
      optionId: identityText(modifier.optionId),
      name: typeof modifier.name === 'string' ? modifier.name.trim() : '',
      price: identityDecimal(modifier.serverPrice ?? modifier.price ?? null, '0'),
      quantity: identityDecimal(modifier.quantity ?? null, '1'),
    }))
    .sort((left, right) =>
      compareText(left.id ?? '', right.id ?? '')
      || compareText(left.optionId ?? '', right.optionId ?? '')
      || compareText(left.name, right.name)
      || compareText(left.price, right.price)
      || compareText(left.quantity, right.quantity))

  const serialNumberIds = Array.from(
    new Set(
      (identity.serialNumberIds ?? [])
        .map((id) => id.trim().toLowerCase())
        .filter((id) => id.length > 0),
    ),
  ).sort(compareText)

  const performers = (identity.performers ?? [])
    .map((performer) => ({
      userId: performer.userId.trim().toLowerCase(),
      shareBps: performer.shareBps,
    }))
    .sort((left, right) =>
      compareText(left.userId, right.userId) || left.shareBps - right.shareBps)

  const restaurantFields = identity.restaurant
    ? {
        restaurantOrderId: identityText(identity.restaurant.restaurantOrderId),
        restaurantOrderItemId: identityText(identity.restaurant.restaurantOrderItemId),
        restaurantBillPartId: identityText(identity.restaurant.restaurantBillPartId),
        restaurantBillPartLineId: identityText(identity.restaurant.restaurantBillPartLineId),
        quantityShare: identityNullableDecimal(identity.restaurant.quantityShare),
      }
    : null
  const restaurant = restaurantFields && Object.values(restaurantFields).some((value) => value !== null)
    ? restaurantFields
    : null

  return JSON.stringify({
    itemId: identityText(identity.itemId),
    itemUnitId: identityText(identity.itemUnitId),
    unitCode: identityText(identity.unitCode),
    conversionFactor: identityFactor(identity.conversionFactor),
    unitVersion: identity.unitVersion ?? null,
    measuredQuantity: identityNullableDecimal(identity.measuredQuantity),
    measurementUnitCode: identityText(identity.measurementUnitCode),
    weight: identityNullableDecimal(identity.weight),
    unitPrice: identityNullableDecimal(identity.unitPrice),
    pricingBaseAmount: identityNullableDecimal(identity.pricingBaseAmount),
    modifiers,
    discount: identityDecimal(identity.discount, '0'),
    isReturn: Boolean(identity.isReturn),
    discountType: identity.discountType ?? null,
    taxTemplateId: identityText(identity.taxTemplateId),
    taxRate: identityDecimal(identity.taxRate, '0'),
    taxInclusive: Boolean(identity.taxInclusive),
    serialNumberIds,
    performers,
    restaurant,
    originalSaleItemId: identityText(identity.originalSaleItemId),
    salesOrderItemId: identityText(identity.salesOrderItemId),
    lineKind: identityText(identity.lineKind),
  })
}

/** True when the line carries at least one serial number: each serial is sold once. */
function carriesSerialNumbers(identity: CompleteCartLineIdentity): boolean {
  return (identity.serialNumberIds ?? []).some((id) => id.trim() !== '')
}

/** True when the line is sold by a measurement: every reading is its own line. */
function carriesMeasurement(identity: CompleteCartLineIdentity): boolean {
  return identity.measuredQuantity != null || identity.weight != null
}

/**
 * Whether two cart lines may be merged into one.
 *
 * A line that carries serial numbers never merges: every serial number is
 * sold once, and two lines hold two different serials. A line that is sold by
 * a measurement (a scale reading or the weight of the legacy register) never
 * merges either: every reading is one commercial unit of its own (station
 * 6.1, section 3.9). Any other two lines merge when their complete commercial
 * identity is the same.
 */
export function canMergeCartLines(left: CompleteCartLineIdentity, right: CompleteCartLineIdentity): boolean {
  if (carriesMeasurement(left) || carriesMeasurement(right)) return false
  if (carriesSerialNumbers(left) || carriesSerialNumbers(right)) return false
  return completeCommercialCartLineKey(left) === completeCommercialCartLineKey(right)
}

// ==================== Measured (weighed) lines (station 6.1, section 3.9, 018 T087) ====================

export interface MeasuredCartLineInput {
  /** Whether the catalogue says the item may be weighed (`items.is_weighable`). */
  isWeighable: boolean
  /** The reading of the scale, in the measurement unit of the item. */
  measuredQuantity: string | number | null | undefined
  /** The unit the scale weighs in ('kg', 'g'). */
  measurementUnitCode: string | null | undefined
  /** The commercial quantity of the line; when it is sent it must be 1 (or -1 for a return). */
  commercialQuantity?: string | number | null
  conversionFactor?: string | null
  quantityIncrement?: string | null
  wholeBaseUnits?: boolean
  /** True for a return line. When it is not said, a commercial quantity of -1 says it. */
  isReturn?: boolean
}

export interface ValidatedMeasuredCartLine {
  /** A measured line is one commercial unit: '-1' for a return. */
  quantity: '1' | '-1'
  /** The reading of the scale, as the exact decimal it is. */
  measuredQuantity: string
  measurementUnitCode: string
  /** The reading converted to base units, at the three decimals of the stock. */
  baseQuantity: string
  /** The converted quantity in integer thousandths; negative for a return. */
  baseMills: bigint
}

const MEASURED_ONE_MESSAGE = 'Measured lines must use a commercial quantity of 1'

/** Reads the direction of a measured line: what `isReturn` says, or what its commercial quantity says. */
function measuredLineIsReturn(
  isReturn: boolean | undefined,
  commercialQuantity: string | number | null | undefined,
): boolean {
  if (commercialQuantity === null || commercialQuantity === undefined) return isReturn === true
  let quantity: ExactDecimal
  try {
    quantity = parseQuantity(commercialQuantity, { allowNegative: true, allowZero: true })
  } catch {
    throw uomError('UOM_MEASUREMENT_INVALID', MEASURED_ONE_MESSAGE)
  }
  if (exactDecimalsEqual(quantity, DECIMAL_MINUS_ONE)) {
    if (isReturn === false) throw uomError('UOM_MEASUREMENT_INVALID', MEASURED_ONE_MESSAGE)
    return true
  }
  if (!exactDecimalsEqual(quantity, DECIMAL_ONE) || isReturn === true) {
    throw uomError('UOM_MEASUREMENT_INVALID', MEASURED_ONE_MESSAGE)
  }
  return false
}

/**
 * Validates a measured (weighed) cart line without touching any cart state.
 *
 * A measured line keeps the convention of the legacy register: it is ONE
 * commercial unit whose price is computed from the reading of the scale, and
 * the reading is what the stock gives back. The reading must be a positive
 * decimal with its unit; the increment, when the unit has one, is checked
 * against the reading; and the reading times the conversion factor must be a
 * quantity the stock can hold.
 *
 * Refusals carry the stable codes: `UOM_NOT_WEIGHABLE` for an item the
 * catalogue does not weigh, `UOM_MEASUREMENT_INVALID` for a missing or
 * non-positive reading, a missing or oversized unit, or a commercial quantity
 * that is not 1, and the quantity codes of the shared module (`UOM_QTY_INCREMENT`,
 * `UOM_QTY_NOT_REPRESENTABLE`, `UOM_QTY_NOT_DIVISIBLE`, `UOM_QTY_OVERFLOW`).
 */
export function validateMeasuredCartLine(input: MeasuredCartLineInput): ValidatedMeasuredCartLine {
  if (!input.isWeighable) {
    throw uomError('UOM_NOT_WEIGHABLE')
  }
  let measured: ExactDecimal
  try {
    measured = parseQuantity(input.measuredQuantity, { allowNegative: false, allowZero: false })
  } catch {
    throw uomError('UOM_MEASUREMENT_INVALID', 'The scale measurement is missing or invalid')
  }
  const measurementUnitCode = typeof input.measurementUnitCode === 'string'
    ? input.measurementUnitCode.trim()
    : ''
  if (measurementUnitCode.length < 1 || measurementUnitCode.length > 50) {
    throw uomError('UOM_MEASUREMENT_INVALID', 'The unit of the scale measurement is missing or invalid')
  }
  const isReturn = measuredLineIsReturn(input.isReturn, input.commercialQuantity)

  const factor = typeof input.conversionFactor === 'string' && input.conversionFactor.trim() !== ''
    ? parseConversionFactor(input.conversionFactor)
    : CART_FACTOR_ONE
  const incrementText = typeof input.quantityIncrement === 'string' ? input.quantityIncrement.trim() : ''
  if (incrementText !== '') {
    assertQuantityIncrement(measured, parseQuantityIncrement(incrementText))
  }
  // The reading is positive, so the stock it asks for is computed once and the
  // sign of the line is put on it: a return gives the stock back.
  const base = requireInventoryQuantity(convertToBaseExact(measured, factor), {
    whole: input.wholeBaseUnits ?? false,
  })
  const baseMills = isReturn ? -base.mills : base.mills
  return {
    quantity: isReturn ? '-1' : '1',
    measuredQuantity: exactDecimalToString(measured),
    measurementUnitCode,
    baseQuantity: formatBaseQuantity(baseMills),
    baseMills,
  }
}

// ==================== Quantity of a line after an edit (station 6.1, 018 T087) ====================

export interface RefreshCartLineQuantityInput {
  /** The commercial quantity: in the selected unit, or 1 (or -1) for a measured line. */
  quantity: string | number
  conversionFactor?: string | null
  quantityIncrement?: string | null
  wholeBaseUnits?: boolean
  /** True for an item sold by serial numbers: it asks for whole base units and counts them. */
  trackSerialNumbers?: boolean
  isWeighable?: boolean
  measuredQuantity?: string | number | null
  measurementUnitCode?: string | null
  /** True when the line may be a return (a negative quantity). */
  allowNegative?: boolean
  /** What the location holds in base thousandths; the line is compared with it, never cut to it. */
  availableBaseMills?: bigint | null
}

export interface RefreshedCartLineQuantity {
  /** The commercial quantity, as the exact decimal it is. */
  quantity: string
  /** The quantity in base units, at the three decimals of the stock. */
  baseQuantity: string
  /** The base quantity in integer thousandths; negative for a return. */
  baseMills: bigint
  /** The reading of the scale of a measured line; null for a line sold in a selected unit. */
  measuredQuantity: string | null
  measurementUnitCode: string | null
  /** The serial numbers the line needs, for an item sold by serial numbers; null otherwise. */
  requiredSerialCount: number | null
  /** True when a sale asks for more base units than the location holds. */
  exceedsAvailability: boolean
}

/**
 * Recomputes everything that depends on the quantity of a cart line after the
 * cashier edits it: the exact commercial quantity, the base units it asks the
 * stock for, the serial numbers it needs, and whether it goes over what the
 * location holds.
 *
 * A line that carries a measurement (or belongs to a weighable item) is a
 * measured line and is validated by `validateMeasuredCartLine`: its commercial
 * quantity is 1, or -1 when returns are allowed. Any other line is a selected
 * unit: the quantity is read as an exact decimal, the increment is checked
 * against its magnitude, and the quantity times the conversion factor must be
 * a quantity the stock can hold.
 *
 * Nothing is rounded and nothing is cut to the availability: a quantity that
 * cannot be stored is refused with the stable codes of the shared module
 * (`UOM_QTY_INVALID`, `UOM_QTY_INCREMENT`, `UOM_QTY_NOT_REPRESENTABLE`,
 * `UOM_QTY_NOT_DIVISIBLE`, `UOM_QTY_OVERFLOW`, `UOM_FACTOR_INVALID`, and the
 * measurement codes of a measured line).
 */
export function refreshCartLineQuantity(input: RefreshCartLineQuantityInput): RefreshedCartLineQuantity {
  const whole = (input.wholeBaseUnits ?? false) || (input.trackSerialNumbers ?? false)
  let quantity: string
  let baseMills: bigint
  let measuredQuantity: string | null
  let measurementUnitCode: string | null

  if (input.measuredQuantity != null || input.isWeighable === true) {
    const measuredLine = validateMeasuredCartLine({
      isWeighable: input.isWeighable === true,
      measuredQuantity: input.measuredQuantity,
      measurementUnitCode: input.measurementUnitCode,
      commercialQuantity: input.quantity,
      conversionFactor: input.conversionFactor,
      quantityIncrement: input.quantityIncrement,
      wholeBaseUnits: whole,
      // A line that may be a return says so by its quantity (-1); a line that
      // may not is a sale, and a quantity of -1 is refused.
      isReturn: input.allowNegative ? undefined : false,
    })
    quantity = measuredLine.quantity
    baseMills = measuredLine.baseMills
    measuredQuantity = measuredLine.measuredQuantity
    measurementUnitCode = measuredLine.measurementUnitCode
  } else {
    const parsed = parseQuantity(input.quantity, {
      allowNegative: input.allowNegative ?? false,
      allowZero: false,
    })
    const magnitude: ExactDecimal = {
      coefficient: parsed.coefficient < ZERO ? -parsed.coefficient : parsed.coefficient,
      scale: parsed.scale,
    }
    const factor = typeof input.conversionFactor === 'string' && input.conversionFactor.trim() !== ''
      ? parseConversionFactor(input.conversionFactor)
      : CART_FACTOR_ONE
    const incrementText = typeof input.quantityIncrement === 'string' ? input.quantityIncrement.trim() : ''
    if (incrementText !== '') {
      assertQuantityIncrement(magnitude, parseQuantityIncrement(incrementText))
    }
    const base = requireInventoryQuantity(convertToBaseExact(magnitude, factor), { whole })
    baseMills = parsed.coefficient < ZERO ? -base.mills : base.mills
    quantity = exactDecimalToString(parsed)
    measuredQuantity = null
    measurementUnitCode = null
  }

  const absBaseMills = baseMills < ZERO ? -baseMills : baseMills
  const requiredSerialCount = input.trackSerialNumbers ? Number(absBaseMills / THOUSAND) : null
  const exceedsAvailability = input.availableBaseMills != null
    && baseMills > ZERO
    && baseMills > input.availableBaseMills
  return {
    quantity,
    baseQuantity: formatBaseQuantity(baseMills),
    baseMills,
    measuredQuantity,
    measurementUnitCode,
    requiredSerialCount,
    exceedsAvailability,
  }
}

export interface StepCartLineQuantityInput extends Omit<RefreshCartLineQuantityInput, 'quantity'> {
  currentQuantity: string | number
  delta: string | number
}

/** A quantity that is stepped is a decimal of at most four digits, inside the numeric(12,x) range. */
const STEP_QUANTITY_OPTIONS = {
  allowNegative: true,
  allowZero: true,
  maxIntegerDigits: 12,
  maxScale: 4,
} as const

/**
 * Steps the quantity of a cart line (`+` and `−` of the register) and
 * recomputes the line.
 *
 * The step is added in exact decimal arithmetic: the two quantities are read
 * as exact decimals, brought to one scale and added as whole numbers. No float
 * takes part, so 0.0025 + 0.0025 is 0.005 and never 0.005000000000000001, and
 * a fourth decimal (0.0025) is kept.
 *
 * @param input The line without its quantity, the quantity it has, and the step
 * @returns The recomputed line, or null when the step brings the quantity to zero (the line leaves the cart)
 */
export function stepCartLineQuantity(input: StepCartLineQuantityInput): RefreshedCartLineQuantity | null {
  const { currentQuantity, delta, ...line } = input
  let current: ExactDecimal
  let step: ExactDecimal
  try {
    current = parseExactDecimal(currentQuantity, STEP_QUANTITY_OPTIONS)
    step = parseExactDecimal(delta, STEP_QUANTITY_OPTIONS)
  } catch {
    throw uomError('UOM_QTY_INVALID')
  }
  const scale = Math.max(current.scale, step.scale)
  const coefficient = current.coefficient * pow10(scale - current.scale)
    + step.coefficient * pow10(scale - step.scale)
  if (coefficient === ZERO) return null
  return refreshCartLineQuantity({
    ...line,
    quantity: exactDecimalToString({ coefficient, scale }),
  })
}
