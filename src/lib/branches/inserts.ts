// The type-level ratchet of station 1.8 (spec K4).
//
// Every table that carries a branch stamp has to name that stamp in the
// payload of its insert, even while the column is still nullable during the
// expansion release. The helpers below make the stamp a REQUIRED key of the
// payload: a writer that forgets it does not compile.
//
// The helpers do not change the values at runtime. They check the shape of
// the object and hand it back unchanged, so the insert stays exactly the
// insert the writer wrote.
//
// A transfer has two ends, so its payload has to name BOTH of them.

import {
  appointments,
  dayEndSessions,
  heldSales,
  payments,
  posClosingEntries,
  posOpeningEntries,
  posProfiles,
  purchaseOrders,
  purchases,
  refunds,
  restaurantOrders,
  sales,
  stockMovements,
  stockTransfers,
  warehouses,
  workOrders,
} from '@/lib/db/schema'

/** A payload whose branch stamp has to be named, even when it is NULL. */
export type BranchStamp<T> = Omit<T, 'branchId'> & { branchId: string | null }

/** A transfer payload that has to name BOTH of its ends. */
export type TransferStamp<T> = Omit<T, 'fromBranchId' | 'toBranchId'> & {
  fromBranchId: string | null
  toBranchId: string | null
}

// ==================== SALES, HOLDS, PAYMENTS ====================

export type SalesInsert = BranchStamp<typeof sales.$inferInsert>
export function salesInsert(values: SalesInsert): SalesInsert {
  return values
}

export type HeldSaleInsert = BranchStamp<typeof heldSales.$inferInsert>
export function heldSaleInsert(values: HeldSaleInsert): HeldSaleInsert {
  return values
}

export type PaymentInsert = BranchStamp<typeof payments.$inferInsert>
export function paymentInsert(values: PaymentInsert): PaymentInsert {
  return values
}

export type RefundInsert = BranchStamp<typeof refunds.$inferInsert>
export function refundInsert(values: RefundInsert): RefundInsert {
  return values
}

// ==================== SHIFTS ====================

export type PosOpeningEntryInsert = BranchStamp<typeof posOpeningEntries.$inferInsert>
export function posOpeningEntryInsert(values: PosOpeningEntryInsert): PosOpeningEntryInsert {
  return values
}

export type PosClosingEntryInsert = BranchStamp<typeof posClosingEntries.$inferInsert>
export function posClosingEntryInsert(values: PosClosingEntryInsert): PosClosingEntryInsert {
  return values
}

// ==================== STOCK ====================

export type StockMovementInsert = BranchStamp<typeof stockMovements.$inferInsert>
export function stockMovementInsert(values: StockMovementInsert): StockMovementInsert {
  return values
}

export type StockTransferInsert = TransferStamp<typeof stockTransfers.$inferInsert>
export function stockTransferInsert(values: StockTransferInsert): StockTransferInsert {
  return values
}

// ==================== PURCHASING ====================

export type PurchaseOrderInsert = BranchStamp<typeof purchaseOrders.$inferInsert>
export function purchaseOrderInsert(values: PurchaseOrderInsert): PurchaseOrderInsert {
  return values
}

export type PurchaseInsert = BranchStamp<typeof purchases.$inferInsert>
export function purchaseInsert(values: PurchaseInsert): PurchaseInsert {
  return values
}

// ==================== WORKSHOP ====================

export type WorkOrderInsert = BranchStamp<typeof workOrders.$inferInsert>
export function workOrderInsert(values: WorkOrderInsert): WorkOrderInsert {
  return values
}

export type RestaurantOrderInsert = BranchStamp<typeof restaurantOrders.$inferInsert>
export function restaurantOrderInsert(values: RestaurantOrderInsert): RestaurantOrderInsert {
  return values
}

export type AppointmentInsert = BranchStamp<typeof appointments.$inferInsert>
export function appointmentInsert(values: AppointmentInsert): AppointmentInsert {
  return values
}

// ==================== RESOURCES ====================

export type WarehouseInsert = BranchStamp<typeof warehouses.$inferInsert>
export function warehouseInsert(values: WarehouseInsert): WarehouseInsert {
  return values
}

export type PosProfileInsert = BranchStamp<typeof posProfiles.$inferInsert>
export function posProfileInsert(values: PosProfileInsert): PosProfileInsert {
  return values
}

export type DayEndSessionInsert = BranchStamp<typeof dayEndSessions.$inferInsert>
export function dayEndSessionInsert(values: DayEndSessionInsert): DayEndSessionInsert {
  return values
}
