/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'
import { BRANCH_CHILD_TABLES } from '@/lib/branches/scope-coverage'

const REPO_ROOT = path.resolve(__dirname, '../..')
const SCAN_ROOTS = ['src', 'scripts']

/**
 * The branch-stamped tables of station 1.8 (spec section 4). Every insert of
 * one of them has to be known here, so a new writer cannot slip in without a
 * branch stamp.
 */
const TARGET_TABLES: Record<string, { table: string; stamps: string[] }> = {
  restaurantBillParts: { table: 'restaurant_bill_parts', stamps: ['branchId'] },
  restaurantBillPartLines: { table: 'restaurant_bill_part_lines', stamps: ['branchId'] },
  sales: { table: 'sales', stamps: ['branchId'] },
  heldSales: { table: 'held_sales', stamps: ['branchId'] },
  payments: { table: 'payments', stamps: ['branchId'] },
  refunds: { table: 'refunds', stamps: ['branchId'] },
  posOpeningEntries: { table: 'pos_opening_entries', stamps: ['branchId'] },
  posClosingEntries: { table: 'pos_closing_entries', stamps: ['branchId'] },
  stockMovements: { table: 'stock_movements', stamps: ['branchId'] },
  stockTransfers: { table: 'stock_transfers', stamps: ['fromBranchId', 'toBranchId'] },
  purchaseOrders: { table: 'purchase_orders', stamps: ['branchId'] },
  purchases: { table: 'purchases', stamps: ['branchId'] },
  workOrders: { table: 'work_orders', stamps: ['branchId'] },
  restaurantOrderItemVoids: { table: 'restaurant_order_item_voids', stamps: ['branchId'] },
  restaurantOrders: { table: 'restaurant_orders', stamps: ['branchId'] },
  appointments: { table: 'appointments', stamps: ['branchId'] },
  dayEndSessions: { table: 'day_end_sessions', stamps: ['branchId'] },
  warehouses: { table: 'warehouses', stamps: ['branchId'] },
  posOfflineCreditDecisions: { table: 'pos_offline_credit_decisions', stamps: ['branchId'] },
  posOfflineCreditAllocations: { table: 'pos_offline_credit_allocations', stamps: ['branchId'] },
  posOfflineActions: { table: 'pos_offline_actions', stamps: ['branchId'] },
  posOfflineReviews: { table: 'pos_offline_reviews', stamps: ['branchId'] },
  posOfflineActionEvents: { table: 'pos_offline_action_events', stamps: ['branchId'] },
  posProfiles: { table: 'pos_profiles', stamps: ['branchId'] },
}

interface WriterEntry {
  file: string
  table: string
  inserts: number
}

/**
 * The ratchet manifest: every file that inserts a branch-stamped table, with
 * the number of inserts it performs. A new file, a removed insert or a changed
 * count fails the ratchet until the manifest is updated on purpose.
 */
const EXPECTED_BRANCH_WRITERS: WriterEntry[] = [
  { file: 'src/app/api/appointments/[id]/route.ts', table: 'work_orders', inserts: 1 },
  { file: 'src/app/api/appointments/route.ts', table: 'appointments', inserts: 2 },
  { file: 'src/app/api/held-sales/route.ts', table: 'held_sales', inserts: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/convert/route.ts', table: 'work_orders', inserts: 1 },
  { file: 'src/app/api/kitchen-orders/[id]/route.ts', table: 'pos_offline_action_events', inserts: 1 },
  { file: 'src/app/api/layaways/[id]/complete/route.ts', table: 'payments', inserts: 1 },
  { file: 'src/app/api/layaways/[id]/complete/route.ts', table: 'sales', inserts: 1 },
  { file: 'src/app/api/layaways/[id]/complete/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/pos-opening-entries/[id]/close/route.ts', table: 'pos_closing_entries', inserts: 1 },
  { file: 'src/app/api/pos-opening-entries/route.ts', table: 'pos_opening_entries', inserts: 1 },
  { file: 'src/app/api/pos-profiles/route.ts', table: 'pos_profiles', inserts: 1 },
  { file: 'src/app/api/purchase-orders/[id]/create-invoice/route.ts', table: 'purchases', inserts: 1 },
  { file: 'src/app/api/purchase-orders/[id]/create-invoice/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/purchase-orders/[id]/receive/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/purchase-orders/route.ts', table: 'purchase_orders', inserts: 1 },
  { file: 'src/app/api/purchase-receipts/[id]/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts', table: 'purchase_orders', inserts: 1 },
  { file: 'src/app/api/purchases/[id]/return/route.ts', table: 'purchases', inserts: 1 },
  { file: 'src/app/api/purchases/[id]/return/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/purchases/[id]/route.ts', table: 'stock_movements', inserts: 2 },
  { file: 'src/app/api/purchases/route.ts', table: 'purchases', inserts: 1 },
  { file: 'src/app/api/restaurant-orders/[id]/route.ts', table: 'sales', inserts: 1 },
  { file: 'src/app/api/restaurant-orders/route.ts', table: 'restaurant_orders', inserts: 1 },
  { file: 'src/app/api/sales-orders/[id]/create-invoice/route.ts', table: 'sales', inserts: 1 },
  { file: 'src/app/api/sales-orders/[id]/create-invoice/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/sales/[id]/payments/route.ts', table: 'payments', inserts: 2 },
  { file: 'src/app/api/sales/[id]/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/sales/route.ts', table: 'payments', inserts: 2 },
  { file: 'src/app/api/sales/route.ts', table: 'refunds', inserts: 2 },
  { file: 'src/app/api/sales/route.ts', table: 'sales', inserts: 1 },
  { file: 'src/app/api/stock-adjustments/bulk/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/stock-takes/[id]/complete/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/stock-transfers/[id]/route.ts', table: 'stock_movements', inserts: 5 }, // QA #226: + the transit-loss adjustment of a short receipt
  { file: 'src/app/api/stock-transfers/route.ts', table: 'stock_transfers', inserts: 1 },
  { file: 'src/app/api/supplier-quotations/[id]/convert-to-po/route.ts', table: 'purchase_orders', inserts: 1 },
  { file: 'src/app/api/vehicle-sales/route.ts', table: 'payments', inserts: 1 },
  { file: 'src/app/api/vehicle-sales/route.ts', table: 'sales', inserts: 1 },
  { file: 'src/app/api/warehouses/[id]/stock/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/warehouses/route.ts', table: 'warehouses', inserts: 1 },
  { file: 'src/app/api/work-orders/[id]/invoice/route.ts', table: 'payments', inserts: 2 },
  { file: 'src/app/api/work-orders/[id]/invoice/route.ts', table: 'sales', inserts: 1 },
  { file: 'src/app/api/work-orders/[id]/invoice/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/work-orders/route.ts', table: 'work_orders', inserts: 1 },
  { file: 'src/lib/mobile/management-customers.ts', table: 'payments', inserts: 1 },
  { file: 'src/lib/mobile/management-stock.ts', table: 'stock_movements', inserts: 3 },
  { file: 'src/lib/mobile/management-stock.ts', table: 'stock_transfers', inserts: 1 },
  { file: 'src/lib/mobile/operation-confirm.ts', table: 'payments', inserts: 1 },
  { file: 'src/lib/mobile/operation-confirm.ts', table: 'sales', inserts: 1 },
  { file: 'src/lib/mobile/restaurant.ts', table: 'restaurant_orders', inserts: 1 },
  { file: 'src/lib/mobile/return-confirm.ts', table: 'payments', inserts: 1 },
  { file: 'src/lib/mobile/return-confirm.ts', table: 'refunds', inserts: 1 },
  { file: 'src/lib/mobile/return-confirm.ts', table: 'sales', inserts: 1 },
  { file: 'src/lib/mobile/services.ts', table: 'sales', inserts: 4 },
  { file: 'src/lib/mobile/services.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/lib/mobile/services.ts', table: 'work_orders', inserts: 1 },
  { file: 'src/lib/payments/gateways/tenant-sale-payment.ts', table: 'payments', inserts: 1 },
  // Fix round 2 moved the payment rows and the stock movements of a sale into
  // the shared finalisation (B9 P1): the POS sale route and the drawer settle
  // write them through the same module.
  // Fix round 4 (item 1): the collection of an invoice pins the money its
  // header carried as a row of its own, the way the payment route pins it.
  { file: 'src/lib/pos/offline/late.ts', table: 'pos_offline_action_events', inserts: 1 },
  { file: 'src/lib/pos/offline/orders.ts', table: 'restaurant_orders', inserts: 1 },
  { file: 'src/lib/pos/offline/pricing.ts', table: 'pos_offline_action_events', inserts: 1 },
  { file: 'src/lib/pos/offline/replay.ts', table: 'pos_offline_action_events', inserts: 1 },
  { file: 'src/lib/pos/offline/replay.ts', table: 'pos_offline_actions', inserts: 1 },
  { file: 'src/lib/pos/offline/replay.ts', table: 'pos_offline_reviews', inserts: 1 },
  { file: 'src/lib/pos/offline/review.ts', table: 'pos_offline_action_events', inserts: 4 },
  { file: 'src/lib/pos/offline/review.ts', table: 'pos_offline_credit_decisions', inserts: 1 },
  { file: 'src/lib/pos/offline/terminal.ts', table: 'pos_offline_action_events', inserts: 2 },
  { file: 'src/lib/pos/restaurant-bill-split-apply.ts', table: 'restaurant_bill_part_lines', inserts: 1 },
  { file: 'src/lib/pos/restaurant-bill-split-apply.ts', table: 'restaurant_bill_parts', inserts: 1 },
  { file: 'src/lib/pos/restaurant-kitchen.ts', table: 'restaurant_order_item_voids', inserts: 1 },
  { file: 'src/lib/pos/split-issuance.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/lib/sales/invoice-collection.ts', table: 'payments', inserts: 1 },
  { file: 'src/lib/sales/sale-finalisation.ts', table: 'payments', inserts: 1 },
  { file: 'src/lib/sales/sale-finalisation.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/lib/setup/create-seed-data.ts', table: 'pos_profiles', inserts: 2 },
  { file: 'src/lib/setup/create-seed-data.ts', table: 'warehouses', inserts: 3 },
  // Station 6.1 (UOM purchasing): both writers run under a tenant-filtered,
  // branch-authorized parent and matching warehouse branch, with explicit
  // branchId in values and in-file requireBranchAccess checks.
  { file: 'src/lib/uom/purchase-invoice.ts', table: 'purchases', inserts: 1 },
  { file: 'src/lib/uom/purchase-stock.ts', table: 'stock_movements', inserts: 3 },
]


/**
 * The paths that write as the system and not as a person.
 *
 * A system path sees every branch of the tenant, so there is no scope to
 * check against: the cron that expires the holds of every tenant and the
 * deletion of a whole tenant are not writes of a person.
 */
const SYSTEM_PATHS: ReadonlySet<string> = new Set([
  'src/app/api/cron/cleanup-held-sales/route.ts',
  'src/lib/billing/delete-tenant.ts',
])

interface MutationEntry {
  file: string
  table: string
  mutations: number
}

/**
 * The second manifest of the ratchet: every file that updates or deletes a
 * row of a branch-stamped table, with the number of mutations it performs.
 * A new file, a removed mutation or a changed count fails the ratchet until
 * the manifest is updated on purpose (station 1.9, K6).
 */
const EXPECTED_BRANCH_MUTATIONS: MutationEntry[] = [
  { file: 'src/app/api/accounting/payment-entries/[id]/cancel/route.ts', table: 'purchases', mutations: 1 },
  { file: 'src/app/api/accounting/payment-entries/[id]/cancel/route.ts', table: 'sales', mutations: 1 },
  { file: 'src/app/api/accounting/payment-reconciliation/reconcile/route.ts', table: 'purchases', mutations: 1 },
  { file: 'src/app/api/accounting/payment-reconciliation/reconcile/route.ts', table: 'sales', mutations: 1 },
  { file: 'src/app/api/accounting/payment-reconciliation/unreconcile/route.ts', table: 'purchases', mutations: 1 },
  { file: 'src/app/api/accounting/payment-reconciliation/unreconcile/route.ts', table: 'sales', mutations: 1 },
  // Station 0189: DELETE /api/accounting/tax-templates/[id] is a company-only
  // screen (requireCompanyScreen) that clears ON DELETE SET NULL references
  // atomically in global lock order before locking accounting_settings.
  { file: 'src/app/api/accounting/tax-templates/[id]/route.ts', table: 'purchaseOrders', mutations: 1 },
  { file: 'src/app/api/accounting/tax-templates/[id]/route.ts', table: 'purchases', mutations: 1 },
  { file: 'src/app/api/appointments/[id]/route.ts', table: 'appointments', mutations: 4 },
  { file: 'src/app/api/appointments/[id]/route.ts', table: 'workOrders', mutations: 1 },
  { file: 'src/app/api/branches/[id]/assignments/route.ts', table: 'posProfiles', mutations: 1 },
  { file: 'src/app/api/branches/[id]/assignments/route.ts', table: 'warehouses', mutations: 1 },
  { file: 'src/app/api/held-sales/[id]/route.ts', table: 'heldSales', mutations: 2 },
  { file: 'src/app/api/kitchen-orders/retractions/[id]/acknowledge/route.ts', table: 'restaurantOrderItemVoids', mutations: 1 },
  { file: 'src/app/api/pos-closing-entries/[id]/route.ts', table: 'posClosingEntries', mutations: 1 },
  { file: 'src/app/api/pos-closing-entries/[id]/route.ts', table: 'posOpeningEntries', mutations: 1 },
  { file: 'src/app/api/pos-opening-entries/[id]/close/route.ts', table: 'posOpeningEntries', mutations: 1 },
  { file: 'src/app/api/pos-opening-entries/[id]/route.ts', table: 'posOpeningEntries', mutations: 1 },
  { file: 'src/app/api/pos-opening-entries/route.ts', table: 'posProfiles', mutations: 1 },
  { file: 'src/app/api/pos-opening-entries/route.ts', table: 'warehouses', mutations: 1 },
  { file: 'src/app/api/pos-profiles/[id]/route.ts', table: 'posProfiles', mutations: 3 },
  { file: 'src/app/api/pos-profiles/route.ts', table: 'posProfiles', mutations: 1 },
  { file: 'src/app/api/purchase-orders/[id]/create-invoice/route.ts', table: 'purchaseOrders', mutations: 1 },
  { file: 'src/app/api/purchase-orders/[id]/items/[itemId]/route.ts', table: 'purchaseOrders', mutations: 1 },
  { file: 'src/app/api/purchase-orders/[id]/items/route.ts', table: 'purchaseOrders', mutations: 2 },
  { file: 'src/app/api/purchase-orders/[id]/receive/route.ts', table: 'purchaseOrders', mutations: 2 },
  { file: 'src/app/api/purchase-orders/[id]/route.ts', table: 'purchaseOrders', mutations: 2 },
  { file: 'src/app/api/purchase-orders/bulk-action/route.ts', table: 'purchaseOrders', mutations: 2 },
  { file: 'src/app/api/purchase-orders/route.ts', table: 'purchaseOrders', mutations: 2 },
  { file: 'src/app/api/purchase-receipts/[id]/route.ts', table: 'purchaseOrders', mutations: 1 },
  { file: 'src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts', table: 'purchaseOrders', mutations: 1 },
  { file: 'src/app/api/purchases/[id]/items/[itemId]/route.ts', table: 'purchases', mutations: 2 },
  { file: 'src/app/api/purchases/[id]/items/route.ts', table: 'purchases', mutations: 2 },
  { file: 'src/app/api/purchases/[id]/payments/route.ts', table: 'purchases', mutations: 1 },
  { file: 'src/app/api/purchases/[id]/route.ts', table: 'purchaseOrders', mutations: 1 },
  { file: 'src/app/api/purchases/[id]/route.ts', table: 'purchases', mutations: 4 },
  { file: 'src/app/api/purchases/route.ts', table: 'purchases', mutations: 1 },
  { file: 'src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/app/api/restaurant-orders/[id]/items/route.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/app/api/restaurant-orders/[id]/resume/route.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/app/api/restaurant-orders/[id]/route.ts', table: 'restaurantBillParts', mutations: 1 },
  { file: 'src/app/api/restaurant-orders/[id]/route.ts', table: 'restaurantOrders', mutations: 7 },
  { file: 'src/app/api/restaurant-orders/[id]/split/route.ts', table: 'restaurantBillParts', mutations: 2 },
  { file: 'src/app/api/restaurant-orders/[id]/split/route.ts', table: 'restaurantOrders', mutations: 3 },
  // The recovery of the tip of the invoice of the order writes the row of the
  // order again: the row is locked and checked against the scope of the person
  // before it is written.
  { file: 'src/app/api/restaurant-orders/route.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/app/api/sales/[id]/payments/route.ts', table: 'restaurantBillParts', mutations: 1 },
  { file: 'src/app/api/sales/[id]/payments/route.ts', table: 'sales', mutations: 1 },
  { file: 'src/app/api/sales/[id]/route.ts', table: 'payments', mutations: 1 },
  // Fix round 3 (MEDIUM): the void of the invoice of a completed table reopens
  // the order, so it can be invoiced again.
  { file: 'src/app/api/sales/[id]/route.ts', table: 'restaurantOrders', mutations: 2 },
  { file: 'src/app/api/sales/[id]/route.ts', table: 'sales', mutations: 1 },
  { file: 'src/app/api/sales/route.ts', table: 'heldSales', mutations: 1 },
  { file: 'src/app/api/sales/route.ts', table: 'restaurantBillParts', mutations: 1 },
  { file: 'src/app/api/sales/route.ts', table: 'restaurantOrders', mutations: 1 },
  // Station QA (layaway + returns, P3a): the return row that this same
  // transaction just inserted (in the branch the request was authorized for)
  // gets the method of its refund once the refund shares are known. The
  // update is filtered by the id of that new row and changes no branch.
  { file: 'src/app/api/sales/route.ts', table: 'sales', mutations: 1 },
  { file: 'src/app/api/sales/route.ts', table: 'workOrders', mutations: 1 },
  { file: 'src/app/api/stock-transfers/[id]/route.ts', table: 'stockTransfers', mutations: 8 },
  { file: 'src/app/api/warehouses/[id]/route.ts', table: 'posProfiles', mutations: 1 },
  { file: 'src/app/api/warehouses/[id]/route.ts', table: 'warehouses', mutations: 3 },
  { file: 'src/app/api/warehouses/route.ts', table: 'warehouses', mutations: 1 },
  { file: 'src/app/api/work-orders/[id]/invoice/route.ts', table: 'appointments', mutations: 1 },
  { file: 'src/app/api/work-orders/[id]/invoice/route.ts', table: 'workOrders', mutations: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'appointments', mutations: 4 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'payments', mutations: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'sales', mutations: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'workOrders', mutations: 2 },
  { file: 'src/lib/accounting/payment-entry.ts', table: 'purchases', mutations: 1 },
  { file: 'src/lib/accounting/payment-entry.ts', table: 'sales', mutations: 1 },
  { file: 'src/lib/mobile/management-customers.ts', table: 'sales', mutations: 1 },
  // The mobile restaurant adapter writes the shared order through the same
  // writers the web routes use: the priced header of a create, the delivery
  // step and the two writes of a split confirmation (version, then split).
  { file: 'src/lib/mobile/restaurant.ts', table: 'restaurantOrders', mutations: 4 },
  { file: 'src/lib/mobile/services.ts', table: 'workOrders', mutations: 2 },
  // The payment of the customer is applied to the sale: the sale is paid in
  // the same transaction as the payment row.
  { file: 'src/lib/payments/gateways/tenant-sale-payment.ts', table: 'sales', mutations: 1 },
  { file: 'src/lib/pos/delivery/acceptance.ts', table: 'restaurantOrders', mutations: 2 },
  // Fix round 3 (HIGH-1, HIGH-3): the collection of the balance of an invoice
  // writes the invoice it collects on.
  { file: 'src/lib/pos/offline/cash-guard.ts', table: 'posOfflineActions', mutations: 1 },
  { file: 'src/lib/pos/offline/cash-guard.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/lib/pos/offline/late.ts', table: 'posOfflineActions', mutations: 2 },
  { file: 'src/lib/pos/offline/late.ts', table: 'posOfflineReviews', mutations: 2 },
  { file: 'src/lib/pos/offline/late.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/lib/pos/offline/orders.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/lib/pos/offline/replay.ts', table: 'posOfflineActions', mutations: 8 },
  { file: 'src/lib/pos/offline/review.ts', table: 'posOfflineActions', mutations: 6 },
  { file: 'src/lib/pos/offline/review.ts', table: 'posOfflineReviews', mutations: 4 },
  { file: 'src/lib/pos/offline/review.ts', table: 'restaurantOrders', mutations: 5 },
  { file: 'src/lib/pos/offline/settlement.ts', table: 'sales', mutations: 1 },
  { file: 'src/lib/pos/offline/terminal.ts', table: 'posOfflineActions', mutations: 1 },
  { file: 'src/lib/pos/offline/terminal.ts', table: 'posOfflineReviews', mutations: 1 },
  { file: 'src/lib/pos/restaurant-bill-void-split.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/lib/pos/restaurant-kitchen.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/lib/pos/restaurant-service-removal.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/lib/pos/split-terminal.ts', table: 'restaurantBillParts', mutations: 1 },
  { file: 'src/lib/pos/split-terminal.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/lib/sales/invoice-collection.ts', table: 'sales', mutations: 1 },
  { file: 'src/lib/setup/create-seed-data.ts', table: 'posProfiles', mutations: 2 },
  { file: 'src/lib/setup/create-seed-data.ts', table: 'warehouses', mutations: 1 },
  // Station 6.1 (018 T067/T069): consumeLockedHeldSale locks and deletes one
  // tenant-filtered hold row with in-file requireBranchAccess check.
  { file: 'src/lib/uom/holds.ts', table: 'heldSales', mutations: 1 },
  // Station 6.1 (UOM purchasing): all mutations run on tenant-filtered rows
  // under branch-authorized parents with in-file requireBranchAccess checks.
  { file: 'src/lib/uom/purchase-invoice.ts', table: 'purchases', mutations: 2 },
  { file: 'src/lib/uom/purchase.ts', table: 'purchaseOrders', mutations: 1 },
  { file: 'src/lib/uom/receiving.ts', table: 'purchaseOrders', mutations: 1 },
  { file: 'src/lib/work-orders/server-totals.ts', table: 'workOrders', mutations: 1 },
]

/**
 * The child tables of appendix B (station 1.9b, backlog 8): a row of one of
 * them carries no branch of its own and reaches a branch through a parent or
 * a warehouse. The ratchet covers them the way it covers the stamped tables:
 * a new writer, a removed write or a changed count fails until the manifest
 * is updated on purpose.
 */
const CHILD_TABLES: ReadonlySet<string> = new Set(BRANCH_CHILD_TABLES)

interface ChildEntry {
  file: string
  table: string
  count: number
}

/* CHILD-MANIFEST-BEGIN */
const EXPECTED_CHILD_WRITERS: ChildEntry[] = [
  { file: 'src/app/api/accounting/dunnings/route.ts', table: 'dunnings', count: 1 },
  { file: 'src/app/api/appointments/[id]/route.ts', table: 'workOrderServices', count: 1 },
  { file: 'src/app/api/commissions/calculate/route.ts', table: 'commissions', count: 1 },
  { file: 'src/app/api/dealer-allocations/route.ts', table: 'dealerAllocations', count: 1 },
  { file: 'src/app/api/dealer-payments/route.ts', table: 'dealerPayments', count: 1 },
  { file: 'src/app/api/dealers/route.ts', table: 'dealers', count: 1 },
  { file: 'src/app/api/gift-cards/[id]/redeem/route.ts', table: 'giftCardTransactions', count: 1 },
  { file: 'src/app/api/gift-cards/[id]/reload/route.ts', table: 'giftCardTransactions', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/apply-template/route.ts', table: 'insuranceEstimateItems', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/convert/route.ts', table: 'workOrderParts', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/convert/route.ts', table: 'workOrderServices', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/items/route.ts', table: 'insuranceEstimateItems', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/revise/route.ts', table: 'insuranceEstimateRevisions', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/submit/route.ts', table: 'insuranceEstimateRevisions', count: 1 },
  { file: 'src/app/api/insurance-estimates/route.ts', table: 'insuranceEstimateItems', count: 1 },
  { file: 'src/app/api/insurance-estimates/route.ts', table: 'insuranceEstimates', count: 1 },
  { file: 'src/app/api/items/[id]/batches/route.ts', table: 'itemBatches', count: 1 },
  { file: 'src/app/api/items/[id]/serial-numbers/route.ts', table: 'itemSerialNumbers', count: 1 },
  { file: 'src/app/api/items/[id]/serial-numbers/route.ts', table: 'serialNumberMovements', count: 1 },
  { file: 'src/app/api/items/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/layaways/[id]/complete/route.ts', table: 'saleItems', count: 1 },
  { file: 'src/app/api/layaways/[id]/payments/route.ts', table: 'layawayPayments', count: 1 },
  { file: 'src/app/api/layaways/route.ts', table: 'layawayItems', count: 1 },
  { file: 'src/app/api/layaways/route.ts', table: 'layawayPayments', count: 1 },
  { file: 'src/app/api/pos-opening-entries/[id]/close/route.ts', table: 'posClosingReconciliation', count: 1 },
  { file: 'src/app/api/pos-opening-entries/route.ts', table: 'posOpeningBalances', count: 1 },
  { file: 'src/app/api/pos-profiles/[id]/item-groups/route.ts', table: 'posProfileItemGroups', count: 2 },
  { file: 'src/app/api/pos-profiles/[id]/payment-methods/route.ts', table: 'posProfilePaymentMethods', count: 1 },
  { file: 'src/app/api/pos-profiles/[id]/route.ts', table: 'posProfileItemGroups', count: 1 },
  { file: 'src/app/api/pos-profiles/[id]/route.ts', table: 'posProfilePaymentMethods', count: 1 },
  { file: 'src/app/api/pos-profiles/[id]/route.ts', table: 'posProfileUsers', count: 1 },
  { file: 'src/app/api/pos-profiles/[id]/users/route.ts', table: 'posProfileUsers', count: 2 },
  { file: 'src/app/api/pos-profiles/route.ts', table: 'posProfilePaymentMethods', count: 1 },
  { file: 'src/app/api/pos-profiles/route.ts', table: 'posProfileUsers', count: 1 },
  { file: 'src/app/api/purchase-orders/[id]/create-invoice/route.ts', table: 'purchaseItems', count: 1 },
  { file: 'src/app/api/purchase-orders/[id]/create-invoice/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/purchase-orders/[id]/items/route.ts', table: 'purchaseOrderItems', count: 1 },
  { file: 'src/app/api/purchase-orders/[id]/receive/route.ts', table: 'purchaseReceipts', count: 1 },
  { file: 'src/app/api/purchase-orders/[id]/receive/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/purchase-orders/route.ts', table: 'purchaseOrderItems', count: 1 },
  { file: 'src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts', table: 'purchaseOrderItems', count: 1 },
  { file: 'src/app/api/purchase-requisitions/[id]/items/route.ts', table: 'purchaseRequisitionItems', count: 1 },
  { file: 'src/app/api/purchase-requisitions/route.ts', table: 'purchaseRequisitionItems', count: 1 },
  { file: 'src/app/api/purchases/[id]/items/route.ts', table: 'purchaseItems', count: 1 },
  { file: 'src/app/api/purchases/[id]/payments/route.ts', table: 'purchasePayments', count: 1 },
  { file: 'src/app/api/purchases/[id]/return/route.ts', table: 'purchaseItems', count: 1 },
  { file: 'src/app/api/purchases/[id]/return/route.ts', table: 'serialNumberMovements', count: 1 },
  { file: 'src/app/api/purchases/[id]/route.ts', table: 'itemSerialNumbers', count: 1 },
  { file: 'src/app/api/purchases/[id]/route.ts', table: 'serialNumberMovements', count: 1 },
  { file: 'src/app/api/purchases/[id]/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/purchases/route.ts', table: 'purchaseItems', count: 1 },
  { file: 'src/app/api/reservations/route.ts', table: 'reservations', count: 1 },
  { file: 'src/app/api/restaurant-orders/[id]/route.ts', table: 'saleItems', count: 2 },
  { file: 'src/app/api/restaurant-tables/merge/route.ts', table: 'tableGroupMembers', count: 1 },
  { file: 'src/app/api/sales-orders/[id]/create-invoice/route.ts', table: 'saleItems', count: 1 },
  { file: 'src/app/api/sales-orders/[id]/route.ts', table: 'salesOrderItems', count: 1 },
  { file: 'src/app/api/sales-orders/route.ts', table: 'salesOrderItems', count: 1 },
  { file: 'src/app/api/sales-orders/route.ts', table: 'salesOrders', count: 1 },
  { file: 'src/app/api/sales/[id]/payment-link/route.ts', table: 'gatewayTransactions', count: 1 },
  { file: 'src/app/api/sales/[id]/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/sales/route.ts', table: 'giftCardTransactions', count: 1 },
  // The four rows of the sale route: the points a sale redeems, the points it
  // earns, and the two rows of a return against it (the points it earned that
  // are reversed and the points it redeemed that are restored).
  { file: 'src/app/api/sales/route.ts', table: 'loyaltyTransactions', count: 4 },
  { file: 'src/app/api/sales/route.ts', table: 'saleItems', count: 3 },
  { file: 'src/app/api/stock-takes/route.ts', table: 'stockTakeItems', count: 1 },
  { file: 'src/app/api/stock-takes/route.ts', table: 'stockTakes', count: 1 },
  { file: 'src/app/api/stock-transfers/[id]/route.ts', table: 'stockTransferItems', count: 1 },
  { file: 'src/app/api/stock-transfers/[id]/route.ts', table: 'warehouseStock', count: 2 },
  { file: 'src/app/api/stock-transfers/route.ts', table: 'stockTransferItems', count: 1 },
  { file: 'src/app/api/supplier-quotations/[id]/convert-to-po/route.ts', table: 'purchaseOrderItems', count: 1 },
  { file: 'src/app/api/supplier-quotations/[id]/items/route.ts', table: 'supplierQuotationItems', count: 1 },
  { file: 'src/app/api/supplier-quotations/route.ts', table: 'supplierQuotationItems', count: 1 },
  { file: 'src/app/api/supplier-quotations/route.ts', table: 'supplierQuotations', count: 1 },
  { file: 'src/app/api/trade-ins/[id]/route.ts', table: 'vehicleInventory', count: 1 },
  { file: 'src/app/api/trade-ins/route.ts', table: 'tradeInVehicles', count: 1 },
  { file: 'src/app/api/users/[id]/warehouses/route.ts', table: 'userWarehouses', count: 1 },
  { file: 'src/app/api/vehicle-imports/route.ts', table: 'vehicleImports', count: 1 },
  { file: 'src/app/api/vehicle-inventory/route.ts', table: 'vehicleInventory', count: 1 },
  { file: 'src/app/api/vehicle-sales/route.ts', table: 'vehicleSaleDetails', count: 1 },
  { file: 'src/app/api/vehicle-warranties/route.ts', table: 'vehicleWarranties', count: 1 },
  { file: 'src/app/api/warehouses/[id]/stock/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/work-orders/[id]/inspections/route.ts', table: 'vehicleInspections', count: 1 },
  { file: 'src/app/api/work-orders/[id]/invoice/route.ts', table: 'saleItems', count: 2 },
  { file: 'src/app/api/work-orders/[id]/parts/route.ts', table: 'workOrderParts', count: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'workOrderAssignmentHistory', count: 1 },
  { file: 'src/app/api/work-orders/[id]/services/route.ts', table: 'workOrderServices', count: 1 },
  { file: 'src/app/api/work-orders/route.ts', table: 'workOrderParts', count: 1 },
  { file: 'src/app/api/work-orders/route.ts', table: 'workOrderServices', count: 1 },
  { file: 'src/lib/accounting/void-sale-loyalty.ts', table: 'loyaltyTransactions', count: 1 },
  { file: 'src/lib/appointments/booking/create.ts', table: 'serviceAppointmentLines', count: 1 },
  // Station 4.11: the payment link of a deposit is a child row of the deposit,
  // and the appointment is its stamped parent: the branch of the parent is
  // checked with the scope of the person before the row is written.
  { file: 'src/lib/appointments/deposits/payment-link.ts', table: 'gatewayTransactions', count: 1 },
  { file: 'src/lib/inventory/serial-numbers.ts', table: 'serialNumberMovements', count: 3 },
  { file: 'src/lib/leave/notices.ts', table: 'leaveDecisionNotices', count: 1 },
  { file: 'src/lib/mobile/management-stock.ts', table: 'stockTakeItems', count: 1 },
  { file: 'src/lib/mobile/management-stock.ts', table: 'stockTakes', count: 1 },
  { file: 'src/lib/mobile/management-stock.ts', table: 'stockTransferItems', count: 1 },
  { file: 'src/lib/mobile/management-stock.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/lib/mobile/operation-confirm.ts', table: 'saleItems', count: 1 },
  { file: 'src/lib/mobile/return-confirm.ts', table: 'saleItems', count: 1 },
  { file: 'src/lib/mobile/services.ts', table: 'saleItems', count: 4 },
  { file: 'src/lib/mobile/services.ts', table: 'serviceAppointmentLines', count: 2 },
  { file: 'src/lib/mobile/services.ts', table: 'vehicleSaleDetails', count: 1 },
  { file: 'src/lib/mobile/services.ts', table: 'workOrderParts', count: 1 },
  { file: 'src/lib/mobile/services.ts', table: 'workOrderServices', count: 1 },
  // Fix round 2 moved the stock of a sale into the shared finalisation (B9 P1).
  { file: 'src/lib/pos/restaurant-kitchen.ts', table: 'kitchenOrderItems', count: 2 },
  { file: 'src/lib/pos/restaurant-kitchen.ts', table: 'kitchenOrders', count: 2 },
  { file: 'src/lib/sales/sale-finalisation.ts', table: 'warehouseStock', count: 1 },
  // Station 6.1 (UOM purchasing): child rows belong to tenant-filtered,
  // branch-authorized purchase orders/invoices and matching warehouses with
  // in-file requireBranchAccess checks.
  { file: 'src/lib/uom/purchase-invoice.ts', table: 'purchaseItems', count: 2 },
  { file: 'src/lib/uom/purchase-stock.ts', table: 'itemSerialNumbers', count: 1 },
  { file: 'src/lib/uom/purchase-stock.ts', table: 'serialNumberMovements', count: 3 },
  { file: 'src/lib/uom/purchase-stock.ts', table: 'warehouseStock', count: 2 },
  { file: 'src/lib/uom/receiving.ts', table: 'purchaseReceipts', count: 1 },
]
const EXPECTED_CHILD_MUTATIONS: ChildEntry[] = [
  { file: 'src/app/api/accounting/dunnings/[id]/route.ts', table: 'dunnings', count: 1 },
  // Station 0189: DELETE /api/accounting/tax-templates/[id] clears these
  // ON DELETE SET NULL references under requireCompanyScreen before locking
  // accounting_settings, tax_templates, and tenant_usage.
  { file: 'src/app/api/accounting/tax-templates/[id]/route.ts', table: 'insuranceEstimates', count: 1 },
  { file: 'src/app/api/accounting/tax-templates/[id]/route.ts', table: 'salesOrders', count: 1 },
  { file: 'src/app/api/accounting/tax-templates/[id]/route.ts', table: 'supplierQuotations', count: 1 },
  { file: 'src/app/api/commission-payouts/[id]/route.ts', table: 'commissions', count: 2 },
  { file: 'src/app/api/commission-payouts/route.ts', table: 'commissions', count: 1 },
  { file: 'src/app/api/commissions/[id]/route.ts', table: 'commissions', count: 1 },
  { file: 'src/app/api/dealer-allocations/[id]/route.ts', table: 'dealerAllocations', count: 1 },
  { file: 'src/app/api/dealer-payments/[id]/confirm/route.ts', table: 'dealerPayments', count: 1 },
  { file: 'src/app/api/dealer-payments/[id]/route.ts', table: 'dealerPayments', count: 1 },
  { file: 'src/app/api/dealer-payments/route.ts', table: 'dealers', count: 1 },
  { file: 'src/app/api/dealers/[id]/route.ts', table: 'dealers', count: 2 },
  { file: 'src/app/api/insurance-estimates/[id]/apply-template/route.ts', table: 'insuranceEstimates', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/convert/route.ts', table: 'insuranceEstimateItems', count: 7 },
  { file: 'src/app/api/insurance-estimates/[id]/convert/route.ts', table: 'insuranceEstimates', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/items/route.ts', table: 'insuranceEstimateItems', count: 2 },
  { file: 'src/app/api/insurance-estimates/[id]/items/route.ts', table: 'insuranceEstimates', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/review/route.ts', table: 'insuranceEstimateItems', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/review/route.ts', table: 'insuranceEstimates', count: 2 },
  { file: 'src/app/api/insurance-estimates/[id]/revise/route.ts', table: 'insuranceEstimateItems', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/revise/route.ts', table: 'insuranceEstimates', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/route.ts', table: 'insuranceEstimateAttachments', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/route.ts', table: 'insuranceEstimateItems', count: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/route.ts', table: 'insuranceEstimates', count: 2 },
  { file: 'src/app/api/insurance-estimates/[id]/submit/route.ts', table: 'insuranceEstimates', count: 1 },
  { file: 'src/app/api/item-batches/[id]/route.ts', table: 'itemBatches', count: 1 },
  // First manual print stamps the batch only after checking its scoped parent and output mode.
  { file: 'src/app/api/kitchen-orders/[id]/print/route.ts', table: 'kitchenOrders', count: 1 },
  { file: 'src/app/api/kitchen-orders/[id]/route.ts', table: 'kitchenOrders', count: 2 },
  { file: 'src/app/api/layaways/[id]/complete/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/layaways/[id]/route.ts', table: 'layawayItems', count: 1 },
  { file: 'src/app/api/layaways/[id]/route.ts', table: 'layawayPayments', count: 1 },
  { file: 'src/app/api/pos-closing-entries/[id]/route.ts', table: 'posClosingReconciliation', count: 1 },
  { file: 'src/app/api/pos-profiles/[id]/item-groups/route.ts', table: 'posProfileItemGroups', count: 2 },
  { file: 'src/app/api/pos-profiles/[id]/payment-methods/route.ts', table: 'posProfilePaymentMethods', count: 1 },
  { file: 'src/app/api/pos-profiles/[id]/route.ts', table: 'posProfileItemGroups', count: 1 },
  { file: 'src/app/api/pos-profiles/[id]/route.ts', table: 'posProfilePaymentMethods', count: 1 },
  { file: 'src/app/api/pos-profiles/[id]/route.ts', table: 'posProfileUsers', count: 1 },
  { file: 'src/app/api/pos-profiles/[id]/users/route.ts', table: 'posProfileUsers', count: 5 },
  { file: 'src/app/api/purchase-orders/[id]/create-invoice/route.ts', table: 'purchaseOrderItems', count: 1 },
  { file: 'src/app/api/purchase-orders/[id]/create-invoice/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/purchase-orders/[id]/items/[itemId]/route.ts', table: 'purchaseOrderItems', count: 2 },
  // Station 6.1: POST duplicate-line merge update removed; PUT update + DELETE remain under scoped locked PO.
  { file: 'src/app/api/purchase-orders/[id]/items/route.ts', table: 'purchaseOrderItems', count: 2 },
  { file: 'src/app/api/purchase-orders/[id]/receive/route.ts', table: 'purchaseOrderItems', count: 1 },
  { file: 'src/app/api/purchase-orders/[id]/receive/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/purchase-orders/[id]/route.ts', table: 'purchaseOrderItems', count: 1 },
  { file: 'src/app/api/purchase-orders/bulk-action/route.ts', table: 'purchaseOrderItems', count: 1 },
  { file: 'src/app/api/purchase-receipts/[id]/route.ts', table: 'purchaseOrderItems', count: 1 },
  { file: 'src/app/api/purchase-receipts/[id]/route.ts', table: 'purchaseReceipts', count: 1 },
  { file: 'src/app/api/purchase-receipts/[id]/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts', table: 'purchaseRequisitionItems', count: 1 },
  { file: 'src/app/api/purchase-requisitions/[id]/items/route.ts', table: 'purchaseRequisitionItems', count: 1 },
  { file: 'src/app/api/purchases/[id]/items/[itemId]/route.ts', table: 'purchaseItems', count: 2 },
  { file: 'src/app/api/purchases/[id]/items/route.ts', table: 'purchaseItems', count: 1 },
  { file: 'src/app/api/purchases/[id]/return/route.ts', table: 'itemSerialNumbers', count: 1 },
  { file: 'src/app/api/purchases/[id]/return/route.ts', table: 'warehouseStock', count: 1 },
  // Station 6.1: PUT submit updates structured purchaseItems (under scoped locked purchase) + DELETE.
  { file: 'src/app/api/purchases/[id]/route.ts', table: 'purchaseItems', count: 2 },
  { file: 'src/app/api/purchases/[id]/route.ts', table: 'purchaseOrderItems', count: 1 },
  { file: 'src/app/api/purchases/[id]/route.ts', table: 'warehouseStock', count: 2 },
  { file: 'src/app/api/reservations/[id]/route.ts', table: 'reservations', count: 2 },
  { file: 'src/app/api/sales-orders/[id]/create-invoice/route.ts', table: 'salesOrderItems', count: 1 },
  { file: 'src/app/api/sales-orders/[id]/create-invoice/route.ts', table: 'salesOrders', count: 1 },
  { file: 'src/app/api/sales-orders/[id]/create-invoice/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/sales-orders/[id]/route.ts', table: 'salesOrderItems', count: 2 },
  { file: 'src/app/api/sales-orders/[id]/route.ts', table: 'salesOrders', count: 2 },
  { file: 'src/app/api/sales-orders/route.ts', table: 'salesOrders', count: 2 },
  { file: 'src/app/api/sales/[id]/payment-link/route.ts', table: 'gatewayTransactions', count: 5 },
  { file: 'src/app/api/sales/[id]/route.ts', table: 'salesOrderItems', count: 1 },
  { file: 'src/app/api/sales/[id]/route.ts', table: 'salesOrders', count: 1 },
  { file: 'src/app/api/sales/[id]/route.ts', table: 'warehouseStock', count: 3 },
  { file: 'src/app/api/sales/route.ts', table: 'saleItems', count: 1 },
  { file: 'src/app/api/serial-numbers/[id]/route.ts', table: 'itemSerialNumbers', count: 1 },
  { file: 'src/app/api/stock-adjustments/bulk/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/stock-takes/[id]/complete/route.ts', table: 'stockTakes', count: 1 },
  { file: 'src/app/api/stock-takes/[id]/complete/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/stock-takes/[id]/items/route.ts', table: 'stockTakeItems', count: 1 },
  { file: 'src/app/api/stock-takes/[id]/items/route.ts', table: 'stockTakes', count: 1 },
  { file: 'src/app/api/stock-takes/[id]/route.ts', table: 'stockTakes', count: 2 },
  { file: 'src/app/api/stock-transfers/[id]/route.ts', table: 'stockTransferItems', count: 4 },
  { file: 'src/app/api/stock-transfers/[id]/route.ts', table: 'warehouseStock', count: 6 },
  { file: 'src/app/api/supplier-quotations/[id]/convert-to-po/route.ts', table: 'supplierQuotations', count: 1 },
  { file: 'src/app/api/supplier-quotations/[id]/items/route.ts', table: 'supplierQuotations', count: 1 },
  { file: 'src/app/api/supplier-quotations/[id]/route.ts', table: 'supplierQuotations', count: 2 },
  { file: 'src/app/api/supplier-quotations/route.ts', table: 'supplierQuotations', count: 1 },
  { file: 'src/app/api/trade-ins/[id]/route.ts', table: 'tradeInVehicles', count: 2 },
  { file: 'src/app/api/users/[id]/warehouses/route.ts', table: 'userWarehouses', count: 1 },
  { file: 'src/app/api/vehicle-expenses/[id]/route.ts', table: 'vehicleInventory', count: 1 },
  { file: 'src/app/api/vehicle-expenses/route.ts', table: 'vehicleInventory', count: 1 },
  { file: 'src/app/api/vehicle-imports/[id]/calculate-tax/route.ts', table: 'vehicleImports', count: 1 },
  { file: 'src/app/api/vehicle-imports/[id]/route.ts', table: 'vehicleImports', count: 2 },
  { file: 'src/app/api/vehicle-inventory/[id]/route.ts', table: 'vehicleInventory', count: 2 },
  { file: 'src/app/api/vehicle-sales/[id]/route.ts', table: 'vehicleSaleDetails', count: 2 },
  { file: 'src/app/api/vehicle-sales/route.ts', table: 'tradeInVehicles', count: 1 },
  { file: 'src/app/api/vehicle-sales/route.ts', table: 'vehicleInventory', count: 1 },
  { file: 'src/app/api/vehicle-warranties/[id]/route.ts', table: 'vehicleWarranties', count: 2 },
  { file: 'src/app/api/warehouses/[id]/route.ts', table: 'userWarehouses', count: 1 },
  { file: 'src/app/api/warehouses/[id]/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/warehouses/[id]/stock/route.ts', table: 'warehouseStock', count: 2 },
  { file: 'src/app/api/work-orders/[id]/inspections/[inspectionId]/route.ts', table: 'vehicleInspections', count: 2 },
  { file: 'src/app/api/work-orders/[id]/invoice/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/work-orders/[id]/parts/route.ts', table: 'workOrderParts', count: 3 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'insuranceEstimateItems', count: 2 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'insuranceEstimates', count: 5 },
  // Spec 007 CB-R3-04: the delete of a draft work order removes its children
  // after the branch of the locked work order passed requireBranchAccess.
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'vehicleInspections', count: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'warehouseStock', count: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'workOrderAssignmentHistory', count: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'workOrderParts', count: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'workOrderServices', count: 1 },
  { file: 'src/app/api/work-orders/[id]/services/route.ts', table: 'workOrderServices', count: 2 },
  // Station 4.11: the attempt of a deposit is a child row of the deposit, and
  // the deposit is a child row of the appointment: the branch of the stamped
  // parent is checked with the scope of the person before the row is written.
  { file: 'src/lib/appointments/deposits/checkout.ts', table: 'gatewayTransactions', count: 1 },
  { file: 'src/lib/appointments/deposits/collection.ts', table: 'gatewayTransactions', count: 1 },
  { file: 'src/lib/appointments/deposits/exceptions.ts', table: 'gatewayTransactions', count: 1 },
  { file: 'src/lib/appointments/deposits/noshow.ts', table: 'gatewayTransactions', count: 1 },
  { file: 'src/lib/appointments/deposits/payment-link.ts', table: 'gatewayTransactions', count: 1 },
  { file: 'src/lib/appointments/deposits/refunds.ts', table: 'gatewayTransactions', count: 1 },
  { file: 'src/lib/inventory/serial-numbers.ts', table: 'itemSerialNumbers', count: 2 },
  { file: 'src/lib/mobile/management-stock.ts', table: 'warehouseStock', count: 3 },
  { file: 'src/lib/mobile/services.ts', table: 'serviceAppointmentLines', count: 1 },
  { file: 'src/lib/mobile/services.ts', table: 'vehicleInventory', count: 1 },
  { file: 'src/lib/mobile/services.ts', table: 'warehouseStock', count: 1 },
  // The other open links of the sale are suspended when the money of one of
  // its links was taken and is not settled: a sale is paid once, and the
  // links are children of the sale, so the branch of the sale is read in the
  // same transaction and checked (station 1.9b, backlog 8).
  { file: 'src/lib/payments/gateways/tenant-sale-payment.ts', table: 'gatewayTransactions', count: 4 },
  // Fix round 2 moved the stock of a sale into the shared finalisation (B9 P1).
  { file: 'src/lib/pos/offline/replay.ts', table: 'kitchenOrders', count: 1 },
  { file: 'src/lib/pos/restaurant-kitchen.ts', table: 'kitchenOrderItems', count: 4 },
  { file: 'src/lib/pos/restaurant-kitchen.ts', table: 'kitchenOrders', count: 5 },
  { file: 'src/lib/pos/split-issuance.ts', table: 'warehouseStock', count: 2 },
  { file: 'src/lib/restaurant/customer-display/collection.ts', table: 'kitchenOrders', count: 1 },
  { file: 'src/lib/sales/sale-finalisation.ts', table: 'warehouseStock', count: 1 },
  // Station 6.1 (UOM purchasing): child mutations run on tenant-filtered rows
  // under branch-authorized parents with in-file requireBranchAccess checks.
  { file: 'src/lib/uom/purchase-invoice.ts', table: 'purchaseItems', count: 1 },
  { file: 'src/lib/uom/purchase-stock.ts', table: 'itemSerialNumbers', count: 2 },
  { file: 'src/lib/uom/purchase-stock.ts', table: 'warehouseStock', count: 3 },
  { file: 'src/lib/uom/purchase.ts', table: 'purchaseOrderItems', count: 1 },
  { file: 'src/lib/uom/receiving.ts', table: 'purchaseOrderItems', count: 1 },
  { file: 'src/lib/uom/sales-order-reservations.ts', table: 'warehouseStock', count: 2 },
]
/* CHILD-MANIFEST-END */

/**
 * The paths that write a child row without a person of a company behind them:
 * the system route groups of the enumeration, and the library paths that run
 * for the system (the deletion of a tenant, the seed data and the gateway
 * webhooks).
 */
const CHILD_SYSTEM_PATH_PREFIXES: readonly string[] = [
  'src/app/api/sys-control/',
  'src/app/api/account/',
  'src/app/api/billing/',
  'src/app/api/cron/',
  'src/app/api/c/',
  'src/app/api/auth/',
  'src/app/api/payments/',
  'src/app/api/client-errors/',
  'src/app/api/public/',
]

const CHILD_SYSTEM_PATHS: ReadonlySet<string> = new Set([
  'src/lib/appointments/booking/cleanup.ts',
  'src/lib/billing/delete-tenant.ts',
  // Platform subscription checkout (no company person, no branch).
  'src/lib/billing/pending-checkout.ts',
  'src/lib/billing/pending-checkout-guard.ts',
  'src/lib/setup/create-seed-data.ts',
  'src/lib/payments/gateways/provider-check.ts',
  'src/lib/payments/gateways/webhook.ts',
  // Station 4.11: the expiry of the unpaid deposit links and the capture of a
  // provider are the work of the system: no person of a company is behind
  // them, so there is no branch scope to check them against.
  'src/lib/appointments/deposits/work.ts',
  'src/lib/payments/gateways/tenant-deposit-payment.ts',
])

function isChildSystemPath(relPath: string): boolean {
  return (
    CHILD_SYSTEM_PATHS.has(relPath) ||
    CHILD_SYSTEM_PATH_PREFIXES.some((prefix) => relPath.startsWith(prefix))
  )
}

function discoverChild(kind: 'insert' | 'mutation'): ChildEntry[] {
  const entries: ChildEntry[] = []

  for (const root of SCAN_ROOTS) {
    const rootDir = path.join(REPO_ROOT, root)
    if (!fs.existsSync(rootDir)) continue

    for (const filePath of collectSourceFiles(rootDir)) {
      const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
      if (isChildSystemPath(relPath)) continue

      const content = fs.readFileSync(filePath, 'utf8')
      const pattern = kind === 'insert' ? INSERT_PATTERN : MUTATION_PATTERN
      pattern.lastIndex = 0

      let match: RegExpExecArray | null
      while ((match = pattern.exec(content)) !== null) {
        const identifier = kind === 'insert' ? match[1] : match[2]
        if (!CHILD_TABLES.has(identifier)) continue

        const existing = entries.find(
          (entry) => entry.file === relPath && entry.table === identifier,
        )
        if (existing) existing.count += 1
        else entries.push({ file: relPath, table: identifier, count: 1 })
      }
    }
  }

  entries.sort((a, b) => (a.file === b.file ? a.table.localeCompare(b.table) : a.file.localeCompare(b.file)))
  return entries
}

function compareChild(expected: ChildEntry[], discovered: ChildEntry[]): string[] {
  const problems: string[] = []

  for (const entry of discovered) {
    const match = expected.find((item) => item.file === entry.file && item.table === entry.table)
    if (!match) {
      problems.push(`New child-table writer not in the manifest: ${entry.file} -> ${entry.table}`)
      continue
    }
    if (match.count !== entry.count) {
      problems.push(
        `Count changed for ${entry.file} -> ${entry.table}: manifest ${match.count}, found ${entry.count}`,
      )
    }
  }

  for (const entry of expected) {
    const match = discovered.find((item) => item.file === entry.file && item.table === entry.table)
    if (!match) {
      problems.push(`Stale manifest entry, no write found: ${entry.file} -> ${entry.table}`)
    }
  }

  return problems
}

/** The scope calls that prove a writer of a child row checked the branch. */
const CHILD_SCOPE_CHECK_MARKERS = [
  'requireBranchAccess(',
  'assertRowInScope(',
  'assertRowFoundInScope(',
  'visibleRow(',
  'warehouseBranchFilter(',
  'branchFilterAny(',
  'requireCompanyScreen(',
  'requireCompanyScope(',
]

const MUTATION_PATTERN = /\.(update|delete)\(\s*([A-Za-z_][A-Za-z0-9_]*)/g

/**
 * The calls that check the branch of a row against the scope of the person.
 * A writer that has none of them writes a branch it may not write.
 */
const SCOPE_CHECK_MARKERS = [
  'requireBranchAccess(',
  'assertRowInScope(',
  'assertRowFoundInScope(',
  'visibleRow(',
  'requireCompanyScreen(',
]

const INSERT_PATTERN = /\.insert\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)/g
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs']

/** The text between `values(` and its matching closing parenthesis. */
function valuesPayload(content: string, insertIndex: number): string {
  const valuesIndex = content.indexOf('.values(', insertIndex)
  if (valuesIndex === -1) return ''
  const open = content.indexOf('(', valuesIndex)
  if (open === -1) return ''
  let depth = 0
  for (let i = open; i < content.length; i += 1) {
    const char = content[i]
    if (char === "'" || char === '"' || char === '`') {
      const quote = char
      i += 1
      while (i < content.length) {
        if (content[i] === '\\') {
          i += 2
          continue
        }
        if (content[i] === quote) break
        i += 1
      }
      continue
    }
    if (char === '(') depth += 1
    else if (char === ')') {
      depth -= 1
      if (depth === 0) return content.slice(open + 1, i)
    }
  }
  return content.slice(open + 1)
}

function collectSourceFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules' || entry.name === 'drizzle') continue
      results.push(...collectSourceFiles(path.join(dir, entry.name)))
    } else if (entry.isFile() && SOURCE_EXTENSIONS.includes(path.extname(entry.name))) {
      if (/\.(test|spec)\./.test(entry.name)) continue
      results.push(path.join(dir, entry.name))
    }
  }
  return results
}

interface Discovery {
  entries: WriterEntry[]
  unstamped: string[]
}

/** The stamps the payload of an insert does not name. */
function missingStamps(payload: string, stamps: string[]): string[] {
  return stamps.filter((stamp) => !new RegExp(`(^|[^\\w$])${stamp}\\s*[:,]`).test(payload))
}

function discoverWriters(): Discovery {
  const entries: WriterEntry[] = []
  const unstamped: string[] = []

  for (const root of SCAN_ROOTS) {
    const rootDir = path.join(REPO_ROOT, root)
    if (!fs.existsSync(rootDir)) continue

    for (const filePath of collectSourceFiles(rootDir)) {
      const content = fs.readFileSync(filePath, 'utf8')
      const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')

      let match: RegExpExecArray | null
      INSERT_PATTERN.lastIndex = 0
      while ((match = INSERT_PATTERN.exec(content)) !== null) {
        const identifier = match[1]
        const target = TARGET_TABLES[identifier]
        if (!target) continue

        const payload = valuesPayload(content, match.index)
        const missing = missingStamps(payload, target.stamps)
        if (missing.length > 0) {
          unstamped.push(`${relPath} -> ${target.table} (missing ${missing.join(', ')})`)
        }

        const existing = entries.find((entry) => entry.file === relPath && entry.table === target.table)
        if (existing) existing.inserts += 1
        else entries.push({ file: relPath, table: target.table, inserts: 1 })
      }
    }
  }

  entries.sort((a, b) => (a.file === b.file ? a.table.localeCompare(b.table) : a.file.localeCompare(b.file)))
  return { entries, unstamped }
}

/** The problems between the manifest and what the sources really do. */
function compareWriters(expected: WriterEntry[], discovered: WriterEntry[]): string[] {
  const problems: string[] = []

  for (const entry of discovered) {
    const match = expected.find((item) => item.file === entry.file && item.table === entry.table)
    if (!match) {
      problems.push(`New branch writer not in the manifest: ${entry.file} -> ${entry.table}`)
      continue
    }
    if (match.inserts !== entry.inserts) {
      problems.push(
        `Insert count changed for ${entry.file} -> ${entry.table}: manifest ${match.inserts}, found ${entry.inserts}`,
      )
    }
  }

  for (const entry of expected) {
    const match = discovered.find((item) => item.file === entry.file && item.table === entry.table)
    if (!match) {
      problems.push(`Stale manifest entry, no insert found: ${entry.file} -> ${entry.table}`)
    }
  }

  return problems
}


interface MutationDiscovery {
  entries: MutationEntry[]
}

function discoverMutations(): MutationDiscovery {
  const entries: MutationEntry[] = []

  for (const root of SCAN_ROOTS) {
    const rootDir = path.join(REPO_ROOT, root)
    if (!fs.existsSync(rootDir)) continue

    for (const filePath of collectSourceFiles(rootDir)) {
      const content = fs.readFileSync(filePath, 'utf8')
      const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
      if (SYSTEM_PATHS.has(relPath)) continue

      let match: RegExpExecArray | null
      MUTATION_PATTERN.lastIndex = 0
      while ((match = MUTATION_PATTERN.exec(content)) !== null) {
        const identifier = match[2]
        if (!TARGET_TABLES[identifier]) continue

        const existing = entries.find(
          (entry) => entry.file === relPath && entry.table === identifier,
        )
        if (existing) existing.mutations += 1
        else entries.push({ file: relPath, table: identifier, mutations: 1 })
      }
    }
  }

  entries.sort((a, b) => (a.file === b.file ? a.table.localeCompare(b.table) : a.file.localeCompare(b.file)))
  return { entries }
}

/** The problems between the manifest and what the sources really do. */
function compareMutations(expected: MutationEntry[], discovered: MutationEntry[]): string[] {
  const problems: string[] = []

  for (const entry of discovered) {
    const match = expected.find((item) => item.file === entry.file && item.table === entry.table)
    if (!match) {
      problems.push(`New branch mutation not in the manifest: ${entry.file} -> ${entry.table}`)
      continue
    }
    if (match.mutations !== entry.mutations) {
      problems.push(
        `Mutation count changed for ${entry.file} -> ${entry.table}: manifest ${match.mutations}, found ${entry.mutations}`,
      )
    }
  }

  for (const entry of expected) {
    const match = discovered.find((item) => item.file === entry.file && item.table === entry.table)
    if (!match) {
      problems.push(`Stale manifest entry, no mutation found: ${entry.file} -> ${entry.table}`)
    }
  }

  return problems
}

describe('branch writers ratchet (station 1.8, spec K4)', () => {
  it('every insert of a branch-stamped table is in the manifest, with the right count', () => {
    const { entries } = discoverWriters()
    const problems = compareWriters(EXPECTED_BRANCH_WRITERS, entries)

    if (problems.length > 0) {
      throw new Error(
        [
          'Branch writer ratchet failed.',
          ...problems,
          'How to add a new branch writer:',
          '  1. Stamp the insert with the branch of the operation (resolveBranch, never a client branch id).',
          '  2. Insert through the typed payload helper of src/lib/branches/inserts.ts.',
          '  3. Add { file, table, inserts } to EXPECTED_BRANCH_WRITERS in src/__tests__/branch-writers-ratchet.test.ts.',
        ].join('\n'),
      )
    }

    expect(entries).toEqual(EXPECTED_BRANCH_WRITERS)
  })

  it('every insert of a branch-stamped table names its branch stamp', () => {
    const { unstamped } = discoverWriters()

    if (unstamped.length > 0) {
      throw new Error(
        ['Branch stamp ratchet failed.', ...unstamped.map((entry) => `  ${entry}`)].join('\n'),
      )
    }

    expect(unstamped).toEqual([])
  })

  it('has no day_end_sessions writer yet', () => {
    const { entries } = discoverWriters()
    const dayEndWriters = entries.filter((entry) => entry.table === 'day_end_sessions')

    expect(dayEndWriters).toEqual([])
    expect(EXPECTED_BRANCH_WRITERS.filter((entry) => entry.table === 'day_end_sessions')).toEqual([])
  })

  it('fails when a known file gets an extra insert', () => {
    const { entries } = discoverWriters()
    const target = entries.find((entry) => entry.file === 'src/app/api/purchases/route.ts' && entry.table === 'purchases')
    expect(target).toBeDefined()

    const tampered: WriterEntry[] = entries.map((entry) =>
      entry === target ? { ...entry, inserts: entry.inserts + 1 } : entry,
    )

    const problems = compareWriters(EXPECTED_BRANCH_WRITERS, tampered)

    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('src/app/api/purchases/route.ts -> purchases')
    expect(problems[0]).toContain('Insert count changed')
  })

  it('fails when a transfer payload misses one end', () => {
    const payload = '{ tenantId: "t", fromBranchId: "b1", status: "draft" }'

    expect(missingStamps(payload, ['fromBranchId', 'toBranchId'])).toEqual(['toBranchId'])
    expect(missingStamps('{ fromBranchId: "b1", toBranchId: "b2" }', ['fromBranchId', 'toBranchId'])).toEqual([])
  })

  it('fails when a file is missing from the manifest', () => {
    const { entries } = discoverWriters()
    const shortened = EXPECTED_BRANCH_WRITERS.filter(
      (entry) => !(entry.file === 'src/app/api/stock-transfers/route.ts' && entry.table === 'stock_transfers'),
    )

    const problems = compareWriters(shortened, entries)

    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('src/app/api/stock-transfers/route.ts -> stock_transfers')
    expect(problems[0]).toContain('New branch writer not in the manifest')
  })
})

describe('branch scope ratchet (station 1.9, spec K6 and K7)', () => {
  it('every update or delete of a branch-stamped table is in the manifest, with the right count', () => {
    const { entries } = discoverMutations()
    const problems = compareMutations(EXPECTED_BRANCH_MUTATIONS, entries)

    if (problems.length > 0) {
      throw new Error(
        [
          'Branch mutation ratchet failed.',
          ...problems,
          'How to add a new branch mutation:',
          '  1. Read the branch of the row in the same transaction.',
          '  2. Check it with requireBranchAccess, assertRowInScope or visibleRow.',
          '  3. Add { file, table, mutations } to EXPECTED_BRANCH_MUTATIONS.',
        ].join('\n'),
      )
    }

    expect(entries).toEqual(EXPECTED_BRANCH_MUTATIONS)
  })

  it('every writer of a branch-stamped row checks the branch scope', () => {
    const files = new Set<string>()
    for (const entry of EXPECTED_BRANCH_WRITERS) files.add(entry.file)
    for (const entry of EXPECTED_BRANCH_MUTATIONS) files.add(entry.file)

    const missing: string[] = []
    for (const file of files) {
      const content = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8')
      if (!SCOPE_CHECK_MARKERS.some((marker) => content.includes(marker))) {
        missing.push(file)
      }
    }

    if (missing.length > 0) {
      throw new Error(
        [
          'Branch scope ratchet failed: these writers touch a branch-stamped row',
          'without checking the branch against the scope of the person.',
          ...missing.map((file) => `  ${file}`),
        ].join('\n'),
      )
    }

    expect(missing).toEqual([])
  })

  it('lifts branch scope only for the inventoried sale, return replay and cancellation reads', () => {
    const callers: string[] = []
    for (const root of SCAN_ROOTS) {
      const rootDir = path.join(REPO_ROOT, root)
      if (!fs.existsSync(rootDir)) continue
      for (const filePath of collectSourceFiles(rootDir)) {
        const content = fs.readFileSync(filePath, 'utf8')
        if (content.includes('withScopeElevated')) {
          callers.push(path.relative(REPO_ROOT, filePath).replace(/\\/g, '/'))
        }
      }
    }

    // Station 1.9, K7 and station 1.9b, B12: the elevation exists for the reads that need the
    // rows of another branch: the return path of the sale route (the origin
    // of the return and the returns already posted against it), the void
    // path of the sale route (the returns already posted against the invoice
    // that is voided, which may live in another branch), plus the named
    // `pageReturns` read of the list (B12) and the reads of the manual
    // collection (the payments of the sale and the returns that were already
    // posted against it, station 3.4, decision D4).
    //
    // Station 1.9c.ii, R-B5: the payment link of a sale is created for the
    // money that is really still due, so the read of the money of the sale
    // lifts the scope as well. The read writes nothing. No other path may
    // lift the scope.
    //
    // Station QA (stage 3 critique, item 2): the settlement of the provider
    // reads the money of the authorised invoice at company scope as well,
    // and the drawer of a shift lifts it for the payment rows that name the
    // shift while their invoice lives in another branch (owner decision B).
    // No other path may lift the scope.
    //
    // Station 4.5 adds the shared active-return guard, bounded ledger history,
    // historical work-order fallback and return replay evidence.
    //
    // Fix round 4 (MEDIUM-2) adds the read of the money of the open table
    // bills: the balance of the invoice of a table is read with the shared
    // definition of the money of a sale, and a payment of that invoice (and a
    // return that was posted against it) may live in another branch than the
    // table. The read lifts the scope for the time of the read and writes
    // nothing.
    //
    // Fix round 3 (B9/R2 HIGH-1, round 3 HIGH-2): the drawer reads the money
    // of the invoice of a table with the ONE definition the product uses
    // (readSalePaymentAllocations and saleOutstanding). A receipt of that
    // invoice and a return of it may live in another branch, so the read of
    // the money lifts the scope: the route reads the balance of the table it
    // shows, and the shared collection reads the balance of the invoice it
    // collects on. Both reads write nothing.
    //
    // R3 cross-branch customer debt, PM-approved 2026-12-15.
    // The tenant-filtered debt read lifts branch scope only to compute the
    // customer's total. It writes no rows, returns only the sum, and restores
    // the original scope on success or failure.
    expect(callers.sort()).toEqual([
      'src/app/api/restaurant-orders/[id]/route.ts',
      'src/app/api/sales/[id]/payment-link/route.ts',
      'src/app/api/sales/[id]/payments/route.ts',
      'src/app/api/sales/[id]/route.ts',
      'src/app/api/sales/route.ts',
      'src/lib/branches/scope.ts',
      'src/lib/commissions/cancellation.ts',
      'src/lib/commissions/reversals.ts',
      'src/lib/customers/credit-limit.ts',
      'src/lib/payments/gateways/tenant-sale-payment.ts',
      // Fix round 4 (MEDIUM-2): the close of a shift lists the table bills
      // that are still open, and a bill is open by the money it still owes.
      // The balance of the invoice of a table is read with the shared
      // definition of the money of a sale, and a payment of that invoice (and
      // a return that was posted against it) may live in another branch than
      // the table, so the read lifts the scope for the time of the read. It
      // reads only.
      'src/lib/pos/open-table-bills.ts',
      'src/lib/pos/shift-drawer-cash.ts',
      // A later terminal collection checks all payments of the locked, branch-authorized invoice.
      'src/lib/pos/split-terminal.ts',
      // Station 021 (plan §10.5): the read-only display evidence loader lifts
      // branch scope to resolve effective returns recorded against the live
      // original invoice from another branch; derived eligibility only.
      'src/lib/restaurant/customer-display/evidence.ts',
      'src/lib/sales/invoice-collection.ts',
      'src/lib/sales/return-replay.ts',
      // Fix round 2 (HIGH-3): the read-only sale and purchase return previews
      // lift the branch scope for the bounded aggregate cap reads of ONE
      // already-authorized invoice or purchase only (active returns, their
      // lines, payments, refunds, credit, loyalty and tender allocations).
      // They return aggregate caps and entitlements only and write nothing.
      'src/lib/uom/returns.ts',
    ])
  })

  it('lifts the branch scope in the return path, in pageReturns and in the all-rows read of the sale route only', () => {
    const content = fs.readFileSync(path.join(REPO_ROOT, 'src/app/api/sales/route.ts'), 'utf8')
    const calls = content.split('withScopeElevated(').length - 1

    // Station 1.9b, B12: the list read of `returnStatus` is one allowed
    // caller of the elevation. It is one named function, so the ratchet pins
    // it by name.
    //
    // Station 3.4, decision D4 (fix round 6): the return path lifts the scope
    // for the reads that may live in another branch: the origin of the
    // return, and the payment rows of the original sale together with the
    // plan of the return (the refunds that were already made against it, the
    // overpayment that was credited to the customer and the payments that
    // were allocated to it). The blocks run one after the other and read
    // only.
    //
    // Station 1.9c.ii (payments lead): the list lifts the scope for the read
    // of the money of the sales as well, because the balance that is still
    // due counts every row of the sale (the rows that pin the money of the
    // header and the payments that were taken in another branch as well).
    // That read reads only, and the money of the branches of the person
    // stays a figure of its own.
    //
    // Station QA (shift prefill, stage 3 critique, item 5): that one read
    // answers EVERY row of the visible page, a company person included, and
    // it is restricted to the ids of the sales of the page.
    //
    // The count is five in the merged code: the named read of the list
    // (B12), the read of the origin of the return (station 1.9, K7), the
    // read of the plan of the return (station 3.4, D4), the all-rows read
    // of the money of the sales (station 1.9c.ii, payments lead) and the
    // posted return headers that station 4.5 reads separately, after the
    // origin and the destination are authorized, under the lock of the
    // original invoice. The callers of the elevation are the files of the
    // list above.
    expect(calls).toBe(5)
    // The all-rows money lift is pinned by its call site: it wraps exactly
    // the all-rows money read of the list, and only the balance it yields
    // is kept.
    expect(content).toMatch(
      /const allocationsBySaleId = await withScopeElevated\([\s\S]{0,300}?readSalePaymentAllocationsBatch\([\s\S]{0,200}?COMPANY_SCOPE,/,
    )
    expect(content.split('allocationsBySaleId').length - 1).toBe(2)
    expect(content).toMatch(/balanceDueBySaleId\.set\(\s*sale\.id,\s*saleOutstanding\([\s\S]{0,120}?allocations, currency\)\.outstanding,/)
    // Station 4.5: the posted return headers are read separately, after the
    // origin and the destination are authorized, using a fresh snapshot under
    // the original invoice lock.
    expect(content).toContain('const existingReturns = await withScopeElevated(tx, () => tx')
    expect(content).toContain('if (isReturn && returnAgainst) {')
    expect(content).toContain('async function pageReturns(')
  })

  it('lifts the branch scope in the reads of the manual collection only', () => {
    const content = fs.readFileSync(
      path.join(REPO_ROOT, 'src/app/api/sales/[id]/payments/route.ts'),
      'utf8',
    )
    const calls = content.split('withScopeElevated(').length - 1

    // Station 3.4, decision D4 (fix round 6): the manual collection reads the
    // payments of the sale and the returns that were already posted against
    // it, and a return may have been posted in another branch. Both reads
    // lift the scope of the transaction for the time of the read and restore
    // it right after, and both read only: the money of the drawer is never
    // written by a read.
    //
    // Fix round 4, P1-c: the proof of the summary of a layaway (the
    // resolver of the tenders) reads the money of the invoice and the
    // contract it names, and the money may live in another branch too. That
    // read lifts the scope as well, so the count is three.
    expect(calls).toBe(3)
    expect(content).toContain('readSalePaymentAllocations')
    expect(content).toContain('substituteLayawayTenders')
  })


  it('lifts the branch scope in the read of the drawer of a shift only', () => {
    const content = fs.readFileSync(
      path.join(REPO_ROOT, 'src/lib/pos/shift-drawer-cash.ts'),
      'utf8',
    )
    const calls = content.split('withScopeElevated(').length - 1

    // Station QA (shift prefill), owner decision B: a payment that names a
    // shift belongs to the drawer of that shift wherever the invoice lives.
    // The row of a later collection carries the branch of the invoice, and
    // the money tables hide the rows of the other branches, so the read of
    // the payments that name this shift against a sale of another shift lifts
    // the scope for the time of the read. It reads only.
    expect(calls).toBe(1)
    expect(content).toContain('eq(payments.posOpeningEntryId, openingEntryId)')
  })

  it('lifts the branch scope in the customer display evidence loader for cross-branch returns only', () => {
    const content = fs.readFileSync(
      path.join(REPO_ROOT, 'src/lib/restaurant/customer-display/evidence.ts'),
      'utf8',
    )
    const calls = content.split('withScopeElevated(').length - 1

    // Station 021 (plan §10.5): a return may be recorded in another branch
    // than the original invoice. The read-only evidence loader lifts scope
    // once for the effective returns and their merchandise lines, then hands
    // only derived preparation eligibility to the guest projection.
    expect(calls).toBe(1)
    expect(content).toContain('eq(sales.isReturn, true)')
    expect(content).toContain("ne(sales.status, 'void')")
    expect(content).toContain('sales.returnAgainst')
  })

  it('uses the shared active-return guard for both void routes', () => {
    const content = fs.readFileSync(path.join(REPO_ROOT, 'src/app/api/sales/[id]/route.ts'), 'utf8')
    const calls = content.split('withScopeElevated(').length - 1

    // Station 1.9, K7 and station 3.4, D4: the screen of the sale lifts
    // the scope for the reads that may live in another branch (the payments
    // that were allocated to the sale, the refunds that were already made
    // against it and the overpayment that was credited to the customer) in
    // one block. Both void routes delegate the active-return check.
    expect(calls).toBe(1)
    expect(content).toContain('await assertNoActiveReturn(')
    const workOrders = fs.readFileSync(path.join(REPO_ROOT, 'src/app/api/work-orders/[id]/route.ts'), 'utf8')
    expect(workOrders).toContain('await assertNoActiveReturn(')
    expect(workOrders).not.toContain('withScopeElevated(')
    const reversals = fs.readFileSync(path.join(REPO_ROOT, 'src/lib/commissions/reversals.ts'), 'utf8')
    expect(reversals.split('withScopeElevated(')).toHaveLength(3)
  })

describe('branch child-table ratchet (station 1.9b, backlog 8)', () => {
  it('every insert of a child table is in the manifest, with the right count', () => {
    const entries = discoverChild('insert')
    const problems = compareChild(EXPECTED_CHILD_WRITERS, entries)

    if (problems.length > 0) {
      throw new Error(
        [
          'Child-table writer ratchet failed.',
          ...problems,
          'How to add a new writer of a child table:',
          '  1. Load the stamped parent (or the warehouse) of the row first.',
          '  2. Check it with requireBranchAccess, assertRowInScope, assertRowFoundInScope or visibleRow.',
          '  3. Add { file, table, count } to EXPECTED_CHILD_WRITERS.',
        ].join('\n'),
      )
    }

    expect(entries).toEqual(EXPECTED_CHILD_WRITERS)
  })

  it('every update or delete of a child table is in the manifest, with the right count', () => {
    const entries = discoverChild('mutation')
    const problems = compareChild(EXPECTED_CHILD_MUTATIONS, entries)

    if (problems.length > 0) {
      throw new Error(
        [
          'Child-table mutation ratchet failed.',
          ...problems,
          'How to add a new mutation of a child table:',
          '  1. Read the branch of the parent row in the same transaction.',
          '  2. Check it with requireBranchAccess, assertRowInScope, assertRowFoundInScope or visibleRow.',
          '  3. Add { file, table, count } to EXPECTED_CHILD_MUTATIONS.',
        ].join('\n'),
      )
    }

    expect(entries).toEqual(EXPECTED_CHILD_MUTATIONS)
  })

  it('every writer of a child row checks the branch scope', () => {
    const files = new Set<string>()
    for (const entry of EXPECTED_CHILD_WRITERS) files.add(entry.file)
    for (const entry of EXPECTED_CHILD_MUTATIONS) files.add(entry.file)

    const missing: string[] = []
    for (const file of files) {
      const content = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8')
      if (!CHILD_SCOPE_CHECK_MARKERS.some((marker) => content.includes(marker))) {
        missing.push(file)
      }
    }

    if (missing.length > 0) {
      throw new Error(
        [
          'Child-table scope ratchet failed: these writers touch a child row',
          'without checking the branch of its parent against the scope of the person.',
          ...missing.map((file) => `  ${file}`),
        ].join('\n'),
      )
    }

    expect(missing).toEqual([])
  })
})

  it('defines the elevation helper in one file only', () => {
    const helpers: string[] = []
    for (const root of SCAN_ROOTS) {
      const rootDir = path.join(REPO_ROOT, root)
      if (!fs.existsSync(rootDir)) continue
      for (const filePath of collectSourceFiles(rootDir)) {
        const content = fs.readFileSync(filePath, 'utf8')
        if (content.includes('export async function withScopeElevated')) {
          helpers.push(path.relative(REPO_ROOT, filePath).replace(/\\/g, '/'))
        }
      }
    }

    expect(helpers).toEqual(['src/lib/branches/scope.ts'])
  })
})

it('keeps offline command writers in the branch policy inventory',()=>{
  for(const table of ['posOfflineCreditDecisions','posOfflineCreditAllocations','posOfflineActions','posOfflineReviews','posOfflineActionEvents']){
    expect(fs.readFileSync(path.join(process.cwd(),'src/lib/branches/scope-coverage.ts'),'utf8')).toContain(table)
  }
})

it('keeps connected debt behind the shared reservation check and direct completions fully paid',()=>{
  const route=(name:string)=>fs.readFileSync(path.join(REPO_ROOT,'src/app/api',name,'route.ts'),'utf8')
  const checkout=route('sales')
  expect(checkout).toContain('await creditCapacity(')
  expect(checkout).toContain('await consumeReservation(')
  for(const name of ['work-orders/[id]/invoice','sales-orders/[id]/create-invoice','vehicle-sales']){
    const source=route(name)
    const beforeSale=source.slice(0,source.indexOf('tx.insert(sales)'))
    expect(beforeSale).toContain('await guardReservedInvoice(')
  }
  expect(route('restaurant-orders/[id]')).toContain('paidAmount: toDbAmount(totalStr, currency')
  expect(route('layaways/[id]/complete')).toContain('compareMoney(paidText, totalText, currency) !== 0')
})
