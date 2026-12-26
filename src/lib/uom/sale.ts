import type { NextResponse } from 'next/server'
import type { TenantDb } from '@/lib/db/tenant-context'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { currencyDecimals } from '@/lib/money/currencies'
import {
  computePhysicalAvailability,
  type PhysicalAvailabilityResult,
} from '@/lib/pos/hold-stock'
import { WORK_ORDER_RESERVING_STATUSES } from '@/lib/sales/stock-reservations'
import { checkAvailability, readHeldLineBaseMills } from './availability'
import {
  planIngredientConsumption,
  type ConsumptionPlanResult,
  type IngredientConsumptionContribution,
} from './consumption'
import {
  exactDecimalToString,
  formatConversionFactor,
  formatQuantityIncrement,
  normalizeExactDecimal,
  parseConversionFactor,
  parseExactDecimal,
  parseQuantityIncrement,
  pow10,
} from './decimal'
import { uomError } from './errors'
import { uomErrorResponse } from './http'
import {
  assertLockSetUnchanged,
  prelockInventory,
  type InventoryPrelockResult,
} from './locks'
import {
  allocateReturnEntitlement,
  amountFromMinor,
  assertSupportedCurrency,
  lineTotalFromRate,
  minorFromAmount,
  resolveUnitPrice,
  roundHalfUpRatio,
} from './money'
import {
  convertToBaseExact,
  exactRatioOfDecimal,
  formatBaseQuantity,
  parseAggregateBaseQuantityMills,
  parseBaseQuantityText,
  parseQuantity,
  reduceRatio,
  requireInventoryQuantity,
} from './quantity'
import {
  parseCommercialUomRequest,
  parseCommercialUomRequestWithClient,
  type UomQueryable,
} from './resolve'
import {
  assertUniqueSerialIds,
  expectedWholeSerialCount,
  validatePhysicalSerials,
  type PhysicalSerial,
} from './serials'
import {
  assertBaseQuantityAssertion,
  assertFactorAssertion,
  assertUnitVersionMatches,
  buildStructuredSnapshot,
  hasOwnKey,
  hasUomMetadata,
  isValidUuid,
  parseStructuredLineSelection,
  readRootContractVersion,
  rejectMisplacedVersionFields,
  UOM_METADATA_KEYS,
  validateAcceptedSnapshot,
} from './snapshot'
import type { ConversionFactor, ExactDecimal, ExactRatio } from './types'

const ZERO = BigInt(0)
const ONE = BigInt(1)
const TWO = BigInt(2)
const FIVE = BigInt(5)
const HUNDRED = BigInt(100)
const THOUSAND = BigInt(1000)
const SCALE_9 = BigInt(1000000000)

const SALE_SERVER_OWNED_FIELDS = [
  'unitCode',
  'baseUnitCode',
  'quantityIncrement',
  'pricingBaseAmount',
] as const

export interface SaleModifierInput {
  id?: string
  optionId?: string
  name: string
  price?: string | number
  serverPrice?: string | null
  quantity?: string | number
}

export interface SalePerformerInput {
  userId: string
  shareBps: number
}

export interface SaleRestaurantIdentity {
  restaurantOrderId?: string | null
  restaurantOrderItemId?: string | null
  restaurantBillPartId?: string | null
  restaurantBillPartLineId?: string | null
  quantityShare?: string | null
}

export interface AcceptedSaleSnapshotInput {
  itemId?: string
  itemUnitId: string
  unitCode: string
  baseUnitCode: string
  conversionFactor: string
  quantityIncrement: string
  unitVersion: number
  baseQuantity: string
  pricingBaseAmount: string | null
  unitPrice?: string | null
  measuredQuantity?: string | null
  measurementUnitCode?: string | null
  savedSplitCost?: string | null
  expectedSplitCost?: string | null
  parentTotalCost?: string | null
  parentTotalBaseQuantity?: string | null
  allocatedBaseQuantity?: string | null
  originalLineCogs?: string | number | null
  originalBaseQuantity?: string | null
}

export interface SaleLineInput {
  itemId?: string | null
  name: string
  quantity: string | number
  itemUnitId?: string | null
  unitVersion?: number | null
  conversionFactor?: string | null
  baseQuantity?: string | null
  unitPrice?: string | number | null
  total?: string | number | null
  measuredQuantity?: string | null
  measurementUnitCode?: string | null
  requiresMeasurement?: boolean
  modifiers?: readonly SaleModifierInput[]
  modifiersValid?: boolean
  discount?: string | number | null
  discountType?: 'fixed' | 'percentage' | null
  taxTemplateId?: string | null
  taxRate?: string | number | null
  taxInclusive?: boolean
  serialNumberIds?: readonly string[] | null
  performers?: readonly SalePerformerInput[]
  restaurant?: SaleRestaurantIdentity | null
  originalSaleItemId?: string | null
  originalLineCogs?: string | number | null
  originalBaseQuantity?: string | null
  cumulativeReturnedBaseQuantity?: string | null
  previouslyAllocatedCogs?: string | number | null
  salesOrderItemId?: string | null
  lineKind?: string | null
  acceptedSnapshot?: AcceptedSaleSnapshotInput | null
  isReturn?: boolean
}

export interface SaleCatalogueItem {
  id: string
  name?: string
  sellingPrice: string
  costPrice: string
  valuationRate?: string | null
  isActive: boolean
  trackStock: boolean
  isWeighable: boolean
  requiresWholeQuantity: boolean
  trackSerialNumbers: boolean
}

export interface SaleCatalogueMapping {
  id: string
  tenantId: string
  itemId: string
  unitId: string
  unitCode: string
  baseUnitCode: string
  conversionFactor: string
  quantityIncrement: string
  version: number
  isBase: boolean
  allowPurchase: boolean
  allowSale: boolean
  allowConsumption: boolean
  allowOrdinarySale?: boolean
  sellingPrice: string | null
  isActive: boolean
  unitActive: boolean
}

export interface SaleUnitCatalogue {
  items: readonly SaleCatalogueItem[]
  mappings: readonly SaleCatalogueMapping[]
}

export interface SaleLinePricingInput {
  baseUnitPrice: string
  explicitMappingPrice?: string | null
  submittedUnitPrice?: string | number | null
  submittedTotal?: string | number | null
  isReturn?: boolean
  currency: string
  factor: ConversionFactor
  commercialQuantity: ExactDecimal
  pricingQuantity?: ExactDecimal
  measuredQuantityOne?: boolean
  allowPriceChange?: boolean
  allowProjectedDisplayRateMatch?: boolean
  allowDiscount?: boolean
  modifiers?: readonly SaleModifierInput[]
  modifiersValid?: boolean
  verifiedModifierPrices?: ReadonlyMap<string, string>
  discount?: string | number | null
  discountType?: 'fixed' | 'percentage' | null
  taxRate?: string | number | null
  taxInclusive?: boolean
}

export interface SaleLinePricingResult {
  priceSource: 'proportional' | 'explicit'
  unitPrice: string
  unitPriceMinor: bigint
  pricingBaseAmount: string | null
  subtotal: string
  subtotalMinor: bigint
  modifiersTotal: string
  modifiersMinor: bigint
  discountAmount: string
  discountMinor: bigint
  taxableAmount: string
  taxableMinor: bigint
  taxAmount: string
  taxMinor: bigint
  total: string
  totalMinor: bigint
  exactRate: ExactRatio
}

export interface SaleUnitSnapshotFields {
  itemUnitId: string | null
  unitCode: string | null
  baseUnitCode: string | null
  conversionFactor: string | null
  quantityIncrement: string | null
  unitVersion: number | null
  baseQuantity: string | null
  pricingBaseAmount: string | null
  measuredQuantity: string | null
  measurementUnitCode: string | null
}

export interface SaleStockLineProjection {
  itemId: string | null
  name: string
  quantity: number
  baseMills: bigint
  baseQuantity: string
  trackStock: boolean
  serialNumberIds?: readonly string[]
}

export interface SaleLineCostInput {
  mode: 'issue' | 'return'
  currency: string
  baseMills: bigint
  baseCost?: string | number | null
  trackStock?: boolean
  hasUnitSnapshot?: boolean
  savedSplitCost?: string | null
  expectedSplitCost?: string | null
  verifySplitCost?: boolean
  originalLineCogs?: string | number | null
  originalBaseMills?: bigint
  cumulativeReturnedBaseMills?: bigint
  previouslyAllocatedCogs?: string | number | null
}

export interface SaleLineCostResult {
  lineCogs: string | null
  returnedCogs: string | null
  remainingCogs: string | null
  minor: bigint
}

export interface PreparedSaleLine {
  index: number
  itemId: string | null
  name: string
  isLegacy: boolean
  commercialQuantity: string
  unitPrice: string
  pricingBaseAmount: string | null
  baseMills: bigint
  baseQuantity: string
  trackStock: boolean
  itemUnitId: string | null
  unitId: string | null
  unitCode: string | null
  baseUnitCode: string | null
  conversionFactor: string | null
  quantityIncrement: string | null
  unitVersion: number | null
  measuredQuantity: string | null
  measurementUnitCode: string | null
  serialNumberIds: string[]
  pricing: SaleLinePricingResult | null
  cost: SaleLineCostResult
  identityKey: string
  snapshot: SaleUnitSnapshotFields
  stockLine: SaleStockLineProjection
  isReturn: boolean
  savedSplitCost: string | null
  originalSaleItemId: string | null
  salesOrderItemId: string | null
  modifiers: SaleModifierInput[]
  performers: SalePerformerInput[]
  restaurant: SaleRestaurantIdentity | null
  taxTemplateId: string | null
  taxRate: string
  taxInclusive: boolean
  discount: string
  discountType: 'fixed' | 'percentage' | null
  lineKind: string | null
}

export interface PreparedSaleUnitsInput {
  tenantId: string
  currency: string
  uomContractVersion?: 1
  rawRoot?: unknown
  lines: readonly SaleLineInput[]
  catalogue?: SaleUnitCatalogue
  client?: UomQueryable
  allowPriceChange?: boolean
  allowDiscount?: boolean
  allowProjectedDisplayRateMatch?: boolean
  splitValidationMode?: 'issue' | 'create'
}

export interface PreparedSaleUnitsResult {
  version: 'legacy' | 'v1'
  lines: PreparedSaleLine[]
  groupedDemandByItem: Map<string, bigint>
  subtotal: string
  subtotalMinor: bigint
  discountTotal: string
  discountMinor: bigint
  taxTotal: string
  taxMinor: bigint
  total: string
  totalMinor: bigint
  totalCogs: string
  totalCogsMinor: bigint
}

export interface LockedSaleLine extends PreparedSaleLine {
  unitCostLocked: string | null
  cost: SaleLineCostResult
}

export interface LockAndValidateSaleUnitsInput {
  tenantId: string
  branchId: string
  warehouseId: string
  scope: BranchScope
  currency: string
  uomContractVersion?: 1
  rawRoot?: unknown
  lines: readonly SaleLineInput[]
  ingredients?: readonly IngredientConsumptionContribution[]
  excludeHeldSaleId?: string | null
  allowNegativeStock?: boolean
  allowPriceChange?: boolean
  allowDiscount?: boolean
  allowProjectedDisplayRateMatch?: boolean
  splitValidationMode?: 'issue' | 'create'
}

export interface LockedSalePlan {
  version: 'legacy' | 'v1'
  lines: LockedSaleLine[]
  ingredientPlan: ConsumptionPlanResult | null
  groupedDemandByWarehouseItem: Map<string, bigint>
  lockSet: InventoryPrelockResult
  subtotal: string
  subtotalMinor: bigint
  discountTotal: string
  discountMinor: bigint
  taxTotal: string
  taxMinor: bigint
  total: string
  totalMinor: bigint
  totalCogs: string
  totalCogsMinor: bigint
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function hasDefinedOwnKey(value: unknown, key: string): boolean {
  return hasOwnKey(value, key) && (value as Record<string, unknown>)[key] !== undefined
}

function inspectRawSaleLines(raw: Record<string, unknown>): Record<string, unknown>[] | null {
  const candidates: unknown[] = []
  let foundArray = false
  if (Array.isArray(raw.items)) {
    foundArray = true
    candidates.push(...raw.items)
  }
  if (Array.isArray(raw.cartItems)) {
    foundArray = true
    candidates.push(...raw.cartItems)
  }
  if (!foundArray) return null
  return candidates.filter((entry): entry is Record<string, unknown> => isPlainObject(entry))
}

/**
 * Raw body options for sale checkout requests. Preserves UOM keys across
 * null/blank stripping and enforces v1/legacy UOM contract invariants before
 * Zod coercion can mask stable UOM_* refusal codes.
 */
export const saleBodyOptions = {
  preserveIdentifierFields: [...UOM_METADATA_KEYS, 'uomContractVersion'] as readonly string[],
  checkRaw(raw: unknown): NextResponse | null {
    if (!isPlainObject(raw)) return null

    const hasVersionMarker = hasDefinedOwnKey(raw, 'uomContractVersion')
    if (hasVersionMarker) {
      const version = raw.uomContractVersion
      if (typeof version !== 'number' || !Number.isInteger(version) || version !== 1) {
        return uomErrorResponse(
          uomError('UOM_SNAPSHOT_INVALID', 'The only supported uomContractVersion is the integer 1'),
        )
      }
    }

    if (hasDefinedOwnKey(raw, 'itemUnitId')) {
      return uomErrorResponse(uomError('UOM_REFERENCE_INVALID'))
    }
    if (UOM_METADATA_KEYS.some((key) => hasDefinedOwnKey(raw, key))) {
      return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID'))
    }

    const lineObjects = inspectRawSaleLines(raw)
    if (!lineObjects) return null

    for (const line of lineObjects) {
      if (hasDefinedOwnKey(line, 'uomContractVersion')) {
        return uomErrorResponse(
          uomError('UOM_SNAPSHOT_INVALID', 'uomContractVersion must be sent at the request root only'),
        )
      }
      if (hasDefinedOwnKey(line, 'itemUnitId') && !isValidUuid(line.itemUnitId)) {
        return uomErrorResponse(uomError('UOM_REFERENCE_INVALID'))
      }
    }

    if (!hasVersionMarker) {
      // Unversioned requests with a valid UUID itemUnitId defer so
      // parseCommercialUomRequestWithClient enforces US8.AC-8 precedence.
      if (lineObjects.some((line) => hasDefinedOwnKey(line, 'itemUnitId'))) {
        return null
      }
      if (lineObjects.some((line) => UOM_METADATA_KEYS.some((key) => hasDefinedOwnKey(line, key)))) {
        return uomErrorResponse(
          uomError('UOM_SNAPSHOT_INVALID', 'Unit metadata requires the v1 contract marker'),
        )
      }
      return null
    }

    const isReturn = raw.isReturn === true
    const cartLines = new Set(Array.isArray(raw.cartItems) ? raw.cartItems : [])
    const validMoney = (value: unknown, allowNegative = false): boolean => {
      try {
        const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
        if (!/^-?\d+(?:\.\d{1,12})?$/.test(text)) return false
        parseExactDecimal(text, { allowNegative, allowZero: true, maxScale: 12 })
        return true
      } catch {
        return false
      }
    }

    for (const line of lineObjects) {
      if (SALE_SERVER_OWNED_FIELDS.some((key) => hasDefinedOwnKey(line, key))) {
        return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID'))
      }
      if (isValidUuid(line.itemId) && !hasDefinedOwnKey(line, 'itemUnitId')) {
        return uomErrorResponse(uomError('UOM_UNIT_REQUIRED'))
      }
      if (hasDefinedOwnKey(line, 'unitVersion')) {
        const unitVersion = line.unitVersion
        if (typeof unitVersion !== 'number' || !Number.isInteger(unitVersion) || unitVersion <= 0) {
          return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID', 'unitVersion must be a positive integer'))
        }
      }
      if (hasDefinedOwnKey(line, 'itemUnitId') && !hasDefinedOwnKey(line, 'unitVersion')
          && !(isReturn && isValidUuid(line.originalSaleItemId))) {
        return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID', 'unitVersion is required for selected unit'))
      }
      if (hasDefinedOwnKey(line, 'conversionFactor')) {
        try {
          if (typeof line.conversionFactor !== 'string') throw uomError('UOM_SNAPSHOT_INVALID')
          parseConversionFactor(line.conversionFactor)
        } catch {
          return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID', 'conversionFactor must be a positive exact decimal'))
        }
      }
      if (hasDefinedOwnKey(line, 'baseQuantity')) {
        try {
          if (typeof line.baseQuantity !== 'string') throw uomError('UOM_SNAPSHOT_INVALID')
          parseExactDecimal(line.baseQuantity, { allowNegative: isReturn, allowZero: false, maxIntegerDigits: 12, maxScale: 6 })
        } catch {
          return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID', 'baseQuantity must be exact decimal text'))
        }
      }
      const hasMeasured = hasDefinedOwnKey(line, 'measuredQuantity')
      const hasMeasCode = hasDefinedOwnKey(line, 'measurementUnitCode')
      if (hasMeasured !== hasMeasCode) {
        return uomErrorResponse(uomError('UOM_MEASUREMENT_INVALID'))
      }
      if (hasMeasured) {
        if (typeof line.measuredQuantity !== 'string') return uomErrorResponse(uomError('UOM_MEASUREMENT_INVALID'))
        try {
          parseQuantity(line.measuredQuantity.trim(), { allowNegative: false, allowZero: false })
        } catch {
          return uomErrorResponse(uomError('UOM_MEASUREMENT_INVALID'))
        }
      }
      if (
        hasMeasCode
        && (
          typeof line.measurementUnitCode !== 'string'
          || line.measurementUnitCode.trim() === ''
          || line.measurementUnitCode.trim().length > 50
        )
      ) {
        return uomErrorResponse(uomError('UOM_MEASUREMENT_INVALID'))
      }
      const requiresPrice = cartLines.has(line) || hasDefinedOwnKey(line, 'quantity')
      if (requiresPrice) {
        let quantity: ExactDecimal
        try {
          const text = typeof line.quantity === 'number' || typeof line.quantity === 'string' ? String(line.quantity).trim() : ''
          if (!/^-?\d+(?:\.\d{1,4})?$/.test(text)) return uomErrorResponse(uomError('UOM_QTY_INVALID'))
          quantity = parseQuantity(text, { allowNegative: isReturn, allowZero: false })
        } catch {
          return uomErrorResponse(uomError('UOM_QTY_INVALID'))
        }
        if ((quantity.coefficient < ZERO) !== isReturn) {
          return uomErrorResponse(uomError('UOM_QTY_INVALID'))
        }
        if (hasMeasured && exactDecimalToString(quantity) !== (isReturn ? '-1' : '1')) {
          return uomErrorResponse(uomError('UOM_MEASUREMENT_INVALID', 'Measured sales must use commercial quantity 1'))
        }
      }
      if (((requiresPrice || hasDefinedOwnKey(line, 'unitPrice')) && !validMoney(line.unitPrice, isReturn))
          || (hasDefinedOwnKey(line, 'discount') && !validMoney(line.discount))) {
        return uomErrorResponse(uomError('UOM_PRICE_INVALID'))
      }
      if ((hasDefinedOwnKey(line, 'total') && !validMoney(line.total, isReturn))
          || (hasDefinedOwnKey(line, 'taxAmount') && !validMoney(line.taxAmount))) {
        return uomErrorResponse(uomError('UOM_TOTAL_MISMATCH'))
      }
    }

    for (const key of ['subtotal', 'total', 'discount', 'tax', 'amountPaid', 'creditAmount', 'refundAmount']) {
      const required = (key === 'subtotal' || key === 'total') && cartLines.size > 0
      if ((required || hasDefinedOwnKey(raw, key)) && !validMoney(raw[key], isReturn && (key === 'subtotal' || key === 'total'))) {
        return uomErrorResponse(uomError('UOM_TOTAL_MISMATCH'))
      }
    }
    return null
  },
}

type SaleIdentityInput =
  | PreparedSaleLine
  | (SaleLineInput & {
      unitCode?: string | null
      baseUnitCode?: string | null
      pricingBaseAmount?: string | null
      discount?: string | number | null
    })

function normalizeNullableLower(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed.toLowerCase()
}

function normalizeDecimalText(value: string | number | null | undefined, fallback: string): string {
  if (value === undefined || value === null) return fallback
  const text = typeof value === 'string' ? value.trim() : String(value)
  if (text.length === 0) return fallback
  try {
    return exactDecimalToString(
      parseExactDecimal(text, { allowNegative: true, allowZero: true, maxIntegerDigits: 18, maxScale: 12 }),
    )
  } catch {
    return text
  }
}

function normalizeNullableDecimalText(value: string | number | null | undefined): string | null {
  if (value === undefined || value === null) return null
  const text = typeof value === 'string' ? value.trim() : String(value)
  if (text.length === 0) return null
  try {
    return exactDecimalToString(
      parseExactDecimal(text, { allowNegative: true, allowZero: true, maxIntegerDigits: 18, maxScale: 12 }),
    )
  } catch {
    return text
  }
}

function normalizeFactorText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  try {
    return formatConversionFactor(parseConversionFactor(trimmed))
  } catch {
    return trimmed
  }
}

function normalizeRestaurantIdentity(
  restaurant: SaleRestaurantIdentity | null | undefined,
): Record<string, string | null> | null {
  if (!restaurant) return null
  const normalized = {
    restaurantOrderId: normalizeNullableLower(restaurant.restaurantOrderId),
    restaurantOrderItemId: normalizeNullableLower(restaurant.restaurantOrderItemId),
    restaurantBillPartId: normalizeNullableLower(restaurant.restaurantBillPartId),
    restaurantBillPartLineId: normalizeNullableLower(restaurant.restaurantBillPartLineId),
    quantityShare: normalizeNullableDecimalText(restaurant.quantityShare),
  }
  const hasAny = Object.values(normalized).some((val) => val !== null)
  return hasAny ? normalized : null
}

/**
 * Computes a deterministic canonical identity key for a sale cart line across
 * every commercially significant attribute so incompatible lines never merge.
 */
export function saleCartLineIdentity(line: SaleIdentityInput): string {
  const accepted = 'acceptedSnapshot' in line ? line.acceptedSnapshot ?? null : null
  const itemId = normalizeNullableLower(line.itemId ?? accepted?.itemId ?? null)
  const itemUnitId = normalizeNullableLower(line.itemUnitId ?? accepted?.itemUnitId ?? null)
  const unitCode = normalizeNullableLower(line.unitCode ?? accepted?.unitCode ?? null)
  const conversionFactor = normalizeFactorText(line.conversionFactor ?? accepted?.conversionFactor ?? null)
  const unitVersion = line.unitVersion ?? accepted?.unitVersion ?? null
  const measuredQuantity = normalizeNullableDecimalText(
    line.measuredQuantity ?? accepted?.measuredQuantity ?? null,
  )
  const measurementUnitCode = normalizeNullableLower(
    line.measurementUnitCode ?? accepted?.measurementUnitCode ?? null,
  )
  const unitPrice = normalizeNullableDecimalText(line.unitPrice ?? null)
  const pricingBaseAmount = normalizeNullableDecimalText(
    line.pricingBaseAmount ?? accepted?.pricingBaseAmount ?? null,
  )

  const normalizedModifiers = (line.modifiers ?? [])
    .map((mod) => ({
      id: normalizeNullableLower(mod.id ?? null),
      optionId: normalizeNullableLower(mod.optionId ?? null),
      name: mod.name.trim(),
      price: normalizeDecimalText(mod.serverPrice ?? mod.price ?? null, '0'),
      quantity: normalizeDecimalText(mod.quantity ?? null, '1'),
    }))
    .sort(
      (left, right) =>
        compareText(left.id ?? '', right.id ?? '')
        || compareText(left.optionId ?? '', right.optionId ?? '')
        || compareText(left.name, right.name)
        || compareText(left.price, right.price)
        || compareText(left.quantity, right.quantity),
    )

  const rawDiscount = 'discount' in line && line.discount !== undefined ? line.discount : null
  const discount = normalizeDecimalText(rawDiscount, '0')
  const isReturn = Boolean(line.isReturn)
  const discountType = line.discountType ?? null
  const taxTemplateId = normalizeNullableLower(line.taxTemplateId ?? null)
  const taxRate = normalizeDecimalText(line.taxRate ?? null, '0')
  const taxInclusive = Boolean(line.taxInclusive)

  const serialNumberIds = Array.from(
    new Set(
      (line.serialNumberIds ?? [])
        .map((id) => id.trim().toLowerCase())
        .filter((id) => id.length > 0),
    ),
  ).sort(compareText)

  const performers = (line.performers ?? [])
    .map((performer) => ({
      userId: performer.userId.trim().toLowerCase(),
      shareBps: performer.shareBps,
    }))
    .sort((left, right) => compareText(left.userId, right.userId) || (left.shareBps - right.shareBps))

  const restaurant = normalizeRestaurantIdentity(line.restaurant ?? null)
  const originalSaleItemId = normalizeNullableLower(line.originalSaleItemId ?? null)
  const salesOrderItemId = normalizeNullableLower(line.salesOrderItemId ?? null)
  const lineKind = normalizeNullableLower(line.lineKind ?? null)

  return JSON.stringify({
    itemId,
    itemUnitId,
    unitCode,
    conversionFactor,
    unitVersion,
    measuredQuantity,
    measurementUnitCode,
    unitPrice,
    pricingBaseAmount,
    modifiers: normalizedModifiers,
    discount,
    isReturn,
    discountType,
    taxTemplateId,
    taxRate,
    taxInclusive,
    serialNumberIds,
    performers,
    restaurant,
    originalSaleItemId,
    salesOrderItemId,
    lineKind,
  })
}

export function areSaleCartLinesMergeable(
  left: SaleIdentityInput,
  right: SaleIdentityInput,
): boolean {
  return saleCartLineIdentity(left) === saleCartLineIdentity(right)
}

function parsePositiveModifierQuantity(raw: string | number | null | undefined): ExactDecimal {
  if (raw === undefined || raw === null) {
    return { coefficient: ONE, scale: 0 }
  }
  try {
    return parseExactDecimal(raw, {
      allowNegative: false,
      allowZero: false,
      maxIntegerDigits: 12,
      maxScale: 6,
    })
  } catch {
    throw uomError('MODIFIER_SELECTION_INVALID', 'Modifier quantity must be positive')
  }
}

/**
 * Computes exact per-line pricing (proportional vs explicit rate, override checks,
 * modifiers, discount, exclusive/inclusive tax, and client total verification).
 */
export function calculateSaleLinePricing(input: SaleLinePricingInput): SaleLinePricingResult {
  if (input.modifiersValid === false) {
    throw uomError('MODIFIER_SELECTION_INVALID')
  }
  assertSupportedCurrency(input.currency)

  const cataloguePrice = resolveUnitPrice({
    baseUnitPrice: input.baseUnitPrice,
    explicitUnitPrice: input.explicitMappingPrice ?? undefined,
    currency: input.currency,
    factor: input.factor,
  })

  const pricingQty = input.pricingQuantity ?? input.commercialQuantity
  const catalogueCharge = lineTotalFromRate(cataloguePrice.rate, pricingQty, input.currency)
  let appliedPrice = cataloguePrice
  let lineCharge = catalogueCharge
  if (input.submittedUnitPrice !== undefined && input.submittedUnitPrice !== null) {
    let parsedSubmitted: ExactDecimal
    try {
      parsedSubmitted = parseExactDecimal(input.submittedUnitPrice, {
        allowNegative: false,
        allowZero: true,
        maxIntegerDigits: 11,
        maxScale: 12,
      })
    } catch {
      throw uomError('UOM_PRICE_INVALID')
    }
    const decimals = currencyDecimals(input.currency)
    const submittedRate = reduceRatio(
      parsedSubmitted.coefficient * pow10(decimals),
      pow10(parsedSubmitted.scale),
    )
    const matchesExactCatalogueRate =
      submittedRate.numerator * cataloguePrice.rate.denominator
      === cataloguePrice.rate.numerator * submittedRate.denominator
    let matchesProjectedSnapshotRate = false
    if (input.allowProjectedDisplayRateMatch === true && cataloguePrice.source === 'proportional') {
      const normalizedSubmitted = normalizeExactDecimal(parsedSubmitted)
      if (normalizedSubmitted.scale <= decimals) {
        const submittedDisplayMinor =
          normalizedSubmitted.coefficient * pow10(decimals - normalizedSubmitted.scale)
        matchesProjectedSnapshotRate =
          submittedDisplayMinor === minorFromAmount(cataloguePrice.unitPrice, input.currency)
      }
    }
    const matchesMeasuredCharge = input.measuredQuantityOne === true
      && submittedRate.numerator === catalogueCharge.minor * submittedRate.denominator
    const matchesCatalogueRate = matchesExactCatalogueRate || matchesProjectedSnapshotRate || matchesMeasuredCharge
    if (!matchesCatalogueRate) {
      if (input.allowPriceChange === false) {
        throw uomError('RATE_CHANGE_NOT_ALLOWED')
      }
      appliedPrice = resolveUnitPrice({
        baseUnitPrice: input.baseUnitPrice,
        explicitUnitPrice: input.submittedUnitPrice,
        currency: input.currency,
        factor: input.factor,
      })
      lineCharge = lineTotalFromRate(
        appliedPrice.rate,
        input.measuredQuantityOne ? input.commercialQuantity : pricingQty,
        input.currency,
      )
    }
  }

  const unitPriceMinor = minorFromAmount(appliedPrice.unitPrice, input.currency)
  const pricingBaseAmount = appliedPrice.source === 'proportional'
    ? amountFromMinor(minorFromAmount(input.baseUnitPrice, input.currency), input.currency)
    : null

  const subtotalMinor = lineCharge.minor
  const subtotal = lineCharge.amount

  const modifiersList = input.modifiers ?? []
  if (modifiersList.length > 0 && input.modifiersValid !== true) {
    throw uomError('MODIFIER_SELECTION_INVALID')
  }
  let modifiersCharge: ExactRatio = { numerator: ZERO, denominator: ONE }
  for (const mod of modifiersList) {
    const modKey = mod.id ? mod.id.trim().toLowerCase() : ''
    const authoritativePrice = mod.serverPrice !== undefined && mod.serverPrice !== null
      ? mod.serverPrice
      : (modKey.length > 0 ? input.verifiedModifierPrices?.get(modKey) : undefined)
    if (authoritativePrice === undefined || authoritativePrice === null) {
      throw uomError('MODIFIER_SELECTION_INVALID', 'Modifier requires server-verified price')
    }
    const modPriceMinor = minorFromAmount(authoritativePrice, input.currency)
    const modQty = exactRatioOfDecimal(parsePositiveModifierQuantity(mod.quantity))
    modifiersCharge = reduceRatio(
      modifiersCharge.numerator * modQty.denominator + modPriceMinor * modQty.numerator * modifiersCharge.denominator,
      modifiersCharge.denominator * modQty.denominator,
    )
  }
  const modifiersMinor = roundHalfUpRatio(modifiersCharge.numerator, modifiersCharge.denominator)
  const modifiersTotal = amountFromMinor(modifiersMinor, input.currency)
  const grossMinor = subtotalMinor + modifiersMinor

  let discountParsed: ExactDecimal
  try {
    discountParsed = parseExactDecimal(input.discount ?? '0', {
      allowNegative: false,
      allowZero: true,
      maxIntegerDigits: 11,
      maxScale: 4,
    })
  } catch {
    throw uomError('UOM_PRICE_INVALID')
  }
  if (discountParsed.coefficient > ZERO && input.allowDiscount === false) {
    throw uomError('DISCOUNT_NOT_ALLOWED')
  }

  let discountMinor = ZERO
  if (discountParsed.coefficient > ZERO) {
    if (input.discountType === 'percentage') {
      const hundredScaled = HUNDRED * pow10(discountParsed.scale)
      if (discountParsed.coefficient > hundredScaled) {
        throw uomError('UOM_PRICE_INVALID')
      }
      discountMinor = roundHalfUpRatio(grossMinor * discountParsed.coefficient, hundredScaled)
    } else {
      discountMinor = minorFromAmount(input.discount, input.currency)
    }
  }
  if (discountMinor > grossMinor) {
    throw uomError('UOM_PRICE_INVALID')
  }
  const discountAmount = amountFromMinor(discountMinor, input.currency)
  const netAfterDiscountMinor = grossMinor - discountMinor

  let taxRateParsed: ExactDecimal
  try {
    taxRateParsed = parseExactDecimal(input.taxRate ?? '0', {
      allowNegative: false,
      allowZero: true,
      maxIntegerDigits: 3,
      maxScale: 4,
    })
  } catch {
    throw uomError('UOM_PRICE_INVALID')
  }
  const taxHundredScaled = HUNDRED * pow10(taxRateParsed.scale)
  if (taxRateParsed.coefficient > taxHundredScaled) {
    throw uomError('UOM_PRICE_INVALID')
  }

  let taxableMinor: bigint
  let taxMinor: bigint
  let totalMinor: bigint
  if (taxRateParsed.coefficient === ZERO) {
    taxableMinor = netAfterDiscountMinor
    taxMinor = ZERO
    totalMinor = netAfterDiscountMinor
  } else if (input.taxInclusive === true) {
    totalMinor = netAfterDiscountMinor
    const denom = taxHundredScaled + taxRateParsed.coefficient
    taxMinor = roundHalfUpRatio(netAfterDiscountMinor * taxRateParsed.coefficient, denom)
    taxableMinor = totalMinor - taxMinor
  } else {
    taxableMinor = netAfterDiscountMinor
    taxMinor = roundHalfUpRatio(netAfterDiscountMinor * taxRateParsed.coefficient, taxHundredScaled)
    totalMinor = netAfterDiscountMinor + taxMinor
  }

  if (input.submittedTotal !== undefined && input.submittedTotal !== null) {
    let submittedTotalMinor: bigint
    if (input.isReturn === true && typeof input.submittedTotal === 'number' && input.submittedTotal < 0) {
      submittedTotalMinor = minorFromAmount(-input.submittedTotal, input.currency)
    } else if (input.isReturn === true && typeof input.submittedTotal === 'string' && input.submittedTotal.trim().startsWith('-')) {
      const unsignedSubmitted = input.submittedTotal.trim().slice(1)
      if (!/^\d/.test(unsignedSubmitted)) {
        throw uomError('UOM_PRICE_INVALID')
      }
      submittedTotalMinor = minorFromAmount(unsignedSubmitted, input.currency)
    } else {
      submittedTotalMinor = minorFromAmount(input.submittedTotal, input.currency)
    }
    if (submittedTotalMinor !== totalMinor) {
      throw uomError('UOM_TOTAL_MISMATCH')
    }
  }

  return {
    priceSource: appliedPrice.source,
    unitPrice: appliedPrice.unitPrice,
    unitPriceMinor,
    pricingBaseAmount,
    subtotal,
    subtotalMinor,
    modifiersTotal,
    modifiersMinor,
    discountAmount,
    discountMinor,
    taxableAmount: amountFromMinor(taxableMinor, input.currency),
    taxableMinor,
    taxAmount: amountFromMinor(taxMinor, input.currency),
    taxMinor,
    total: amountFromMinor(totalMinor, input.currency),
    totalMinor,
    exactRate: appliedPrice.rate,
  }
}

export function saleUnitSnapshot(line: PreparedSaleLine): SaleUnitSnapshotFields {
  if ((line.measuredQuantity !== null) !== (line.measurementUnitCode !== null)) {
    throw uomError(
      'UOM_SNAPSHOT_INVALID',
      'Measured quantity and measurement unit code must both be present or both null',
    )
  }
  if (
    line.itemUnitId !== null
    && (
      line.unitCode === null
      || line.baseUnitCode === null
      || line.conversionFactor === null
      || line.quantityIncrement === null
      || line.unitVersion === null
    )
  ) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'Incomplete structured sale snapshot')
  }
  return {
    itemUnitId: line.itemUnitId,
    unitCode: line.unitCode,
    baseUnitCode: line.baseUnitCode,
    conversionFactor: line.conversionFactor,
    quantityIncrement: line.quantityIncrement,
    unitVersion: line.unitVersion,
    baseQuantity: line.itemUnitId !== null ? line.baseQuantity : null,
    pricingBaseAmount: line.pricingBaseAmount,
    measuredQuantity: line.measuredQuantity,
    measurementUnitCode: line.measurementUnitCode,
  }
}

export function saleStockLine(line: PreparedSaleLine): SaleStockLineProjection {
  if (!line.trackStock || line.itemId === null) {
    return {
      itemId: line.itemId,
      name: line.name,
      quantity: 0,
      baseMills: ZERO,
      baseQuantity: formatBaseQuantity(ZERO),
      trackStock: false,
    }
  }
  const absBaseMills = line.baseMills < ZERO ? -line.baseMills : line.baseMills
  const signedBaseMills = line.isReturn ? -absBaseMills : absBaseMills
  return {
    itemId: line.itemId,
    name: line.name,
    quantity: Number(signedBaseMills) / 1000,
    baseMills: signedBaseMills,
    baseQuantity: formatBaseQuantity(signedBaseMills),
    trackStock: true,
    ...(line.serialNumberIds.length > 0 ? { serialNumberIds: [...line.serialNumberIds] } : {}),
  }
}

/**
 * Computes §1.6 COGS for a sale issue line or customer return line, including
 * saved split-bill cost preservation/verification and `'0.000'` for untracked
 * structured lines (satisfying `sale_items_cogs`).
 */
export function saleLineCost(input: SaleLineCostInput): SaleLineCostResult {
  assertSupportedCurrency(input.currency)
  const absBaseMills = input.baseMills < ZERO ? -input.baseMills : input.baseMills

  if (input.mode === 'return') {
    if (
      input.originalLineCogs !== undefined
      && input.originalLineCogs !== null
      && input.originalBaseMills !== undefined
    ) {
      if (input.originalBaseMills <= ZERO) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'originalBaseMills must be positive')
      }
      const origMinor = minorFromAmount(input.originalLineCogs, input.currency)
      const prevMinor = input.previouslyAllocatedCogs !== undefined && input.previouslyAllocatedCogs !== null
        ? minorFromAmount(input.previouslyAllocatedCogs, input.currency)
        : ZERO
      const cumulative = input.cumulativeReturnedBaseMills ?? absBaseMills
      let allocatedMinor: bigint
      try {
        allocatedMinor = allocateReturnEntitlement({
          originalMinor: origMinor,
          originalBaseMills: input.originalBaseMills,
          cumulativeReturnedBaseMills: cumulative,
          previouslyAllocatedMinor: prevMinor,
        })
      } catch (error) {
        if (error instanceof RangeError) {
          throw uomError('UOM_SNAPSHOT_INVALID', error.message)
        }
        throw error
      }
      const remaining = origMinor - prevMinor - allocatedMinor
      return {
        lineCogs: null,
        returnedCogs: amountFromMinor(allocatedMinor, input.currency),
        remainingCogs: amountFromMinor(remaining > ZERO ? remaining : ZERO, input.currency),
        minor: allocatedMinor,
      }
    }

    if (input.hasUnitSnapshot === true) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Structured return requires originalLineCogs and originalBaseMills')
    }

    if (input.trackStock === false) {
      return { lineCogs: null, returnedCogs: null, remainingCogs: null, minor: ZERO }
    }

    const unitCostMinor = input.baseCost !== undefined && input.baseCost !== null
      ? minorFromAmount(input.baseCost, input.currency)
      : ZERO
    const cogsMinor = roundHalfUpRatio(absBaseMills * unitCostMinor, THOUSAND)
    return {
      lineCogs: null,
      returnedCogs: amountFromMinor(cogsMinor, input.currency),
      remainingCogs: null,
      minor: cogsMinor,
    }
  }

  if (input.trackStock === false) {
    if (input.hasUnitSnapshot === true) {
      return {
        lineCogs: amountFromMinor(ZERO, input.currency),
        returnedCogs: null,
        remainingCogs: null,
        minor: ZERO,
      }
    }
    return { lineCogs: null, returnedCogs: null, remainingCogs: null, minor: ZERO }
  }

  if (input.savedSplitCost !== undefined && input.savedSplitCost !== null) {
    let savedMinor: bigint
    try {
      savedMinor = minorFromAmount(input.savedSplitCost, input.currency)
    } catch {
      throw uomError('UOM_SNAPSHOT_INVALID', 'savedSplitCost is invalid')
    }
    if (input.verifySplitCost === true) {
      if (input.expectedSplitCost !== undefined && input.expectedSplitCost !== null) {
        let expectedSplitMinor: bigint
        try {
          expectedSplitMinor = minorFromAmount(input.expectedSplitCost, input.currency)
        } catch {
          throw uomError('UOM_SNAPSHOT_INVALID', 'expectedSplitCost is invalid')
        }
        if (savedMinor !== expectedSplitMinor) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'savedSplitCost disagrees with expectedSplitCost')
        }
      } else if (input.baseCost !== undefined && input.baseCost !== null) {
        const unitCostMinor = minorFromAmount(input.baseCost, input.currency)
        const expectedMinor = roundHalfUpRatio(absBaseMills * unitCostMinor, THOUSAND)
        if (savedMinor !== expectedMinor) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'savedSplitCost disagrees with expected line cost')
        }
      }
    }
    return {
      lineCogs: amountFromMinor(savedMinor, input.currency),
      returnedCogs: null,
      remainingCogs: null,
      minor: savedMinor,
    }
  }

  const unitCostMinor = input.baseCost !== undefined && input.baseCost !== null
    ? minorFromAmount(input.baseCost, input.currency)
    : ZERO
  const cogsMinor = roundHalfUpRatio(absBaseMills * unitCostMinor, THOUSAND)
  return {
    lineCogs: amountFromMinor(cogsMinor, input.currency),
    returnedCogs: null,
    remainingCogs: null,
    minor: cogsMinor,
  }
}

interface CatalogueItemSqlRow {
  id: string
  name: string
  selling_price: string
  cost_price: string
  valuation_rate: string
  is_active: boolean
  track_stock: boolean
  is_weighable: boolean
  requires_whole_quantity: boolean
  track_serial_numbers: boolean
}

interface CatalogueMappingSqlRow {
  id: string
  tenant_id: string
  item_id: string
  unit_id: string
  unit_code: string
  conversion_factor: string
  quantity_increment: string
  version: number
  is_base: boolean
  allow_purchase: boolean
  allow_sale: boolean
  allow_consumption: boolean
  selling_price: string | null
  is_active: boolean
  unit_active: boolean
}

function tryMinor(value: string | null | undefined, currency: string): bigint {
  if (value === undefined || value === null) return ZERO
  try {
    return minorFromAmount(value, currency)
  } catch {
    return ZERO
  }
}

function resolveEffectiveBaseCost(item: SaleCatalogueItem, currency: string): string {
  if (item.valuationRate !== undefined && item.valuationRate !== null) {
    if (tryMinor(item.valuationRate, currency) > ZERO) return item.valuationRate
  }
  return item.costPrice
}

function exactDecimalFromRatio(ratio: ExactRatio): ExactDecimal {
  const reduced = reduceRatio(ratio.numerator, ratio.denominator)
  let d = reduced.denominator
  let twos = 0
  let fives = 0
  while (d % TWO === ZERO) {
    d /= TWO
    twos += 1
  }
  while (d % FIVE === ZERO) {
    d /= FIVE
    fives += 1
  }
  if (d !== ONE) {
    throw uomError('UOM_MEASUREMENT_INVALID', 'Measured quantity cannot be expressed in the selected unit')
  }
  const scale = Math.max(twos, fives)
  const multiplier = (TWO ** BigInt(scale - twos)) * (FIVE ** BigInt(scale - fives))
  return normalizeExactDecimal({ coefficient: reduced.numerator * multiplier, scale })
}

async function loadCatalogueFromClient(
  client: UomQueryable,
  tenantId: string,
  itemIds: readonly string[],
  mappingIds: readonly string[],
): Promise<SaleUnitCatalogue> {
  const itemsById = new Map<string, SaleCatalogueItem>()
  const mappingRows: CatalogueMappingSqlRow[] = []

  const uniqueItemIds = Array.from(new Set(itemIds.map((id) => id.toLowerCase()))).sort(compareText)
  const uniqueMappingIds = Array.from(new Set(mappingIds.map((id) => id.toLowerCase()))).sort(compareText)

  if (uniqueItemIds.length > 0) {
    const itemRes = await client.query<CatalogueItemSqlRow>(
      `SELECT id, name, selling_price::text AS selling_price, cost_price::text AS cost_price,
              valuation_rate::text AS valuation_rate, is_active, track_stock,
              is_weighable, requires_whole_quantity, track_serial_numbers
       FROM items
       WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, uniqueItemIds],
    )
    for (const row of itemRes.rows) {
      itemsById.set(row.id.toLowerCase(), {
        id: row.id,
        name: row.name,
        sellingPrice: row.selling_price,
        costPrice: row.cost_price,
        valuationRate: row.valuation_rate,
        isActive: row.is_active,
        trackStock: row.track_stock,
        isWeighable: row.is_weighable,
        requiresWholeQuantity: row.requires_whole_quantity,
        trackSerialNumbers: row.track_serial_numbers,
      })
    }
  }

  if (uniqueItemIds.length > 0 || uniqueMappingIds.length > 0) {
    const mapRes = await client.query<CatalogueMappingSqlRow>(
      `SELECT m.id, m.tenant_id, m.item_id, m.unit_id, u.code AS unit_code,
              m.conversion_factor::text AS conversion_factor,
              m.quantity_increment::text AS quantity_increment,
              m.version, m.is_base, m.allow_purchase, m.allow_sale, m.allow_consumption,
              m.selling_price::text AS selling_price, m.is_active, u.is_active AS unit_active
       FROM item_units m
       JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
       WHERE m.tenant_id = $1
         AND (m.item_id = ANY($2::uuid[]) OR m.id = ANY($3::uuid[]))`,
      [tenantId, uniqueItemIds, uniqueMappingIds],
    )
    mappingRows.push(...mapRes.rows)
  }

  const baseUnitCodeByItem = new Map<string, string>()
  for (const row of mappingRows) {
    if (row.is_base && row.is_active && row.unit_active) {
      const key = row.item_id.toLowerCase()
      if (!baseUnitCodeByItem.has(key)) {
        baseUnitCodeByItem.set(key, row.unit_code.trim())
      }
    }
  }

  const mappings: SaleCatalogueMapping[] = mappingRows.map((row) => ({
    id: row.id,
    tenantId: row.tenant_id,
    itemId: row.item_id,
    unitId: row.unit_id,
    unitCode: row.unit_code.trim(),
    baseUnitCode: baseUnitCodeByItem.get(row.item_id.toLowerCase()) ?? row.unit_code.trim(),
    conversionFactor: row.conversion_factor,
    quantityIncrement: row.quantity_increment,
    version: Number(row.version),
    isBase: row.is_base,
    allowPurchase: row.allow_purchase,
    allowSale: row.allow_sale,
    allowConsumption: row.allow_consumption,
    sellingPrice: row.selling_price,
    isActive: row.is_active,
    unitActive: row.unit_active,
  }))

  return {
    items: Array.from(itemsById.values()),
    mappings,
  }
}

function validateEnvelopeAndContract(input: PreparedSaleUnitsInput): 'legacy' | 'v1' {
  if (input.rawRoot !== undefined) {
    if (!isPlainObject(input.rawRoot)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The request body must be an object')
    }
    if (hasDefinedOwnKey(input.rawRoot, 'itemUnitId')) {
      throw uomError('UOM_REFERENCE_INVALID')
    }
    if (UOM_METADATA_KEYS.some((key) => hasDefinedOwnKey(input.rawRoot, key))) {
      throw uomError('UOM_SNAPSHOT_INVALID')
    }
  }

  let rootVersion: 'legacy' | 'v1'
  if (input.rawRoot !== undefined && hasDefinedOwnKey(input.rawRoot, 'uomContractVersion')) {
    rootVersion = readRootContractVersion(input.rawRoot)
  } else if (input.uomContractVersion !== undefined) {
    if (input.uomContractVersion !== 1) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The only supported uomContractVersion is the integer 1')
    }
    rootVersion = 'v1'
  } else {
    rootVersion = 'legacy'
  }

  return rootVersion
}

async function checkLegacyUs8Ac8Precedence(
  input: PreparedSaleUnitsInput,
  nonAcceptedLines: readonly SaleLineInput[],
): Promise<void> {
  if (nonAcceptedLines.length === 0) return
  const envelope = { items: nonAcceptedLines }
  if (input.client) {
    await parseCommercialUomRequestWithClient(input.client, input.tenantId, envelope)
    return
  }
  if (input.catalogue) {
    const known = new Set(
      input.catalogue.mappings
        .filter((m) => m.tenantId.toLowerCase() === input.tenantId.toLowerCase())
        .map((m) => m.id.toLowerCase()),
    )
    parseCommercialUomRequest(envelope, {
      explicitMappingCheck: (line) => {
        const id = typeof line.itemUnitId === 'string' ? line.itemUnitId.trim().toLowerCase() : ''
        if (!known.has(id)) throw uomError('UOM_REFERENCE_INVALID')
      },
    })
    return
  }
  parseCommercialUomRequest(envelope)
}

interface SplitGroupTracker {
  parentMills: bigint
  allocatedSum: bigint
  hasSavedCost: boolean
  missingSavedCost: boolean
  savedCostSum: bigint
  expectedParentCostMinor: bigint
  hasExplicitParentCost: boolean
  lineIndices: number[]
}

function computeCatalogueReturnCost(params: {
  currency: string
  absBaseMills: bigint
  trackStock: boolean
  line: SaleLineInput
  accepted: AcceptedSaleSnapshotInput | null
}): SaleLineCostResult {
  const rawOrigCogs = params.line.originalLineCogs ?? params.accepted?.originalLineCogs ?? null
  const rawOrigBase = params.line.originalBaseQuantity ?? params.accepted?.originalBaseQuantity ?? null
  if (
    rawOrigCogs === null
    || rawOrigCogs === undefined
    || rawOrigBase === null
    || rawOrigBase === undefined
  ) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'Structured return requires originalLineCogs and originalBaseQuantity')
  }
  const originalBaseMills = parseBaseQuantityText(rawOrigBase, { allowNegative: false }).mills
  if (originalBaseMills <= ZERO) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'originalBaseQuantity must be positive')
  }
  const rawCumBase = params.line.cumulativeReturnedBaseQuantity ?? null
  const cumulativeReturnedBaseMills = rawCumBase !== null && rawCumBase !== undefined
    ? parseBaseQuantityText(rawCumBase, { allowNegative: false }).mills
    : params.absBaseMills
  const rawPrevCogs = params.line.previouslyAllocatedCogs ?? null
  return saleLineCost({
    mode: 'return',
    currency: params.currency,
    baseMills: params.absBaseMills,
    trackStock: params.trackStock,
    hasUnitSnapshot: true,
    originalLineCogs: rawOrigCogs,
    originalBaseMills,
    cumulativeReturnedBaseMills,
    previouslyAllocatedCogs: rawPrevCogs,
  })
}

function validateLineSerialNumbers(
  item: SaleCatalogueItem,
  line: SaleLineInput,
  absBaseMills: bigint,
  isReturn: boolean,
  seenSerialsAcrossRequest: Set<string>,
): string[] {
  const rawSerials = line.serialNumberIds ?? []
  if (!item.trackSerialNumbers) {
    if (rawSerials.length > 0) throw uomError('UOM_SERIAL_INVALID')
    return []
  }
  const expectedSerials = expectedWholeSerialCount(absBaseMills)
  if (isReturn && line.serialNumberIds === undefined) return []
  if (!Array.isArray(line.serialNumberIds) || rawSerials.length !== expectedSerials) {
    throw uomError('UOM_SERIAL_COUNT_MISMATCH')
  }
  assertUniqueSerialIds(rawSerials)
  const normalizedSerials: string[] = []
  for (const sid of rawSerials) {
    if (!isValidUuid(sid)) throw uomError('UOM_SERIAL_INVALID')
    const lowerSid = sid.trim().toLowerCase()
    if (seenSerialsAcrossRequest.has(lowerSid)) {
      throw uomError('UOM_SERIAL_INVALID', 'A serial is duplicated across lines')
    }
    seenSerialsAcrossRequest.add(lowerSid)
    normalizedSerials.push(lowerSid)
  }
  return normalizedSerials
}

function assemblePreparedSaleLine(params: {
  index: number
  itemId: string | null
  line: SaleLineInput
  isLegacy: boolean
  commercialQuantity: string
  baseMills: bigint
  baseQuantity: string
  trackStock: boolean
  unitId: string | null
  snapshot: SaleUnitSnapshotFields
  serialNumberIds: string[]
  pricing: SaleLinePricingResult
  cost: SaleLineCostResult
  savedSplitCost: string | null
}): PreparedSaleLine {
  const { index, itemId, line, isLegacy, commercialQuantity, baseMills, baseQuantity, trackStock, unitId, snapshot, serialNumberIds, pricing, cost, savedSplitCost } = params
  const isReturn = Boolean(line.isReturn)
  const identityKey = saleCartLineIdentity({
    ...line,
    itemId,
    itemUnitId: snapshot.itemUnitId,
    unitCode: snapshot.unitCode,
    baseUnitCode: snapshot.baseUnitCode,
    conversionFactor: snapshot.conversionFactor,
    unitVersion: snapshot.unitVersion,
    measuredQuantity: snapshot.measuredQuantity,
    measurementUnitCode: snapshot.measurementUnitCode,
    unitPrice: pricing.unitPrice,
    pricingBaseAmount: snapshot.pricingBaseAmount,
    serialNumberIds,
  })
  const assembled: PreparedSaleLine = {
    index,
    itemId,
    name: line.name,
    isLegacy,
    commercialQuantity,
    unitPrice: pricing.unitPrice,
    pricingBaseAmount: pricing.pricingBaseAmount,
    baseMills,
    baseQuantity,
    trackStock,
    itemUnitId: snapshot.itemUnitId,
    unitId,
    unitCode: snapshot.unitCode,
    baseUnitCode: snapshot.baseUnitCode,
    conversionFactor: snapshot.conversionFactor,
    quantityIncrement: snapshot.quantityIncrement,
    unitVersion: snapshot.unitVersion,
    measuredQuantity: snapshot.measuredQuantity,
    measurementUnitCode: snapshot.measurementUnitCode,
    serialNumberIds,
    pricing,
    cost,
    identityKey,
    snapshot,
    stockLine: {
      itemId,
      name: line.name,
      quantity: 0,
      baseMills: ZERO,
      baseQuantity: formatBaseQuantity(ZERO),
      trackStock: false,
    },
    isReturn,
    savedSplitCost,
    originalSaleItemId: line.originalSaleItemId ?? null,
    salesOrderItemId: line.salesOrderItemId ?? null,
    modifiers: [...(line.modifiers ?? [])],
    performers: [...(line.performers ?? [])],
    restaurant: line.restaurant ?? null,
    taxTemplateId: line.taxTemplateId ?? null,
    taxRate: line.taxRate !== undefined && line.taxRate !== null ? String(line.taxRate) : '0',
    taxInclusive: Boolean(line.taxInclusive),
    discount: normalizeDecimalText(line.discount, '0'),
    discountType: line.discountType ?? null,
    lineKind: line.lineKind ?? null,
  }
  assembled.stockLine = saleStockLine(assembled)
  return assembled
}

/**
 * Pure sale unit adapter: validates v1/legacy contracts, resolves units and
 * weighable measurements, computes exact pricing and COGS, checks split-bill
 * group conservation and per-request serial uniqueness, and returns an immutable
 * line plan ready for locking or persistence.
 */
export async function prepareSaleUnits(
  input: PreparedSaleUnitsInput,
): Promise<PreparedSaleUnitsResult> {
  if (!isValidUuid(input.tenantId)) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  assertSupportedCurrency(input.currency)
  if (!Array.isArray(input.lines)) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'Sale lines must be an array')
  }
  for (const line of input.lines) {
    if (!isPlainObject(line)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Each sale line must be an object')
    }
  }

  const nonAcceptedLines: SaleLineInput[] = []
  for (const line of input.lines) {
    if (line.acceptedSnapshot !== undefined && line.acceptedSnapshot !== null) {
      if (!isPlainObject(line.acceptedSnapshot)) {
        throw uomError('UOM_SNAPSHOT_INVALID')
      }
    } else {
      nonAcceptedLines.push(line)
    }
  }

  const rootVersion = validateEnvelopeAndContract(input)

  if (input.lines.length === 0) {
    return {
      version: rootVersion,
      lines: [],
      groupedDemandByItem: new Map(),
      subtotal: amountFromMinor(ZERO, input.currency),
      subtotalMinor: ZERO,
      discountTotal: amountFromMinor(ZERO, input.currency),
      discountMinor: ZERO,
      taxTotal: amountFromMinor(ZERO, input.currency),
      taxMinor: ZERO,
      total: amountFromMinor(ZERO, input.currency),
      totalMinor: ZERO,
      totalCogs: amountFromMinor(ZERO, input.currency),
      totalCogsMinor: ZERO,
    }
  }

  for (const line of nonAcceptedLines) {
    rejectMisplacedVersionFields(line)
    if (line.itemId !== undefined && line.itemId !== null && !isValidUuid(line.itemId)) {
      throw uomError('UOM_REFERENCE_INVALID')
    }
    if (hasDefinedOwnKey(line, 'itemUnitId') && !isValidUuid(line.itemUnitId)) {
      throw uomError('UOM_REFERENCE_INVALID')
    }
  }

  if (rootVersion === 'legacy') {
    await checkLegacyUs8Ac8Precedence(input, nonAcceptedLines)
  }

  for (const line of nonAcceptedLines) {
    if (SALE_SERVER_OWNED_FIELDS.some((key) => hasDefinedOwnKey(line, key))) {
      throw uomError('UOM_SNAPSHOT_INVALID')
    }
  }

  if (rootVersion === 'v1') {
    const catalogueLines = nonAcceptedLines.filter((line) => line.itemId !== undefined && line.itemId !== null)
    if (catalogueLines.length > 0) {
      parseCommercialUomRequest({ uomContractVersion: 1, items: catalogueLines })
    }
    for (const line of nonAcceptedLines) {
      if (line.itemId === undefined || line.itemId === null) {
        if (hasUomMetadata(line)) throw uomError('UOM_SNAPSHOT_INVALID')
      }
    }
  }

  const candidateItemIds: string[] = []
  const candidateMappingIds: string[] = []
  for (const line of input.lines) {
    const effectiveItemId = line.itemId ?? line.acceptedSnapshot?.itemId ?? null
    if (effectiveItemId !== null && effectiveItemId !== undefined) {
      if (!isValidUuid(effectiveItemId)) throw uomError('UOM_REFERENCE_INVALID')
      candidateItemIds.push(effectiveItemId)
    }
    if (line.itemUnitId !== undefined && line.itemUnitId !== null) {
      if (!isValidUuid(line.itemUnitId)) throw uomError('UOM_REFERENCE_INVALID')
      candidateMappingIds.push(line.itemUnitId)
    }
  }

  let catalogue: SaleUnitCatalogue
  if (input.catalogue) {
    catalogue = input.catalogue
  } else if (input.client) {
    catalogue = await loadCatalogueFromClient(
      input.client,
      input.tenantId,
      candidateItemIds,
      candidateMappingIds,
    )
  } else if (candidateItemIds.length === 0) {
    catalogue = { items: [], mappings: [] }
  } else {
    throw new Error('prepareSaleUnits requires either a catalogue or a queryable client')
  }

  const itemsById = new Map<string, SaleCatalogueItem>()
  for (const item of catalogue.items) {
    itemsById.set(item.id.toLowerCase(), item)
  }

  const mappingsById = new Map<string, SaleCatalogueMapping>()
  const mappingsByItem = new Map<string, SaleCatalogueMapping[]>()
  for (const mapping of catalogue.mappings) {
    if (mapping.tenantId.toLowerCase() !== input.tenantId.toLowerCase()) continue
    mappingsById.set(mapping.id.toLowerCase(), mapping)
    const itemKey = mapping.itemId.toLowerCase()
    const list = mappingsByItem.get(itemKey) ?? []
    list.push(mapping)
    mappingsByItem.set(itemKey, list)
  }

  const splitValidationMode = input.splitValidationMode ?? 'issue'
  const preparedLines: PreparedSaleLine[] = []
  const groupedDemandByItem = new Map<string, bigint>()
  const seenSerialsAcrossRequest = new Set<string>()
  const splitGroups = new Map<string, SplitGroupTracker>()

  let subtotalMinor = ZERO
  let discountMinor = ZERO
  let taxMinor = ZERO
  let totalMinor = ZERO
  let totalCogsMinor = ZERO

  const pushPreparedLine = (prepared: PreparedSaleLine): void => {
    preparedLines.push(prepared)
    const netSign = prepared.isReturn ? -ONE : ONE
    if (prepared.pricing) {
      subtotalMinor += netSign * prepared.pricing.subtotalMinor
      discountMinor += netSign * prepared.pricing.discountMinor
      taxMinor += netSign * prepared.pricing.taxMinor
      totalMinor += netSign * prepared.pricing.totalMinor
    }
    totalCogsMinor += netSign * prepared.cost.minor
  }

  for (let index = 0; index < input.lines.length; index += 1) {
    const line = input.lines[index]
    const isReturn = Boolean(line.isReturn)
    const accepted = line.acceptedSnapshot ?? null
    const modifiers = [...(line.modifiers ?? [])]
    const restaurant = line.restaurant ?? null
    const taxInclusive = Boolean(line.taxInclusive)
    const discountType = line.discountType ?? null

    // (1) Non-catalogue line (no itemId and no acceptedSnapshot)
    if ((line.itemId === undefined || line.itemId === null) && accepted === null) {
      if (hasUomMetadata(line)) {
        throw uomError('UOM_SNAPSHOT_INVALID')
      }
      if ((line.serialNumberIds ?? []).length > 0) {
        throw uomError('UOM_SERIAL_INVALID')
      }
      const enteredQty = parseQuantity(line.quantity, { allowNegative: isReturn })
      const absQty: ExactDecimal = enteredQty.coefficient < ZERO
        ? { coefficient: -enteredQty.coefficient, scale: enteredQty.scale }
        : enteredQty
      const baseMills = requireInventoryQuantity(exactRatioOfDecimal(enteredQty), {
        allowNegative: isReturn,
      }).mills
      const absBaseMills = baseMills < ZERO ? -baseMills : baseMills
      const baseQuantity = formatBaseQuantity(baseMills)
      const commercialQuantity = exactDecimalToString(enteredQty)
      const fallbackBasePrice = amountFromMinor(
        minorFromAmount(line.unitPrice ?? '0', input.currency),
        input.currency,
      )
      const pricing = calculateSaleLinePricing({
        baseUnitPrice: fallbackBasePrice,
        submittedUnitPrice: line.unitPrice ?? undefined,
        submittedTotal: line.total ?? undefined,
        isReturn,
        currency: input.currency,
        factor: { scaled9: SCALE_9 },
        commercialQuantity: absQty,
        allowPriceChange: input.allowPriceChange,
        allowDiscount: input.allowDiscount,
        modifiers,
        modifiersValid: line.modifiersValid,
        discount: line.discount,
        discountType,
        taxRate: line.taxRate,
        taxInclusive,
      })
      const cost = saleLineCost({
        mode: isReturn ? 'return' : 'issue',
        currency: input.currency,
        baseMills: absBaseMills,
        trackStock: false,
        hasUnitSnapshot: false,
      })
      const snapshot: SaleUnitSnapshotFields = {
        itemUnitId: null,
        unitCode: null,
        baseUnitCode: null,
        conversionFactor: null,
        quantityIncrement: null,
        unitVersion: null,
        baseQuantity: null,
        pricingBaseAmount: null,
        measuredQuantity: null,
        measurementUnitCode: null,
      }
      pushPreparedLine(assemblePreparedSaleLine({
        index,
        itemId: null,
        line,
        isLegacy: rootVersion === 'legacy',
        commercialQuantity,
        baseMills,
        baseQuantity,
        trackStock: false,
        unitId: null,
        snapshot,
        serialNumberIds: [],
        pricing,
        cost,
        savedSplitCost: null,
      }))
      continue
    }

    const effectiveItemId = line.itemId ?? accepted?.itemId ?? null
    if (!effectiveItemId || !isValidUuid(effectiveItemId)) {
      throw uomError('UOM_REFERENCE_INVALID')
    }
    if (
      line.itemId != null
      && accepted?.itemId != null
      && line.itemId.toLowerCase() !== accepted.itemId.toLowerCase()
    ) {
      throw uomError('UOM_ITEM_MISMATCH')
    }
    const item = itemsById.get(effectiveItemId.toLowerCase())
    if (!item) {
      throw uomError('UOM_REFERENCE_INVALID')
    }

    // (2) Accepted historical snapshot line (resumed hold or restaurant split bill)
    if (accepted !== null) {
      if (!hasOwnKey(accepted, 'pricingBaseAmount')) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'Accepted snapshot requires pricingBaseAmount')
      }
      if (accepted.pricingBaseAmount !== null) {
        if (typeof accepted.pricingBaseAmount !== 'string') {
          throw uomError('UOM_SNAPSHOT_INVALID', 'pricingBaseAmount must be a decimal string or null')
        }
        try {
          minorFromAmount(accepted.pricingBaseAmount, input.currency)
        } catch {
          throw uomError('UOM_SNAPSHOT_INVALID', 'pricingBaseAmount is invalid')
        }
      }

      const hasMeasQty = accepted.measuredQuantity !== undefined && accepted.measuredQuantity !== null
      const hasMeasCode = accepted.measurementUnitCode !== undefined && accepted.measurementUnitCode !== null
      if (
        (hasDefinedOwnKey(accepted, 'measuredQuantity') && accepted.measuredQuantity === null)
        || (hasDefinedOwnKey(accepted, 'measurementUnitCode') && accepted.measurementUnitCode === null)
        || hasMeasQty !== hasMeasCode
      ) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'Snapshot measurement fields must be paired')
      }
      let snapMeasuredQty: string | null = null
      let snapMeasCode: string | null = null
      if (hasMeasQty && hasMeasCode) {
        if (typeof accepted.measuredQuantity !== 'string' || typeof accepted.measurementUnitCode !== 'string') {
          throw uomError('UOM_SNAPSHOT_INVALID', 'Snapshot measurement fields must be strings')
        }
        try {
          parseQuantity(accepted.measuredQuantity.trim())
        } catch {
          throw uomError('UOM_SNAPSHOT_INVALID', 'Snapshot measuredQuantity is invalid')
        }
        const trimmedCode = accepted.measurementUnitCode.trim()
        if (trimmedCode.length === 0 || trimmedCode.length > 50) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'Snapshot measurementUnitCode is invalid')
        }
        snapMeasuredQty = accepted.measuredQuantity.trim()
        snapMeasCode = trimmedCode
      }

      const hasParent = accepted.parentTotalBaseQuantity !== undefined && accepted.parentTotalBaseQuantity !== null
      const hasAllocated = accepted.allocatedBaseQuantity !== undefined && accepted.allocatedBaseQuantity !== null
      if (hasParent && !hasAllocated) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'allocatedBaseQuantity is required when parentTotalBaseQuantity is set')
      }
      if (!hasParent && hasAllocated) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'parentTotalBaseQuantity is required when allocatedBaseQuantity is set')
      }

      const enteredQty = parseQuantity(line.quantity, { allowNegative: isReturn })
      const absQty: ExactDecimal = enteredQty.coefficient < ZERO
        ? { coefficient: -enteredQty.coefficient, scale: enteredQty.scale }
        : enteredQty
      const commercialQuantity = exactDecimalToString(enteredQty)

      const shouldSkipQtyCheck = hasParent || hasMeasQty
      const validated = shouldSkipQtyCheck
        ? validateAcceptedSnapshot(accepted)
        : validateAcceptedSnapshot(accepted, { quantity: commercialQuantity })

      if (
        validated.baseMills === ZERO
        || (isReturn ? validated.baseMills > ZERO : validated.baseMills < ZERO)
      ) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'Snapshot baseQuantity sign does not match line direction')
      }

      if (hasMeasQty && hasMeasCode && !hasParent && absQty.coefficient !== pow10(absQty.scale)) {
        throw uomError('UOM_MEASUREMENT_INVALID', 'Measured sales must use commercial quantity 1')
      }

      const wholeItem = item.requiresWholeQuantity || item.trackSerialNumbers
      let baseMills = validated.baseMills
      let splitGroup: SplitGroupTracker | null = null
      if (hasParent && hasAllocated) {
        let parentDecimal: ExactDecimal
        let allocatedDecimal: ExactDecimal
        try {
          parentDecimal = parseQuantity(accepted.parentTotalBaseQuantity, { allowNegative: isReturn })
          allocatedDecimal = parseQuantity(accepted.allocatedBaseQuantity, { allowNegative: isReturn })
        } catch {
          throw uomError('UOM_SNAPSHOT_INVALID', 'Split allocation quantity is malformed')
        }
        const parentMills = requireInventoryQuantity(exactRatioOfDecimal(parentDecimal), {
          allowNegative: isReturn,
        }).mills
        const allocatedMills = requireInventoryQuantity(exactRatioOfDecimal(allocatedDecimal), {
          whole: wholeItem,
          allowNegative: isReturn,
        }).mills
        if (parentMills === ZERO || (isReturn ? parentMills > ZERO : parentMills < ZERO)) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'Split parent quantity sign is invalid')
        }
        if (allocatedMills === ZERO || (isReturn ? allocatedMills > ZERO : allocatedMills < ZERO)) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'Split allocation quantity sign is invalid')
        }
        const absParentMills = parentMills < ZERO ? -parentMills : parentMills
        const absAllocatedMills = allocatedMills < ZERO ? -allocatedMills : allocatedMills
        if (absAllocatedMills > absParentMills) {
          throw uomError('UOM_BASE_QTY_MISMATCH', 'Split allocation exceeds parentTotalBaseQuantity')
        }
        if (allocatedMills !== validated.baseMills) {
          throw uomError('UOM_BASE_QTY_MISMATCH')
        }
        baseMills = allocatedMills
        const groupKey = restaurant?.restaurantOrderItemId
          ? `order-item:${restaurant.restaurantOrderItemId.trim().toLowerCase()}`
          : `split:${item.id.toLowerCase()}:${formatBaseQuantity(parentMills)}`
        let lineParentCostMinor: bigint
        let hasExplicitParentCost = false
        if (accepted.parentTotalCost !== undefined && accepted.parentTotalCost !== null) {
          try {
            lineParentCostMinor = minorFromAmount(accepted.parentTotalCost, input.currency)
            hasExplicitParentCost = true
          } catch {
            throw uomError('UOM_SNAPSHOT_INVALID', 'parentTotalCost is invalid')
          }
        } else {
          lineParentCostMinor = roundHalfUpRatio(
            absParentMills * minorFromAmount(resolveEffectiveBaseCost(item, input.currency), input.currency),
            THOUSAND,
          )
        }
        let group = splitGroups.get(groupKey)
        if (group) {
          if (group.parentMills !== parentMills) {
            throw uomError('UOM_BASE_QTY_MISMATCH')
          }
          if (hasExplicitParentCost) {
            if (group.hasExplicitParentCost && group.expectedParentCostMinor !== lineParentCostMinor) {
              throw uomError('UOM_SNAPSHOT_INVALID', 'Conflicting parentTotalCost values in split group')
            }
            group.expectedParentCostMinor = lineParentCostMinor
            group.hasExplicitParentCost = true
          }
          group.allocatedSum += allocatedMills
        } else {
          group = {
            parentMills,
            allocatedSum: allocatedMills,
            hasSavedCost: false,
            missingSavedCost: false,
            savedCostSum: ZERO,
            expectedParentCostMinor: lineParentCostMinor,
            hasExplicitParentCost,
            lineIndices: [],
          }
          splitGroups.set(groupKey, group)
        }
        splitGroup = group

        if (item.trackStock && !isReturn) {
          if (accepted.savedSplitCost !== undefined && accepted.savedSplitCost !== null) {
            let savedMinor: bigint
            try {
              savedMinor = minorFromAmount(accepted.savedSplitCost, input.currency)
            } catch {
              throw uomError('UOM_SNAPSHOT_INVALID', 'savedSplitCost is invalid')
            }
            group.hasSavedCost = true
            group.savedCostSum += savedMinor
            if (splitValidationMode === 'create' && group.missingSavedCost) {
              throw uomError('UOM_SNAPSHOT_INVALID', 'All tracked split lines must supply savedSplitCost when any does')
            }
          } else {
            if (splitValidationMode === 'issue') {
              throw uomError('UOM_SNAPSHOT_INVALID', 'Tracked split issue requires savedSplitCost')
            }
            group.missingSavedCost = true
            if (group.hasSavedCost) {
              throw uomError('UOM_SNAPSHOT_INVALID', 'All tracked split lines must supply savedSplitCost when any does')
            }
          }
        }
      } else {
        requireInventoryQuantity(
          { numerator: baseMills, denominator: THOUSAND },
          { whole: wholeItem, allowNegative: isReturn },
        )
      }

      const absBaseMills = baseMills < ZERO ? -baseMills : baseMills
      const baseQuantity = formatBaseQuantity(baseMills)

      const normalizedSerials = validateLineSerialNumbers(
        item,
        line,
        absBaseMills,
        isReturn,
        seenSerialsAcrossRequest,
      )

      let pricingQuantity: ExactDecimal = absQty
      if (hasMeasQty && !hasParent) {
        const factorRatio = reduceRatio(validated.factor.scaled9, SCALE_9)
        const baseRatio = reduceRatio(absBaseMills, THOUSAND)
        const qtyInUnitRatio = reduceRatio(
          baseRatio.numerator * factorRatio.denominator,
          baseRatio.denominator * factorRatio.numerator,
        )
        pricingQuantity = exactDecimalFromRatio(qtyInUnitRatio)
      }

      const mappedUnit = mappingsById.get(validated.snapshot.itemUnitId.toLowerCase())
      let effectiveBasePrice: string
      let explicitAcceptedPrice: string | null
      if (accepted.pricingBaseAmount !== null) {
        effectiveBasePrice = accepted.pricingBaseAmount
        explicitAcceptedPrice = null
      } else {
        if (
          accepted.unitPrice === undefined
          || accepted.unitPrice === null
          || typeof accepted.unitPrice !== 'string'
          || accepted.unitPrice.trim() === ''
        ) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'Explicit accepted snapshot requires unitPrice')
        }
        try {
          minorFromAmount(accepted.unitPrice, input.currency)
        } catch {
          throw uomError('UOM_SNAPSHOT_INVALID', 'Explicit accepted snapshot requires a valid unitPrice')
        }
        effectiveBasePrice = accepted.unitPrice
        explicitAcceptedPrice = accepted.unitPrice
      }

      const pricing = calculateSaleLinePricing({
        baseUnitPrice: effectiveBasePrice,
        explicitMappingPrice: explicitAcceptedPrice,
        submittedUnitPrice: line.unitPrice ?? undefined,
        submittedTotal: line.total ?? undefined,
        isReturn,
        currency: input.currency,
        factor: validated.factor,
        commercialQuantity: absQty,
        pricingQuantity,
        measuredQuantityOne: hasMeasQty && !hasParent && !isReturn,
        allowPriceChange: false,
        allowProjectedDisplayRateMatch: true,
        allowDiscount: input.allowDiscount,
        modifiers,
        modifiersValid: line.modifiersValid,
        discount: line.discount,
        discountType,
        taxRate: line.taxRate,
        taxInclusive,
      })

      const savedSplitCost = accepted.savedSplitCost ?? null
      const verifySplitCost = Boolean(
        hasParent
        && hasAllocated
        && item.trackStock
        && !isReturn
        && splitValidationMode === 'issue'
        && accepted.expectedSplitCost !== undefined
        && accepted.expectedSplitCost !== null,
      )
      const cost = isReturn
        ? computeCatalogueReturnCost({
            currency: input.currency,
            absBaseMills,
            trackStock: item.trackStock,
            line,
            accepted,
          })
        : saleLineCost({
            mode: 'issue',
            currency: input.currency,
            baseMills: absBaseMills,
            baseCost: resolveEffectiveBaseCost(item, input.currency),
            trackStock: item.trackStock,
            hasUnitSnapshot: true,
            savedSplitCost,
            verifySplitCost,
            expectedSplitCost: accepted.expectedSplitCost ?? null,
          })

      if (item.trackStock && !isReturn) {
        const itemKey = item.id.toLowerCase()
        groupedDemandByItem.set(itemKey, (groupedDemandByItem.get(itemKey) ?? ZERO) + absBaseMills)
      }

      const snapshot: SaleUnitSnapshotFields = {
        itemUnitId: validated.snapshot.itemUnitId,
        unitCode: validated.snapshot.unitCode,
        baseUnitCode: validated.snapshot.baseUnitCode,
        conversionFactor: validated.snapshot.conversionFactor,
        quantityIncrement: validated.snapshot.quantityIncrement,
        unitVersion: validated.snapshot.unitVersion,
        baseQuantity,
        pricingBaseAmount: pricing.pricingBaseAmount,
        measuredQuantity: snapMeasuredQty,
        measurementUnitCode: snapMeasCode,
      }
      pushPreparedLine(assemblePreparedSaleLine({
        index,
        itemId: item.id,
        line,
        isLegacy: false,
        commercialQuantity,
        baseMills,
        baseQuantity,
        trackStock: item.trackStock,
        unitId: mappedUnit?.unitId ?? null,
        snapshot,
        serialNumberIds: normalizedSerials,
        pricing,
        cost,
        savedSplitCost,
      }))
      if (splitGroup && item.trackStock && !isReturn) {
        splitGroup.lineIndices.push(preparedLines.length - 1)
      }
      continue
    }

    // (3) New selection line (v1 or legacy)
    if (!item.isActive) {
      throw uomError('UOM_REFERENCE_INVALID')
    }

    const itemMappings = mappingsByItem.get(item.id.toLowerCase()) ?? []
    let mapping: SaleCatalogueMapping | undefined
    if (rootVersion === 'v1') {
      if (line.itemUnitId === undefined || line.itemUnitId === null) {
        throw uomError('UOM_UNIT_REQUIRED')
      }
      if (!isValidUuid(line.itemUnitId)) {
        throw uomError('UOM_REFERENCE_INVALID')
      }
      mapping = mappingsById.get(line.itemUnitId.toLowerCase())
      if (!mapping || mapping.tenantId.toLowerCase() !== input.tenantId.toLowerCase()) {
        throw uomError('UOM_REFERENCE_INVALID')
      }
      if (mapping.itemId.toLowerCase() !== item.id.toLowerCase()) {
        throw uomError('UOM_ITEM_MISMATCH')
      }
      if (!mapping.isActive || !mapping.unitActive) {
        throw uomError('UOM_UNIT_INACTIVE')
      }
      if (!mapping.allowSale) {
        throw uomError('UOM_CONTEXT_NOT_ALLOWED')
      }
      if (
        typeof line.unitVersion !== 'number'
        || !Number.isInteger(line.unitVersion)
        || line.unitVersion <= 0
      ) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'unitVersion must be a positive integer')
      }
      assertUnitVersionMatches(line.unitVersion, mapping.version)
    } else {
      mapping = itemMappings.find((candidate) => candidate.isBase && candidate.isActive && candidate.unitActive)
      if (!mapping) {
        throw uomError('UOM_UNIT_REQUIRED')
      }
      if (!mapping.allowSale) {
        throw uomError('UOM_CONTEXT_NOT_ALLOWED')
      }
    }

    const lineFactor = parseConversionFactor(mapping.conversionFactor)
    const lineIncrement = parseQuantityIncrement(mapping.quantityIncrement)

    if (rootVersion === 'v1' && hasDefinedOwnKey(line, 'conversionFactor')) {
      const selection = parseStructuredLineSelection(line)
      assertFactorAssertion(selection.conversionFactor, lineFactor)
    }

    const enteredQty = parseQuantity(line.quantity, { allowNegative: isReturn })
    const absQty: ExactDecimal = enteredQty.coefficient < ZERO
      ? { coefficient: -enteredQty.coefficient, scale: enteredQty.scale }
      : enteredQty
    const sign = enteredQty.coefficient < ZERO ? -ONE : ONE
    const commercialQuantity = exactDecimalToString(enteredQty)
    const wholeItem = item.requiresWholeQuantity || item.trackSerialNumbers

    const hasMeasQty = hasDefinedOwnKey(line, 'measuredQuantity')
    const hasMeasCode = hasDefinedOwnKey(line, 'measurementUnitCode')
    const isMeasuredPath =
      hasMeasQty
      || hasMeasCode
      || line.requiresMeasurement === true
      || (rootVersion === 'v1' && item.isWeighable && mapping.allowOrdinarySale !== true)

    let baseMills: bigint
    let absBaseMills: bigint
    let baseQuantity: string
    let pricingQuantity: ExactDecimal
    let measuredQuantityOut: string | null = null
    let measurementUnitCodeOut: string | null = null

    if (isMeasuredPath) {
      if (!item.isWeighable) {
        throw uomError('UOM_NOT_WEIGHABLE')
      }
      if (
        !hasMeasQty
        || !hasMeasCode
        || typeof line.measuredQuantity !== 'string'
        || typeof line.measurementUnitCode !== 'string'
        || line.measuredQuantity.trim() === ''
        || line.measurementUnitCode.trim() === ''
        || line.measurementUnitCode.trim().length > 50
      ) {
        throw uomError('UOM_MEASUREMENT_INVALID')
      }
      const isQuantityOne = absQty.coefficient === pow10(absQty.scale)
      if (!isQuantityOne) {
        throw uomError('UOM_MEASUREMENT_INVALID', 'Measured sales must use commercial quantity 1')
      }
      let measuredQty: ExactDecimal
      try {
        measuredQty = parseQuantity(line.measuredQuantity.trim())
      } catch {
        throw uomError('UOM_MEASUREMENT_INVALID')
      }
      const normalizedMeasCode = line.measurementUnitCode.trim().toLowerCase()
      const measMapping = itemMappings.find(
        (candidate) =>
          candidate.isActive
          && candidate.unitActive
          && candidate.unitCode.trim().toLowerCase() === normalizedMeasCode,
      )
      if (!measMapping) {
        throw uomError('UOM_MEASUREMENT_INVALID')
      }
      const measFactor = parseConversionFactor(measMapping.conversionFactor)
      const measuredBaseExact = convertToBaseExact(measuredQty, measFactor)
      absBaseMills = requireInventoryQuantity(measuredBaseExact, { whole: wholeItem }).mills
      if (measMapping.unitCode.trim().toLowerCase() === mapping.unitCode.trim().toLowerCase()) {
        pricingQuantity = measuredQty
      } else {
        const factorRatio = reduceRatio(lineFactor.scaled9, SCALE_9)
        const qtyInLineUnit = reduceRatio(
          measuredBaseExact.numerator * factorRatio.denominator,
          measuredBaseExact.denominator * factorRatio.numerator,
        )
        pricingQuantity = exactDecimalFromRatio(qtyInLineUnit)
      }
      baseMills = sign * absBaseMills
      baseQuantity = formatBaseQuantity(baseMills)
      measuredQuantityOut = line.measuredQuantity.trim()
      measurementUnitCodeOut = measMapping.unitCode.trim()
    } else {
      const built = buildStructuredSnapshot({
        itemId: item.id,
        itemUnitId: mapping.id,
        unitCode: mapping.unitCode,
        baseUnitCode: mapping.baseUnitCode,
        conversionFactor: lineFactor,
        quantityIncrement: formatQuantityIncrement(lineIncrement),
        unitVersion: mapping.version,
        quantity: commercialQuantity,
        whole: wholeItem,
        allowNegative: isReturn,
      })
      baseMills = parseBaseQuantityText(built.baseQuantity, { allowNegative: isReturn }).mills
      absBaseMills = baseMills < ZERO ? -baseMills : baseMills
      baseQuantity = built.baseQuantity
      pricingQuantity = absQty
    }

    if (rootVersion === 'v1' && hasDefinedOwnKey(line, 'baseQuantity')) {
      const selection = parseStructuredLineSelection(line)
      assertBaseQuantityAssertion(selection.baseQuantity, baseMills)
    }

    const normalizedSerials = validateLineSerialNumbers(
      item,
      line,
      absBaseMills,
      isReturn,
      seenSerialsAcrossRequest,
    )

    const pricing = calculateSaleLinePricing({
      baseUnitPrice: item.sellingPrice,
      explicitMappingPrice: mapping.sellingPrice,
      submittedUnitPrice: line.unitPrice ?? undefined,
      submittedTotal: line.total ?? undefined,
      isReturn,
      currency: input.currency,
      factor: lineFactor,
      commercialQuantity: absQty,
      pricingQuantity,
      measuredQuantityOne: isMeasuredPath && !isReturn,
      allowPriceChange: input.allowPriceChange,
      allowProjectedDisplayRateMatch: input.allowProjectedDisplayRateMatch,
      allowDiscount: input.allowDiscount,
      modifiers,
      modifiersValid: line.modifiersValid,
      discount: line.discount,
      discountType,
      taxRate: line.taxRate,
      taxInclusive,
    })

    const cost = isReturn
      ? computeCatalogueReturnCost({
          currency: input.currency,
          absBaseMills,
          trackStock: item.trackStock,
          line,
          accepted: null,
        })
      : saleLineCost({
          mode: 'issue',
          currency: input.currency,
          baseMills: absBaseMills,
          baseCost: resolveEffectiveBaseCost(item, input.currency),
          trackStock: item.trackStock,
          hasUnitSnapshot: true,
        })

    if (item.trackStock && !isReturn) {
      const itemKey = item.id.toLowerCase()
      groupedDemandByItem.set(itemKey, (groupedDemandByItem.get(itemKey) ?? ZERO) + absBaseMills)
    }

    const snapshot: SaleUnitSnapshotFields = {
      itemUnitId: mapping.id,
      unitCode: mapping.unitCode,
      baseUnitCode: mapping.baseUnitCode,
      conversionFactor: formatConversionFactor(lineFactor),
      quantityIncrement: formatQuantityIncrement(lineIncrement),
      unitVersion: mapping.version,
      baseQuantity,
      pricingBaseAmount: pricing.pricingBaseAmount,
      measuredQuantity: measuredQuantityOut,
      measurementUnitCode: measurementUnitCodeOut,
    }
    pushPreparedLine(assemblePreparedSaleLine({
      index,
      itemId: item.id,
      line,
      isLegacy: rootVersion === 'legacy',
      commercialQuantity,
      baseMills,
      baseQuantity,
      trackStock: item.trackStock,
      unitId: mapping.unitId,
      snapshot,
      serialNumberIds: normalizedSerials,
      pricing,
      cost,
      savedSplitCost: null,
    }))
  }

  for (const group of splitGroups.values()) {
    const absAllocatedSum = group.allocatedSum < ZERO ? -group.allocatedSum : group.allocatedSum
    const absParentMills = group.parentMills < ZERO ? -group.parentMills : group.parentMills
    if (absAllocatedSum > absParentMills) {
      throw uomError('UOM_BASE_QTY_MISMATCH', 'Split bill allocations exceed parentTotalBaseQuantity')
    }
    if (splitValidationMode === 'create') {
      if (group.allocatedSum !== group.parentMills) {
        throw uomError('UOM_BASE_QTY_MISMATCH', 'Split bill allocations must sum to parentTotalBaseQuantity')
      }
      if (group.hasSavedCost) {
        if (group.missingSavedCost || group.savedCostSum !== group.expectedParentCostMinor) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'Split bill saved costs must sum to parent physical cost')
        }
      } else if (group.lineIndices.length > 0) {
        let cumulativeMills = ZERO
        let allocatedMinorSum = ZERO
        for (let pos = 0; pos < group.lineIndices.length; pos += 1) {
          const lineIdx = group.lineIndices[pos]
          const targetLine = preparedLines[lineIdx]
          const absLineMills = targetLine.baseMills < ZERO ? -targetLine.baseMills : targetLine.baseMills
          cumulativeMills += absLineMills
          const isLast = pos === group.lineIndices.length - 1
          const allocatedMinor = isLast
            ? group.expectedParentCostMinor - allocatedMinorSum
            : allocateReturnEntitlement({
                originalMinor: group.expectedParentCostMinor,
                originalBaseMills: absParentMills,
                cumulativeReturnedBaseMills: cumulativeMills,
                previouslyAllocatedMinor: allocatedMinorSum,
              })
          allocatedMinorSum += allocatedMinor
          totalCogsMinor = totalCogsMinor - targetLine.cost.minor + allocatedMinor
          preparedLines[lineIdx] = {
            ...targetLine,
            cost: {
              lineCogs: amountFromMinor(allocatedMinor, input.currency),
              returnedCogs: null,
              remainingCogs: null,
              minor: allocatedMinor,
            },
          }
        }
      }
    }
  }

  return {
    version: rootVersion,
    lines: preparedLines,
    groupedDemandByItem,
    subtotal: amountFromMinor(subtotalMinor, input.currency),
    subtotalMinor,
    discountTotal: amountFromMinor(discountMinor, input.currency),
    discountMinor,
    taxTotal: amountFromMinor(taxMinor, input.currency),
    taxMinor,
    total: amountFromMinor(totalMinor, input.currency),
    totalMinor,
    totalCogs: amountFromMinor(totalCogsMinor, input.currency),
    totalCogsMinor,
  }
}

interface ActiveModifierGroupInfo {
  groupId: string
  minSelections: number
  maxSelections: number | null
  isRequired: boolean
}

interface VerifiedDbModifier {
  id: string
  groupId: string
  price: string
  modifierActive: boolean
  groupActive: boolean
  maxSelections: number | null
  itemIds: Set<string>
}

async function verifyAndSanitizeModifiers(
  client: UomQueryable,
  tenantId: string,
  lines: readonly SaleLineInput[],
): Promise<SaleLineInput[]> {
  const nonReturnItemIds = Array.from(
    new Set(
      lines
        .filter((line) => !line.isReturn)
        .map((line) => (line.itemId ?? line.acceptedSnapshot?.itemId ?? null)?.toLowerCase() ?? null)
        .filter((id): id is string => id !== null && isValidUuid(id)),
    ),
  ).sort(compareText)

  const requestedModifierIdSet = new Set<string>()
  for (const line of lines) {
    for (const mod of line.modifiers ?? []) {
      if (!isPlainObject(mod) || !isValidUuid(mod.id)) {
        throw uomError('MODIFIER_SELECTION_INVALID')
      }
      requestedModifierIdSet.add(mod.id.trim().toLowerCase())
    }
  }
  const requestedModifierIds = Array.from(requestedModifierIdSet).sort(compareText)

  const activeGroupsByItem = new Map<string, ActiveModifierGroupInfo[]>()
  if (nonReturnItemIds.length > 0) {
    const groupRes = await client.query<{
      item_id: string
      group_id: string
      min_selections: number | null
      max_selections: number | null
      is_required: boolean
    }>(
      `SELECT mgi.item_id, mg.id AS group_id, mg.min_selections, mg.max_selections, mg.is_required
       FROM modifier_group_items mgi
       INNER JOIN modifier_groups mg ON mg.id = mgi.modifier_group_id AND mg.tenant_id = $1
       WHERE mgi.tenant_id = $1
         AND mg.tenant_id = $1
         AND mg.is_active = true
         AND mgi.item_id = ANY($2::uuid[])`,
      [tenantId, nonReturnItemIds],
    )
    for (const row of groupRes.rows) {
      const itemKey = row.item_id.toLowerCase()
      const list = activeGroupsByItem.get(itemKey) ?? []
      list.push({
        groupId: row.group_id.toLowerCase(),
        minSelections: row.min_selections ?? 0,
        maxSelections: row.max_selections,
        isRequired: Boolean(row.is_required),
      })
      activeGroupsByItem.set(itemKey, list)
    }
  }

  const dbModifiersById = new Map<string, VerifiedDbModifier>()
  if (requestedModifierIds.length > 0) {
    const modRes = await client.query<{
      id: string
      group_id: string
      price: string
      modifier_active: boolean
      group_active: boolean
      max_selections: number | null
      item_id: string
    }>(
      `SELECT m.id, m.group_id, m.price::text AS price, m.is_active AS modifier_active,
              mg.is_active AS group_active, mg.max_selections, mgi.item_id
       FROM modifiers m
       INNER JOIN modifier_groups mg ON mg.id = m.group_id AND mg.tenant_id = $1
       INNER JOIN modifier_group_items mgi ON mgi.modifier_group_id = mg.id AND mgi.tenant_id = $1
       WHERE m.tenant_id = $1
         AND mg.tenant_id = $1
         AND mgi.tenant_id = $1
         AND m.id = ANY($2::uuid[])`,
      [tenantId, requestedModifierIds],
    )
    for (const row of modRes.rows) {
      const modKey = row.id.toLowerCase()
      const existing = dbModifiersById.get(modKey)
      if (existing) {
        existing.itemIds.add(row.item_id.toLowerCase())
      } else {
        dbModifiersById.set(modKey, {
          id: modKey,
          groupId: row.group_id.toLowerCase(),
          price: row.price,
          modifierActive: Boolean(row.modifier_active),
          groupActive: Boolean(row.group_active),
          maxSelections: row.max_selections,
          itemIds: new Set([row.item_id.toLowerCase()]),
        })
      }
    }
  }

  return lines.map((line) => {
    const lineItemId = (line.itemId ?? line.acceptedSnapshot?.itemId ?? null)?.toLowerCase() ?? null
    const rawModifiers = line.modifiers ?? []
    const selectedByGroup = new Map<string, Set<string>>()
    const sanitizedModifiers: SaleModifierInput[] = []

    if (rawModifiers.length > 0) {
      if (!lineItemId) {
        throw uomError('MODIFIER_SELECTION_INVALID')
      }
      for (const mod of rawModifiers) {
        const modId = mod.id!.trim().toLowerCase()
        const dbMod = dbModifiersById.get(modId)
        if (!dbMod || !dbMod.modifierActive || !dbMod.groupActive || !dbMod.itemIds.has(lineItemId)) {
          throw uomError('MODIFIER_SELECTION_INVALID')
        }
        parsePositiveModifierQuantity(mod.quantity)
        const groupSet = selectedByGroup.get(dbMod.groupId) ?? new Set<string>()
        if (groupSet.has(modId)) continue
        groupSet.add(modId)
        selectedByGroup.set(dbMod.groupId, groupSet)
        if (dbMod.maxSelections !== null && groupSet.size > dbMod.maxSelections) {
          throw uomError('MODIFIER_SELECTION_INVALID')
        }
        sanitizedModifiers.push({
          ...mod,
          id: modId,
          serverPrice: dbMod.price,
        })
      }
    }

    if (!line.isReturn && lineItemId) {
      const itemGroups = activeGroupsByItem.get(lineItemId) ?? []
      for (const grp of itemGroups) {
        if (grp.isRequired || grp.minSelections > 0) {
          const minRequired = grp.isRequired ? Math.max(1, grp.minSelections) : grp.minSelections
          const selectedCount = selectedByGroup.get(grp.groupId)?.size ?? 0
          if (selectedCount < minRequired) {
            throw uomError('MODIFIER_SELECTION_INVALID')
          }
        }
      }
    }

    return {
      ...line,
      modifiers: sanitizedModifiers,
      modifiersValid: true,
    }
  })
}

async function loadLockedWarehouseReservations(
  client: UomQueryable,
  input: {
    tenantId: string
    warehouseId: string
    excludeHeldSaleId?: string | null
  },
): Promise<{
  snapshotMills: Map<string, bigint>
  heldSnapshotMills: Map<string, bigint>
}> {
  const snapshotMills = new Map<string, bigint>()
  const heldSnapshotMills = new Map<string, bigint>()
  const addMills = (target: Map<string, bigint>, itemId: string, mills: bigint): void => {
    const key = itemId.toLowerCase()
    target.set(key, (target.get(key) ?? ZERO) + mills)
  }

  const woRes = await client.query<{ item_id: string | null; reserved_qty: string }>(
    `SELECT wop.item_id, COALESCE(SUM(CAST(wop.quantity AS DECIMAL)), 0)::text AS reserved_qty
     FROM work_order_parts wop
     INNER JOIN work_orders wo ON wop.work_order_id = wo.id AND wo.tenant_id = $1
     WHERE wop.tenant_id = $1
       AND wo.tenant_id = $1
       AND wo.status::text = ANY($2::text[])
       AND wo.warehouse_id = $3
     GROUP BY wop.item_id`,
    [input.tenantId, [...WORK_ORDER_RESERVING_STATUSES], input.warehouseId],
  )
  for (const row of woRes.rows) {
    if (!row.item_id) continue
    addMills(snapshotMills, row.item_id, parseAggregateBaseQuantityMills(row.reserved_qty, { allowNegative: false }))
  }

  const heldRes = await client.query<{ cart_items: unknown }>(
    `SELECT cart_items
     FROM held_sales
     WHERE tenant_id = $1
       AND warehouse_id = $2
       AND expires_at > NOW()
       AND ($3::uuid IS NULL OR id <> $3::uuid)`,
    [input.tenantId, input.warehouseId, input.excludeHeldSaleId ?? null],
  )
  for (const held of heldRes.rows) {
    const cartItems = held.cart_items
    if (!Array.isArray(cartItems)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The held cart items must be an array')
    }
    for (const item of cartItems) {
      if (!isPlainObject(item)) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The held line must be an object')
      }
      const rawItemId = item.itemId
      if (typeof rawItemId !== 'string' || rawItemId.length === 0) continue
      const mills = readHeldLineBaseMills(item)
      addMills(heldSnapshotMills, rawItemId, mills)
      addMills(snapshotMills, rawItemId, mills)
    }
  }

  const estRes = await client.query<{ item_id: string | null; reserved_qty: string }>(
    `SELECT iei.item_id, COALESCE(SUM(CAST(iei.quantity AS DECIMAL)), 0)::text AS reserved_qty
     FROM insurance_estimate_items iei
     INNER JOIN insurance_estimates ie ON iei.estimate_id = ie.id AND ie.tenant_id = $1
     WHERE iei.tenant_id = $1
       AND ie.tenant_id = $1
       AND ie.hold_stock = true
       AND ie.warehouse_id = $2
       AND ie.status NOT IN ('cancelled', 'work_order_created')
       AND iei.item_id IS NOT NULL
     GROUP BY iei.item_id`,
    [input.tenantId, input.warehouseId],
  )
  for (const row of estRes.rows) {
    if (!row.item_id) continue
    addMills(snapshotMills, row.item_id, parseAggregateBaseQuantityMills(row.reserved_qty, { allowNegative: false }))
  }

  return { snapshotMills, heldSnapshotMills }
}

export function extractUomClient(tx: TenantDb): UomQueryable {
  const raw = (tx as unknown as { _?: { session?: { client?: UomQueryable } } })._?.session?.client
  if (!raw || typeof raw.query !== 'function') {
    throw new Error('Missing UOM transaction client')
  }
  return raw
}

/**
 * Acquires canonical inventory locks (11a items -> 11b units/mappings -> 11c
 * warehouse_stock -> 11d serials), validates warehouse branch ownership,
 * ingredient consumption demand, physical availability (excluding a consumed
 * held sale once), serial availability, and freezes immutable COGS without
 * issuing DB writes.
 */
export async function lockAndValidateSaleUnits(
  tx: TenantDb,
  input: LockAndValidateSaleUnitsInput,
): Promise<LockedSalePlan> {
  if (!isValidUuid(input.tenantId) || !isValidUuid(input.branchId) || !isValidUuid(input.warehouseId)) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  if (input.excludeHeldSaleId != null && !isValidUuid(input.excludeHeldSaleId)) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  assertSupportedCurrency(input.currency)
  if (!Array.isArray(input.lines)) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'Sale lines must be an array')
  }
  for (const line of input.lines) {
    if (!isPlainObject(line)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Each sale line must be an object')
    }
    if (line.itemId !== undefined && line.itemId !== null && !isValidUuid(line.itemId)) {
      throw uomError('UOM_REFERENCE_INVALID')
    }
    if (hasDefinedOwnKey(line, 'itemUnitId') && line.itemUnitId !== null && !isValidUuid(line.itemUnitId)) {
      throw uomError('UOM_REFERENCE_INVALID')
    }
    if (line.acceptedSnapshot !== undefined && line.acceptedSnapshot !== null) {
      if (!isPlainObject(line.acceptedSnapshot) || !isValidUuid(line.acceptedSnapshot.itemUnitId)) {
        throw uomError('UOM_SNAPSHOT_INVALID')
      }
      if (line.acceptedSnapshot.itemId !== undefined && !isValidUuid(line.acceptedSnapshot.itemId)) {
        throw uomError('UOM_SNAPSHOT_INVALID')
      }
    }
    if (line.serialNumberIds !== undefined && line.serialNumberIds !== null) {
      if (!Array.isArray(line.serialNumberIds)) throw uomError('UOM_SERIAL_INVALID')
      for (const sid of line.serialNumberIds) {
        if (!isValidUuid(sid)) throw uomError('UOM_SERIAL_INVALID')
      }
    }
  }

  requireBranchAccess(input.scope, input.branchId)
  const client = extractUomClient(tx)

  const whCheck = await client.query<{ id: string; branch_id: string }>(
    'SELECT id, branch_id FROM warehouses WHERE tenant_id = $1 AND id = $2 AND branch_id = $3',
    [input.tenantId, input.warehouseId, input.branchId],
  )
  if (whCheck.rows.length === 0) {
    throw uomError('UOM_REFERENCE_INVALID', 'The warehouse does not belong to this tenant and branch')
  }

  let ingredientPlan: ConsumptionPlanResult | null = null
  if (input.ingredients && input.ingredients.length > 0) {
    for (const ingredient of input.ingredients) {
      if (!isValidUuid(ingredient.itemId) || !isValidUuid(ingredient.warehouseId)) {
        throw uomError('UOM_REFERENCE_INVALID')
      }
    }
    ingredientPlan = planIngredientConsumption(input.ingredients)
    const mainWarehouseLower = input.warehouseId.toLowerCase()
    const extraWarehouseIds = Array.from(
      new Set(ingredientPlan.stockPairs.map((pair) => pair.warehouseId.toLowerCase())),
    )
      .filter((whId) => whId !== mainWarehouseLower)
      .sort(compareText)
    if (extraWarehouseIds.length > 0) {
      const extraWhRes = await client.query<{ id: string; branch_id: string }>(
        'SELECT id, branch_id FROM warehouses WHERE tenant_id = $1 AND branch_id = $2 AND id = ANY($3::uuid[])',
        [input.tenantId, input.branchId, extraWarehouseIds],
      )
      if (extraWhRes.rows.length !== extraWarehouseIds.length) {
        throw uomError('UOM_REFERENCE_INVALID', 'An ingredient warehouse does not belong to this tenant and branch')
      }
    }
  }

  const candidateItemIdSet = new Set<string>()
  const candidateMappingIdSet = new Set<string>()
  const candidateStockPairMap = new Map<string, { itemId: string; warehouseId: string }>()
  const candidateSerialIdSet = new Set<string>()
  const mainWhLower = input.warehouseId.toLowerCase()

  for (const line of input.lines) {
    const effectiveItemId = line.itemId ?? line.acceptedSnapshot?.itemId ?? null
    if (effectiveItemId) {
      const itemLower = effectiveItemId.toLowerCase()
      candidateItemIdSet.add(itemLower)
      if (!line.isReturn) {
        candidateStockPairMap.set(`${itemLower}:${mainWhLower}`, {
          itemId: itemLower,
          warehouseId: mainWhLower,
        })
      }
    }
    if (line.itemUnitId && isValidUuid(line.itemUnitId)) {
      candidateMappingIdSet.add(line.itemUnitId.toLowerCase())
    }
    if (line.acceptedSnapshot?.itemUnitId && isValidUuid(line.acceptedSnapshot.itemUnitId)) {
      candidateMappingIdSet.add(line.acceptedSnapshot.itemUnitId.toLowerCase())
    }
    for (const sid of line.serialNumberIds ?? []) {
      candidateSerialIdSet.add(sid.toLowerCase())
    }
  }

  if (ingredientPlan) {
    for (const itemId of ingredientPlan.lockItemIds) {
      candidateItemIdSet.add(itemId.toLowerCase())
    }
    for (const pair of ingredientPlan.stockPairs) {
      const itemLower = pair.itemId.toLowerCase()
      const whLower = pair.warehouseId.toLowerCase()
      candidateStockPairMap.set(`${itemLower}:${whLower}`, {
        itemId: itemLower,
        warehouseId: whLower,
      })
    }
  }

  const candidateItemIds = Array.from(candidateItemIdSet).sort(compareText)
  const explicitMappingIds = Array.from(candidateMappingIdSet).sort(compareText)

  const preReadMappings = candidateItemIds.length > 0 || explicitMappingIds.length > 0
    ? await client.query<{ id: string; unit_id: string }>(
        `SELECT id, unit_id
         FROM item_units
         WHERE tenant_id = $1 AND (item_id = ANY($2::uuid[]) OR id = ANY($3::uuid[]))`,
        [input.tenantId, candidateItemIds, explicitMappingIds],
      )
    : { rows: [] }

  const discoveredDbMappingIds = preReadMappings.rows.map((row) => row.id.toLowerCase())
  const discoveredDbUnitIds = preReadMappings.rows.map((row) => row.unit_id.toLowerCase())
  const lockMappingIds = Array.from(new Set([...discoveredDbMappingIds, ...explicitMappingIds])).sort(compareText)

  const lockSet = await prelockInventory(client, {
    tenantId: input.tenantId,
    itemIds: candidateItemIds,
    unitIds: discoveredDbUnitIds,
    itemUnitIds: lockMappingIds,
    stockPairs: Array.from(candidateStockPairMap.values()),
    serialIds: Array.from(candidateSerialIdSet).sort(compareText),
  })

  if (lockSet.itemIds.length !== candidateItemIds.length) {
    throw uomError('UOM_REFERENCE_INVALID')
  }

  const lockedMappingMeta = candidateItemIds.length > 0 || explicitMappingIds.length > 0
    ? await client.query<{ id: string; unit_id: string }>(
        `SELECT id, unit_id
         FROM item_units
         WHERE tenant_id = $1 AND (item_id = ANY($2::uuid[]) OR id = ANY($3::uuid[]))`,
        [input.tenantId, candidateItemIds, explicitMappingIds],
      )
    : { rows: [] }

  assertLockSetUnchanged(
    discoveredDbMappingIds,
    lockedMappingMeta.rows.map((row) => row.id.toLowerCase()),
  )
  assertLockSetUnchanged(
    discoveredDbUnitIds,
    lockedMappingMeta.rows.map((row) => row.unit_id.toLowerCase()),
  )

  const rawLockedCatalogue = await loadCatalogueFromClient(
    client,
    input.tenantId,
    candidateItemIds,
    explicitMappingIds,
  )
  const lockedCatalogue: SaleUnitCatalogue = {
    items: rawLockedCatalogue.items.map((item) => ({
      ...item,
      valuationRate: tryMinor(item.valuationRate, input.currency) > ZERO ? item.valuationRate : null,
    })),
    mappings: rawLockedCatalogue.mappings,
  }

  const sanitizedLines = await verifyAndSanitizeModifiers(client, input.tenantId, input.lines)

  const prepared = await prepareSaleUnits({
    tenantId: input.tenantId,
    currency: input.currency,
    uomContractVersion: input.uomContractVersion,
    rawRoot: input.rawRoot,
    lines: sanitizedLines,
    catalogue: lockedCatalogue,
    allowPriceChange: input.allowPriceChange,
    allowProjectedDisplayRateMatch: input.allowProjectedDisplayRateMatch,
    allowDiscount: input.allowDiscount,
    splitValidationMode: input.splitValidationMode,
  })

  const lockedItemsById = new Map<string, SaleCatalogueItem>()
  for (const item of lockedCatalogue.items) {
    lockedItemsById.set(item.id.toLowerCase(), item)
  }

  const groupedDemandByWarehouseItem = new Map<string, bigint>()
  const demandByWarehouse = new Map<string, Map<string, bigint>>()
  const addWarehouseDemand = (warehouseId: string, itemId: string, mills: bigint): void => {
    if (mills <= ZERO) return
    const whKey = warehouseId.toLowerCase()
    const itemKey = itemId.toLowerCase()
    const composite = `${whKey}:${itemKey}`
    groupedDemandByWarehouseItem.set(composite, (groupedDemandByWarehouseItem.get(composite) ?? ZERO) + mills)
    const perWh = demandByWarehouse.get(whKey) ?? new Map<string, bigint>()
    perWh.set(itemKey, (perWh.get(itemKey) ?? ZERO) + mills)
    demandByWarehouse.set(whKey, perWh)
  }

  for (const [itemKey, demandMills] of prepared.groupedDemandByItem) {
    addWarehouseDemand(mainWhLower, itemKey, demandMills)
  }
  if (ingredientPlan) {
    for (const group of ingredientPlan.groups) {
      if (group.direction !== 'deduct') continue
      const ingItem = lockedItemsById.get(group.itemId.toLowerCase())
      if (ingItem && !ingItem.trackStock) continue
      addWarehouseDemand(group.warehouseId, group.itemId, group.baseQuantityMills)
    }
  }

  const warehouseIdsSorted = Array.from(demandByWarehouse.keys()).sort(compareText)
  for (const whId of warehouseIdsSorted) {
    const whDemands = demandByWarehouse.get(whId)!
    const whItemIds = Array.from(whDemands.keys()).sort(compareText)
    const stockRes = await client.query<{
      item_id: string
      current_stock: string
      reserved_stock: string
    }>(
      `SELECT item_id, current_stock::text AS current_stock, reserved_stock::text AS reserved_stock
       FROM warehouse_stock
       WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = ANY($3::uuid[])
       ORDER BY item_id`,
      [input.tenantId, whId, whItemIds],
    )

    const physicalByItem = new Map<string, bigint>()
    const warehouseReservedByItem = new Map<string, bigint>()
    for (const row of stockRes.rows) {
      const itemKey = row.item_id.toLowerCase()
      physicalByItem.set(itemKey, parseBaseQuantityText(row.current_stock, { allowNegative: true }).mills)
      const parsedReserved = parseBaseQuantityText(row.reserved_stock, { allowNegative: true }).mills
      warehouseReservedByItem.set(itemKey, parsedReserved > ZERO ? parsedReserved : ZERO)
    }

    const reservations = await loadLockedWarehouseReservations(client, {
      tenantId: input.tenantId,
      warehouseId: whId,
      excludeHeldSaleId: whId === mainWhLower ? (input.excludeHeldSaleId ?? null) : null,
    })

    if (input.allowNegativeStock !== true) {
      for (const itemId of whItemIds) {
        const demandMills = whDemands.get(itemId) ?? ZERO
        const dynamicHeldMills = reservations.heldSnapshotMills.get(itemId) ?? ZERO
        const totalSnapshotMills = reservations.snapshotMills.get(itemId) ?? ZERO
        const nonHoldSnapshotMills =
          totalSnapshotMills > dynamicHeldMills ? totalSnapshotMills - dynamicHeldMills : ZERO
        const persistentReservedMills = (warehouseReservedByItem.get(itemId) ?? ZERO) + nonHoldSnapshotMills
        const avail: PhysicalAvailabilityResult = computePhysicalAvailability({
          physicalStockMills: physicalByItem.get(itemId) ?? ZERO,
          persistentReservedMills,
          dynamicHeldMills,
          ownHoldMills: ZERO,
        })
        checkAvailability(avail.availableMills, demandMills)
      }
    }
  }

  const serialIdsToValidate = Array.from(
    new Set(
      prepared.lines.flatMap((line) => {
        if (!line.itemId || line.isReturn) return []
        const item = lockedItemsById.get(line.itemId.toLowerCase())
        return item?.trackSerialNumbers ? line.serialNumberIds : []
      }),
    ),
  ).sort(compareText)

  if (serialIdsToValidate.length > 0) {
    const serialRes = await client.query<{
      id: string
      tenant_id: string
      item_id: string
      warehouse_id: string | null
      status: string
    }>(
      `SELECT id, tenant_id, item_id, warehouse_id, status
       FROM item_serial_numbers
       WHERE tenant_id = $1 AND id = ANY($2::uuid[])
       ORDER BY id`,
      [input.tenantId, serialIdsToValidate],
    )
    const physicalSerials: PhysicalSerial[] = serialRes.rows.map((row) => ({
      id: row.id.toLowerCase(),
      tenantId: row.tenant_id.toLowerCase(),
      itemId: row.item_id.toLowerCase(),
      warehouseId: row.warehouse_id ? row.warehouse_id.toLowerCase() : null,
      status: row.status,
    }))
    const lowerTenant = input.tenantId.toLowerCase()
    for (const line of prepared.lines) {
      if (!line.itemId || line.isReturn) continue
      const item = lockedItemsById.get(line.itemId.toLowerCase())
      if (!item?.trackSerialNumbers) continue
      const absBaseMills = line.baseMills < ZERO ? -line.baseMills : line.baseMills
      validatePhysicalSerials({
        baseMills: absBaseMills,
        serialIds: line.serialNumberIds,
        serials: physicalSerials,
        tenantId: lowerTenant,
        itemId: item.id.toLowerCase(),
        warehouseId: mainWhLower,
        requireAvailable: true,
      })
    }
  }

  const lockedLines: LockedSaleLine[] = prepared.lines.map((line) => {
    const item = line.itemId ? lockedItemsById.get(line.itemId.toLowerCase()) : undefined
    const unitCostLocked = item ? resolveEffectiveBaseCost(item, input.currency) : null
    return {
      ...line,
      unitCostLocked,
    }
  })

  return {
    version: prepared.version,
    lines: lockedLines,
    ingredientPlan,
    groupedDemandByWarehouseItem,
    lockSet,
    subtotal: prepared.subtotal,
    subtotalMinor: prepared.subtotalMinor,
    discountTotal: prepared.discountTotal,
    discountMinor: prepared.discountMinor,
    taxTotal: prepared.taxTotal,
    taxMinor: prepared.taxMinor,
    total: prepared.total,
    totalMinor: prepared.totalMinor,
    totalCogs: prepared.totalCogs,
    totalCogsMinor: prepared.totalCogsMinor,
  }
}
