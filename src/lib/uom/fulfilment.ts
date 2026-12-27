import { parseConversionFactor, parseExactDecimal, parseQuantityIncrement } from './decimal'
import { uomError } from './errors'
import {
  assertQuantityIncrement,
  assertResultingBalance,
  convertToBaseExact,
  exactRatioOfDecimal,
  formatBaseQuantity,
  parseBaseQuantityText,
  requireInventoryQuantity,
} from './quantity'
import { salesOrderLineDemandMills, type SalesOrderPhysicalLine } from './sales-order-reservations'
import type { ExactDecimal, ExactRatio } from './types'

/**
 * Station 6.1 (T074): source-specific fulfilment planning of a sales order.
 *
 * The planner is pure: it consumes the locked, tenant-scoped lines of ONE
 * order and the fulfilled quantities of the request, and it answers either a
 * complete plan or a stable UOM refusal — never a partial plan. Every
 * physical amount is an exact base mill (bigint); no client physical counter
 * is trusted and no live conversion factor is read, because the accepted
 * snapshot of each stored line is the only physical authority. The physical
 * take of every source line is the EXACT product of its commercial take and
 * its accepted factor — it is never rounded, truncated or remainder-corrected,
 * and a product that numeric(12,3) cannot store exactly is refused.
 */

const ZERO = BigInt(0)
const QUANTITY_SCALE = 3
const FACTOR_ONE = parseConversionFactor('1')

/** One stored line of the order, as the create-invoice route reads it under the order lock. */
export interface FulfilmentOrderLine extends SalesOrderPhysicalLine {
  id: string
  itemName: string
  fulfilledQuantity: string | null
  fulfilledBaseQuantity: string | null
  conversionFactor: string | null
  itemUnitId: string | null
  unitCode: string | null
  baseUnitCode: string | null
  quantityIncrement: string | null
  unitVersion: number | null
  pricingBaseAmount: string | null
}

/** One line planned to be fulfilled now, with its new cumulative counters. */
export interface PlannedFulfilmentLine {
  line: FulfilmentOrderLine
  /** The aggregated commercial take, in exact base mills. */
  takeQuantityMills: bigint
  /** The same commercial take as a number, for the existing money helpers. */
  takeQuantity: number
  /** The physical take in exact base mills — the exact take × accepted factor. */
  takeBaseMills: bigint
  /** The exact physical conversion of the take, for the whole/serial rule of the locked item. */
  takeBaseRatio: ExactRatio
  /** The new cumulative commercial fulfilment counter of the line. */
  newFulfilledQuantity: string
  /** The new cumulative physical fulfilment counter; null only for lines without an item. */
  newFulfilledBaseQuantity: string | null
}

export interface FulfilmentPlan {
  lines: PlannedFulfilmentLine[]
}

/** The grouped physical demand of a plan, keyed by the lowercase item identifier. */
export interface FulfilmentStockDemand {
  itemId: string
  demandMills: bigint
  label: string
}

/** The accepted mapping columns a fulfilled sale line copies from its order line. */
export interface FulfilmentSnapshotColumns {
  itemUnitId: string
  unitCode: string
  baseUnitCode: string
  conversionFactor: string
  quantityIncrement: string
  unitVersion: number
}

/** Exact base mills of one stored decimal quantity. */
function storedQuantityMills(value: string): bigint {
  return parseBaseQuantityText(value).mills
}

/**
 * Exact base mills of one requested commercial quantity. An explicit zero is
 * a legal "fulfil nothing on this line" entry, so zero is parsed and bounded
 * here instead of through `parseQuantity`, which refuses it. The request
 * schema has already coerced the value to a nonnegative number; a malformed
 * number or a quantity beyond the storage precision is refused with the
 * stable quantity codes.
 */
function requestQuantityMills(value: number): bigint {
  let parsed: ExactDecimal
  try {
    parsed = parseExactDecimal(String(value), {
      allowNegative: false,
      allowZero: true,
      maxIntegerDigits: 15,
      maxScale: 12,
    })
  } catch {
    throw uomError('UOM_QTY_INVALID')
  }
  return requireInventoryQuantity(exactRatioOfDecimal(parsed), { allowNegative: false }).mills
}

/**
 * The fulfilled physical counter of a line in base mills: the stored
 * fulfilled base quantity is authoritative and is never recomputed; without
 * it, the commercial counter is derived by the SAME exact conversion the new
 * takes use (never a silent truncation), and factor-one lines and
 * counter-free lines need no conversion at all. It mirrors the counter
 * convention of `sales-order-reservations.ts`, so confirm, fulfil, void and
 * cancel always read the same historical quantities.
 */
function fulfilledBaseCounterMills(line: FulfilmentOrderLine): bigint {
  if (line.fulfilledBaseQuantity != null) {
    return parseBaseQuantityText(line.fulfilledBaseQuantity, { allowNegative: true }).mills
  }
  const fulfilled = parseBaseQuantityText(line.fulfilledQuantity ?? '0', { allowNegative: false }).mills
  if (fulfilled === ZERO || !line.conversionFactor) return fulfilled
  const factor = parseConversionFactor(line.conversionFactor)
  const fulfilledExact: ExactDecimal = { coefficient: fulfilled, scale: QUANTITY_SCALE }
  return requireInventoryQuantity(convertToBaseExact(fulfilledExact, factor), { allowNegative: false }).mills
}

/**
 * Plans the fulfilment of one locked order against the request.
 *
 * Repeated fulfilment entries are aggregated per source line first, so case
 * variants of one line identifier are one commercial take and can never
 * bypass the remaining allowance by splitting a quantity over its own
 * spellings (T074). Every key with a positive quantity must name a line of
 * this exact locked, scoped order — an unknown, another order's or a
 * foreign-tenant line is refused with `UOM_REFERENCE_INVALID` before any
 * allowance is read. Each take is then checked against BOTH the remaining
 * commercial and the remaining base allowance of its own line, so two lines
 * of the same item never consume each other's quantity; a take beyond either
 * allowance is refused with `UOM_FULFILMENT_OVER_QUANTITY`.
 *
 * The physical take of every catalogue line is the exact conversion of its
 * commercial take by the ACCEPTED factor and the SAVED increment of the
 * accepted snapshot — never the mapping of today, never a rounded ratio: a
 * take outside the saved increment is refused with `UOM_QTY_INCREMENT` and a
 * converted product that cannot be stored exactly at three decimals with
 * `UOM_QTY_NOT_REPRESENTABLE`. The whole-piece rule of the locked item is a
 * property of the locked item row, so it is asserted by `assertWholeFulfilment`
 * after the inventory prelock.
 *
 * Lines the request omits keep their established semantics: they take their
 * full remaining commercial quantity. Lines of valid legacy data without an
 * accepted snapshot keep factor-one semantics: their base demand is their
 * commercial quantity, their conversion is exact at factor one, and no saved
 * increment exists to enforce.
 */
export function planSalesOrderFulfilment(
  orderLines: readonly FulfilmentOrderLine[],
  fulfilledQuantities: Record<string, number> | undefined,
): FulfilmentPlan {
  // Aggregate the repeated fulfilment entries per source line. The keys of
  // the request are text, so case variants of one identifier are the same
  // source line and their quantities are one commercial take.
  const requested = new Map<string, bigint>()
  if (fulfilledQuantities) {
    for (const [key, rawQuantity] of Object.entries(fulfilledQuantities)) {
      const lineKey = key.toLowerCase()
      const quantityMills = requestQuantityMills(rawQuantity)
      requested.set(lineKey, (requested.get(lineKey) ?? ZERO) + quantityMills)
    }
  }

  // Every positive key must name a line of this exact locked, scoped order.
  // The refusal carries no line identity, so a foreign identifier is never
  // echoed back.
  const lineByKey = new Map(orderLines.map((line) => [line.id.toLowerCase(), line]))
  for (const [lineKey, quantityMills] of requested) {
    if (quantityMills > ZERO && !lineByKey.has(lineKey)) {
      throw uomError('UOM_REFERENCE_INVALID')
    }
  }

  const lines: PlannedFulfilmentLine[] = []
  for (const line of orderLines) {
    const requestedMills = requested.get(line.id.toLowerCase())
    const orderedMills = storedQuantityMills(line.quantity)
    const fulfilledMills = storedQuantityMills(line.fulfilledQuantity ?? '0')
    const remainingCommercialMills = orderedMills - fulfilledMills

    const takeQuantityMills = requestedMills !== undefined
      ? requestedMills
      : remainingCommercialMills > ZERO ? remainingCommercialMills : ZERO

    // An explicit or defaulted zero take fulfils nothing on this line and is
    // never refused, even when historical counters are inconsistent.
    if (takeQuantityMills <= ZERO) continue

    // The remaining commercial allowance of this line alone.
    if (takeQuantityMills > remainingCommercialMills) {
      throw uomError('UOM_FULFILMENT_OVER_QUANTITY')
    }

    let takeBaseMills = ZERO
    let takeBaseRatio: ExactRatio = { numerator: ZERO, denominator: BigInt(1) }
    let newFulfilledBaseQuantity: string | null = null
    if (line.itemId) {
      const takeExact: ExactDecimal = { coefficient: takeQuantityMills, scale: QUANTITY_SCALE }
      // The increment saved with the accepted snapshot governs the take —
      // a live mapping change after confirmation never relaxes it.
      if (line.quantityIncrement != null) {
        assertQuantityIncrement(takeExact, parseQuantityIncrement(line.quantityIncrement))
      }
      const factor = line.conversionFactor ? parseConversionFactor(line.conversionFactor) : FACTOR_ONE
      takeBaseRatio = convertToBaseExact(takeExact, factor)
      // The exact product must fit the physical storage exactly — no
      // rounding, no truncation, no remainder correction.
      takeBaseMills = requireInventoryQuantity(takeBaseRatio, { allowNegative: false }).mills

      const demandBaseMills = salesOrderLineDemandMills(line)
      const fulfilledBaseMills = fulfilledBaseCounterMills(line)
      const remainingBaseMills = demandBaseMills - fulfilledBaseMills
      // The remaining physical allowance of this line alone.
      if (takeBaseMills > (remainingBaseMills > ZERO ? remainingBaseMills : ZERO)) {
        throw uomError('UOM_FULFILMENT_OVER_QUANTITY')
      }
      newFulfilledBaseQuantity = formatBaseQuantity(fulfilledBaseMills + takeBaseMills)
    }

    lines.push({
      line,
      takeQuantityMills,
      takeQuantity: Number(takeQuantityMills) / 1000,
      takeBaseMills,
      takeBaseRatio,
      newFulfilledQuantity: formatBaseQuantity(fulfilledMills + takeQuantityMills),
      newFulfilledBaseQuantity,
    })
  }

  return { lines }
}

/**
 * The whole-piece rule of whole-quantity and serial-tracked stock: the exact
 * physical conversion of the take must be a whole number of base units. The
 * rule needs the LOCKED item row, so the caller runs it after the inventory
 * prelock; it throws, so the transaction rolls back — including the reserved
 * INV counter — instead of committing a fractional take.
 */
export function assertWholeFulfilment(planned: PlannedFulfilmentLine): void {
  const { numerator, denominator } = planned.takeBaseRatio
  if (denominator === ZERO || numerator % denominator !== ZERO) {
    throw uomError('UOM_QTY_NOT_DIVISIBLE')
  }
}

/**
 * Groups the physical demand of a plan by the lowercase item identifier, so
 * the invoice deducts the exact grouped quantity of every item once, releases
 * only the fulfilled share of the order's own reservation, and never consumes
 * a commitment of another order or line.
 */
export function groupFulfilmentStockDemand(plan: FulfilmentPlan): Map<string, FulfilmentStockDemand> {
  const demand = new Map<string, FulfilmentStockDemand>()
  for (const planned of plan.lines) {
    const itemId = planned.line.itemId
    if (!itemId || planned.takeBaseMills <= ZERO) continue
    const itemKey = itemId.toLowerCase()
    const existing = demand.get(itemKey)
    if (existing) {
      existing.demandMills += planned.takeBaseMills
    } else {
      demand.set(itemKey, { itemId: itemKey, demandMills: planned.takeBaseMills, label: planned.line.itemName })
    }
  }
  return demand
}

/**
 * The accepted mapping columns a fulfilled sale line copies from its order
 * line, or null for a valid legacy line without a snapshot. The base quantity
 * of the sale line is the proportional take, so it is supplied by the caller
 * and is deliberately not part of the copied columns.
 */
export function fulfilmentSnapshotColumns(line: FulfilmentOrderLine): FulfilmentSnapshotColumns | null {
  if (line.itemUnitId == null || line.unitCode == null || line.baseUnitCode == null
    || line.conversionFactor == null || line.quantityIncrement == null || line.unitVersion == null) {
    return null
  }
  return {
    itemUnitId: line.itemUnitId,
    unitCode: line.unitCode,
    baseUnitCode: line.baseUnitCode,
    conversionFactor: line.conversionFactor,
    quantityIncrement: line.quantityIncrement,
    unitVersion: line.unitVersion,
  }
}

export interface SaleVoidSnapshotLine {
  itemUnitId?: string | null
  unitCode?: string | null
  baseUnitCode?: string | null
  conversionFactor?: string | null
  quantityIncrement?: string | null
  unitVersion?: number | null
  baseQuantity?: string | null
}

export function countCompleteSaleUnitSnapshots(saleLines: readonly SaleVoidSnapshotLine[]): number {
  let complete = 0
  for (const line of saleLines) {
    const columns = [
      line.itemUnitId, line.unitCode, line.baseUnitCode, line.conversionFactor,
      line.quantityIncrement, line.unitVersion, line.baseQuantity,
    ]
    const present = columns.filter(value => value != null).length
    if (present !== 0 && present !== columns.length) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The stored invoice line carries an incomplete unit snapshot')
    }
    if (present === columns.length) complete += 1
  }
  return complete
}

export interface SaleVoidStockLine {
  itemId: string | null
  trackStock: boolean
  quantity: string
  baseQuantity?: string | null
}

export interface PlannedSaleVoidStockRestore {
  itemId: string
  quantity: string
  baseMills: bigint
}

export function planSaleVoidStockRestore(saleLines: readonly SaleVoidStockLine[]): PlannedSaleVoidStockRestore[] {
  const restores = new Map<string, { itemId: string; mills: bigint }>()
  for (const line of saleLines) {
    if (!line.trackStock || !line.itemId) continue
    const mills = line.baseQuantity != null
      ? storedPositiveMills(line.baseQuantity, 'The stored invoice line base quantity must be positive')
      : parseBaseQuantityText(line.quantity, { allowNegative: true }).mills
    if (mills <= ZERO) continue

    const key = line.itemId.toLowerCase()
    const existing = restores.get(key)
    restores.set(key, {
      itemId: existing?.itemId ?? line.itemId,
      mills: assertResultingBalance(existing?.mills ?? ZERO, mills).mills,
    })
  }
  return [...restores.entries()]
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([, { itemId, mills }]) => ({ itemId, quantity: formatBaseQuantity(mills), baseMills: mills }))
}

/** One locked sale line of a sales-order invoice being voided. */
export interface SalesOrderInvoiceVoidSaleLine {
  /** The stored source order-line identity of the modern invoice line; never guessed from itemId. */
  salesOrderItemId: string | null
  itemId: string | null
  /** The commercial sale quantity saved at invoicing. */
  quantity: string
  /** The physical base quantity saved at invoicing; null only on a non-catalogue line. */
  baseQuantity: string | null
}

/** One locked line of the source sales order, read by the void route under the order lock. */
export interface SalesOrderInvoiceVoidOrderLine {
  id: string
  salesOrderId: string
  itemId: string | null
  quantity: string
  baseQuantity: string | null
  fulfilledQuantity: string
  fulfilledBaseQuantity: string | null
}

export type SalesOrderInvoiceVoidStatus = 'draft' | 'confirmed' | 'partially_fulfilled' | 'fulfilled' | 'cancelled'

const SALES_ORDER_VOID_RESERVING_STATUSES: readonly SalesOrderInvoiceVoidStatus[] = [
  'confirmed',
  'partially_fulfilled',
  'fulfilled',
]

/** One source order line after its voided invoice line is reversed. */
export interface PlannedSalesOrderVoidLine {
  salesOrderItemId: string
  itemId: string | null
  /** The saved commercial quantity restored to the source line. */
  restoredQuantity: string
  /** The saved physical base quantity restored to stock and the source line; null on a non-catalogue line. */
  restoredBaseQuantity: string | null
  /** The new cumulative commercial fulfilment counter of the source line. */
  newFulfilledQuantity: string
  /** The new cumulative physical fulfilment counter; null on a non-catalogue line. */
  newFulfilledBaseQuantity: string | null
}

/** The pure reversal plan of one voided sales-order invoice. */
export interface SalesOrderInvoiceVoidPlan {
  /** True only while the source order still reserves its unfulfilled base quantity. */
  orderEligible: boolean
  lines: PlannedSalesOrderVoidLine[]
  /** Exact physical base quantity to restore to stock per lowercase item identifier. */
  stockRestore: Map<string, bigint>
  /** Exact physical base quantity to restore to the reservation per lowercase item identifier; empty when the order is no longer eligible. */
  reservationRestore: Map<string, bigint>
}

export interface SalesOrderInvoiceVoidInput {
  salesOrderId: string
  orderStatus: SalesOrderInvoiceVoidStatus
  saleLines: readonly SalesOrderInvoiceVoidSaleLine[]
  orderLines: readonly SalesOrderInvoiceVoidOrderLine[]
}

/** Exact non-negative mills of one stored scale-three quantity. */
function storedNonNegativeMills(value: string): bigint {
  return parseBaseQuantityText(value, { allowNegative: false }).mills
}

/** Exact positive mills of one stored scale-three quantity. */
function storedPositiveMills(value: string, message: string): bigint {
  const parsed = storedNonNegativeMills(value)
  if (parsed <= ZERO) throw uomError('UOM_SNAPSHOT_INVALID', message)
  return parsed
}

/** Exact stored counter after a reversal; the result stays in range and never below zero. */
function assertNonNegativeResult(currentMills: bigint, deltaMills: bigint, message: string): bigint {
  const resulting = assertResultingBalance(currentMills, deltaMills).mills
  if (resulting < ZERO) throw uomError('UOM_FULFILMENT_OVER_QUANTITY', message)
  return resulting
}

function sameStoredItem(left: string | null, right: string | null): boolean {
  if (left === null || right === null) return left === right
  return left.toLowerCase() === right.toLowerCase()
}

function sameStoredId(left: string | null | undefined, right: string): boolean {
  return typeof left === 'string' && left.toLowerCase() === right.toLowerCase()
}

function addRestoredBaseQuantity(target: Map<string, bigint>, itemId: string, mills: bigint): void {
  target.set(itemId, assertResultingBalance(target.get(itemId) ?? ZERO, mills).mills)
}

/**
 * Station 6.1 (T110): the pure reversal plan of a voided sales-order invoice.
 *
 * Each voided invoice line is linked to its source order line exclusively by
 * the stored `salesOrderItemId` of the modern invoice, and the source order,
 * item and saved counters are verified against the locked rows the caller
 * supplies. The commercial sale quantity (returned to `fulfilled_quantity`)
 * and the physical base quantity saved at invoicing (restored to stock, to
 * `fulfilled_base_quantity` and, while the order is eligible, to the
 * persistent reservation) stay separate: no current conversion factor is
 * read and no base quantity is ever recomputed from the commercial quantity.
 * A stored counter that would become negative, a restoration that exceeds
 * the ordered allowance, a grouped total beyond the storage range, a missing
 * order-line identity or an inconsistent order, item or snapshot is refused
 * with the existing stable UOM refusals instead of being clamped or guessed.
 * Legacy invoice lines without `salesOrderItemId` have no fallback here.
 */
export function planSalesOrderInvoiceVoid(input: SalesOrderInvoiceVoidInput): SalesOrderInvoiceVoidPlan {
  if (typeof input.salesOrderId !== 'string' || input.salesOrderId.trim().length === 0) {
    throw uomError('UOM_REFERENCE_INVALID', 'The invoice has no source sales order')
  }
  const salesOrderId = input.salesOrderId.toLowerCase()
  const orderLineById = new Map<string, SalesOrderInvoiceVoidOrderLine>()
  for (const line of input.orderLines) {
    const key = line.id.toLowerCase()
    if (orderLineById.has(key)) {
      throw uomError('UOM_REFERENCE_INVALID', 'The source sales order names the same order line more than once')
    }
    orderLineById.set(key, line)
  }

  const orderEligible = SALES_ORDER_VOID_RESERVING_STATUSES.includes(input.orderStatus)
  const lines: PlannedSalesOrderVoidLine[] = []
  const seenSourceLines = new Set<string>()
  const stockRestore = new Map<string, bigint>()
  const reservationRestore = new Map<string, bigint>()

  for (const saleLine of input.saleLines) {
    const sourceLineId = saleLine.salesOrderItemId
    if (sourceLineId == null || sourceLineId.trim().length === 0) {
      throw uomError('UOM_ORIGINAL_LINE_REQUIRED', 'A sales-order invoice line requires its stored order-line identifier')
    }
    const sourceKey = sourceLineId.toLowerCase()
    if (seenSourceLines.has(sourceKey)) {
      throw uomError('UOM_REFERENCE_INVALID', 'The invoice names the same source sales order line more than once')
    }
    seenSourceLines.add(sourceKey)

    const orderLine = orderLineById.get(sourceKey)
    if (!orderLine) {
      throw uomError('UOM_REFERENCE_INVALID', 'The invoice line does not belong to the source sales order')
    }
    if (!sameStoredId(orderLine.salesOrderId, salesOrderId)) {
      throw uomError('UOM_REFERENCE_INVALID', 'The source order line belongs to a different sales order')
    }
    if (!sameStoredItem(orderLine.itemId, saleLine.itemId)) {
      throw uomError('UOM_ITEM_MISMATCH', 'The invoiced item does not match its source order line')
    }
    const itemId = orderLine.itemId

    const saleQuantityMills = storedPositiveMills(saleLine.quantity, 'The stored sale quantity must be positive')
    const orderedQuantityMills = storedNonNegativeMills(orderLine.quantity)
    const fulfilledQuantityMills = storedNonNegativeMills(orderLine.fulfilledQuantity)
    if (fulfilledQuantityMills > orderedQuantityMills) {
      throw uomError('UOM_FULFILMENT_OVER_QUANTITY', 'The source order line fulfilled quantity exceeds its ordered quantity')
    }
    const newFulfilledQuantityMills = assertNonNegativeResult(
      fulfilledQuantityMills,
      -saleQuantityMills,
      'The voided invoice restores more quantity than the source order line fulfilled',
    )
    if (newFulfilledQuantityMills > orderedQuantityMills) {
      throw uomError('UOM_FULFILMENT_OVER_QUANTITY', 'The source order line fulfilled quantity exceeds its ordered quantity')
    }
    const restoredQuantity = formatBaseQuantity(saleQuantityMills)

    if (itemId === null) {
      if (saleLine.baseQuantity !== null || orderLine.baseQuantity !== null) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'A non-catalogue order line carries no base quantity')
      }
      // Migration 0183 trigger uom_sales_order_items_counter_sync_trg mirrors
      // fulfilled_quantity into fulfilled_base_quantity on every row where
      // item_unit_id IS NULL (including non-catalogue lines on a mixed SO).
      // Accept null or the exact mirrored counter; reject any diverged value.
      if (orderLine.fulfilledBaseQuantity !== null) {
        const fulfilledBaseMills = storedNonNegativeMills(orderLine.fulfilledBaseQuantity)
        if (fulfilledBaseMills !== fulfilledQuantityMills) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'A non-catalogue order line carries a diverged base fulfilment counter')
        }
      }
      lines.push({
        salesOrderItemId: orderLine.id,
        itemId: null,
        restoredQuantity,
        restoredBaseQuantity: null,
        newFulfilledQuantity: formatBaseQuantity(newFulfilledQuantityMills),
        newFulfilledBaseQuantity: null,
      })
      continue
    }

    if (saleLine.baseQuantity === null) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The stored invoice line has no saved base quantity')
    }
    if (orderLine.baseQuantity === null || orderLine.fulfilledBaseQuantity === null) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The source order line has no saved base quantity counters')
    }
    const saleBaseMills = storedPositiveMills(saleLine.baseQuantity, 'The saved invoice base quantity must be positive')
    const orderedBaseMills = storedNonNegativeMills(orderLine.baseQuantity)
    const fulfilledBaseMills = storedNonNegativeMills(orderLine.fulfilledBaseQuantity)
    if (fulfilledBaseMills > orderedBaseMills) {
      throw uomError('UOM_FULFILMENT_OVER_QUANTITY', 'The source order line fulfilled base quantity exceeds its ordered base quantity')
    }
    const newFulfilledBaseMills = assertNonNegativeResult(
      fulfilledBaseMills,
      -saleBaseMills,
      'The voided invoice restores more base quantity than the source order line fulfilled',
    )
    if (newFulfilledBaseMills > orderedBaseMills) {
      throw uomError('UOM_FULFILMENT_OVER_QUANTITY', 'The source order line fulfilled base quantity exceeds its ordered base quantity')
    }

    const itemKey = itemId.toLowerCase()
    addRestoredBaseQuantity(stockRestore, itemKey, saleBaseMills)
    if (orderEligible) addRestoredBaseQuantity(reservationRestore, itemKey, saleBaseMills)

    lines.push({
      salesOrderItemId: orderLine.id,
      itemId,
      restoredQuantity,
      restoredBaseQuantity: formatBaseQuantity(saleBaseMills),
      newFulfilledQuantity: formatBaseQuantity(newFulfilledQuantityMills),
      newFulfilledBaseQuantity: formatBaseQuantity(newFulfilledBaseMills),
    })
  }

  return { orderEligible, lines, stockRestore, reservationRestore }
}
