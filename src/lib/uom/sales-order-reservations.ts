import { and, eq, inArray, sql } from 'drizzle-orm'
import type { NextResponse } from 'next/server'
import type { TenantDb } from '@/lib/db'
import { warehouseStock, warehouses } from '@/lib/db/schema'
import { loadSaleStockReservations } from '@/lib/sales/stock-reservations'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { checkAvailability } from './availability'
import { mills } from './cost'
import { parseConversionFactor } from './decimal'
import { uomError } from './errors'
import { uomErrorResponse } from './http'
import { lockItems } from './purchase'
import { parseBaseQuantityText, assertResultingBalance, convertToBaseExact, formatBaseQuantity, requireInventoryQuantity, exactRatioOfDecimal, parseQuantity } from './quantity'
import { parseCommercialUomRequestWithClient, resolveItemUnits, type UomQueryable } from './resolve'
import {
  assertBaseQuantityAssertion,
  buildStructuredSnapshot,
  hasUomMetadata,
  isValidUuid,
  parseStructuredLineSelection,
  UOM_METADATA_KEYS,
} from './snapshot'
import type { ExactDecimal, StructuredUnitSnapshot } from './types'

/** The stored scale of a commercial or physical quantity, in decimals. */
const QUANTITY_SCALE = 3

/**
 * Station 6.1 (T074/T075) helpers of the sales-order routes: the raw UOM
 * request contract, the accepted line snapshots of a draft create or edit,
 * and the grouped physical reservation and release of the confirmed order.
 *
 * The unit of every physical amount is the exact base mill (bigint); no
 * client physical counter is ever trusted — confirm and cancel read the
 * accepted snapshots and the fulfilled counters of the stored lines.
 */

/** One request line of a draft create or edit, as the validated body carries it. */
export interface SalesOrderItemLineInput {
  itemId?: string | null
  quantity: number | string
}

/** One line of the effective final demand of an order, stored or just submitted. */
export interface SalesOrderPhysicalLine {
  itemId: string | null
  quantity: string
  /** The accepted base quantity of the snapshot; null falls back to the commercial quantity at factor one. */
  baseQuantity: string | null
}

/** One stored line of an order, carrying everything the remaining release needs. */
export interface SalesOrderLifecycleLine extends SalesOrderPhysicalLine {
  conversionFactor: string | null
  fulfilledQuantity: string | null
  fulfilledBaseQuantity: string | null
}

/**
 * The fields the server owns: a client that claims a stored unit identity, a
 * measurement or a price basis is refused before any parse, because the
 * snapshot of a sales order is built from the authorised catalogue alone.
 */
const SALES_ORDER_UOM_OWNED_FIELDS = [
  'unitCode',
  'baseUnitCode',
  'quantityIncrement',
  'measurementUnitCode',
  'measuredQuantity',
  'pricingBaseAmount',
] as const

/**
 * The body options of the sales-order create and edit routes. The UOM keys
 * survive the null/blank preprocessing, so an explicit null or blank mapping
 * reference stays distinguishable from an omission, and the raw contract
 * marker is checked before coercion.
 */
export const salesOrderBodyOptions = {
  preserveIdentifierFields: [...UOM_METADATA_KEYS, 'uomContractVersion'],
  checkRaw(raw: unknown): NextResponse | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const root = raw as Record<string, unknown>
    const rows = [root, ...(Array.isArray(root.items) ? root.items : [])]
      .filter((value): value is Record<string, unknown> => value != null && typeof value === 'object' && !Array.isArray(value))
    if (rows.some((row) => 'itemUnitId' in row && !isValidUuid(row.itemUnitId))) {
      return uomErrorResponse(uomError('UOM_REFERENCE_INVALID'))
    }
    if (rows.some((row) => SALES_ORDER_UOM_OWNED_FIELDS.some((key) => key in row) ||
      ('uomContractVersion' in row && (row !== root || row.uomContractVersion !== 1)))) {
      return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID'))
    }
    if (UOM_METADATA_KEYS.some((key) => key in root)) {
      return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID'))
    }
    return null
  },
}

/**
 * Resolves and validates the UOM contract of a draft create or edit and
 * builds the accepted snapshot of every catalogue line: a v1 request locks
 * the item rows and resolves the selected mapping with its version and
 * assertions, a legacy metadata-free request resolves the active base mapping
 * at factor one. Non-catalogue lines keep their unit-less behaviour and may
 * carry no unit metadata. The caller must run this before the first write, so
 * a refused request leaves no partial order behind.
 */
export async function resolveSalesOrderLineSnapshots(
  db: TenantDb,
  client: UomQueryable,
  tenantId: string,
  root: unknown,
  lines: readonly SalesOrderItemLineInput[],
): Promise<Array<StructuredUnitSnapshot | null>> {
  const snapshots: Array<StructuredUnitSnapshot | null> = lines.map(() => null)
  for (const line of lines) {
    if (!line.itemId) {
      if (hasUomMetadata(line)) throw uomError('UOM_SNAPSHOT_INVALID')
      // sales_order_items.quantity is numeric(12,3), so the commercial
      // quantity itself must fit three decimals without rounding even when
      // conversionFactor makes baseQuantity representable (matches purchase.ts).
      requireInventoryQuantity(exactRatioOfDecimal(parseQuantity(String(line.quantity))))
    }
  }
  const itemIndexes = lines.map((line, index) => (line.itemId ? index : -1)).filter((index) => index >= 0)
  const itemLines = itemIndexes.map((index) => lines[index])
  if (itemLines.length === 0) return snapshots
  const rootObject = root as Record<string, unknown>
  const versioned = rootObject != null && 'uomContractVersion' in rootObject
  const uomRequest = await parseCommercialUomRequestWithClient(
    client,
    tenantId,
    versioned ? { ...rootObject, items: itemLines } : rootObject,
  )
  const catalogue = await lockItems(db, client, tenantId, itemLines.map((line) => line.itemId as string))
  const units = await resolveItemUnits(client, itemLines.map((line, position) => ({
    tenantId,
    itemId: line.itemId,
    context: 'sale' as const,
    itemUnitId: versioned ? uomRequest.lines[position]?.itemUnitId ?? null : null,
    expectedVersion: versioned ? uomRequest.lines[position]?.unitVersion ?? null : null,
    assertedFactor: versioned ? uomRequest.lines[position]?.conversionFactor ?? null : null,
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
    // sales_order_items.quantity is numeric(12,3), so the commercial
    // quantity itself must fit three decimals without rounding even when
    // conversionFactor makes baseQuantity representable (matches purchase.ts).
    // Running after buildStructuredSnapshot preserves UOM_QTY_INCREMENT /
    // UOM_QTY_NOT_DIVISIBLE precedence.
    requireInventoryQuantity(exactRatioOfDecimal(parseQuantity(String(line.quantity))))
    if (versioned && !uomRequest.lines[position]?.legacy) {
      const selection = parseStructuredLineSelection(line)
      assertBaseQuantityAssertion(selection.baseQuantity, mills(snapshot.baseQuantity))
    }
    snapshots[itemIndexes[position]] = snapshot
  })
  return snapshots
}

/**
 * The exact physical demand of one line in base mills: the accepted snapshot
 * base quantity, or for a historical line without a snapshot its commercial
 * quantity at factor one.
 */
export function salesOrderLineDemandMills(line: SalesOrderPhysicalLine): bigint {
  if (!line.itemId) return BigInt(0)
  return parseBaseQuantityText(line.baseQuantity ?? line.quantity, { allowNegative: false }).mills
}

function salesOrderLineFulfilledMills(line: SalesOrderLifecycleLine): bigint {
  if (line.fulfilledBaseQuantity != null) {
    return parseBaseQuantityText(line.fulfilledBaseQuantity, { allowNegative: true }).mills
  }
  const fulfilled = parseBaseQuantityText(line.fulfilledQuantity ?? '0', { allowNegative: false }).mills
  if (fulfilled === BigInt(0) || !line.conversionFactor) return fulfilled
  const factor = parseConversionFactor(line.conversionFactor)
  // The derived base counter is the EXACT conversion of the stored commercial
  // counter by the accepted factor — the same conversion the fulfilment plan
  // uses (fulfilment.ts) — never a silent truncation.
  const fulfilledExact: ExactDecimal = { coefficient: fulfilled, scale: QUANTITY_SCALE }
  return requireInventoryQuantity(convertToBaseExact(fulfilledExact, factor), { allowNegative: false }).mills
}

/**
 * The remaining physical reservation of one stored line in base mills: the
 * accepted base quantity less every fulfilled base quantity, never below
 * zero. The fulfilled share of a snapshot-less line is derived from its
 * commercial fulfilled quantity and accepted factor.
 */
export function salesOrderLineRemainingMills(line: SalesOrderLifecycleLine): bigint {
  if (!line.itemId) return BigInt(0)
  const baseMills = salesOrderLineDemandMills(line)
  const remaining = baseMills - salesOrderLineFulfilledMills(line)
  return remaining > BigInt(0) ? remaining : BigInt(0)
}

/**
 * A warehouse row pinned inside the transaction of the writer: the branch it
 * belonged to at lock time is the one the access is decided on.
 */
export interface LockedWarehouse {
  id: string
  branchId: string | null
}

/**
 * Pins the applicable warehouse rows of an actual reservation or release with
 * a tenant-filtered FOR SHARE before the first item lock — the same shape as
 * `lockWarehouseRow` — in identifier order when several rows apply, and
 * revalidates the real scope of the session against each locked branch. A
 * concurrent reassignment of the location can therefore no longer move the
 * write out of scope after the nonlocking preflight of the caller, and the
 * caller broadcasts the pinned branch instead of a stale preflight read. A
 * location that vanished under the lock refuses the request.
 */
export async function lockReservationWarehouses(
  db: TenantDb,
  tenantId: string,
  warehouseIds: readonly string[],
  scope: BranchScope,
): Promise<Map<string, LockedWarehouse>> {
  const ids = Array.from(new Set(warehouseIds.map((id) => id.toLowerCase()))).sort()
  if (ids.length === 0) return new Map()
  const rows = await db
    .select({ id: warehouses.id, branchId: warehouses.branchId })
    .from(warehouses)
    .where(and(eq(warehouses.tenantId, tenantId), inArray(warehouses.id, ids)))
    .orderBy(warehouses.id)
    .for('share')
  const locked = new Map<string, LockedWarehouse>()
  for (const row of rows) {
    locked.set(row.id.toLowerCase(), { id: row.id, branchId: row.branchId })
  }
  for (const id of ids) {
    const record = locked.get(id)
    if (!record) throw uomError('UOM_REFERENCE_INVALID', 'The stock location of the order is no longer available')
    requireBranchAccess(scope, record.branchId)
  }
  return locked
}

/**
 * Reserves the grouped physical demand of a confirmation under the stock
 * locks: every stock-tracking demand of the effective lines is grouped by the
 * lowercase item identifier, the complete inventory set is prelocked in the
 * canonical order (items, vocabulary and mappings, then warehouse stock)
 * ahead of any write, and the availability of every group is validated before
 * the reservation is applied. The dynamic commitments of the location (active
 * work-order parts and hold-stock estimates) are read once through the shared
 * reader after the canonical locks and subtracted once in the grouped check —
 * they never enter the persistent reserved stock — and a new confirmation has
 * no reservation of its own to exclude. The writer binds the pinned warehouse
 * record to the location it reserves and revalidates the session scope before
 * the first write. A shortage refuses with INSUFFICIENT_STOCK and leaves no
 * mutation.
 */
export async function reserveSalesOrderStock(
  db: TenantDb,
  client: UomQueryable,
  input: {
    tenantId: string
    warehouseId: string
    scope: BranchScope
    warehouse: LockedWarehouse
    lines: readonly SalesOrderPhysicalLine[]
  },
): Promise<void> {
  if (input.warehouse.id.toLowerCase() !== input.warehouseId.toLowerCase()) {
    throw uomError('UOM_REFERENCE_INVALID', 'The pinned warehouse does not match the reservation location')
  }
  requireBranchAccess(input.scope, input.warehouse.branchId)
  const demand = new Map<string, bigint>()
  for (const line of input.lines) {
    if (!line.itemId) continue
    const lineMills = salesOrderLineDemandMills(line)
    if (lineMills <= BigInt(0)) continue
    const itemKey = line.itemId.toLowerCase()
    demand.set(itemKey, (demand.get(itemKey) ?? BigInt(0)) + lineMills)
  }
  const itemIds = Array.from(demand.keys())
  if (itemIds.length === 0) return
  const catalogue = await lockItems(db, client, input.tenantId, itemIds, input.warehouseId)
  const dynamic = await loadSaleStockReservations(db, {
    tenantId: input.tenantId,
    warehouseId: input.warehouseId,
  })
  // The dynamic commitments are keyed by the identifiers the shared reader
  // read them with (held cart lines may spell an identifier in any case);
  // the grouped demand below is keyed by the lowercase identifier, so the
  // availability check reads a lowercase-normalized view.
  const dynamicMillsByItem = new Map<string, bigint>()
  for (const [key, mills] of dynamic.snapshotMills) {
    const itemKey = key.toLowerCase()
    dynamicMillsByItem.set(itemKey, (dynamicMillsByItem.get(itemKey) ?? BigInt(0)) + mills)
  }
  const stockRows = await db.select().from(warehouseStock).where(and(
    eq(warehouseStock.tenantId, input.tenantId),
    eq(warehouseStock.warehouseId, input.warehouseId),
    inArray(warehouseStock.itemId, itemIds),
  ))
  const stockByItem = new Map(stockRows.map((row) => [row.itemId.toLowerCase(), row]))
  const applied: Array<{ stockId: string; reservedMills: bigint }> = []
  for (const itemId of itemIds) {
    const item = catalogue.get(itemId)
    if (!item) throw uomError('UOM_REFERENCE_INVALID')
    if (!item.trackStock) continue
    const stock = stockByItem.get(itemId)
    if (!stock) {
      throw uomError('INSUFFICIENT_STOCK', `No stock found for ${item.name} in the selected warehouse`)
    }
    const currentMills = parseBaseQuantityText(stock.currentStock, { allowNegative: false }).mills
    const reservedMills = parseBaseQuantityText(stock.reservedStock, { allowNegative: true }).mills
    const dynamicMills = dynamicMillsByItem.get(itemId) ?? BigInt(0)
    const demandMills = demand.get(itemId)!
    checkAvailability(currentMills - reservedMills - dynamicMills, demandMills)
    applied.push({ stockId: stock.id, reservedMills: assertResultingBalance(reservedMills, demandMills).mills })
  }
  for (const entry of applied) {
    await db.update(warehouseStock)
      .set({ reservedStock: formatBaseQuantity(entry.reservedMills), updatedAt: new Date() })
      .where(and(eq(warehouseStock.id, entry.stockId), eq(warehouseStock.tenantId, input.tenantId)))
  }
}

/**
 * Releases the remaining physical reservation of a cancelled order: the
 * remaining quantity of every stock-tracking line is grouped by the lowercase
 * item identifier — so mixed-casing submissions of one item release one
 * grouped quantity — and subtracted from the reservation of that item in one
 * exact pass, so the reservations of other orders stay untouched and a replay
 * never releases twice. A reservation that historical data never recorded
 * cannot go below zero. The writer binds the pinned warehouse record to the
 * location it releases and revalidates the session scope before the write.
 */
export async function releaseSalesOrderStock(
  db: TenantDb,
  client: UomQueryable,
  input: {
    tenantId: string
    warehouseId: string
    scope: BranchScope
    warehouse: LockedWarehouse
    lines: readonly SalesOrderLifecycleLine[]
  },
): Promise<void> {
  if (input.warehouse.id.toLowerCase() !== input.warehouseId.toLowerCase()) {
    throw uomError('UOM_REFERENCE_INVALID', 'The pinned warehouse does not match the release location')
  }
  requireBranchAccess(input.scope, input.warehouse.branchId)
  const release = new Map<string, bigint>()
  for (const line of input.lines) {
    if (!line.itemId) continue
    const remaining = salesOrderLineRemainingMills(line)
    if (remaining <= BigInt(0)) continue
    const itemKey = line.itemId.toLowerCase()
    release.set(itemKey, (release.get(itemKey) ?? BigInt(0)) + remaining)
  }
  const itemIds = Array.from(release.keys())
  if (itemIds.length === 0) return
  const catalogue = await lockItems(db, client, input.tenantId, itemIds, input.warehouseId)
  for (const itemId of itemIds) {
    const item = catalogue.get(itemId)
    if (!item?.trackStock) continue
    await db.update(warehouseStock)
      .set({
        reservedStock: sql`GREATEST(${warehouseStock.reservedStock} - ${formatBaseQuantity(release.get(itemId)!)}::numeric, 0)`,
        updatedAt: new Date(),
      })
      .where(and(
        eq(warehouseStock.tenantId, input.tenantId),
        eq(warehouseStock.warehouseId, input.warehouseId),
        eq(warehouseStock.itemId, itemId),
      ))
  }
}
