/**
 * The reservations against the stock of one stock location, read the way
 * every sale reads them (B9).
 *
 * Three things reserve stock of a location:
 * - the parts of the active work orders of that location (draft, confirmed,
 *   in_progress and completed), which stay committed until invoicing;
 * - the items of the insurance estimates that hold their stock there;
 * - the holds (held sales) that are still alive there.
 *
 * The POS sale route and the settle of a bill in the Orders drawer both read
 * them through this module, so a bill settled in the drawer can never take
 * goods that a work order or an estimate reserved: the two paths subtract the
 * same reservations.
 *
 * The hold part of the reading is kept apart (`heldSnapshot`): the shared
 * finalisation of a sale reads the holds again inside the transaction, after
 * the stock rows are locked, so a hold that was consumed meanwhile is never
 * subtracted twice (station 1.10, F5). Both readings go through
 * `loadFreshHeldStockReservationsMills`, the one reader of the holds, and
 * count a hold at its base quantity (station 018, T090): a carton held is
 * the pieces it contains, so the reservation of a hold is the reservation
 * the stock sees.
 */

import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import {
  heldSales,
  insuranceEstimateItems,
  insuranceEstimates,
  workOrderParts,
  workOrders,
} from '@/lib/db/schema'
import { readHeldLineBaseMills } from '@/lib/uom/availability'
import { uomError } from '@/lib/uom/errors'
import { parseAggregateBaseQuantityMills } from '@/lib/uom/quantity'

/**
 * Work-order statuses whose parts still commit stock. The parts of an active
 * work order stay committed until the work order is invoiced (which consumes
 * the stock) or cancelled (which releases the reservation).
 */
export const WORK_ORDER_RESERVING_STATUSES = ['draft', 'confirmed', 'in_progress', 'completed'] as const
export type WorkOrderReservingStatus = (typeof WORK_ORDER_RESERVING_STATUSES)[number]

export function isWorkOrderReservingStatus(status: string | null | undefined): status is WorkOrderReservingStatus {
  return status != null && (WORK_ORDER_RESERVING_STATUSES as readonly string[]).includes(status)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ReservationsDb = any

/** The reservations of a stock location: every source, and the holds apart. */
export interface SaleStockReservationSnapshot {
  /** Every reservation: work orders, estimates and holds. */
  snapshot: Map<string, number>
  /** The part of `snapshot` that comes from the holds. */
  heldSnapshot: Map<string, number>
  /** The exact mill values of `snapshot`, for bigint quantity checks without floats. */
  snapshotMills: Map<string, bigint>
  /** The exact mill values of `heldSnapshot`, for bigint hold-availability splits without floats or double reads. */
  heldSnapshotMills: Map<string, bigint>
}

/**
 * The holds (held sales) that are still alive on one stock location, apart
 * from every other reservation.
 *
 * The keys of both maps are the identifiers of the database (lower case). A
 * held line is read at its base quantity: the quantity it holds in the units
 * the stock counts, never the commercial quantity of the unit it was sold in
 * (one carton holds twenty-four pieces, not one).
 */
export interface FreshHeldStockReservations {
  /** The float reading of the holds, in base units. */
  heldSnapshot: Map<string, number>
  /** The exact base mills of the holds. */
  heldSnapshotMills: Map<string, bigint>
}

/**
 * Reads the holds that are still alive on one stock location.
 *
 * `excludeHeldSaleId` is the hold this sale consumes: it is not a reservation
 * against itself (K4). Every other reader of the holds of a location reads
 * them here, so a hold is never counted twice and never in the wrong unit.
 */
export async function loadFreshHeldStockReservationsMills(
  db: ReservationsDb,
  input: {
    tenantId: string
    warehouseId: string
    excludeHeldSaleId?: string | null
  },
): Promise<FreshHeldStockReservations> {
  const heldSalesConditions = [
    eq(heldSales.tenantId, input.tenantId),
    eq(heldSales.warehouseId, input.warehouseId),
    sql`${heldSales.expiresAt} > NOW()`,
  ]
  if (input.excludeHeldSaleId) heldSalesConditions.push(ne(heldSales.id, input.excludeHeldSaleId))

  const heldSalesData = await db.query.heldSales.findMany({
    where: and(...heldSalesConditions),
  })

  const heldMills = new Map<string, bigint>()
  for (const held of heldSalesData) {
    const cartItems = held.cartItems as Array<Record<string, unknown>>
    if (!Array.isArray(cartItems)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The held cart items must be an array')
    }
    for (const item of cartItems) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The held line must be an object')
      }
      const rawItemId = item.itemId
      if (typeof rawItemId !== 'string' || rawItemId.length === 0) continue
      // The canonical form of the item identifier: the keys of the snapshot
      // are the identifiers of the database (lower case), so a held line that
      // spells its item in another letter case joins the same commitment.
      const itemId = rawItemId.toLowerCase()
      const mills = readHeldLineBaseMills(item)
      heldMills.set(itemId, (heldMills.get(itemId) ?? BigInt(0)) + mills)
    }
  }

  const heldSnapshot = new Map<string, number>()
  for (const [itemId, mills] of heldMills) {
    heldSnapshot.set(itemId, Number(mills) / 1000)
  }

  return { heldSnapshot, heldSnapshotMills: heldMills }
}

/**
 * Reads the reservations against the stock of one location.
 *
 * `excludeHeldSaleId` is the hold this sale consumes: it is not a reservation
 * against itself (K4). Every source is keyed by the identifier of the
 * database (lower case), so a line that spells its item in another letter
 * case meets the same reservation.
 */
export async function loadSaleStockReservations(
  db: ReservationsDb,
  input: {
    tenantId: string
    warehouseId: string
    excludeHeldSaleId?: string | null
  },
): Promise<SaleStockReservationSnapshot> {
  const snapshotMills = new Map<string, bigint>()

  // Aggregates are readings over rows, so they accumulate without the
  // single-row storage cap: the per-source sums were parsed from unbounded
  // SQL aggregates in the first place.
  const addMills = (itemId: string, mills: bigint): void => {
    const current = snapshotMills.get(itemId) ?? BigInt(0)
    snapshotMills.set(itemId, current + mills)
  }

  // 1. The parts of the active work orders of the location.
  const reservedFromWorkOrders = await db
    .select({
      itemId: workOrderParts.itemId,
      reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
    })
    .from(workOrderParts)
    .innerJoin(workOrders, and(eq(workOrderParts.workOrderId, workOrders.id), eq(workOrders.tenantId, input.tenantId)))
    .where(and(
      eq(workOrders.tenantId, input.tenantId),
      inArray(workOrders.status, [...WORK_ORDER_RESERVING_STATUSES]),
      eq(workOrders.warehouseId, input.warehouseId),
    ))
    .groupBy(workOrderParts.itemId)

  for (const row of reservedFromWorkOrders) {
    if (!row.itemId) continue
    addMills(row.itemId.toLowerCase(), parseAggregateBaseQuantityMills(row.reservedQty, { allowNegative: false }))
  }

  // 2. The holds that are still alive on the location (JSONB cart items),
  // read by the one reader every sale shares.
  const held = await loadFreshHeldStockReservationsMills(db, input)
  for (const [itemId, mills] of held.heldSnapshotMills) {
    addMills(itemId, mills)
  }

  // 3. The estimates that hold their stock on the location.
  const reservedFromEstimates = await db
    .select({
      itemId: insuranceEstimateItems.itemId,
      reservedQty: sql<string>`COALESCE(SUM(CAST(${insuranceEstimateItems.quantity} AS DECIMAL)), 0)`,
    })
    .from(insuranceEstimateItems)
    .innerJoin(insuranceEstimates, and(eq(insuranceEstimateItems.estimateId, insuranceEstimates.id), eq(insuranceEstimates.tenantId, input.tenantId)))
    .where(
      and(
        eq(insuranceEstimates.tenantId, input.tenantId),
        eq(insuranceEstimates.holdStock, true),
        eq(insuranceEstimates.warehouseId, input.warehouseId),
        sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
        sql`${insuranceEstimateItems.itemId} IS NOT NULL`,
      )
    )
    .groupBy(insuranceEstimateItems.itemId)

  for (const row of reservedFromEstimates) {
    if (!row.itemId) continue
    addMills(row.itemId.toLowerCase(), parseAggregateBaseQuantityMills(row.reservedQty, { allowNegative: false }))
  }

  const snapshot = new Map<string, number>()
  for (const [itemId, mills] of snapshotMills) {
    snapshot.set(itemId, Number(mills) / 1000)
  }

  return {
    snapshot,
    heldSnapshot: held.heldSnapshot,
    snapshotMills,
    heldSnapshotMills: held.heldSnapshotMills,
  }
}

/** One of the three readings an effective reservation is made of: an exact map, one exact value, or nothing. */
type ReservedMillsReading = bigint | ReadonlyMap<string, bigint> | null | undefined

/** The three readings the effective reservation of one item is made of. */
export interface EffectiveReservedStockInput {
  /**
   * The item the reservation is read for. The key of every map is the
   * identifier of the database (lower case); any letter case is accepted.
   */
  itemId?: string | null
  /** Every reservation read before the transaction: work orders, estimates and holds. */
  snapshotMills?: ReservedMillsReading
  /** The hold part of `snapshotMills`. */
  heldSnapshotMills?: ReservedMillsReading
  /** The holds read again inside the transaction, after the stock rows are locked. */
  freshHeldMills?: ReservedMillsReading
  /** The float readings of the same three sources, for a caller that holds no exact map. */
  snapshot?: ReadonlyMap<string, number> | null
  heldSnapshot?: ReadonlyMap<string, number> | null
  freshHeld?: ReadonlyMap<string, number> | null
}

/** A float quantity in exact thousandths, the way the stock columns store it. */
function floatMills(value: number): bigint {
  return Number.isFinite(value) ? BigInt(Math.round(value * 1000)) : BigInt(0)
}

/** The value of one reading for one item: the exact one when there is one, the float one otherwise. */
function readingMills(
  exact: ReservedMillsReading,
  floats: ReadonlyMap<string, number> | null | undefined,
  itemId: string | null | undefined,
): bigint {
  if (typeof exact === 'bigint') return exact
  if (exact) {
    const byKey = itemId ? exact.get(itemId.toLowerCase()) : undefined
    if (byKey !== undefined) return byKey
    return (itemId ? exact.get(itemId) : undefined) ?? BigInt(0)
  }
  if (floats && itemId) {
    return floatMills(floats.get(itemId) ?? floats.get(itemId.toLowerCase()) ?? 0)
  }
  return BigInt(0)
}

/**
 * The stock an item has committed against it at the moment of a sale, in
 * exact base mills: the snapshot of the start of the request, with its hold
 * part replaced by the holds that are still alive now.
 *
 * `snapshot - heldSnapshot + freshHeld`: the work orders and the estimates
 * are the ones read before the transaction, and the holds are the ones read
 * inside it, so a hold that was consumed meanwhile is never subtracted twice
 * and a hold that was taken meanwhile is never missed.
 */
export function computeEffectiveReservedMills(input: EffectiveReservedStockInput): bigint {
  const snapshot = readingMills(input.snapshotMills, input.snapshot, input.itemId)
  const heldSnapshot = readingMills(input.heldSnapshotMills, input.heldSnapshot, input.itemId)
  const freshHeld = readingMills(input.freshHeldMills, input.freshHeld, input.itemId)
  return snapshot - heldSnapshot + freshHeld
}
