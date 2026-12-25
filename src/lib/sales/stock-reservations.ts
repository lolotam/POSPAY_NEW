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
 * subtracted twice (station 1.10, F5).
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
 * Reads the reservations against the stock of one location.
 *
 * `excludeHeldSaleId` is the hold this sale consumes: it is not a reservation
 * against itself (K4).
 */
export async function loadSaleStockReservations(
  db: ReservationsDb,
  input: {
    tenantId: string
    warehouseId: string
    excludeHeldSaleId?: string | null
  },
): Promise<SaleStockReservationSnapshot> {
  const snapshot = new Map<string, number>()
  const heldSnapshot = new Map<string, number>()

  const snapshotMills = new Map<string, bigint>()
  const heldMills = new Map<string, bigint>()

  // Aggregates are readings over rows, so they accumulate without the
  // single-row storage cap: the per-source sums were parsed from unbounded
  // SQL aggregates in the first place.
  const addMills = (target: Map<string, bigint>, itemId: string, mills: bigint): void => {
    const current = target.get(itemId) ?? BigInt(0)
    target.set(itemId, current + mills)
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

  // 2. The holds that are still alive on the location (JSONB cart items).
  const heldSalesConditions = [
    eq(heldSales.tenantId, input.tenantId),
    eq(heldSales.warehouseId, input.warehouseId),
    sql`${heldSales.expiresAt} > NOW()`,
  ]
  if (input.excludeHeldSaleId) heldSalesConditions.push(ne(heldSales.id, input.excludeHeldSaleId))

  const heldSalesData = await db.query.heldSales.findMany({
    where: and(...heldSalesConditions),
  })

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

  for (const row of reservedFromWorkOrders) {
    if (!row.itemId) continue
    addMills(snapshotMills, row.itemId, parseAggregateBaseQuantityMills(row.reservedQty, { allowNegative: false }))
  }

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
      addMills(heldMills, itemId, mills)
      addMills(snapshotMills, itemId, mills)
    }
  }

  for (const row of reservedFromEstimates) {
    if (!row.itemId) continue
    addMills(snapshotMills, row.itemId, parseAggregateBaseQuantityMills(row.reservedQty, { allowNegative: false }))
  }

  for (const [itemId, mills] of heldMills) {
    heldSnapshot.set(itemId, Number(mills) / 1000)
  }
  for (const [itemId, mills] of snapshotMills) {
    snapshot.set(itemId, Number(mills) / 1000)
  }

  return { snapshot, heldSnapshot, snapshotMills, heldSnapshotMills: heldMills }
}
