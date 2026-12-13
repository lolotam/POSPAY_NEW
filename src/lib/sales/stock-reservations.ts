/**
 * The reservations against the stock of one stock location, read the way
 * every sale reads them (B9).
 *
 * Three things reserve stock of a location:
 * - the parts of the draft work orders of that location;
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

import { and, eq, ne, sql } from 'drizzle-orm'
import {
  heldSales,
  insuranceEstimateItems,
  insuranceEstimates,
  workOrderParts,
  workOrders,
} from '@/lib/db/schema'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ReservationsDb = any

/** The reservations of a stock location: every source, and the holds apart. */
export interface SaleStockReservationSnapshot {
  /** Every reservation: work orders, estimates and holds. */
  snapshot: Map<string, number>
  /** The part of `snapshot` that comes from the holds. */
  heldSnapshot: Map<string, number>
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

  // 1. The parts of the draft work orders of the location.
  const reservedFromWorkOrders = await db
    .select({
      itemId: workOrderParts.itemId,
      reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
    })
    .from(workOrderParts)
    .innerJoin(workOrders, eq(workOrderParts.workOrderId, workOrders.id))
    .where(and(
      eq(workOrders.tenantId, input.tenantId),
      eq(workOrders.status, 'draft'),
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
    .innerJoin(insuranceEstimates, eq(insuranceEstimateItems.estimateId, insuranceEstimates.id))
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
    snapshot.set(row.itemId, (snapshot.get(row.itemId) || 0) + parseFloat(row.reservedQty))
  }

  for (const held of heldSalesData) {
    const cartItems = held.cartItems as Array<{ itemId: string; quantity: number }>
    if (!Array.isArray(cartItems)) continue
    for (const item of cartItems) {
      if (!item.itemId) continue
      heldSnapshot.set(item.itemId, (heldSnapshot.get(item.itemId) || 0) + (item.quantity || 0))
    }
  }
  for (const [heldItemId, heldQty] of heldSnapshot) {
    snapshot.set(heldItemId, (snapshot.get(heldItemId) || 0) + heldQty)
  }

  for (const row of reservedFromEstimates) {
    if (!row.itemId) continue
    snapshot.set(row.itemId, (snapshot.get(row.itemId) || 0) + parseFloat(row.reservedQty))
  }

  return { snapshot, heldSnapshot }
}
