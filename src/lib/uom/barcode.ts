import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import {
  heldSales,
  insuranceEstimateItems,
  insuranceEstimates,
  itemSupplierCosts,
  itemUnits,
  items,
  purchaseItems,
  purchaseOrderItems,
  purchaseOrders,
  purchaseReceiptItems,
  purchaseReceipts,
  purchases,
  suppliers,
  unitsOfMeasure,
  warehouseStock,
  warehouses,
  workOrderParts,
  workOrders,
} from '@/lib/db/schema'
import { BranchScopeError } from '@/lib/branches/errors'
import { branchFilter, requireBranchAccess, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'
import { availableSerialStock } from '@/lib/inventory/available-serial-stock'
import { currencyDecimals } from '@/lib/money/currencies'
import { fromMinor } from '@/lib/money/money'
import { WORK_ORDER_RESERVING_STATUSES, loadSaleStockReservations } from '@/lib/sales/stock-reservations'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { readHeldLineBaseMills } from './availability'
import {
  exactDecimalToString,
  factorToExactDecimal,
  incrementToExactDecimal,
  parseConversionFactor,
  parseExactDecimal,
  parseQuantityIncrement,
  pow10,
} from './decimal'
import { uomError } from './errors'
import type { UomQueryable } from './resolve'
import { sortedNamespaceKeys } from './locks'
import { roundHalfUpRatio } from './money'
import {
  formatBaseQuantity,
  parseAggregateBaseQuantityMills,
  parseBaseQuantityText,
  reduceRatio,
} from './quantity'
import { isValidUuid } from './snapshot'
import type { ConversionFactor, ExactDecimal, ExactRatio, QuantityIncrement } from './types'

/** Normalizes an identifier without changing its leading zeros or case. */
export function normalizeIdentifier(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function identifierNamespaceEntries(values: ReadonlyArray<string | null | undefined>): Array<{ kind: 'barcode'; value: string }> {
  const entries: Array<{ kind: 'barcode'; value: string }> = []
  for (const raw of values) {
    const value = normalizeIdentifier(raw)
    if (value) entries.push({ kind: 'barcode', value })
  }
  return entries
}

export type IdentifierClaimSource = 'item-barcode' | 'item-plu' | 'mapping-barcode'

export interface IdentifierClaim {
  source: IdentifierClaimSource
  value: string
  /** The item claiming the identifier; null for a new item not inserted yet. */
  itemId?: string | null
  /** The mapping row claiming the identifier, when known. */
  itemUnitId?: string | null
  /** True for a base mapping, which may share the barcode of its own item. */
  isBase?: boolean
}

export interface IdentifierClaimOptions {
  /** Existing mapping ids of the same item ignored while final state is checked separately. */
  ignoreItemUnitIds?: readonly string[]
}

function claimKey(claim: IdentifierClaim): string {
  return [claim.source, claim.value, claim.itemId ?? '', claim.itemUnitId ?? '', claim.isBase ? '1' : '0'].join('|')
}

/**
 * Refuses an identifier already claimed by another item, PLU or unit mapping.
 * The caller holds the sorted tenant identifier namespace locks for every value.
 */
export async function assertIdentifierClaimsFree(
  client: UomQueryable,
  tenantId: string,
  claims: ReadonlyArray<IdentifierClaim>,
  options: IdentifierClaimOptions = {},
): Promise<void> {
  const active = claims
    .map(claim => ({ ...claim, value: normalizeIdentifier(claim.value) }))
    .filter((claim): claim is IdentifierClaim & { value: string } => claim.value !== null)
  if (active.length === 0) return

  const seen = new Map<string, string>()
  for (const claim of active) {
    const key = claimKey(claim)
    const previous = seen.get(claim.value)
    if (previous !== undefined && previous !== key) {
      throw uomError('UOM_BARCODE_DUPLICATE')
    }
    seen.set(claim.value, key)
  }

  for (const claim of active) {
    const excludeItemId = claim.source === 'mapping-barcode'
      ? (claim.isBase ? (claim.itemId ?? null) : null)
      : (claim.itemId ?? null)
    const itemParams: unknown[] = [tenantId, claim.value]
    let itemSql = 'SELECT 1 FROM items WHERE tenant_id = $1 AND (barcode = $2 OR plu_code = $2)'
    if (excludeItemId) {
      itemParams.push(excludeItemId)
      itemSql += ' AND id <> $3'
    }
    itemSql += ' LIMIT 1'
    const itemConflict = await client.query(itemSql, itemParams)
    if (itemConflict.rows.length > 0) throw uomError('UOM_BARCODE_DUPLICATE')

    const mappingParams: unknown[] = [tenantId, claim.value]
    let mappingSql = 'SELECT 1 FROM item_units WHERE tenant_id = $1 AND barcode = $2'
    if (claim.source === 'item-barcode' || claim.source === 'item-plu') {
      if (claim.itemId) {
        mappingParams.push(claim.itemId)
        mappingSql += ' AND NOT (item_id = $3 AND is_base)'
      }
    } else if (options.ignoreItemUnitIds && options.ignoreItemUnitIds.length > 0) {
      mappingParams.push(options.ignoreItemUnitIds)
      mappingSql += ' AND NOT (id = ANY($3::uuid[]))'
    }
    mappingSql += ' LIMIT 1'
    const mappingConflict = await client.query(mappingSql, mappingParams)
    if (mappingConflict.rows.length > 0) throw uomError('UOM_BARCODE_DUPLICATE')
  }
}

export function identifierLockKeys(tenantId: string, values: ReadonlyArray<string | null | undefined>): string[] {
  return sortedNamespaceKeys(tenantId, identifierNamespaceEntries(values))
}

// ==================== Exact barcode lookup (T115, plan 4.5, FR-070..FR-076) ====================

/**
 * The conversion factor of a legacy item without an `item_units` row: the item
 * IS its base unit, so one selected unit is one base unit.
 */
const FACTOR_ONE: ConversionFactor = { scaled9: BigInt(1_000_000_000) }

const ZERO = BigInt(0)
const THOUSAND = BigInt(1000)
/** availableInUnit steps: base mills × 10^13 / (1000 × factor.scaled9 × increment.scaled4). */
const STEPS_NUMERATOR_SCALE = BigInt(10) ** BigInt(13)

/** Where an exact scan matched; `item-id` is the legacy `?barcode=<itemId>` parity. */
export type BarcodeMatchedSource = 'item-barcode' | 'item-plu' | 'item-id' | 'unit-barcode'

/** Where the resolved unit price came from (plan 4.5). */
export type BarcodePriceSource = 'explicit' | 'proportional' | 'source-line' | 'supplier-cost' | 'item-cost'

export interface ExactBarcodeLookupInput {
  tenantId: string
  /** The scanned identifier; only `.trim()` is applied — leading zeros and case are preserved. */
  barcode: string
  context?: 'sale' | 'purchase'
  warehouseId?: string | null
  supplierId?: string | null
  sourceLineId?: string | null
  /** The branch scope of the person; an explicit warehouse must sit inside it. */
  scope?: BranchScope | null
}

export interface ExactBarcodeLookupResult {
  // ---- Legacy response contract (unchanged field names and shapes) ----
  id: string
  name: string
  sku: string | null
  barcode: string | null
  sellingPrice: string
  costPrice: string
  currentStock: string
  reservedStock: string
  availableStock: string
  trackStock: boolean
  trackSerialNumbers: boolean
  oemPartNumber: string | null
  supplierPartNumber: string | null
  alternatePartNumbers: string[] | null
  categoryId: string | null
  categoryName: string | null
  isWeighable: boolean
  pluCode: string | null
  coreCharge: string | null
  taxTemplateId: string | null
  /** The authoritative gift-card classification of the catalogue item. */
  isGiftCard: boolean

  // ---- Station 6.1 lookup contract (plan 4.5 / FR-072) ----
  context: 'sale' | 'purchase'
  currency: string
  priceSource: BarcodePriceSource
  /** The exact rate per selected unit, rounded half-up once to the currency scale. */
  resolvedPrice: string
  /** plan 4.5 alias of `resolvedPrice`. */
  unitPrice: string
  itemId: string
  itemUnitId: string | null
  unitId: string | null
  unitCode: string | null
  unitNameEn: string | null
  unitNameAr: string | null
  baseUnitCode: string | null
  /** Normalised factor text ('24', '0.001'); null for a legacy item without a mapping. */
  conversionFactor: string | null
  quantityIncrement: string | null
  unitVersion: number | null
  /** Exact base availability (current − reserved column − application reservations), '24.000'. */
  availableBaseStock: string
  /** plan 4.5 alias of `availableBaseStock`. */
  availableBaseQuantity: string
  /** Availability floored to whole `quantityIncrement` steps of the selected unit; null when legacy. */
  availableInUnit: string | null
  /** plan 4.5 alias of `availableInUnit`. */
  availableSelectedQuantity: string | null
  matchedSource: BarcodeMatchedSource
  allowSale: boolean | null
  allowPurchase: boolean | null
  isBase: boolean | null
}

/** Precedence when one effective (itemId, itemUnitId) pair is claimed by several sources. */
const MATCHED_SOURCE_RANK: Record<BarcodeMatchedSource, number> = {
  'item-barcode': 0,
  'item-plu': 1,
  'unit-barcode': 2,
  'item-id': 3,
}

/**
 * A stored money column is numeric(14,3): its text is parsed exactly and the
 * single half-up rounding to the currency minor unit happens at the end, so a
 * 2-decimal currency never refuses a stored scale-3 price.
 */
function storedMoneyRatio(value: unknown, label: string): ExactRatio {
  let parsed: ExactDecimal
  try {
    parsed = parseExactDecimal(value, { allowNegative: false, allowZero: true, maxIntegerDigits: 11, maxScale: 3 })
  } catch {
    throw uomError('UOM_PRICE_INVALID', `The stored ${label} is not a valid decimal`)
  }
  return { numerator: parsed.coefficient, denominator: pow10(parsed.scale) }
}

/** Rounds an exact major-unit ratio to the currency minor unit once, half-up. */
function moneyTextOfRatio(ratio: ExactRatio, currency: string): string {
  const decimals = currencyDecimals(currency)
  return fromMinor(roundHalfUpRatio(ratio.numerator * pow10(decimals), ratio.denominator), currency)
}

/** money per selected unit = money per base unit × conversion factor. */
function scaledByFactor(ratio: ExactRatio, factor: ConversionFactor): ExactRatio {
  return reduceRatio(ratio.numerator * factor.scaled9, ratio.denominator * pow10(9))
}

/**
 * Authorises an explicit warehouse for the lookup: the row must exist inside
 * the tenant and sit inside the branch scope of the person (plan 4.5 — an
 * explicitly unauthorised warehouse is a 400 reference refusal, never a 403).
 */
async function authoriseLookupWarehouse(
  db: TenantDb,
  tenantId: string,
  warehouseId: string,
  scope: BranchScope | null,
): Promise<void> {
  const [warehouse] = await db
    .select({ id: warehouses.id, branchId: warehouses.branchId })
    .from(warehouses)
    .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.id, warehouseId)))
    .limit(1)
  if (!warehouse) {
    throw uomError('UOM_REFERENCE_INVALID', 'The requested warehouse is unavailable or outside your scope')
  }
  if (!scope) return
  try {
    requireBranchAccess(scope, warehouse.branchId)
  } catch (error) {
    if (error instanceof BranchScopeError) {
      throw uomError('UOM_REFERENCE_INVALID', 'The requested warehouse is outside the authorised scope')
    }
    throw error
  }
}

/**
 * The reservations of the company when the lookup names no stock location:
 * the parts of the active work orders (warehouse-less orders included), the
 * estimates that hold their stock and the alive holds — read the way
 * `loadSaleStockReservations` reads one location, but tenant-wide and in
 * exact base mills. A scoped person only counts the reservations of their own
 * branches, the same way the items list narrows them (`src/app/api/items`):
 * work orders and holds by their own branch stamp, estimates through the
 * branch of the warehouse that holds the stock.
 */
async function loadTenantWideReservationMills(
  db: TenantDb,
  tenantId: string,
  scope: BranchScope | null,
): Promise<Map<string, bigint>> {
  const result = new Map<string, bigint>()
  const add = (itemId: string | null, mills: bigint): void => {
    if (!itemId) return
    const key = itemId.toLowerCase()
    result.set(key, (result.get(key) ?? ZERO) + mills)
  }

  const fromWorkOrders = await db
    .select({
      itemId: workOrderParts.itemId,
      reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
    })
    .from(workOrderParts)
    .innerJoin(workOrders, and(
      eq(workOrderParts.workOrderId, workOrders.id),
      eq(workOrderParts.tenantId, workOrders.tenantId),
    ))
    .where(and(
      eq(workOrders.tenantId, tenantId),
      inArray(workOrders.status, [...WORK_ORDER_RESERVING_STATUSES]),
      scope ? branchFilter(scope, workOrders.branchId) : undefined,
    ))
    .groupBy(workOrderParts.itemId)
  for (const row of fromWorkOrders) {
    add(row.itemId, parseAggregateBaseQuantityMills(row.reservedQty, { allowNegative: false }))
  }

  const fromEstimates = await db
    .select({
      itemId: insuranceEstimateItems.itemId,
      reservedQty: sql<string>`COALESCE(SUM(CAST(${insuranceEstimateItems.quantity} AS DECIMAL)), 0)`,
    })
    .from(insuranceEstimateItems)
    .innerJoin(insuranceEstimates, and(
      eq(insuranceEstimateItems.estimateId, insuranceEstimates.id),
      eq(insuranceEstimateItems.tenantId, insuranceEstimates.tenantId),
    ))
    .leftJoin(warehouses, and(
      eq(warehouses.id, insuranceEstimates.warehouseId),
      eq(warehouses.tenantId, insuranceEstimates.tenantId),
    ))
    .where(and(
      eq(insuranceEstimates.tenantId, tenantId),
      eq(insuranceEstimates.holdStock, true),
      sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
      sql`${insuranceEstimateItems.itemId} IS NOT NULL`,
      scope ? warehouseBranchFilter(scope, warehouses.branchId) : undefined,
    ))
    .groupBy(insuranceEstimateItems.itemId)
  for (const row of fromEstimates) {
    add(row.itemId, parseAggregateBaseQuantityMills(row.reservedQty, { allowNegative: false }))
  }

  const holds = await db
    .select({ cartItems: heldSales.cartItems })
    .from(heldSales)
    .where(and(
      eq(heldSales.tenantId, tenantId),
      sql`${heldSales.expiresAt} > NOW()`,
      scope ? branchFilter(scope, heldSales.branchId) : undefined,
    ))
  for (const hold of holds) {
    const cartItems = hold.cartItems as Array<Record<string, unknown>>
    if (!Array.isArray(cartItems)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The held cart items must be an array')
    }
    for (const line of cartItems) {
      if (typeof line !== 'object' || line === null || Array.isArray(line)) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The held line must be an object')
      }
      const rawItemId = line.itemId
      if (typeof rawItemId !== 'string' || rawItemId.length === 0) continue
      add(rawItemId.toLowerCase(), readHeldLineBaseMills(line))
    }
  }

  return result
}

/** One purchase source line of the tenant, as the price derivation reads it. */
interface PurchaseSourceLine {
  itemId: string | null
  itemUnitId: string | null
  conversionFactor: string | null
  unitPrice: string | null
  acceptedValue?: string | null
  quantityAccepted?: string | null
}

/**
 * Refuses a source line whose document sits in a branch outside the scope of
 * the person: the line is answered like a reference that does not exist
 * (FR-075 — an out-of-scope reference is a 400 refusal, never a 403).
 */
function assertSourceLineInScope(scope: BranchScope | null, branchId: string | null | undefined): void {
  if (!scope) return
  try {
    requireBranchAccess(scope, branchId)
  } catch (error) {
    if (error instanceof BranchScopeError) {
      throw uomError('UOM_REFERENCE_INVALID', 'The requested source line is unavailable or outside your scope')
    }
    throw error
  }
}

/**
 * Locates the supplier document line by tenant and id across the three source
 * tables. Every line is joined to its document header: a cancelled document is
 * never a price source, a named supplier must be the supplier of the document,
 * and the branch of the document must sit inside the scope of the person
 * (FR-075 AC-2). A line that fails any of these answers like a line that does
 * not exist. The receipt supplier falls back to the supplier of its purchase
 * order when the receipt itself names none.
 */
async function findPurchaseSourceLine(
  db: TenantDb,
  tenantId: string,
  sourceLineId: string,
  supplierId: string | null,
  scope: BranchScope | null,
): Promise<PurchaseSourceLine | null> {
  const [orderLine] = await db
    .select({
      itemId: purchaseOrderItems.itemId,
      itemUnitId: purchaseOrderItems.itemUnitId,
      conversionFactor: purchaseOrderItems.conversionFactor,
      unitPrice: purchaseOrderItems.unitPrice,
      headerBranchId: purchaseOrders.branchId,
    })
    .from(purchaseOrderItems)
    .innerJoin(purchaseOrders, and(
      eq(purchaseOrderItems.purchaseOrderId, purchaseOrders.id),
      eq(purchaseOrderItems.tenantId, purchaseOrders.tenantId),
    ))
    .where(and(
      eq(purchaseOrderItems.tenantId, tenantId),
      eq(purchaseOrderItems.id, sourceLineId),
      ne(purchaseOrders.status, 'cancelled'),
      supplierId ? eq(purchaseOrders.supplierId, supplierId) : undefined,
    ))
    .limit(1)
  if (orderLine) {
    assertSourceLineInScope(scope, orderLine.headerBranchId)
    return orderLine
  }

  const [purchaseLine] = await db
    .select({
      itemId: purchaseItems.itemId,
      itemUnitId: purchaseItems.itemUnitId,
      conversionFactor: purchaseItems.conversionFactor,
      unitPrice: purchaseItems.unitPrice,
      headerBranchId: purchases.branchId,
    })
    .from(purchaseItems)
    .innerJoin(purchases, and(
      eq(purchaseItems.purchaseId, purchases.id),
      eq(purchaseItems.tenantId, purchases.tenantId),
    ))
    .where(and(
      eq(purchaseItems.tenantId, tenantId),
      eq(purchaseItems.id, sourceLineId),
      ne(purchases.status, 'cancelled'),
      supplierId ? eq(purchases.supplierId, supplierId) : undefined,
    ))
    .limit(1)
  if (purchaseLine) {
    assertSourceLineInScope(scope, purchaseLine.headerBranchId)
    return purchaseLine
  }

  const [receiptLine] = await db
    .select({
      itemId: purchaseReceiptItems.itemId,
      itemUnitId: purchaseReceiptItems.itemUnitId,
      conversionFactor: purchaseReceiptItems.conversionFactor,
      unitPrice: purchaseReceiptItems.unitPrice,
      acceptedValue: purchaseReceiptItems.acceptedValue,
      quantityAccepted: purchaseReceiptItems.quantityAccepted,
      warehouseBranchId: warehouses.branchId,
    })
    .from(purchaseReceiptItems)
    .innerJoin(purchaseReceipts, and(
      eq(purchaseReceiptItems.receiptId, purchaseReceipts.id),
      eq(purchaseReceiptItems.tenantId, purchaseReceipts.tenantId),
    ))
    .leftJoin(purchaseOrders, and(
      eq(purchaseReceipts.purchaseOrderId, purchaseOrders.id),
      eq(purchaseReceipts.tenantId, purchaseOrders.tenantId),
    ))
    .leftJoin(warehouses, and(
      eq(warehouses.id, purchaseReceipts.warehouseId),
      eq(warehouses.tenantId, purchaseReceipts.tenantId),
    ))
    .where(and(
      eq(purchaseReceiptItems.tenantId, tenantId),
      eq(purchaseReceiptItems.id, sourceLineId),
      ne(purchaseReceipts.status, 'cancelled'),
      supplierId ? or(
        eq(purchaseReceipts.supplierId, supplierId),
        and(isNull(purchaseReceipts.supplierId), eq(purchaseOrders.supplierId, supplierId)),
      ) : undefined,
    ))
    .limit(1)
  if (receiptLine) {
    // A receipt carries no branch stamp of its own: its branch is the branch
    // of the warehouse that received the stock, so a receipt without a
    // warehouse has no branch and stays outside a scoped person's reach.
    assertSourceLineInScope(scope, receiptLine.warehouseBranchId)
    return receiptLine
  }

  return null
}

/**
 * The exact money-per-selected-unit ratio of a source line: the line price is
 * per the line's own snapshot unit, so it divides by the line factor and
 * multiplies by the factor of the scanned unit — a 0.250 KWD piece line
 * selects a 6.000 KWD carton of 24 without any float. A receipt line without a
 * unit price still carries its accepted value and quantity. A line of another
 * item is never silently substituted.
 */
function sourceLinePriceRatio(
  line: PurchaseSourceLine,
  resolvedItemId: string,
  resolvedFactor: ConversionFactor,
): ExactRatio | null {
  if (line.itemId == null || line.itemId.toLowerCase() !== resolvedItemId.toLowerCase()) {
    throw uomError('UOM_REFERENCE_INVALID', 'The source line belongs to a different item')
  }
  let perLineUnit: ExactRatio | null = null
  if (line.unitPrice != null) {
    perLineUnit = storedMoneyRatio(line.unitPrice, 'source line unit price')
  } else if (line.acceptedValue != null && line.quantityAccepted != null) {
    const value = storedMoneyRatio(line.acceptedValue, 'accepted value')
    const quantity = parseQuantityOfText(line.quantityAccepted)
    perLineUnit = reduceRatio(value.numerator * quantity.denominator, value.denominator * quantity.numerator)
  }
  if (!perLineUnit) return null
  const lineFactor = line.conversionFactor != null ? parseConversionFactor(line.conversionFactor) : FACTOR_ONE
  return reduceRatio(perLineUnit.numerator * resolvedFactor.scaled9, perLineUnit.denominator * lineFactor.scaled9)
}

/** A stored receipt quantity as a positive exact ratio. */
function parseQuantityOfText(text: string): ExactRatio {
  let parsed: ExactDecimal
  try {
    parsed = parseExactDecimal(text, { allowNegative: false, allowZero: false, maxIntegerDigits: 12, maxScale: 6 })
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The stored source line quantity is not a valid decimal')
  }
  return { numerator: parsed.coefficient, denominator: pow10(parsed.scale) }
}

/**
 * Availability in the selected unit: the exact base availability divided by
 * the conversion factor and floored to whole `quantityIncrement` steps, in
 * integer arithmetic only. 24 available pieces behind a carton of 24 with an
 * increment of 1 selects exactly one carton.
 */
function availableInUnitText(
  availableBaseMills: bigint,
  factor: ConversionFactor,
  increment: QuantityIncrement,
): string {
  if (availableBaseMills <= ZERO) return '0'
  const steps = (availableBaseMills * STEPS_NUMERATOR_SCALE) / (THOUSAND * factor.scaled9 * increment.scaled4)
  if (steps === ZERO) return '0'
  return exactDecimalToString({ coefficient: steps * increment.scaled4, scale: 4 })
}

interface EffectiveCandidate {
  itemId: string
  itemUnitId: string | null
  matchedSource: BarcodeMatchedSource
}

/**
 * Exact scoped barcode lookup (T115): resolves the scanned identifier across
 * the item barcode, the PLU, the unit-mapping barcodes and the legacy
 * item-id parity; deduplicates the matches that name the same effective
 * (itemId, itemUnitId) pair; refuses genuine ambiguity, hidden items and
 * visible inactive mappings; validates the commercial context; and returns
 * the selected mapping, the exact unit price and the exact physical
 * availability. Never falls back to another package, never writes.
 *
 * Every query filters `tenant_id` explicitly; the caller runs inside the
 * tenant transaction opened by `withTenant`.
 */
export async function resolveExactBarcodeLookup(
  db: TenantDb,
  input: ExactBarcodeLookupInput,
): Promise<ExactBarcodeLookupResult> {
  const context = input.context ?? 'sale'
  // Leading zeros and case are identifier text: only surrounding whitespace is
  // normalised away (FR-075).
  const barcode = normalizeIdentifier(input.barcode)
  if (!barcode) throw uomError('UOM_BARCODE_NOT_FOUND')
  const tenantId = input.tenantId
  const scope = input.scope ?? null

  if (input.warehouseId != null && input.warehouseId.trim() !== '') {
    if (!isValidUuid(input.warehouseId)) {
      throw uomError('UOM_REFERENCE_INVALID', 'The requested warehouse is not a valid identifier')
    }
    await authoriseLookupWarehouse(db, tenantId, input.warehouseId, scope)
  }
  const supplierId = input.supplierId != null && input.supplierId.trim() !== '' ? input.supplierId : null
  if (supplierId && !isValidUuid(supplierId)) {
    throw uomError('UOM_REFERENCE_INVALID', 'The selected supplier is not a valid identifier')
  }
  const sourceLineId = input.sourceLineId != null && input.sourceLineId.trim() !== '' ? input.sourceLineId : null
  if (sourceLineId && !isValidUuid(sourceLineId)) {
    throw uomError('UOM_REFERENCE_INVALID', 'The selected source line is not a valid identifier')
  }

  // 1-2. Exact candidates across the three identifier sources of the tenant.
  // Hidden (inactive) items are not candidates at all: they neither leak
  // existence nor make an active match ambiguous (FR-070, plan 4.5 step 6).
  const itemIdentifierRows = await db
    .select({ id: items.id, barcode: items.barcode, pluCode: items.pluCode })
    .from(items)
    .where(and(
      eq(items.tenantId, tenantId),
      eq(items.isActive, true),
      or(eq(items.barcode, barcode), eq(items.pluCode, barcode)),
    ))

  // Legacy parity: `?barcode=<item id>` keeps resolving the item itself.
  const itemLegacyIdRows = isValidUuid(barcode)
    ? await db
        .select({ id: items.id })
        .from(items)
        .where(and(eq(items.tenantId, tenantId), eq(items.isActive, true), eq(items.id, barcode)))
    : []

  const mappingBarcodeRows = await db
    .select({ mappingId: itemUnits.id, itemId: itemUnits.itemId })
    .from(itemUnits)
    .innerJoin(items, and(eq(items.tenantId, itemUnits.tenantId), eq(items.id, itemUnits.itemId)))
    .where(and(
      eq(itemUnits.tenantId, tenantId),
      eq(itemUnits.barcode, barcode),
      eq(items.isActive, true),
    ))

  // 3-4. Item identifiers resolve to their base mapping, so an item barcode
  // that overlaps its own base mapping barcode deduplicates to one effective
  // pair instead of two (FR-071). An item without any mapping row stays
  // legacy: its effective mapping is null.
  const itemLevelIds = Array.from(new Set([
    ...itemIdentifierRows.map((row) => row.id),
    ...itemLegacyIdRows.map((row) => row.id),
  ]))
  const baseRows = itemLevelIds.length > 0
    ? await db
        .select({ mappingId: itemUnits.id, itemId: itemUnits.itemId, isActive: itemUnits.isActive })
        .from(itemUnits)
        .where(and(
          eq(itemUnits.tenantId, tenantId),
          inArray(itemUnits.itemId, itemLevelIds),
          eq(itemUnits.isBase, true),
        ))
        .orderBy(itemUnits.id)
    : []
  const baseMappingByItem = new Map<string, string>()
  const basesByItem = new Map<string, Array<{ id: string; isActive: boolean }>>()
  for (const row of baseRows) {
    const list = basesByItem.get(row.itemId) ?? []
    list.push({ id: row.mappingId, isActive: row.isActive })
    basesByItem.set(row.itemId, list)
  }
  for (const [itemId, rows] of basesByItem) {
    const chosen = rows.find((row) => row.isActive) ?? rows[0]
    baseMappingByItem.set(itemId, chosen.id)
  }

  const candidates = new Map<string, EffectiveCandidate>()
  const addCandidate = (
    itemId: string,
    itemUnitId: string | null,
    matchedSource: BarcodeMatchedSource,
  ): void => {
    const key = `${itemId.toLowerCase()}|${itemUnitId ? itemUnitId.toLowerCase() : ''}`
    const existing = candidates.get(key)
    if (!existing || MATCHED_SOURCE_RANK[matchedSource] < MATCHED_SOURCE_RANK[existing.matchedSource]) {
      candidates.set(key, { itemId, itemUnitId, matchedSource })
    }
  }
  for (const row of itemIdentifierRows) {
    addCandidate(row.id, baseMappingByItem.get(row.id) ?? null, row.barcode === barcode ? 'item-barcode' : 'item-plu')
  }
  for (const row of itemLegacyIdRows) {
    addCandidate(row.id, baseMappingByItem.get(row.id) ?? null, 'item-id')
  }
  for (const row of mappingBarcodeRows) {
    addCandidate(row.itemId, row.mappingId, 'unit-barcode')
  }

  // 5. One effective pair or a genuine ambiguity — never a silent fallback.
  if (candidates.size === 0) throw uomError('UOM_BARCODE_NOT_FOUND')
  if (candidates.size > 1) throw uomError('UOM_BARCODE_AMBIGUOUS')
  const winner = Array.from(candidates.values())[0]

  // 6-7. The selected mapping, its context flags and the physical availability.
  const item = await db.query.items.findFirst({
    where: and(eq(items.tenantId, tenantId), eq(items.id, winner.itemId)),
    with: {
      category: { columns: { name: true } },
    },
  })
  if (!item || !item.isActive) throw uomError('UOM_BARCODE_NOT_FOUND')

  let mapping: {
    id: string
    unitId: string
    unitCode: string
    unitNameEn: string
    unitNameAr: string
    unitActive: boolean
    conversionFactor: string
    quantityIncrement: string
    allowSale: boolean
    allowPurchase: boolean
    isBase: boolean
    isActive: boolean
    version: number
    sellingPrice: string | null
  } | null = null
  if (winner.itemUnitId) {
    const [row] = await db
      .select({
        id: itemUnits.id,
        unitId: itemUnits.unitId,
        unitCode: unitsOfMeasure.code,
        unitNameEn: unitsOfMeasure.nameEn,
        unitNameAr: unitsOfMeasure.nameAr,
        unitActive: unitsOfMeasure.isActive,
        conversionFactor: itemUnits.conversionFactor,
        quantityIncrement: itemUnits.quantityIncrement,
        allowSale: itemUnits.allowSale,
        allowPurchase: itemUnits.allowPurchase,
        isBase: itemUnits.isBase,
        isActive: itemUnits.isActive,
        version: itemUnits.version,
        sellingPrice: itemUnits.sellingPrice,
      })
      .from(itemUnits)
      .innerJoin(unitsOfMeasure, and(
        eq(unitsOfMeasure.tenantId, itemUnits.tenantId),
        eq(unitsOfMeasure.id, itemUnits.unitId),
      ))
      .where(and(eq(itemUnits.tenantId, tenantId), eq(itemUnits.id, winner.itemUnitId)))
      .limit(1)
    if (!row) throw uomError('UOM_REFERENCE_INVALID', 'The selected unit mapping is no longer available')
    // A unique visible match to an inactive mapping or unit refuses before the
    // context pricing (plan 4.5); an invisible one already answered 404.
    if (!row.isActive || !row.unitActive) throw uomError('UOM_UNIT_INACTIVE')
    mapping = row
  }

  // 6. A purchase-only barcode cannot authorise a sale, and the reverse (FR-076).
  if (mapping) {
    const allowed = context === 'purchase' ? mapping.allowPurchase : mapping.allowSale
    if (!allowed) throw uomError('UOM_CONTEXT_NOT_ALLOWED')
  }

  const currency = await getTenantCurrency(db, tenantId)
  const factor = mapping ? parseConversionFactor(mapping.conversionFactor) : FACTOR_ONE

  let priceRatio: ExactRatio
  let priceSource: BarcodePriceSource
  if (context === 'sale') {
    if (mapping?.sellingPrice != null) {
      // An explicit mapping price (including an authorised zero) wins.
      priceRatio = storedMoneyRatio(mapping.sellingPrice, 'mapping selling price')
      priceSource = 'explicit'
    } else {
      priceRatio = scaledByFactor(storedMoneyRatio(item.sellingPrice, 'item selling price'), factor)
      priceSource = 'proportional'
    }
  } else {
    // The supplier reference is validated whenever it is named in a purchase
    // lookup — even when a source line prices the scan — so an unavailable
    // supplier is a refusal, never a silent fall-through to another source.
    if (supplierId) {
      const [supplier] = await db
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(and(eq(suppliers.tenantId, tenantId), eq(suppliers.id, supplierId)))
        .limit(1)
      if (!supplier) throw uomError('UOM_REFERENCE_INVALID', 'The selected supplier is unavailable')
    }
    let priced: { ratio: ExactRatio; source: BarcodePriceSource } | null = null
    if (sourceLineId) {
      const line = await findPurchaseSourceLine(db, tenantId, sourceLineId, supplierId, scope)
      if (!line) {
        throw uomError('UOM_REFERENCE_INVALID', 'The source line was not found in this company')
      }
      const ratio = sourceLinePriceRatio(line, item.id, factor)
      if (ratio) priced = { ratio, source: 'source-line' }
    }
    if (!priced && supplierId) {
      const [cost] = await db
        .select({ lastCostPrice: itemSupplierCosts.lastCostPrice })
        .from(itemSupplierCosts)
        .where(and(
          eq(itemSupplierCosts.tenantId, tenantId),
          eq(itemSupplierCosts.itemId, item.id),
          eq(itemSupplierCosts.supplierId, supplierId),
        ))
        .limit(1)
      if (cost) {
        priced = {
          ratio: scaledByFactor(storedMoneyRatio(cost.lastCostPrice, 'supplier cost'), factor),
          source: 'supplier-cost',
        }
      }
    }
    if (!priced) {
      priced = { ratio: scaledByFactor(storedMoneyRatio(item.costPrice, 'item cost'), factor), source: 'item-cost' }
    }
    priceRatio = priced.ratio
    priceSource = priced.source
  }
  const resolvedPrice = moneyTextOfRatio(priceRatio, currency)

  // Exact physical availability in base mills; the legacy display fields keep
  // their historical formulas so existing clients read the same numbers.
  let currentStockVal = '0'
  let reservedStockVal = '0'
  let availableStockVal = '0'
  let currentMills = ZERO
  let reservedColumnMills = ZERO
  let applicationMills = ZERO

  if (input.warehouseId != null && input.warehouseId.trim() !== '') {
    const [stock] = await db
      .select({ currentStock: warehouseStock.currentStock, reservedStock: warehouseStock.reservedStock })
      .from(warehouseStock)
      .where(and(
        eq(warehouseStock.tenantId, tenantId),
        eq(warehouseStock.itemId, item.id),
        eq(warehouseStock.warehouseId, input.warehouseId),
      ))
      .limit(1)
    if (stock) {
      currentStockVal = stock.currentStock || '0'
      reservedStockVal = stock.reservedStock || '0'
      currentMills = parseBaseQuantityText(currentStockVal).mills
      reservedColumnMills = parseBaseQuantityText(reservedStockVal).mills
      // B9: the dynamic commitments of the location (work orders, estimates,
      // holds) are read through the shared reader of every sale.
      const { snapshot, snapshotMills } = await loadSaleStockReservations(db, {
        tenantId,
        warehouseId: input.warehouseId,
      })
      applicationMills = snapshotMills.get(item.id) ?? ZERO
      if (item.trackSerialNumbers && item.trackStock) {
        const otherReserved = snapshot.get(item.id) ?? 0
        const warehouseReserved = Number(reservedStockVal)
        availableStockVal = String(Math.max(0, availableSerialStock(Number(currentStockVal), warehouseReserved, otherReserved)))
        reservedStockVal = String(warehouseReserved + otherReserved)
      } else {
        // The available stock is a quantity, not money: it is not rounded at
        // the currency's decimals.
        availableStockVal = String(Math.round((parseFloat(currentStockVal) - parseFloat(reservedStockVal)) * 100) / 100)
      }
    }
  } else {
    // No stock location named: the availability is the company total narrowed
    // to the stock locations of the person's branches (the same join and
    // filter the items list applies), and the reservations include the
    // warehouse-less active work orders of those branches (Slice 2B).
    const [totals] = await db
      .select({
        current: sql<string>`COALESCE(SUM(${warehouseStock.currentStock}), 0)`,
        reserved: sql<string>`COALESCE(SUM(${warehouseStock.reservedStock}), 0)`,
      })
      .from(warehouseStock)
      .leftJoin(warehouses, and(
        eq(warehouses.id, warehouseStock.warehouseId),
        eq(warehouses.tenantId, warehouseStock.tenantId),
      ))
      .where(and(
        eq(warehouseStock.tenantId, tenantId),
        eq(warehouseStock.itemId, item.id),
        scope ? warehouseBranchFilter(scope, warehouses.branchId) : undefined,
      ))
    currentMills = parseAggregateBaseQuantityMills(totals.current, { allowNegative: false })
    reservedColumnMills = parseAggregateBaseQuantityMills(totals.reserved, { allowNegative: false })
    const reservations = await loadTenantWideReservationMills(db, tenantId, scope)
    applicationMills = reservations.get(item.id.toLowerCase()) ?? ZERO
    currentStockVal = formatBaseQuantity(currentMills)
    const reservedTotalMills = reservedColumnMills + applicationMills
    reservedStockVal = formatBaseQuantity(reservedTotalMills)
    availableStockVal = formatBaseQuantity(currentMills - reservedTotalMills)
  }

  const availableBaseMills = currentMills - reservedColumnMills - applicationMills
  const availableBaseStock = formatBaseQuantity(availableBaseMills)

  let availableInUnit: string | null = null
  let incrementText: string | null = null
  let factorText: string | null = null
  if (mapping) {
    const parsedFactor = parseConversionFactor(mapping.conversionFactor)
    const increment = parseQuantityIncrement(mapping.quantityIncrement)
    factorText = exactDecimalToString(factorToExactDecimal(parsedFactor))
    incrementText = exactDecimalToString(incrementToExactDecimal(increment))
    availableInUnit = availableInUnitText(availableBaseMills, parsedFactor, increment)
  }

  // The base unit of the item behind the selected mapping (plan 4.5).
  let baseUnitCode: string | null = null
  let unitCode: string | null = null
  let unitNameEn: string | null = null
  let unitNameAr: string | null = null
  if (mapping) {
    unitCode = mapping.unitCode
    unitNameEn = mapping.unitNameEn
    unitNameAr = mapping.unitNameAr
    const [baseRow] = await db
      .select({ unitCode: unitsOfMeasure.code })
      .from(itemUnits)
      .innerJoin(unitsOfMeasure, and(
        eq(unitsOfMeasure.tenantId, itemUnits.tenantId),
        eq(unitsOfMeasure.id, itemUnits.unitId),
      ))
      .where(and(
        eq(itemUnits.tenantId, tenantId),
        eq(itemUnits.itemId, item.id),
        eq(itemUnits.isBase, true),
        eq(itemUnits.isActive, true),
      ))
      .limit(1)
    baseUnitCode = baseRow?.unitCode ?? mapping.unitCode
  } else {
    // A legacy item is its own base unit; the legacy label is the unit code.
    unitCode = item.unit ?? null
    baseUnitCode = item.unit ?? null
  }

  return {
    id: item.id,
    name: item.name,
    sku: item.sku,
    barcode: item.barcode,
    sellingPrice: item.sellingPrice,
    costPrice: item.costPrice,
    currentStock: currentStockVal,
    reservedStock: reservedStockVal,
    availableStock: availableStockVal,
    trackStock: item.trackStock,
    trackSerialNumbers: item.trackSerialNumbers,
    oemPartNumber: item.oemPartNumber,
    supplierPartNumber: item.supplierPartNumber,
    alternatePartNumbers: item.alternatePartNumbers,
    categoryId: item.categoryId,
    categoryName: item.category?.name || null,
    isWeighable: item.isWeighable,
    pluCode: item.pluCode,
    coreCharge: item.coreCharge,
    taxTemplateId: item.taxTemplateId ?? null,
    isGiftCard: item.isGiftCard === true,

    context,
    currency,
    priceSource,
    resolvedPrice,
    unitPrice: resolvedPrice,
    itemId: item.id,
    itemUnitId: mapping?.id ?? null,
    unitId: mapping?.unitId ?? null,
    unitCode,
    unitNameEn,
    unitNameAr,
    baseUnitCode,
    conversionFactor: factorText,
    quantityIncrement: incrementText,
    unitVersion: mapping?.version ?? null,
    availableBaseStock,
    availableBaseQuantity: availableBaseStock,
    availableInUnit,
    availableSelectedQuantity: availableInUnit,
    matchedSource: winner.matchedSource,
    allowSale: mapping?.allowSale ?? null,
    allowPurchase: mapping?.allowPurchase ?? null,
    isBase: mapping?.isBase ?? null,
  }
}
