// The type-level ratchet of station 1.8 (spec K4).
//
// Every table that carries a branch stamp has to name that stamp in the
// payload of its insert. After the contract step of station 1.8 the column
// is NOT NULL, so the payload type carries the stamp as a REQUIRED key: a
// writer that forgets it does not compile.
//
// The helpers do not change the values at runtime. They check the shape of
// the object and hand it back unchanged, so the insert stays exactly the
// insert the writer wrote.
//
// A transfer has two ends, so its payload has to name BOTH of them.

import type { SQL } from 'drizzle-orm'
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
  restaurantBillParts,
  restaurantBillPartLines,
  sales,
  stockMovements,
  stockTransfers,
  warehouses,
  workOrders,
} from '@/lib/db/schema'

/** A payload whose branch stamp has to be named. */
export type BranchStamp<T> = Omit<T, 'branchId'> & { branchId: string }

/** A transfer payload that has to name BOTH of its ends. */
export type TransferStamp<T> = Omit<T, 'fromBranchId' | 'toBranchId'> & {
  fromBranchId: string
  toBranchId: string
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

type PaymentRow = typeof payments.$inferInsert
export type PaymentInsert = BranchStamp<Omit<PaymentRow, 'createdAt'>> & {
  createdAt?: PaymentRow['createdAt'] | SQL
}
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

type PosClosingEntryRow = typeof posClosingEntries.$inferInsert
export type PosClosingEntryInsert = BranchStamp<Omit<PosClosingEntryRow, 'closingTime' | 'submittedAt'>> & {
  closingTime?: PosClosingEntryRow['closingTime'] | SQL
  submittedAt?: PosClosingEntryRow['submittedAt'] | SQL
}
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

export function restaurantBillPartInsert(values: BranchStamp<typeof restaurantBillParts.$inferInsert>) {
  return values
}
export function restaurantBillPartLineInsert(values: BranchStamp<typeof restaurantBillPartLines.$inferInsert>) {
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
