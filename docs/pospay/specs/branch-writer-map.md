# Station 1.8 — Branch writer map (K10 / R13)
> Scoped source for [BR](../../modules/branches/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Inventory of every writer inserting into the Station 1.8 target tables listed in `docs/pospay/specs/platform-foundation.md` §1.8 (`sales`, `payments`, `refunds`, `stock_movements`, `pos_opening_entries`, `pos_closing_entries`, `purchases`, `purchase_orders`, `stock_transfers`, `held_sales`, `restaurant_orders`, `work_orders`, `appointments`, `day_end_sessions`), mapped from source inspection of `src/`.

For `warehouses` and `pos_profiles` (which gained nullable `branch_id` in Station 1.7 and become `NOT NULL` in Station 1.8), see `docs/pospay/specs/station-1.7-activities-branches.md` §3 and `src/lib/branches/service.ts`.

---

## Writer inventory

| Target table | File | Function | Branch source in Station 1.8 |
| --- | --- | --- | --- |
| `pos_opening_entries` | `src/app/api/pos-opening-entries/route.ts` | `POST` | **POS profile** (`posProfileId` → `pos_profiles.branch_id`; `assertShiftBranchReady` already verifies profile and `profile.warehouseId` sit on the same active branch under `lockHierarchy`) |
| `pos_closing_entries` | `src/app/api/pos-opening-entries/[id]/close/route.ts` | `POST` | **POS opening entry / POS profile** (`openingEntry.branch_id` via `openingEntryId`; R2 composite FK `(tenant_id, branch_id, opening_entry_id) -> pos_opening_entries`) |
| `sales` | `src/app/api/sales/route.ts` | `POST` | **POS opening entry → POS profile** when `posOpeningEntryId` is present (R3 verifies shift ↔ POS profile ↔ `warehouseId` agree; returns use the returning shift/warehouse branch per C9; held-sale checkout also verifies `held_sales` branch/shift per R13); else **work order** (`workOrderId` → `work_orders.branch_id`) or **restaurant order** (`restaurantOrderId` → `restaurant_orders.branch_id`) or **warehouse** (`warehouseId` → `warehouses.branch_id`) |
| `sales` | `src/app/api/layaways/[id]/complete/route.ts` | `POST` | **Warehouse** (`body.warehouseId` or tenant active default warehouse → `warehouses.branch_id`) |
| `sales` | `src/app/api/sales-orders/[id]/create-invoice/route.ts` | `POST` | **Warehouse** (`order.warehouseId` → `warehouses.branch_id`) |
| `sales` | `src/app/api/vehicle-sales/route.ts` | `POST` | **Vehicle inventory warehouse** (`vehicle.warehouseId` → `warehouses.branch_id`) if set, else **default** branch |
| `sales` | `src/app/api/restaurant-orders/[id]/route.ts` | `PUT` | **Restaurant order** (`currentOrder.branch_id`; auto-created when `status = 'completed'` without an existing linked `saleId`) |
| `sales` | `src/app/api/work-orders/[id]/invoice/route.ts` | `POST` | **Work order** (`workOrder.branch_id`; verified against `workOrder.warehouseId` → `warehouses.branch_id` when present) |
| `payments` | `src/app/api/sales/route.ts` | `POST` | **Parent sale** (`newSale.branch_id`; covers cash/card payment, credit payment, and cash/card return refund; R2 composite FK `(tenant_id, branch_id, sale_id) -> sales`) |
| `payments` | `src/app/api/sales/[id]/payments/route.ts` | `POST` | **Parent sale** (`sale.branch_id` locked `FOR UPDATE`; covers cash/card and credit payments) |
| `payments` | `src/app/api/layaways/[id]/complete/route.ts` | `POST` | **Parent sale** (`newSale.branch_id`) |
| `payments` | `src/app/api/restaurant-orders/[id]/route.ts` | `PUT` | **Parent sale** (`sale.branch_id`) |
| `payments` | `src/app/api/work-orders/[id]/invoice/route.ts` | `POST` | **Parent sale** (`newSale.branch_id`; covers cash/card and credit payments) |
| `refunds` | `src/app/api/sales/route.ts` | `POST` | **Parent return sale** (`newSale.branch_id`, resolved from the returning shift/warehouse per C9; `originalSaleId` preserves link to origin sale) |
| `held_sales` | `src/app/api/held-sales/route.ts` | `POST` | **POS opening entry / POS profile** (per R13, `held_sales` gains `pos_opening_entry_id`; fallback to **warehouse** `warehouseId` → `warehouses.branch_id` when provided without an opening entry, else **default** branch). Note: `src/app/api/held-sales/[id]/route.ts` (`PUT`) updates `warehouseId` and must enforce the same branch consistency. |
| `stock_movements` | `src/app/api/sales/route.ts` | `POST` | **Warehouse** (`warehouseId` → `warehouses.branch_id`, verified to match `newSale.branch_id`) |
| `stock_movements` | `src/app/api/sales/[id]/route.ts` | `PUT` | **Warehouse** (`sale.warehouseId` → `warehouses.branch_id`, matching `sale.branch_id` on void) |
| `stock_movements` | `src/app/api/layaways/[id]/complete/route.ts` | `POST` | **Warehouse** (`warehouseId` → `warehouses.branch_id`) |
| `stock_movements` | `src/app/api/sales-orders/[id]/create-invoice/route.ts` | `POST` | **Warehouse** (`order.warehouseId` → `warehouses.branch_id`) |
| `stock_movements` | `src/app/api/restaurant-orders/[id]/route.ts` | `PUT` | **Warehouse** (`stockRecord.warehouseId` → `warehouses.branch_id` for recipe ingredient deductions) |
| `stock_movements` | `src/app/api/work-orders/[id]/invoice/route.ts` | `POST` | **Warehouse** (`workOrder.warehouseId` → `warehouses.branch_id`) |
| `stock_movements` | `src/app/api/work-orders/[id]/route.ts` | `PUT` | **Warehouse** (`currentWorkOrder.warehouseId` → `warehouses.branch_id` on invoiced work order cancellation) |
| `stock_movements` | `src/app/api/purchases/[id]/route.ts` | `PUT`, `DELETE` | **Warehouse** (`currentPurchase.warehouseId` → `warehouses.branch_id` on purchase submit, cancel reversal, and draft/pending delete reversal) |
| `stock_movements` | `src/app/api/purchases/[id]/return/route.ts` | `POST` | **Warehouse** (`originalPurchase.warehouseId` → `warehouses.branch_id`) |
| `stock_movements` | `src/app/api/purchase-orders/[id]/receive/route.ts` | `POST` | **Warehouse** (`order.warehouseId` → `warehouses.branch_id`) |
| `stock_movements` | `src/app/api/purchase-orders/[id]/create-invoice/route.ts` | `POST` | **Warehouse** (`order.warehouseId` → `warehouses.branch_id`) |
| `stock_movements` | `src/app/api/purchase-receipts/[id]/route.ts` | `DELETE` | **Warehouse** (`receipt.warehouseId` → `warehouses.branch_id`) |
| `stock_movements` | `src/app/api/stock-transfers/[id]/route.ts` | `PUT` (`handleShip`, `handleReceive`, `handleCancel`) | **Warehouse** (`transfer.fromWarehouseId` → `warehouses.branch_id` on ship `out` / cancel restore `in`; `transfer.toWarehouseId` → `warehouses.branch_id` on receive `in` / cancel reversal `out`) |
| `stock_movements` | `src/app/api/stock-adjustments/bulk/route.ts` | `POST` | **Warehouse** (`body.warehouseId` → `warehouses.branch_id`) |
| `stock_movements` | `src/app/api/stock-takes/[id]/complete/route.ts` | `POST` | **Warehouse** (`stockTake.warehouseId` → `warehouses.branch_id`) |
| `stock_movements` | `src/app/api/warehouses/[id]/stock/route.ts` | `POST` | **Warehouse** (route `id` / `warehouseId` → `warehouses.branch_id`) |
| `purchases` | `src/app/api/purchases/route.ts` | `POST` | **Warehouse** (`warehouseId` → `warehouses.branch_id`) |
| `purchases` | `src/app/api/purchases/[id]/return/route.ts` | `POST` | **Warehouse** (`originalPurchase.warehouseId` → `warehouses.branch_id`, or `originalPurchase.branch_id`) |
| `purchases` | `src/app/api/purchase-orders/[id]/create-invoice/route.ts` | `POST` | **Warehouse** (`order.warehouseId` → `warehouses.branch_id`, or `order.branch_id`) |
| `purchase_orders` | `src/app/api/purchase-orders/route.ts` | `POST` | **Warehouse** (`warehouseId` → `warehouses.branch_id`) |
| `purchase_orders` | `src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts` | `POST` | **Warehouse** (`body.warehouseId` → `warehouses.branch_id`) |
| `purchase_orders` | `src/app/api/supplier-quotations/[id]/convert-to-po/route.ts` | `POST` | **Warehouse** (`body.warehouseId` → `warehouses.branch_id`) |
| `stock_transfers` | `src/app/api/stock-transfers/route.ts` | `POST` | **Warehouses (from / to)** (`fromWarehouseId` → `warehouses.branch_id` for `from_branch_id`, `toWarehouseId` → `warehouses.branch_id` for `to_branch_id`) |
| `restaurant_orders` | `src/app/api/restaurant-orders/route.ts` | `POST` | **Restaurant table** (`tableId` → `restaurant_tables` branch if added in 1.8) for dine-in orders, otherwise **POS profile / default** branch for takeaway and delivery orders (`restaurant_tables` currently has no `branch_id` or `warehouse_id` column) |
| `work_orders` | `src/app/api/work-orders/route.ts` | `POST` | **Warehouse** (`warehouseId` → `warehouses.branch_id`) when provided, else **default** branch |
| `work_orders` | `src/app/api/appointments/[id]/route.ts` | `PUT` | **Warehouse** (`effectiveWarehouseId` → `warehouses.branch_id`, resolved from `warehouseId` or first active warehouse) |
| `work_orders` | `src/app/api/insurance-estimates/[id]/convert/route.ts` | `POST` | **Warehouse** (`estimate.warehouseId` → `warehouses.branch_id`) when present, else **default** branch |
| `appointments` | `src/app/api/appointments/route.ts` | `POST` | **Default** branch (parent and recurring child inserts; `appointments` currently has no `warehouse_id` or `pos_profile_id` column) |
| `day_end_sessions` | _(no active writer in `src/`)_ | — | Table exists in `src/lib/db/schema.ts` (and cleanup in `src/lib/billing/delete-tenant.ts`); no insert route exists yet. Backfill assigns **default** branch, and future 1.8 writer becomes per-branch. |

---

## Notes for Station 1.8 implementation

1. **Single resolver + ratchet test (`platform-foundation.md` §1.8):** Introduce one `resolveBranch(tx, ...)` helper and a static ratchet test scanning `.insert(sales|payments|refunds|...)` so no new writer omits `branchId`.
2. **Held sales (`R13`):** Add `pos_opening_entry_id` to `held_sales`, and stamp/verify the branch on both `POST /api/held-sales`, `PUT /api/held-sales/[id]`, and checkout consumption in `POST /api/sales`.
3. **Composite FKs (`R2`):** `payments` and `pos_closing_entries` reference their parent (`sales` / `pos_opening_entries`) by `(tenant_id, branch_id, id)` so child rows cannot carry a different branch than their parent.
4. **Restaurant tables & appointments:** `restaurant_tables` and `appointments` currently carry neither `warehouse_id` nor `branch_id` in `src/lib/db/schema.ts`. Decide in 1.8 whether `restaurant_tables` (and optionally `appointments`) gain a nullable `branch_id` / site selector or resolve via active POS opening entry / default branch.
5. **Cross-branch consistency in `sales` & `stock_movements`:** `POST /api/sales` resolves `warehouseId` independently of `posOpeningEntryId` today; in 1.8 (per R3), `POST /api/sales` must verify that `posOpeningEntryId`, its `posProfile`, and `warehouseId` all agree on the same branch (and reject client-sent mismatches).
