/**
 * The finalisation of a sale: the writes every sale owes once its lines exist.
 *
 * A sale is finalised by three things, whatever screen it was made on:
 * - the stock the lines take out of the stock location of the sale, with the
 *   movement that explains it;
 * - the payment rows of the tenders the cashier took, with the shift whose
 *   drawer holds the cash;
 * - the voucher of the sale in the general ledger.
 *
 * The POS sale route (`src/app/api/sales/route.ts`) and the completion of a
 * restaurant order from the Orders drawer
 * (`src/app/api/restaurant-orders/[id]/route.ts`) both finalise through this
 * module, so a bill settled in the drawer moves the stock, posts the voucher
 * and lands in the drawer of the shift exactly like the same bill paid at the
 * POS (B9 P1).
 *
 * Every amount is an exact decimal text at the decimals of the currency of the
 * company, and every operation is one of the operations of `@/lib/money`. No
 * amount is ever carried as a JS float.
 *
 * The stock is taken in the order of T029 (`docs/pospay/LOCK_ORDER.md`,
 * station 018 T090): the locks of all the lines are taken before the first
 * write, the demand of an item is the demand of all its lines together, and
 * every quantity is exact, in thousandths of the base unit of its item.
 */

import crypto from 'crypto'
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm'
import { utcStatementTimestamp } from '@/lib/db/statement-time'
import {
  giftCards,
  itemSerialNumbers,
  items,
  itemUnits,
  payments,
  posOpeningEntries,
  posProfiles,
  recipeIngredients,
  recipes,
  saleItems,
  sales,
  stockMovements,
  unitsOfMeasure,
  warehouseStock,
  warehouses,
  type PaymentMethod,
} from '@/lib/db/schema'
import { paymentInsert, stockMovementInsert } from '@/lib/branches/inserts'
import { allocateSerials, validateSerialAvailability } from '@/lib/inventory/serial-numbers'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import type { TenantDb } from '@/lib/db/tenant-context'
import { compareMoney, subMoney, toDbAmount, type MoneyInput } from '@/lib/money'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { postSaleToGL,postLateSaleToGL } from '@/lib/accounting/auto-post'
import { computeEffectiveReservedMills, loadFreshHeldStockReservationsMills } from '@/lib/sales/stock-reservations'
import { uomError } from '@/lib/uom/errors'
import { assertResultingBalance, formatBaseQuantity, parseBaseQuantityText, reduceRatio, requireInventoryQuantity, sumExactQuantities } from '@/lib/uom/quantity'
import { allocateReturnEntitlement } from '@/lib/uom/money'
import { isValidUuid } from '@/lib/uom/snapshot'
import type { ExactRatio } from '@/lib/uom/types'
import type { TaxBreakdownItem, TaxBreakdownJson } from '@/lib/utils/tax-template'
import type { TenderPlan } from '@/lib/sales/tenders'

/**
 * The transaction (or the tenant database) the finalisation writes through.
 *
 * The routes hand a Drizzle transaction here; the shape is the one of
 * `TenantDb` plus the relational query builder the callers use. The helper of
 * the shift rule (`src/lib/pos/open-shift.ts`) types its own client the same
 * way.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FinalisationTx = any

// ─── Stock ───────────────────────────────────────────────────────────────────

const ZERO_MILLS = BigInt(0)
const THOUSAND_MILLS = BigInt(1000)

/** One line of a sale, as far as the stock is concerned. */
export interface SaleStockLine {
  itemId: string | null
  /** The name the refusal of an insufficient stock names. */
  name: string
  /**
   * The quantity of the line. It is negative on a return. It is the float of
   * a caller that has no exact quantity: `baseMills` and `baseQuantity` are
   * read first.
   */
  quantity: number
  /** The exact quantity of the line in thousandths of the base unit of the item. It is negative on a return. */
  baseMills?: bigint
  /** The exact quantity of the line as decimal text of the base unit; it is read when `baseMills` is absent. */
  baseQuantity?: string
  /** The line of the sale this stock comes from (`sale_items.id`): the movement points at it. */
  saleItemId?: string
  /**
   * `false` for a line the caller knows to carry no stock (a service, a
   * fee). It skips stock locks and writes, but can still allocate or return
   * named serial numbers for an item that tracks them.
   */
  trackStock?: boolean
  serialNumberIds?: readonly string[] | null
}

/**
 * The reservations against the stock of the location of the sale.
 *
 * `snapshot` was read before the transaction (work orders, estimates and
 * holds). The hold part of that snapshot (`heldSnapshot`) is replaced inside
 * the transaction by a fresh read, so a hold that was consumed meanwhile is
 * never subtracted twice.
 *
 * The exact maps (`snapshotMills`, `heldSnapshotMills`) are read first. A
 * caller that has the float maps only is served from them, at exact
 * thousandths.
 */
export interface SaleStockReservations {
  snapshot?: ReadonlyMap<string, number> | null
  heldSnapshot?: ReadonlyMap<string, number> | null
  /** The exact mill values of `snapshot`. */
  snapshotMills?: ReadonlyMap<string, bigint> | null
  /** The exact mill values of `heldSnapshot`. */
  heldSnapshotMills?: ReadonlyMap<string, bigint> | null
  /** The hold this sale consumes: it is not a reservation against itself. */
  excludeHeldSaleId?: string | null
}

/**
 * The fresh hold reservations of a sale, read once and kept for the lines.
 *
 * A cache belongs to one sale: it is created by `createFreshHoldCache()` and
 * shared between the lines of that sale only.
 */
export interface FreshHoldCache {
  current: Map<string, number> | null
  /** The exact mills of the same reading. */
  currentMills: Map<string, bigint> | null
}

/** A new, empty cache of the fresh hold reservations. */
export function createFreshHoldCache(): FreshHoldCache {
  return { current: null, currentMills: null }
}

/** An item row as the stock of a sale locks and reads it (11a). */
export type LockedSaleItemRow = Pick<
  typeof items.$inferSelect,
  'id' | 'name' | 'trackStock' | 'trackSerialNumbers'
>

/** A stock row as the stock of a sale locks and reads it (11c). */
export type LockedSaleStockRow = Pick<
  typeof warehouseStock.$inferSelect,
  'id' | 'itemId' | 'warehouseId' | 'currentStock' | 'reservedStock'
>

/**
 * The locks of T029 the stock of a sale holds, and the rows they read.
 *
 * Both maps are keyed by the identifier of the database (lower case). The
 * stock rows are kept current: a line that writes stock replaces its entry,
 * so the next line of the same item reads what the previous one left.
 */
export interface SaleStockPrelock {
  itemsById: Map<string, LockedSaleItemRow>
  stockByItemId: Map<string, LockedSaleStockRow>
  /** Exact stock rows locked for each item and warehouse pair, when a prelock spans locations. */
  stockByPair?: Map<string, LockedSaleStockRow>
}

/** The identifier of one item in one stock location. */
export function saleStockPairKey(itemId: string, warehouseId: string): string {
  return `${itemId.toLowerCase()}|${warehouseId.toLowerCase()}`
}

function lockedStockFor(
  locks: SaleStockPrelock,
  itemId: string,
  warehouseId: string,
): LockedSaleStockRow | undefined {
  return locks.stockByPair
    ? locks.stockByPair.get(saleStockPairKey(itemId, warehouseId))
    : locks.stockByItemId.get(itemId.toLowerCase())
}

function recordLockedStock(locks: SaleStockPrelock, row: LockedSaleStockRow): void {
  locks.stockByPair?.set(saleStockPairKey(row.itemId, row.warehouseId), row)
  locks.stockByItemId.set(row.itemId.toLowerCase(), row)
}

/** Code-unit order: the order of the deterministic readers of a sale. */
function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * The distinct ids of a list in lower case, in ascending order. An id that
 * is not a uuid is left out when `uuidOnly` is set: the lock of the serial
 * numbers names uuids only, and a name that is not one is refused later by
 * the validation of the serial numbers, as it always was.
 */
function sortedUniqueIds(
  ids: ReadonlyArray<string | null | undefined>,
  options: { uuidOnly?: boolean } = {},
): string[] {
  const unique = new Set<string>()
  for (const id of ids) {
    if (typeof id !== 'string' || id.length === 0) continue
    if (options.uuidOnly && !isValidUuid(id)) continue
    unique.add(id.toLowerCase())
  }
  return Array.from(unique).sort(compareText)
}

/** A float quantity in exact thousandths, the way the stock columns store it (half away from zero). */
function floatMills(value: number): bigint {
  if (!Number.isFinite(value)) return ZERO_MILLS
  const thousandths = Math.round(Math.abs(value) * 1000)
  return BigInt(value < 0 ? -thousandths : thousandths)
}

/** A quantity in thousandths as the float the answers of a sale have always shown. */
function quantityNumber(mills: bigint): number {
  return Number(mills) / 1000
}

/**
 * The exact quantity of one line in thousandths of the base unit, negative
 * on a return: `baseMills` first, then `baseQuantity`, then the float
 * `quantity` of a caller that has no exact quantity.
 */
function saleLineBaseMills(line: SaleStockLine): bigint {
  if (line.baseMills !== undefined) return line.baseMills
  if (line.baseQuantity !== undefined) {
    return parseBaseQuantityText(line.baseQuantity, { allowNegative: true }).mills
  }
  return floatMills(line.quantity)
}

/** True when the line can touch the stock at all: an item, a quantity that is not zero, and no word of the caller that it carries no stock. */
function touchesStock(line: SaleStockLine, signedMills: bigint): boolean {
  return typeof line.itemId === 'string'
    && line.itemId.length > 0
    && line.trackStock !== false
    && signedMills !== ZERO_MILLS
}

function hasSerials(line: SaleStockLine): boolean {
  return typeof line.itemId === 'string'
    && line.itemId.length > 0
    && Boolean(line.serialNumberIds?.length)
}

function touchesInventory(line: SaleStockLine, signedMills: bigint): boolean {
  return touchesStock(line, signedMills) || hasSerials(line)
}

/** The stock of one item one location can still hand over, in exact thousandths. */
function availableSaleStockMills(
  item: LockedSaleItemRow,
  stock: LockedSaleStockRow | undefined,
  reservedMills: bigint,
): bigint {
  const currentMills = stock ? parseBaseQuantityText(stock.currentStock, { allowNegative: true }).mills : ZERO_MILLS
  // The reservations of the stock location (the reservations of the
  // transfers) count against a serialised item only: it is the rule of the
  // POS sale, and the other items never see them.
  const locationReservedMills = item.trackSerialNumbers && stock
    ? parseBaseQuantityText(stock.reservedStock, { allowNegative: true }).mills
    : ZERO_MILLS
  return currentMills - locationReservedMills - reservedMills
}

/**
 * Takes the locks the stock of the lines of a sale needs, in the order of
 * T029 (`docs/pospay/LOCK_ORDER.md`), and reads the rows they lock. Nothing
 * is written.
 *
 * - 11a: the items, in ascending order of their id;
 * - 11b: with `lockUnits`, the units of measure the mappings of these items
 *   use, then the mappings themselves, each in ascending order of their id;
 * - 11c: the stock rows of the stock location, in ascending order of item
 *   and stock location;
 * - 11d: the serial numbers the lines name, in ascending order of their id.
 *
 * A caller that serves several lines in one transaction takes the locks of
 * all of them here first, and hands the result to `finaliseSaleStock` (or to
 * `finaliseSaleLineStock` line by line). Every statement names the tenant,
 * so a row of another company is never locked even where a policy is
 * missing.
 *
 * Untracked and zero-quantity lines skip warehouse stock locks. A line with
 * `serialNumberIds` still locks the item (11a) and, if it tracks serial numbers,
 * the named serials (11d). Those serials can be allocated or returned without
 * writing warehouse stock or stock movements.
 */
export async function prelockSaleStock(input: {
  tx: FinalisationTx
  tenantId: string
  warehouseId: string
  lines: readonly SaleStockLine[]
  /** Lock the unit configuration of the items as well (11b): the lines depend on it. */
  lockUnits?: boolean
}): Promise<SaleStockPrelock> {
  const tx: TenantDb = input.tx
  const { tenantId } = input
  const itemsById = new Map<string, LockedSaleItemRow>()
  const stockByItemId = new Map<string, LockedSaleStockRow>()
  const stockByPair = new Map<string, LockedSaleStockRow>()

  const inventoryLines = input.lines.filter((line) => touchesInventory(line, saleLineBaseMills(line)))
  if (inventoryLines.length === 0) return { itemsById, stockByItemId, stockByPair }

  const itemIds = sortedUniqueIds(inventoryLines.map((line) => line.itemId))

  // 11a: the items.
  const lockedItems: LockedSaleItemRow[] = await tx.select().from(items)
    .where(and(eq(items.tenantId, tenantId), inArray(items.id, itemIds)))
    .orderBy(items.id)
    .for('update')
  for (const item of lockedItems) itemsById.set(item.id.toLowerCase(), item)

  // 11b: the units of measure of the mappings of these items, then the mappings.
  if (input.lockUnits) {
    const mappingsOfItems = tx.select({ unitId: itemUnits.unitId }).from(itemUnits)
      .where(and(eq(itemUnits.tenantId, tenantId), inArray(itemUnits.itemId, itemIds)))
    await tx.select({ id: unitsOfMeasure.id }).from(unitsOfMeasure)
      .where(and(eq(unitsOfMeasure.tenantId, tenantId), inArray(unitsOfMeasure.id, mappingsOfItems)))
      .orderBy(unitsOfMeasure.id)
      .for('update')
    await tx.select({ id: itemUnits.id }).from(itemUnits)
      .where(and(eq(itemUnits.tenantId, tenantId), inArray(itemUnits.itemId, itemIds)))
      .orderBy(itemUnits.id)
      .for('update')
  }

  // 11c: the stock rows of the location.
  const stockItemIds = sortedUniqueIds(inventoryLines.filter((line) => (
    touchesStock(line, saleLineBaseMills(line)) && itemsById.get((line.itemId as string).toLowerCase())?.trackStock
  )).map((line) => line.itemId))
  if (stockItemIds.length > 0) {
    const lockedStock: LockedSaleStockRow[] = await tx.select().from(warehouseStock)
      .where(and(
        eq(warehouseStock.tenantId, tenantId),
        eq(warehouseStock.warehouseId, input.warehouseId),
        inArray(warehouseStock.itemId, stockItemIds),
      ))
      .orderBy(warehouseStock.itemId, warehouseStock.warehouseId)
      .for('update')
    for (const row of lockedStock) {
      stockByItemId.set(row.itemId.toLowerCase(), row)
      stockByPair.set(saleStockPairKey(row.itemId, row.warehouseId), row)
    }
  }

  // 11d: the serial numbers the serialised lines name.
  const serialIds = sortedUniqueIds(
    inventoryLines.flatMap((line) => (
      typeof line.itemId === 'string' && itemsById.get(line.itemId.toLowerCase())?.trackSerialNumbers
        ? line.serialNumberIds ?? []
        : []
    )),
    { uuidOnly: true },
  )
  if (serialIds.length > 0) {
    await tx.select({ id: itemSerialNumbers.id }).from(itemSerialNumbers)
      .where(and(eq(itemSerialNumbers.tenantId, tenantId), inArray(itemSerialNumbers.id, serialIds)))
      .orderBy(itemSerialNumbers.id)
      .for('update')
  }

  return { itemsById, stockByItemId, stockByPair }
}

/** The reservations of one item that count against a sale, in exact thousandths. */
function reservedOfLine(
  input: { reservations?: SaleStockReservations | null },
  item: LockedSaleItemRow,
  freshHeldMills: ReadonlyMap<string, bigint>,
): bigint {
  const reservations = input.reservations
  return computeEffectiveReservedMills({
    itemId: item.id,
    snapshotMills: reservations?.snapshotMills ?? null,
    heldSnapshotMills: reservations?.heldSnapshotMills ?? null,
    freshHeldMills,
    snapshot: reservations?.snapshot ?? null,
    heldSnapshot: reservations?.heldSnapshot ?? null,
  })
}

/**
 * The finalisation of the stock of a whole sale.
 *
 * The lines of one sale are one operation, so they are treated as one:
 * - the stock location of the person is checked against the scope of the
 *   person before a single row is locked;
 * - every reference and every exact quantity of the lines is read first;
 * - a serial number is used once in the whole sale;
 * - the locks of T029 are all taken before the first write (11a, 11c, 11d,
 *   through `prelockSaleStock`), unless the caller hands the locks it
 *   already holds;
 * - the demand of an item is the demand of all its lines together, checked
 *   against what the location can hand over before the first row is written,
 *   so a sale is refused as a whole and never after its first movement.
 *
 * Then every line is finalised by `finaliseSaleLineStock`, with the locks
 * held here. The locks are returned, with their readings kept current.
 */
export async function finaliseSaleStock(input: {
  tx: FinalisationTx
  tenantId: string
  userId: string | null
  /** The stock location of the sale. */
  warehouseId: string
  /** The branch of that stock location. */
  warehouseBranchId: string
  referenceType: 'sale' | 'return'
  referenceId: string
  isReturn: boolean
  /** The branch scope of the person, for the serial numbers. */
  scope?: BranchScope
  /** Who the movements are written by. The POS sale path writes none today. */
  movementCreatedBy?: string | null
  reservations?: SaleStockReservations | null
  /** Shared between the lines of one sale, so the holds are read once. */
  freshHolds?: FreshHoldCache
  notes?: string | null
  /** The lines of the sale, in the order they were sold. */
  lines: readonly SaleStockLine[]
  /** The locks of T029 the caller already holds for these lines (`prelockSaleStock`). */
  prelock?: SaleStockPrelock | null
  /** Lock the unit configuration of the items as well (11b), when the locks are taken here. */
  lockUnits?: boolean
}): Promise<SaleStockPrelock> {
  // Station 1.9, K6: the movement of the stock carries the branch of the
  // stock location it moved, so that branch is checked against the scope of
  // the person before a single row is locked.
  if (input.scope) {
    requireBranchAccess(input.scope, input.warehouseBranchId)
  }

  // Every reference and every exact quantity is read before the first lock.
  const seenSerials = new Set<string>()
  for (const line of input.lines) {
    saleLineBaseMills(line)
    if (line.saleItemId != null && !isValidUuid(line.saleItemId)) {
      throw uomError('UOM_REFERENCE_INVALID', 'The line of the sale a stock movement points at is not a valid identifier')
    }
    for (const serialId of line.serialNumberIds ?? []) {
      const key = serialId.toLowerCase()
      if (seenSerials.has(key)) throw uomError('UOM_SERIAL_INVALID', 'A serial is duplicated')
      seenSerials.add(key)
    }
  }

  const prelock = input.prelock ?? await prelockSaleStock({
    tx: input.tx,
    tenantId: input.tenantId,
    warehouseId: input.warehouseId,
    lines: input.lines,
    lockUnits: input.lockUnits,
  })

  // The demand of an item is the demand of all its lines together. A return
  // is never refused: it puts the goods back.
  const demandByItemId = new Map<string, { name: string; mills: bigint }>()
  if (!input.isReturn) {
    for (const line of input.lines) {
      const signedMills = saleLineBaseMills(line)
      if (typeof line.itemId !== 'string' || signedMills <= ZERO_MILLS || line.trackStock === false) continue
      const item = prelock.itemsById.get(line.itemId.toLowerCase())
      if (!item?.trackStock) continue
      const key = item.id.toLowerCase()
      const demand = demandByItemId.get(key)
      demandByItemId.set(key, {
        name: demand ? demand.name : line.name,
        mills: (demand ? demand.mills : ZERO_MILLS) + signedMills,
      })
    }
  }
  if (demandByItemId.size > 0) {
    const freshHeldMills = await readFreshHolds(input)
    for (const [key, demand] of demandByItemId) {
      const item = prelock.itemsById.get(key)
      if (!item) continue
      const availableMills = availableSaleStockMills(
        item,
        lockedStockFor(prelock, item.id, input.warehouseId),
        reservedOfLine(input, item, freshHeldMills),
      )
      if (availableMills < demand.mills) {
        throw new Error(`INSUFFICIENT_STOCK:${demand.name} (need: ${quantityNumber(demand.mills)}, have: ${quantityNumber(availableMills)})`)
      }
    }
  }

  for (const line of input.lines) {
    await finaliseSaleLineStock({ ...input, line, prelock })
  }

  return prelock
}

/**
 * Takes the stock of one line of a sale out of the stock location of the sale
 * and writes the movement that explains it.
 *
 * The rules are the rules of the POS sale path:
 * - locks are taken in item, stock row, then serial number order when
 *   applicable (11a, 11c, 11d). With `prelock` (the locks of a whole sale,
 *   taken by `prelockSaleStock` or `finaliseSaleStock`) nothing is locked here;
 * - untracked and zero-quantity lines do not move stock, but named serials
 *   are still processed for items that track them;
 * - a sale is refused when the stock that is available after the reservations
 *   is less than the quantity of the line; a return is never refused, it puts
 *   the goods back;
 * - every quantity is exact, in thousandths of the base unit of the item;
 * - the movement carries the branch of the stock location it moved, and the
 *   line of the sale it comes from when the caller names it.
 */
export async function finaliseSaleLineStock(input: {
  tx: FinalisationTx
  tenantId: string
  userId: string | null
  /** The stock location of the sale. */
  warehouseId: string
  /** The branch of that stock location. */
  warehouseBranchId: string
  line: SaleStockLine
  /** What the movement points at: the sale, or the return. */
  referenceType: 'sale' | 'return'
  referenceId: string
  isReturn: boolean
  /** The branch scope of the person, for the serial numbers. */
  scope?: BranchScope
  /** Who the movement is written by. The POS sale path writes none today. */
  movementCreatedBy?: string | null
  reservations?: SaleStockReservations | null
  /** Shared between the lines of one sale, so the holds are read once. */
  freshHolds?: FreshHoldCache
  notes?: string | null
  /** The locks of T029 the caller already holds for the line. Without them the line takes its own. */
  prelock?: SaleStockPrelock | null
  /** Lock the unit configuration of the item as well (11b), when the locks are taken here. */
  lockUnits?: boolean
}): Promise<void> {
  const { tx, line } = input

  // Station 1.9, K6: the branch of the stock location is checked against the
  // scope of the person before a single row is locked. The screens that
  // finalise a sale hand their scope here; the branch of the sale itself was
  // checked by the route, and the two branches are the same one.
  if (input.scope) {
    requireBranchAccess(input.scope, input.warehouseBranchId)
  }

  const signedMills = saleLineBaseMills(line)
  if (line.saleItemId != null && !isValidUuid(line.saleItemId)) {
    throw uomError('UOM_REFERENCE_INVALID', 'The line of the sale a stock movement points at is not a valid identifier')
  }

  // The locks: the ones of the whole sale, or the ones this line takes for itself.
  const locks: SaleStockPrelock = input.prelock ?? await prelockSaleStock({
    tx,
    tenantId: input.tenantId,
    warehouseId: input.warehouseId,
    lines: [line],
    lockUnits: input.lockUnits,
  })

  if (!touchesInventory(line, signedMills)) return
  const key = (line.itemId as string).toLowerCase()
  const lockedItem = locks.itemsById.get(key)
  if (!lockedItem) return
  const movesStock = touchesStock(line, signedMills) && lockedItem.trackStock
  const lockedStock = lockedStockFor(locks, key, input.warehouseId)

  // The signed quantity of the line: positive for the goods a sale takes out,
  // negative for the goods a return puts back.
  const absMills = signedMills < ZERO_MILLS ? -signedMills : signedMills

  // Skip stock validation for returns (we're adding stock back)
  if (movesStock && !input.isReturn && signedMills > ZERO_MILLS) {
    // The holds are read again under the locks of the stock rows. The hold
    // part of the reservations is the fresh one, the work order and the
    // estimate part is the snapshot of the start of the request.
    const freshHeldMills = await readFreshHolds(input)
    const availableMills = availableSaleStockMills(
      lockedItem,
      lockedStock,
      reservedOfLine(input, lockedItem, freshHeldMills),
    )
    if (availableMills < signedMills) {
      throw new Error(`INSUFFICIENT_STOCK:${line.name} (need: ${quantityNumber(signedMills)}, have: ${quantityNumber(availableMills)})`)
    }
  }

  // Serial number tracking
  if (lockedItem.trackSerialNumbers && line.serialNumberIds?.length) {
    const serialNumberIds = [...line.serialNumberIds]
    if (!input.isReturn) {
      // One serial number for every whole physical unit: a fraction of a unit
      // carries none.
      if (absMills % THOUSAND_MILLS !== ZERO_MILLS) {
        throw uomError('UOM_QTY_NOT_DIVISIBLE', 'The converted quantity is not a whole physical unit')
      }
      // Validate serial count matches quantity
      if (serialNumberIds.length !== Number(absMills / THOUSAND_MILLS)) {
        throw new Error(`SERIAL_MISMATCH:${line.name} requires ${quantityNumber(absMills)} serial number(s), but ${serialNumberIds.length} provided`)
      }
      // Validate availability + allocate as 'sold'
      await validateSerialAvailability(
        input.scope as BranchScope,
        tx as TenantDb,
        serialNumberIds,
        line.itemId as string,
        input.warehouseId,
      )
      await allocateSerials(input.scope as BranchScope, tx as TenantDb, {
        tenantId: input.tenantId,
        serialNumberIds,
        newStatus: 'sold',
        referenceType: 'sale',
        referenceId: input.referenceId,
        changedBy: input.userId,
      })
    } else {
      // For returns: mark serials as 'returned' and move back to warehouse
      await allocateSerials(input.scope as BranchScope, tx as TenantDb, {
        tenantId: input.tenantId,
        serialNumberIds,
        newStatus: 'returned',
        referenceType: 'return',
        referenceId: input.referenceId,
        changedBy: input.userId,
      })
    }
  }

  if (!movesStock) return

  if (lockedStock) {
    // Update existing warehouse stock, at the exact resulting quantity: a sale
    // takes the line out of the stock and a return (a negative signed
    // quantity) puts it back, as the database did with `current_stock - quantity`.
    const resultingMills = assertResultingBalance(
      parseBaseQuantityText(lockedStock.currentStock, { allowNegative: true }).mills,
      ZERO_MILLS - signedMills,
    ).mills
    const currentStock = formatBaseQuantity(resultingMills)
    await tx.update(warehouseStock)
      .set({
        currentStock,
        updatedAt: new Date(),
      })
      .where(and(eq(warehouseStock.tenantId, input.tenantId), eq(warehouseStock.id, lockedStock.id)))
    // The reading of the lock stays current for the next line of the same item.
    recordLockedStock(locks, { ...lockedStock, currentStock })
  } else {
    // Create warehouse stock record (for returns adding new stock)
    // Negative of negative = positive for returns
    const [created] = await tx.insert(warehouseStock)
      .values({
        tenantId: input.tenantId,
        warehouseId: input.warehouseId,
        itemId: line.itemId as string,
        currentStock: formatBaseQuantity(ZERO_MILLS - signedMills),
        minStock: '0',
      })
      .returning({
        id: warehouseStock.id,
        itemId: warehouseStock.itemId,
        warehouseId: warehouseStock.warehouseId,
        currentStock: warehouseStock.currentStock,
        reservedStock: warehouseStock.reservedStock,
      })
    if (created) recordLockedStock(locks, created)
  }

  // Create stock movement
  // For returns: quantity is negative, stock movement shows items coming back in
  await tx.insert(stockMovements).values(stockMovementInsert({
    tenantId: input.tenantId,
    warehouseId: input.warehouseId,
    // Station 1.8: the movement carries the branch of the stock
    // location it moved, which is the branch of this sale.
    branchId: input.warehouseBranchId,
    itemId: line.itemId as string,
    type: input.isReturn ? 'in' : 'out',
    quantity: formatBaseQuantity(absMills), // Always positive in stock movement
    referenceType: input.referenceType,
    referenceId: input.referenceId,
    ...(line.saleItemId ? { saleItemId: line.saleItemId } : {}),
    notes: input.notes ?? null,
    createdBy: input.movementCreatedBy ?? null,
  }))
}

/**
 * The item ids whose active recipe has at least one ingredient, so completing
 * the sale deducts ingredient stock even when the sold item itself does not
 * track stock. The COGS of a line follows this real stock impact.
 */
export async function loadRecipeStockImpactItemIds(
  tx: FinalisationTx,
  tenantId: string,
  itemIds: readonly string[],
): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set()
  const rows = await tx
    .select({ itemId: recipes.itemId })
    .from(recipes)
    .innerJoin(recipeIngredients, and(
      eq(recipeIngredients.tenantId, tenantId),
      eq(recipeIngredients.recipeId, recipes.id),
    ))
    .where(and(
      eq(recipes.tenantId, tenantId),
      eq(recipes.isActive, true),
      inArray(recipes.itemId, [...new Set(itemIds)]),
    ))
  return new Set(
    rows
      .map((row: { itemId: string | null }) => row.itemId)
      .filter((itemId: string | null): itemId is string => typeof itemId === 'string')
      .map((itemId: string) => itemId.toLowerCase()),
  )
}

/** The readable note marker that ties an ingredient out movement to its order line. */
export function recipeOrderItemMarker(orderItemId: string): string {
  return `[restaurantOrderItem:${orderItemId}]`
}

function failRecipeEvidence(): never {
  throw uomError('UOM_SNAPSHOT_INVALID', 'The recipe stock movement evidence is invalid')
}

function pureDigits(value: unknown): value is string {
  return typeof value === 'string' && /^\d+$/.test(value)
}

function parseEvidenceShares(raw: unknown): Map<string, ExactRatio> {
  if (!Array.isArray(raw) || raw.length === 0) failRecipeEvidence()
  const shares = new Map<string, ExactRatio>()
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length !== 3) failRecipeEvidence()
    const [id, numeratorText, denominatorText] = entry
    if (typeof id !== 'string' || id.length === 0 || shares.has(id)) failRecipeEvidence()
    if (!pureDigits(numeratorText) || !pureDigits(denominatorText)) failRecipeEvidence()
    const numerator = BigInt(numeratorText)
    const denominator = BigInt(denominatorText)
    if (numerator <= BigInt(0) || denominator <= BigInt(0)) failRecipeEvidence()
    shares.set(id, reduceRatio(numerator, denominator))
  }
  return shares
}

function decodeRecipeEvidence(
  notes: string | null | undefined,
  marker: 'recipeStockEvidence' | 'recipeRestoreEvidence',
): unknown | null {
  const text = notes ?? ''
  const pattern = marker === 'recipeStockEvidence'
    ? /\s*\[recipeStockEvidence:v1:([A-Za-z0-9_-]+)\]\s*$/
    : /\s*\[recipeRestoreEvidence:v1:([A-Za-z0-9_-]+)\]\s*$/
  const match = pattern.exec(text)
  if (!match) {
    const markerText = `[${marker}:`
    const markerIndex = text.lastIndexOf(markerText)
    if (markerIndex >= 0 && markerIndex > text.lastIndexOf(')')) failRecipeEvidence()
    return null
  }
  try {
    return JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8'))
  } catch {
    return failRecipeEvidence()
  }
}

/** The exact shares a combined recipe movement carries for its order lines. */
export function encodeRecipeStockMovementEvidence(input: {
  itemId: string
  warehouseId: string
  shares: ReadonlyArray<{ orderItemId: string; numerator: bigint; denominator: bigint }>
}): string {
  const payload = {
    v: 1,
    itemId: input.itemId.toLowerCase(),
    warehouseId: input.warehouseId.toLowerCase(),
    shares: [...input.shares]
      .sort((left, right) => compareText(left.orderItemId, right.orderItemId))
      .map((share) => [share.orderItemId, share.numerator.toString(), share.denominator.toString()]),
  }
  return `[recipeStockEvidence:v1:${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}]`
}

interface ParsedMovementEvidence {
  itemId: string
  warehouseId: string
  shares: Map<string, ExactRatio>
}

function parseRecipeStockMovementEvidence(notes: string | null | undefined): ParsedMovementEvidence | null {
  const payload = decodeRecipeEvidence(notes, 'recipeStockEvidence')
  if (payload === null) return null
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) failRecipeEvidence()
  const record = payload as Record<string, unknown>
  if (record.v !== 1 || typeof record.itemId !== 'string' || typeof record.warehouseId !== 'string') {
    failRecipeEvidence()
  }
  if (record.itemId.length === 0 || record.warehouseId.length === 0) failRecipeEvidence()
  return {
    itemId: record.itemId.toLowerCase(),
    warehouseId: record.warehouseId.toLowerCase(),
    shares: parseEvidenceShares(record.shares),
  }
}

function encodeRecipeRestoreEvidence(input: {
  sourceMovementId: string
  itemId: string
  warehouseId: string
  lines: ReadonlyArray<{ originalSaleLineId: string; numerator: bigint; denominator: bigint }>
}): string {
  const payload = {
    v: 1,
    sourceMovementId: input.sourceMovementId.toLowerCase(),
    itemId: input.itemId.toLowerCase(),
    warehouseId: input.warehouseId.toLowerCase(),
    lines: [...input.lines]
      .sort((left, right) => compareText(left.originalSaleLineId, right.originalSaleLineId))
      .map((line) => [line.originalSaleLineId, line.numerator.toString(), line.denominator.toString()]),
  }
  return `[recipeRestoreEvidence:v1:${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}]`
}

interface ParsedRestoreEvidence {
  sourceMovementId: string
  itemId: string
  warehouseId: string
  lines: Map<string, ExactRatio>
}

function parseRecipeRestoreEvidence(notes: string | null | undefined): ParsedRestoreEvidence | null {
  const payload = decodeRecipeEvidence(notes, 'recipeRestoreEvidence')
  if (payload === null) return null
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) failRecipeEvidence()
  const record = payload as Record<string, unknown>
  if (record.v !== 1 || typeof record.sourceMovementId !== 'string'
      || typeof record.itemId !== 'string' || typeof record.warehouseId !== 'string') {
    failRecipeEvidence()
  }
  if (record.sourceMovementId.length === 0 || record.itemId.length === 0 || record.warehouseId.length === 0) {
    failRecipeEvidence()
  }
  return {
    sourceMovementId: record.sourceMovementId.toLowerCase(),
    itemId: record.itemId.toLowerCase(),
    warehouseId: record.warehouseId.toLowerCase(),
    lines: parseEvidenceShares(record.lines),
  }
}

function sameRatio(left: ExactRatio, right: ExactRatio): boolean {
  const first = reduceRatio(left.numerator, left.denominator)
  const second = reduceRatio(right.numerator, right.denominator)
  return first.numerator === second.numerator && first.denominator === second.denominator
}

function storedBaseRatio(value: unknown): ExactRatio {
  const parsed = parseBaseQuantityText(value, { allowNegative: false })
  return reduceRatio(parsed.mills, THOUSAND_MILLS)
}

function parseLegacyRecipeOrderItemMarkers(notes: string | null | undefined): string[] {
  const match = /((?:\s*\[restaurantOrderItem:[^\]]+\])+)\s*$/.exec((notes ?? '').trimEnd())
  if (!match) return []
  const ids: string[] = []
  const markerPattern = /\[restaurantOrderItem:([^\]]+)\]/g
  let marker: RegExpExecArray | null
  while ((marker = markerPattern.exec(match[1])) !== null) {
    if (!ids.includes(marker[1])) ids.push(marker[1])
  }
  return ids
}

function recipeSourceMovementMarker(movementId: string): string {
  return `[recipeSourceMovement:${movementId}]`
}

function absQuantityMills(value: unknown): bigint | null {
  try {
    const parsed = parseBaseQuantityText(String(value))
    return parsed.mills < BigInt(0) ? -parsed.mills : parsed.mills
  } catch {
    return null
  }
}

/** One return line whose recipe stock has to be restored. */
export interface RecipeReturnRestoreRequestLine {
  cartIndex: number
  originalSaleLine: {
    id: string
    itemId: string | null
    restaurantOrderItemId: string | null
    quantity: string
  }
  returnQuantity: string | number
}

/** One planned restore of an immutable original outbound recipe movement. */
export interface RecipeReturnRestoreOperation {
  sourceMovementId: string
  itemId: string
  warehouseId: string
  branchId: string
  quantityMills: bigint
  restoreLines?: ReadonlyArray<{ originalSaleLineId: string; numerator: bigint; denominator: bigint }>
}

/** The read-only discovery of the recipe restores a return owes. */
export interface RecipeReturnRestorePlan {
  byCartIndex: Map<number, RecipeReturnRestoreOperation[]>
  itemIds: string[]
  stockPairs: Array<{ itemId: string; warehouseId: string }>
}

/**
 * Discovers the immutable original outbound recipe movements and warehouses
 * that a return restores, before the request takes its stock prelocks or
 * writes a tracked row. The caller runs this under the invoice/order lock it
 * already holds, then includes the returned item ids and exact stock pairs in
 * its 11a/11c prelock pass.
 *
 * It never reads the current recipe, never creates a stock row for a missing
 * location, and never assigns the returned plate sale item to an ingredient
 * movement (the item identities differ). Combined movements carry their exact
 * per-order-line shares in an encoded trailing suffix; each return line plans
 * against its own share and the plan aggregates every current line per
 * original outbound movement before the single representability check.
 */
export async function prepareRecipeReturnRestores(input: {
  tx: FinalisationTx
  tenantId: string
  originalOrderId: string
  originalOrderItemIds: readonly string[]
  lines: readonly RecipeReturnRestoreRequestLine[]
}): Promise<RecipeReturnRestorePlan> {
  const { tx, tenantId } = input
  const originalMovements = await tx
    .select({
      id: stockMovements.id,
      itemId: stockMovements.itemId,
      warehouseId: stockMovements.warehouseId,
      branchId: stockMovements.branchId,
      quantity: stockMovements.quantity,
      notes: stockMovements.notes,
    })
    .from(stockMovements)
    .where(and(
      eq(stockMovements.tenantId, tenantId),
      eq(stockMovements.referenceType, 'restaurant_order'),
      eq(stockMovements.referenceId, input.originalOrderId),
      eq(stockMovements.type, 'out'),
    ))
    .orderBy(asc(stockMovements.itemId), asc(stockMovements.warehouseId), asc(stockMovements.id))

  interface CurrentReturnGroup {
    originalSaleLineId: string
    orderItemId: string
    originalLineMills: bigint
    currentReturnMills: bigint
    cartIndexes: number[]
  }
  const groups = new Map<string, CurrentReturnGroup>()
  const orderItemToLine = new Map<string, string>()
  for (const line of input.lines) {
    const orderItemId = line.originalSaleLine.restaurantOrderItemId
    if (!orderItemId) continue
    const originalLineMills = absQuantityMills(line.originalSaleLine.quantity)
    const returnMills = absQuantityMills(line.returnQuantity)
    if (originalLineMills === null || originalLineMills <= BigInt(0)
        || returnMills === null || returnMills <= BigInt(0)) continue
    const existing = groups.get(line.originalSaleLine.id)
    if (existing) {
      if (existing.orderItemId !== orderItemId || existing.originalLineMills !== originalLineMills) {
        failRecipeEvidence()
      }
      existing.currentReturnMills += returnMills
      existing.cartIndexes.push(line.cartIndex)
    } else {
      const priorLine = orderItemToLine.get(orderItemId)
      if (priorLine && priorLine !== line.originalSaleLine.id) failRecipeEvidence()
      orderItemToLine.set(orderItemId, line.originalSaleLine.id)
      groups.set(line.originalSaleLine.id, {
        originalSaleLineId: line.originalSaleLine.id,
        orderItemId,
        originalLineMills,
        currentReturnMills: returnMills,
        cartIndexes: [line.cartIndex],
      })
    }
  }

  const byCartIndex = new Map<number, RecipeReturnRestoreOperation[]>()
  const allOperations: RecipeReturnRestoreOperation[] = []
  const addOperation = (cartIndex: number, operation: RecipeReturnRestoreOperation) => {
    const current = byCartIndex.get(cartIndex) ?? []
    current.push(operation)
    byCartIndex.set(cartIndex, current)
    allOperations.push(operation)
  }

  if (groups.size > 0) {
    const priorReturnedByLine = new Map<string, bigint>()
    for (const group of groups.values()) {
      const priorReturnLines = await tx
        .select({ quantity: saleItems.quantity })
        .from(saleItems)
        .innerJoin(sales, and(
          eq(sales.tenantId, tenantId),
          eq(sales.id, saleItems.saleId),
        ))
        .where(and(
          eq(saleItems.tenantId, tenantId),
          eq(saleItems.originalSaleItemId, group.originalSaleLineId),
          eq(sales.isReturn, true),
          ne(sales.status, 'void'),
        ))
      let priorReturnedMills = BigInt(0)
      for (const row of priorReturnLines as Array<{ quantity: string }>) {
        const mills = absQuantityMills(row.quantity)
        if (mills !== null) priorReturnedMills += mills
      }
      priorReturnedByLine.set(group.originalSaleLineId, priorReturnedMills)
    }

    for (const movement of originalMovements as Array<{
      id: string; itemId: string; warehouseId: string | null; branchId: string;
      quantity: string; notes: string | null
    }>) {
      if (!movement.warehouseId) continue
      const originalMills = absQuantityMills(movement.quantity)
      if (originalMills === null || originalMills <= BigInt(0)) continue
      const evidence = parseRecipeStockMovementEvidence(movement.notes)
      if (evidence) {
        const movementItemId = movement.itemId.toLowerCase()
        const movementWarehouseId = movement.warehouseId.toLowerCase()
        if (evidence.itemId !== movementItemId || evidence.warehouseId !== movementWarehouseId) {
          failRecipeEvidence()
        }
        const shareTotal = sumExactQuantities(Array.from(evidence.shares.values()))
        if (!sameRatio(shareTotal, storedBaseRatio(movement.quantity))) failRecipeEvidence()

        const priorRestoredByLine = new Map<string, ExactRatio[]>()
        const sourceMarker = recipeSourceMovementMarker(movement.id)
        const priorRestores = await tx
          .select({ quantity: stockMovements.quantity, notes: stockMovements.notes })
          .from(stockMovements)
          .where(and(
            eq(stockMovements.tenantId, tenantId),
            eq(stockMovements.type, 'in'),
            eq(stockMovements.referenceType, 'return'),
            sql`${stockMovements.notes} like ${`%${sourceMarker}%`}`,
          ))
        for (const row of priorRestores as Array<{ quantity: string; notes: string | null }>) {
          const parsed = parseRecipeRestoreEvidence(row.notes)
          if (!parsed) failRecipeEvidence()
          if (parsed.sourceMovementId !== movement.id.toLowerCase()
              || parsed.itemId !== movementItemId || parsed.warehouseId !== movementWarehouseId) {
            failRecipeEvidence()
          }
          const lineTotal = sumExactQuantities(Array.from(parsed.lines.values()))
          if (!sameRatio(lineTotal, storedBaseRatio(row.quantity))) failRecipeEvidence()
          for (const [lineId, ratio] of parsed.lines) {
            const list = priorRestoredByLine.get(lineId) ?? []
            list.push(ratio)
            priorRestoredByLine.set(lineId, list)
          }
        }

        const entries: Array<{ group: CurrentReturnGroup; delta: ExactRatio }> = []
        for (const group of groups.values()) {
          const share = evidence.shares.get(group.orderItemId)
          if (!share) continue
          const priorReturnedMills = priorReturnedByLine.get(group.originalSaleLineId) ?? BigInt(0)
          const cumulativeReturnedMills = priorReturnedMills + group.currentReturnMills > group.originalLineMills
            ? group.originalLineMills
            : priorReturnedMills + group.currentReturnMills
          const target = reduceRatio(
            share.numerator * cumulativeReturnedMills,
            share.denominator * group.originalLineMills,
          )
          const priorRatios = priorRestoredByLine.get(group.originalSaleLineId) ?? []
          const prior = priorRatios.length > 0
            ? sumExactQuantities(priorRatios)
            : { numerator: BigInt(0), denominator: BigInt(1) }
          const delta = sumExactQuantities([
            target,
            { numerator: -prior.numerator, denominator: prior.denominator },
          ])
          if (delta.numerator <= BigInt(0)) continue
          entries.push({ group, delta })
        }
        if (entries.length === 0) continue
        const totalDelta = sumExactQuantities(entries.map((entry) => entry.delta))
        const quantityMills = requireInventoryQuantity(totalDelta, { allowNegative: false }).mills
        if (quantityMills <= BigInt(0)) continue
        const cartIndex = Math.min(...entries.flatMap((entry) => entry.group.cartIndexes))
        addOperation(cartIndex, {
          sourceMovementId: movement.id,
          itemId: movementItemId,
          warehouseId: movementWarehouseId,
          branchId: movement.branchId,
          quantityMills,
          restoreLines: entries
            .map((entry) => ({
              originalSaleLineId: entry.group.originalSaleLineId,
              numerator: entry.delta.numerator,
              denominator: entry.delta.denominator,
            }))
            .sort((left, right) => compareText(left.originalSaleLineId, right.originalSaleLineId)),
        })
        continue
      }

      const markers = parseLegacyRecipeOrderItemMarkers(movement.notes)
      const singleLineLegacyProof = input.originalOrderItemIds.length === 1
        && input.originalOrderItemIds[0] != null
      const coveredOrderItemIds = markers.length > 0
        ? markers
        : singleLineLegacyProof
          ? [input.originalOrderItemIds[0]]
          : []
      if (markers.length > 1) failRecipeEvidence()
      if (coveredOrderItemIds.length === 0) continue
      const matchedGroups = Array.from(groups.values()).filter((group) =>
        coveredOrderItemIds.includes(group.orderItemId))
      if (matchedGroups.length === 0) continue
      if (matchedGroups.length > 1) failRecipeEvidence()
      const group = matchedGroups[0]
      const priorReturnedMills = priorReturnedByLine.get(group.originalSaleLineId) ?? BigInt(0)
      const cumulativeReturnedMills = priorReturnedMills + group.currentReturnMills > group.originalLineMills
        ? group.originalLineMills
        : priorReturnedMills + group.currentReturnMills
      const sourceMarker = recipeSourceMovementMarker(movement.id)
      const priorRestores = await tx
        .select({ quantity: stockMovements.quantity, notes: stockMovements.notes })
        .from(stockMovements)
        .where(and(
          eq(stockMovements.tenantId, tenantId),
          eq(stockMovements.type, 'in'),
          eq(stockMovements.referenceType, 'return'),
          sql`${stockMovements.notes} like ${`%${sourceMarker}`}`,
        ))
      let priorRestoredMills = BigInt(0)
      for (const row of priorRestores as Array<{ quantity: string; notes: string | null }>) {
        if (!(row.notes ?? '').trimEnd().endsWith(sourceMarker)) continue
        const mills = absQuantityMills(row.quantity)
        if (mills !== null) priorRestoredMills += mills
      }
      if (priorRestoredMills >= originalMills) continue
      let deltaMills: bigint
      try {
        deltaMills = allocateReturnEntitlement({
          originalMinor: originalMills,
          originalBaseMills: group.originalLineMills,
          cumulativeReturnedBaseMills: cumulativeReturnedMills,
          previouslyAllocatedMinor: priorRestoredMills,
        })
      } catch {
        continue
      }
      const remainingMills = originalMills - priorRestoredMills
      if (deltaMills <= BigInt(0)) continue
      if (deltaMills > remainingMills) deltaMills = remainingMills
      addOperation(Math.min(...group.cartIndexes), {
        sourceMovementId: movement.id,
        itemId: movement.itemId.toLowerCase(),
        warehouseId: movement.warehouseId.toLowerCase(),
        branchId: movement.branchId,
        quantityMills: deltaMills,
      })
    }
  }

  const itemIds = Array.from(new Set(allOperations.map((operation) => operation.itemId))).sort(compareText)
  const pairMap = new Map<string, { itemId: string; warehouseId: string }>()
  for (const operation of allOperations) {
    pairMap.set(`${operation.itemId}|${operation.warehouseId}`, {
      itemId: operation.itemId,
      warehouseId: operation.warehouseId,
    })
  }
  const stockPairs = Array.from(pairMap.values()).sort((left, right) =>
    compareText(left.itemId, right.itemId) || compareText(left.warehouseId, right.warehouseId))
  return { byCartIndex, itemIds, stockPairs }
}

/**
 * Applies a prepared recipe restore using the stock prelock the caller took
 * before its first tracked write. Every operation reuses that prelock, so the
 * recipe ingredients never take a late item or warehouse-stock lock after the
 * return invoice is inserted.
 */
export async function restoreRecipeStockForReturn(input: {
  tx: FinalisationTx
  tenantId: string
  userId: string | null
  scope: BranchScope
  returnSaleId: string
  returnInvoiceNo?: string | null
  operations: readonly RecipeReturnRestoreOperation[]
  prelock: SaleStockPrelock
  freshHolds?: FreshHoldCache
}): Promise<void> {
  const { tx, tenantId, prelock } = input
  for (const operation of input.operations) {
    if (operation.quantityMills <= BigInt(0)) continue
    const stockRow = lockedStockFor(prelock, operation.itemId, operation.warehouseId)
    if (!stockRow) continue
    const sourceMarker = recipeSourceMovementMarker(operation.sourceMovementId)
    const restoreEvidence = operation.restoreLines && operation.restoreLines.length > 0
      ? ` ${encodeRecipeRestoreEvidence({
          sourceMovementId: operation.sourceMovementId,
          itemId: operation.itemId,
          warehouseId: operation.warehouseId,
          lines: operation.restoreLines,
        })}`
      : ''
    await finaliseSaleLineStock({
      tx,
      tenantId,
      userId: input.userId,
      warehouseId: operation.warehouseId,
      warehouseBranchId: operation.branchId,
      line: {
        itemId: operation.itemId,
        name: operation.itemId,
        quantity: 0,
        // A return carries a negative signed quantity: finaliseSaleLineStock
        // adds the magnitude back to the stock row.
        baseMills: -operation.quantityMills,
        baseQuantity: formatBaseQuantity(-operation.quantityMills),
        trackStock: true,
      },
      referenceType: 'return',
      referenceId: input.returnSaleId,
      isReturn: true,
      scope: input.scope,
      freshHolds: input.freshHolds,
      prelock,
      notes: `Recipe ingredient restored for return ${input.returnInvoiceNo ?? input.returnSaleId} ${sourceMarker}${restoreEvidence}`,
    })
  }
}

/**
 * The holds that are still alive on the stock location of the sale, in exact
 * base mills, read once and kept for the lines.
 *
 * The reading is the one every sale shares
 * (`loadFreshHeldStockReservationsMills`), so a bill settled in the drawer and
 * the same bill paid at the POS subtract the same holds, counted at their
 * base quantity. The hold this sale consumes is not a reservation against
 * itself (K4).
 */
async function readFreshHolds(input: {
  tx: FinalisationTx
  tenantId: string
  warehouseId: string
  reservations?: SaleStockReservations | null
  freshHolds?: FreshHoldCache
}): Promise<Map<string, bigint>> {
  const cache = input.freshHolds
  if (cache?.currentMills) return cache.currentMills

  // A reading an older caller kept in floats: read at exact thousandths.
  if (cache?.current) {
    const mills = new Map<string, bigint>()
    for (const [itemId, quantity] of cache.current) {
      mills.set(itemId.toLowerCase(), floatMills(quantity))
    }
    cache.currentMills = mills
    return mills
  }

  const fresh = await loadFreshHeldStockReservationsMills(input.tx, {
    tenantId: input.tenantId,
    warehouseId: input.warehouseId,
    excludeHeldSaleId: input.reservations?.excludeHeldSaleId ?? null,
  })
  if (cache) {
    cache.currentMills = fresh.heldSnapshotMills
    cache.current = fresh.heldSnapshot
  }
  return fresh.heldSnapshotMills
}

/**
 * The stock location of a sale that is made in a shift, and the branch of
 * that location.
 *
 * The drawer settles a bill in the open shift of the cashier, so the goods
 * come from the stock location of that shift, the way the POS takes them. A
 * shift without a location (or no shift at all) falls back to the default
 * location of the branch of the operation.
 */
export async function resolveSaleStockLocation(input: {
  tx: FinalisationTx
  tenantId: string
  /** The shift the sale is made in, when there is one. */
  shiftId?: string | null
  /** The branch of the operation. */
  branchId: string
}): Promise<{ warehouseId: string; warehouseBranchId: string } | null> {
  const { tx, tenantId, branchId } = input

  if (input.shiftId) {
    const [shift] = await tx
      .select({ warehouseId: posOpeningEntries.warehouseId })
      .from(posOpeningEntries)
      .where(and(
        eq(posOpeningEntries.id, input.shiftId),
        eq(posOpeningEntries.tenantId, tenantId),
      ))
      .limit(1)
    if (shift?.warehouseId) {
      const [warehouse] = await tx
        .select({ id: warehouses.id, branchId: warehouses.branchId })
        .from(warehouses)
        .where(and(
          eq(warehouses.id, shift.warehouseId),
          eq(warehouses.tenantId, tenantId),
        ))
        .limit(1)
      if (warehouse) {
        return { warehouseId: warehouse.id, warehouseBranchId: warehouse.branchId }
      }
    }
  }

  const [fallback] = await tx
    .select({ id: warehouses.id, branchId: warehouses.branchId })
    .from(warehouses)
    .where(and(
      eq(warehouses.tenantId, tenantId),
      eq(warehouses.branchId, branchId),
      eq(warehouses.isActive, true),
    ))
    .orderBy(sql`${warehouses.isDefault} desc`, sql`${warehouses.id} asc`)
    .limit(1)

  return fallback ? { warehouseId: fallback.id, warehouseBranchId: fallback.branchId } : null
}

// ─── Tenders ─────────────────────────────────────────────────────────────────

/** One payment row of a sale, as it was written. */
export interface SalePaymentRow {
  id: string
  method: string
  /** The gross amount the customer handed over. */
  amount: string
  /** The part of the receipt that settled the invoice. */
  appliedAmount: string | null
}

/** One tender the cashier took, as the payment rows are written. */
export interface SaleTenderRow {
  terminalId?:string
  terminalBusinessDate?:string
  method: string
  /** The gross amount the customer handed over, at the decimals of the currency. */
  amount: string
  reference?: string | null
}

/**
 * Writes the payment rows of the tenders of a sale, in the order the cashier
 * gave them.
 *
 * The rules are the rules of the POS sale path (station 3.4):
 * - one row per tender, in the order of the tenders;
 * - the gross amount of the row is the money the customer handed over: it is
 *   the money of the drawer, and the change is taken out of it by the engine
 *   of the shift;
 * - the part of the receipt the tender settled (`appliedAmount`) is the
 *   amount minus the change that left the cash, never more than what is due;
 * - only a CASH row names the shift whose drawer holds it (owner decision B):
 *   a row of another method is read through its sale.
 */
export async function recordSaleTenders(input: {
  tx: FinalisationTx
  tenantId: string
  userId: string | null
  saleId: string
  branchId: string
  currency: string
  tenders: readonly SaleTenderRow[]
  /** The total of the invoice the tenders settle. */
  invoiceTotal: string
  /** The change that is given back. It comes out of the cash only. */
  change: string
  /** The store credit that settles the invoice first. */
  appliedCredit?: string
  /** The shift whose drawer holds the cash of this sale. */
  shiftId: string | null
  /** Original opening verified during review of a late split terminal payment. */
  lateTerminalOpeningId?: string
  /** The order the first row carries. */
  startingOrder?: number
  /** A return: the row carries the amount that is refunded, nothing is applied. */
  isReturn?: boolean
  /**
   * The branch scope of the person, when the caller has one.
   *
   * Station 1.9, K6: the payment rows carry the branch of the sale, so the
   * branch is checked against the scope of the person before a row is written.
   */
  scope?: BranchScope | null
}): Promise<{ nextOrder: number; appliedCreditText: string; rows: SalePaymentRow[] }> {
  const { tx, currency } = input
  const zero = moneyText('0', currency)

  // Station 1.9, K6: the branch of the payment rows is checked against the
  // scope of the person before the first row is written.
  if (input.scope) {
    requireBranchAccess(input.scope, input.branchId)
  }

  // Station 3.4, fix round 7: the part of every receipt that settled the
  // invoice. The change the cashier gave back comes out of the cash, and the
  // store credit of the customer settles the invoice first.
  let dueLeft = moneyText(input.invoiceTotal, currency)
  let changeLeft = moneyText(input.change, currency)
  const creditText = moneyText(input.appliedCredit ?? '0', currency)
  const appliedCreditText = input.isReturn
    ? zero
    : compareMoney(creditText, dueLeft, currency) < 0
      ? creditText
      : dueLeft
  if (!input.isReturn) {
    dueLeft = subMoney(dueLeft, appliedCreditText, currency)
  }

  const appliedOfTender = (amount: string, method: string): string => {
    if (input.isReturn) return amount
    let gross = amount
    if (method === 'cash' && compareMoney(changeLeft, zero, currency) > 0) {
      const taken = compareMoney(changeLeft, gross, currency) < 0 ? changeLeft : gross
      gross = subMoney(gross, taken, currency)
      changeLeft = subMoney(changeLeft, taken, currency)
    }
    const applied = compareMoney(gross, dueLeft, currency) > 0 ? dueLeft : gross
    dueLeft = subMoney(dueLeft, applied, currency)
    return compareMoney(applied, zero, currency) > 0 ? applied : zero
  }

  let tenderOrder = input.startingOrder ?? 0
  /** The rows that were written, so a caller can post them in the ledger. */
  const written: SalePaymentRow[] = []
  for (const tender of input.tenders) {
    const amount = moneyText(tender.amount, currency)
    if (compareMoney(amount, zero, currency) <= 0) continue
    const [row] = await tx.insert(payments).values(paymentInsert({
      tenantId: input.tenantId,
      saleId: input.saleId,
      branchId: input.branchId,
      // Owner decision B: the money of a tender taken at the sale belongs to
      // the drawer of the shift of the sale. Only cash is money of a drawer: a
      // row of another method names no shift and is read through its sale
      // (fix round 2, P2-9).
      // Late terminal receipts retain the reviewed opening for reconciliation.
      posOpeningEntryId: tender.method === 'cash' ? input.shiftId
        : tender.terminalId ? input.lateTerminalOpeningId ?? null : null,
      amount: toDbAmount(amount, currency, { integerDigits: 11 }),
      appliedAmount: toDbAmount(appliedOfTender(amount, tender.method), currency, { integerDigits: 11 }),
      method: tender.method as PaymentMethod,
      reference: tender.reference ?? null,
      terminalId:tender.terminalId,terminalBusinessDate:tender.terminalBusinessDate,
      receivedBy: input.userId,
      sortOrder: tenderOrder,
      createdAt: utcStatementTimestamp,
    })).returning({
      id: payments.id,
      method: payments.method,
      amount: payments.amount,
      appliedAmount: payments.appliedAmount,
    })
    if (row) {
      written.push({
        id: row.id,
        method: row.method,
        amount: String(row.amount),
        appliedAmount: row.appliedAmount === null ? null : String(row.appliedAmount),
      })
    }
    tenderOrder += 1
  }

  return { nextOrder: tenderOrder, appliedCreditText, rows: written }
}

/**
 * The cost center of a sale that is made in a shift.
 *
 * The register of the shift carries the cost center of its profile, and the
 * voucher of the sale is posted on it. Both screens that settle a bill read
 * it here, so a bill settled in the drawer lands on the same cost center as
 * the same bill paid at the POS.
 *
 * A sale in no shift has no cost center of a shift: the ledger falls back to
 * the default center of the company.
 */
export async function resolveSaleCostCenter(input: {
  tx: FinalisationTx
  tenantId: string
  /** The shift the sale is made in, when there is one. */
  shiftId?: string | null
}): Promise<string | null> {
  const { tx, tenantId, shiftId } = input
  if (!shiftId) return null

  const [row] = await tx
    .select({ costCenterId: posProfiles.costCenterId })
    .from(posOpeningEntries)
    .innerJoin(posProfiles, eq(posOpeningEntries.posProfileId, posProfiles.id))
    .where(and(
      eq(posOpeningEntries.id, shiftId),
      eq(posOpeningEntries.tenantId, tenantId),
    ))
    .limit(1)

  return row?.costCenterId ?? null
}

/**
 * Issues the gift cards of the gift card items of a sale.
 *
 * A gift card item is not revenue: the sale creates a liability of the gift
 * cards, and that liability is only real when the card exists. Both screens
 * that sell a gift card item issue the card here, inside the transaction of
 * the sale, so a voucher never books a liability that no card carries.
 */
export interface GiftCardLine {
  itemId: string | null
  /** The price of the card, at the decimals of the currency. */
  unitPrice: MoneyInput
  quantity: number
}

export async function issueGiftCardsForSale(input: {
  tx: FinalisationTx
  tenantId: string
  userId: string | null
  /** The invoice the cards belong to. */
  saleId: string
  /** The customer the cards are issued to. */
  customerId?: string | null
  currency: string
  /** The lines of the sale. */
  lines: readonly GiftCardLine[]
  /** The items that are gift cards. */
  giftCardItemIds: ReadonlySet<string>
}): Promise<{ cardNumber: string; balance: number }[]> {
  const { tx, tenantId, currency, lines, giftCardItemIds } = input
  const generated: { cardNumber: string; balance: number }[] = []

  // A gift card is a discrete liability: a fractional quantity cannot issue
  // whole cards that reconcile with the money the sale collected. Refuse
  // before the first card insert so every line is checked ahead of any write.
  for (const line of lines) {
    if (!line.itemId || !giftCardItemIds.has(line.itemId)) continue
    if (line.quantity <= 0) continue
    if (!Number.isInteger(line.quantity)) {
      throw uomError('UOM_QTY_NOT_DIVISIBLE', 'Gift card quantity must be a whole number')
    }
  }

  for (const line of lines) {
    if (!line.itemId || !giftCardItemIds.has(line.itemId)) continue
    if (line.quantity <= 0) continue

    for (let card = 0; card < line.quantity; card++) {
      const stamp = Date.now().toString(36)
      const random = crypto.randomBytes(5).toString('hex').toUpperCase()
      const cardNumber = `GC-${stamp}-${random}`
      await tx.insert(giftCards).values({
        tenantId,
        cardNumber,
        initialBalance: toDbAmount(line.unitPrice, currency, { integerDigits: 11 }),
        currentBalance: toDbAmount(line.unitPrice, currency, { integerDigits: 11 }),
        status: 'active',
        issuedTo: input.customerId || null,
        createdBy: input.userId,
        purchaseSaleId: input.saleId,
      })
      generated.push({
        cardNumber,
        balance: moneyNumber(line.unitPrice, currency),
      })
    }
  }

  return generated
}

// ─── General ledger ──────────────────────────────────────────────────────────

/**
 * Posts the voucher of a sale that is paid with a list of tenders.
 *
 * The tenders are debited on the account of their own method, the change
 * leaves the cash account, and the money of the gift card items of the sale
 * is credited to the liability of the gift cards instead of the revenue
 * (station 3.4).
 */
export async function postSaleVoucherToGL(input: {
  splitInvoice?:boolean
  late?:import('@/lib/pos/offline/settlement').LatePosting
  tx: FinalisationTx
  tenantId: string
  currency: string
  sale: { id: string; invoiceNo: string }
  totals: {
    subtotal: MoneyInput
    tax: MoneyInput
    discount: MoneyInput
    total: MoneyInput
  }
  tenderPlan: TenderPlan
  costOfGoodsSold: MoneyInput
  creditAmount?: MoneyInput
  creditAllocations?: { accountId: string; amount: MoneyInput }[]
  /**
   * The part of a refund that was paid for with the deposit of an appointment
   * (station 4.11): the money of a deposit goes back to the liability of the
   * customer, never to the drawer of the till.
   */
  refundAllocations?: { accountId: string; amount: MoneyInput }[]
  giftCardItemAmount?: MoneyInput
  deliveryFee?: MoneyInput
  customerId?: string | null
  costCenterId?: string | null
  taxBreakdown?: (TaxBreakdownItem | TaxBreakdownJson)[] | null
  isReturn?: boolean
  /** Station 5.2: accepted service charge or actual service reversal of the voucher. */
  serviceAmount?: MoneyInput
  /** Station 5.2: original service posting of the invoice a return answers. */
  originalServicePosting?: { accountId: string; costCenterId: string | null } | null
  /** The day of the voucher. Today when it is not given. */
  saleDate?: string
}): Promise<void> {
  const { currency, tenderPlan } = input
  const total = moneyText(input.totals.total, currency)

  if (compareMoney(total, '0', currency) <= 0 && tenderPlan.moneyTenders.length === 0 &&
    compareMoney(input.deliveryFee ?? '0', '0', currency) <= 0 &&
    compareMoney(input.serviceAmount ?? '0', '0', currency) <= 0 &&
    compareMoney(moneyText(input.costOfGoodsSold, currency), '0', currency) <= 0) return

  // Every amount of the voucher is handed over as text: the ledger keeps
  // three decimals, and the money of the sale is never carried as a float
  // between the drawer and the column of the voucher.
  const post=()=>postSaleToGL(input.tx, input.tenantId, {
    splitInvoice:input.splitInvoice,
    saleId: input.sale.id,
    invoiceNumber: input.sale.invoiceNo,
    saleDate: input.saleDate ?? new Date().toISOString().split('T')[0],
    subtotal: moneyText(input.totals.subtotal, currency),
    tax: moneyText(input.totals.tax, currency),
    discount: moneyText(input.totals.discount, currency),
    total,
    amountPaid: tenderPlan.netMoneyReceived,
    creditAmount: input.creditAmount ?? '0',
    creditAllocations: input.creditAllocations,
    refundAllocations: input.refundAllocations,
    overpaymentCredit: undefined,
    costOfGoodsSold: moneyText(input.costOfGoodsSold, currency),
    paymentMethod: tenderPlan.largestMethod,
    tenders: tenderPlan.moneyTenders.map((tender) => ({
      method: tender.method,
      amount: tender.amount,
    })),
    changeAmount: tenderPlan.change,
    // The liability of the gift cards the sale creates.
    giftCardItemAmount: input.giftCardItemAmount ?? '0',
    deliveryFee: input.deliveryFee,
    serviceAmount: input.serviceAmount === undefined ? undefined : moneyText(input.serviceAmount, currency),
    originalServicePosting: input.originalServicePosting ?? null,
    customerId: input.customerId ?? null,
    isReturn: input.isReturn ?? false,
    costCenterId: input.costCenterId ?? null,
    taxBreakdown: input.taxBreakdown ?? undefined,
  })
  if(input.late)input.late.result=await postLateSaleToGL(input.tx,input.tenantId,{...input.late,saleId:input.sale.id},post)
  else await post()
}
