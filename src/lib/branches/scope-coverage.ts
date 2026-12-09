/**
 * The coverage gate of the branch scope (station 1.9, K10).
 *
 * The scoped mode (a person limited to some branches) may only be switched on
 * when every read path of the company filters by the branch scope of the
 * person. This module holds the two lists that say what is not covered yet and
 * the flag that says whether the scoped mode is available.
 *
 * The gate is fail closed: the flag is false while the read allowlist is not
 * empty, so a half-covered build can never hold a scoped person (R1). Station
 * 1.9b empties that list and flips the flag.
 *
 * The system path allowlist is NOT part of the gate: those paths have no
 * person (a cron, a webhook, an activation, a setup), so K1 gives them every
 * branch of the company and they can never be closed. Counting them would keep
 * the gate shut forever (deviation of fix round 1, item 12).
 */

/**
 * The tables that carry the branch stamp: a row of them belongs to one branch
 * of the company.
 *
 * This is the basis of the read allowlist below: a route that reads one of
 * these tables has to filter it by the branch scope of the person, or to answer
 * with a 403 for a scoped person (section 5 of the spec).
 *
 * The tables of the scope itself (`user_scopes`) and the replay store
 * (`idempotency_keys`) are not in this list: the first one is the scope, and
 * the second one is keyed by the branch of the write it replays.
 */
export const BRANCH_STAMPED_TABLES: readonly string[] = [
  'appointments',
  'dayEndSessions',
  'heldSales',
  'payments',
  'posClosingEntries',
  'posOpeningEntries',
  'posProfiles',
  'purchaseOrders',
  'purchases',
  'refunds',
  'restaurantOrders',
  'sales',
  'stockMovements',
  'stockTransfers',
  'warehouses',
  'workOrders',
]

/**
 * The files that may run a tenant transaction for the system instead of for a
 * person, with `systemTenant(tenantId, reason)`.
 *
 * The system context sees every branch of the tenant, so it is only correct on
 * the paths that have no company session at all: the setup wizard, the password
 * reset of a staff member, the account usage breakdown, the client error
 * report, the audit runner, the notification and error logs, the import job,
 * the anomaly detector and the accounting configuration check.
 *
 * The list of the routes under `src/app` is the list of the ESLint rule
 * `no-system-tenant-in-app` (eslint-rules/no-system-tenant-in-app.js), so the
 * rule and the gate agree on the same paths.
 */
export const SYSTEM_PATH_ALLOWLIST: readonly string[] = [
  // The company is found by its slug, so there is no session of a person yet.
  'src/app/api/c/[slug]/info/route.ts',
  'src/app/api/c/[slug]/setup-status/route.ts',
  'src/app/api/c/[slug]/setup/ai-suggest/route.ts',
  'src/app/api/c/[slug]/setup/progress/route.ts',
  'src/app/api/c/[slug]/setup/reset/route.ts',
  'src/app/api/c/[slug]/setup/step/[stepIndex]/route.ts',
  // The setup layout reads the company of the slug, before any session exists.
  'src/app/c/[slug]/layout.tsx',
  // The staff password reset runs on the tenant of the token or of the payload.
  'src/app/api/auth/staff-forgot-password/route.ts',
  'src/app/api/auth/staff-reset-password/route.ts',
  // The account usage breakdown reads the storage of a company of the account.
  'src/app/api/account/usage/[tenantId]/breakdown/route.ts',
  // The client error report may arrive without a tenant at all.
  'src/app/api/client-errors/route.ts',
  // The test builds its fixture with the system tenant: it seeds rows of the
  // company without a person, so the scope of a person does not apply.
  'src/app/api/__tests__/payment-connectors.pglite.test.ts',

  // The activity log, the error log and the file audit log are written by the
  // system: they belong to the tenant, not to the scope of a person.
  'src/lib/utils/activity-log.ts',
  'src/lib/ai/error-logger.ts',
  'src/lib/files/audit.ts',
  // The audit runner and the audits of the sale, the stock and the other
  // documents read every branch of the company.
  'src/lib/audit/accounting-audit.ts',
  'src/lib/audit/customer-audit.ts',
  'src/lib/audit/gift-card-audit.ts',
  'src/lib/audit/layaway-audit.ts',
  'src/lib/audit/pos-shift-audit.ts',
  'src/lib/audit/purchase-audit.ts',
  'src/lib/audit/realtime-hooks.ts',
  'src/lib/audit/runner.ts',
  'src/lib/audit/sale-audit.ts',
  'src/lib/audit/stock-audit.ts',
  'src/lib/audit/supplier-audit.ts',
  'src/lib/audit/work-order-audit.ts',
  // The calculation audit and the anomaly detector read every branch.
  'src/lib/ai/calculation-auditor.ts',
  'src/lib/ai/anomaly-detector.ts',
  // The import job reads every branch of the company it imports into.
  'src/lib/import-export/run-import-job.ts',
  // The accounting configuration check has no session of a person.
  'src/lib/accounting/validate-config.ts',
  // The signed webhook of the provider carries no person: the payment of the
  // customer is applied by the system, and it sees every branch of the company.
  'src/lib/payments/gateways/tenant-sale-payment.ts',
  // The resolution of the person of a session may run without a tenant user.
  'src/lib/auth/index.ts',
  'src/lib/auth/resolve-user.ts',
  // The tenant transaction itself reads the context of the transaction.
  'src/lib/db/tenant-context.ts',

  // The tests of the database build their fixture with the system tenant.
  'src/lib/db/__tests__/branches-rls.pglite.test.ts',
  'src/lib/db/__tests__/idempotency-rls.pglite.test.ts',
  'src/lib/db/__tests__/shared-row-policies.pglite.test.ts',
  'src/lib/db/__tests__/tenant-context.test.ts',
  'src/lib/db/__tests__/tenant-isolation.pglite.test.ts',
  'src/lib/db/__tests__/tenant-login.pglite.test.ts',
  'src/lib/idempotency/__tests__/server.pglite.test.ts',
]

/**
 * The route files and the server components that read a branch-stamped table
 * without filtering it by the branch scope of the person.
 *
 * The list was built by grep over `src/app`: every route of `src/app/api`
 * and every server component that names one of the tables of
 * `BRANCH_STAMPED_TABLES` and does not use a branch filter
 * (`branchFilter`, `resolveBranchFilter`, `requireBranchAccess`,
 * `assertRowInScope`, `isRowInScope`, `visibleRow` or
 * `requireAnyBranchAccess`).
 *
 * The system paths are not in the list: the routes of the platform area
 * (`src/app/sys-control`, `src/app/api/sys-control`), the account and
 * billing routes, the cron routes, the setup wizard and the company layout
 * read across companies or for the system, and no person of a company reaches
 * them. The six server components of the list below read the data of the
 * company through the privileged connection, and they move to the scoped
 * handle in station 1.9b (K9).
 *
 * Station 1.9b filters every file of this list (or answers 403 for a scoped
 * person) and empties it, so the scoped mode may be switched on.
 */
export const UNFILTERED_READ_ALLOWLIST: readonly string[] = [
  // Accounting: the ledger, the dunning, the reconciliation and the reports
  // of the accounts have no branch dimension yet (section 5 of the spec).
  'src/app/api/accounting/audit/route.ts',
  'src/app/api/accounting/dunnings/route.ts',
  'src/app/api/accounting/dunnings/[id]/route.ts',
  'src/app/api/accounting/opening-balances/route.ts',
  'src/app/api/accounting/payment-entries/outstanding-invoices/route.ts',
  'src/app/api/accounting/payment-entries/route.ts',
  'src/app/api/accounting/payment-reconciliation/allocate/route.ts',
  'src/app/api/accounting/payment-reconciliation/route.ts',
  'src/app/api/accounting/reports/accounts-payable/route.ts',
  'src/app/api/accounting/reports/accounts-receivable/route.ts',
  'src/app/api/accounting/tax-templates/[id]/route.ts',
  // The AI tools read the operations of every branch (K9).
  'src/app/api/ai/insights/route.ts',
  'src/app/api/ai/rewrite-bug-report/route.ts',
  // The appointments of the day.
  'src/app/api/appointments/check-conflicts/route.ts',
  'src/app/api/appointments/check-customer/route.ts',
  // The branch list counts the warehouses and the registers of every branch.
  'src/app/api/branches/route.ts',
  // The commissions and the payouts of the sales.
  'src/app/api/commission-payouts/[id]/route.ts',
  'src/app/api/commissions/calculate/route.ts',
  'src/app/api/commissions/route.ts',
  'src/app/api/commissions/[id]/route.ts',
  // The operations of a customer.
  'src/app/api/customers/[id]/route.ts',
  // The statistics of the dashboard.
  'src/app/api/dashboard/stats/route.ts',
  // The payments of the dealers.
  'src/app/api/dealer-payments/route.ts',
  'src/app/api/dealer-payments/[id]/confirm/route.ts',
  'src/app/api/dealer-payments/[id]/route.ts',
  'src/app/api/dealers/route.ts',
  'src/app/api/dealers/[id]/statement/route.ts',
  // The export of the datasets of the company.
  'src/app/api/export/route.ts',
  // The gift cards are redeemed in a sale.
  'src/app/api/gift-cards/[id]/redeem/route.ts',
  // The insurance estimates and their items.
  'src/app/api/insurance-estimates/attachments/browse/route.ts',
  'src/app/api/insurance-estimates/route.ts',
  'src/app/api/insurance-estimates/[id]/apply-template/route.ts',
  'src/app/api/insurance-estimates/[id]/attachments/link/route.ts',
  'src/app/api/insurance-estimates/[id]/attachments/route.ts',
  'src/app/api/insurance-estimates/[id]/items/route.ts',
  'src/app/api/insurance-estimates/[id]/review/route.ts',
  'src/app/api/insurance-estimates/[id]/revise/route.ts',
  'src/app/api/insurance-estimates/[id]/revisions/route.ts',
  'src/app/api/insurance-estimates/[id]/route.ts',
  'src/app/api/insurance-estimates/[id]/submit/route.ts',
  // The batches and the serial numbers of the stock.
  'src/app/api/item-batches/route.ts',
  'src/app/api/item-batches/[id]/route.ts',
  // The items and their stock per warehouse.
  'src/app/api/items/route.ts',
  'src/app/api/items/[id]/batches/route.ts',
  'src/app/api/items/[id]/reservations/route.ts',
  'src/app/api/items/[id]/route.ts',
  'src/app/api/items/[id]/serial-numbers/route.ts',
  'src/app/api/items/[id]/supplier-costs/route.ts',
  'src/app/api/items/[id]/warehouse-stock/route.ts',
  // The layaways and their payments.
  'src/app/api/layaways/route.ts',
  'src/app/api/layaways/[id]/forfeit/route.ts',
  'src/app/api/layaways/[id]/payments/route.ts',
  'src/app/api/layaways/[id]/route.ts',
  // The registers of a branch.
  'src/app/api/pos-profiles/[id]/item-groups/route.ts',
  'src/app/api/pos-profiles/[id]/payment-methods/route.ts',
  'src/app/api/pos-profiles/[id]/users/route.ts',
  // The purchase orders, the receipts and the requisitions.
  'src/app/api/purchase-orders/[id]/attachments/route.ts',
  'src/app/api/purchase-orders/[id]/receipts/route.ts',
  'src/app/api/purchase-receipts/route.ts',
  'src/app/api/purchase-requisitions/route.ts',
  'src/app/api/purchase-requisitions/[id]/approve/route.ts',
  'src/app/api/purchase-requisitions/[id]/attachments/route.ts',
  'src/app/api/purchase-requisitions/[id]/items/route.ts',
  'src/app/api/purchase-requisitions/[id]/reject/route.ts',
  'src/app/api/purchase-requisitions/[id]/route.ts',
  'src/app/api/purchase-requisitions/[id]/submit/route.ts',
  'src/app/api/purchases/[id]/attachments/route.ts',
  // The refunds of the sales.
  'src/app/api/refunds/route.ts',
  // The reports without a branch filter.
  'src/app/api/reports/food-cost-analysis/route.ts',
  'src/app/api/reports/job-card-profitability/route.ts',
  'src/app/api/reports/margin-analysis/route.ts',
  'src/app/api/reports/parts-usage/route.ts',
  'src/app/api/reports/peak-hours/route.ts',
  'src/app/api/reports/sales-pipeline/route.ts',
  'src/app/api/reports/supplier-performance/route.ts',
  'src/app/api/reports/warranty-tracker/route.ts',
  // The statistics of the sales.
  'src/app/api/sales/dashboard-stats/route.ts',
  // The sales orders and the warehouses they leave from.
  'src/app/api/sales-orders/route.ts',
  'src/app/api/sales-orders/[id]/route.ts',
  // The global search.
  'src/app/api/search/route.ts',
  // The serial numbers and their movements.
  'src/app/api/serial-numbers/route.ts',
  'src/app/api/serial-numbers/search/route.ts',
  'src/app/api/serial-numbers/[id]/movements/route.ts',
  'src/app/api/serial-numbers/[id]/route.ts',
  // The payment connectors of the company.
  'src/app/api/settings/payment-connectors/route.ts',
  'src/app/api/settings/payment-connectors/[id]/credentials/route.ts',
  'src/app/api/settings/payment-connectors/[id]/mode/route.ts',
  'src/app/api/settings/payment-connectors/[id]/route.ts',
  'src/app/api/settings/payment-connectors/[id]/test/route.ts',
  // The stock movements and the stock takes.
  'src/app/api/stock-movements/route.ts',
  'src/app/api/stock-takes/route.ts',
  'src/app/api/stock-takes/[id]/items/route.ts',
  'src/app/api/stock-takes/[id]/route.ts',
  // The quotations of the suppliers.
  'src/app/api/supplier-quotations/compare/route.ts',
  'src/app/api/supplier-quotations/route.ts',
  'src/app/api/supplier-quotations/[id]/attachments/route.ts',
  'src/app/api/supplier-quotations/[id]/items/route.ts',
  'src/app/api/supplier-quotations/[id]/route.ts',
  // The purchases of the suppliers.
  'src/app/api/suppliers/[id]/balance-history/route.ts',
  'src/app/api/suppliers/[id]/item-costs/route.ts',
  'src/app/api/suppliers/[id]/performance/route.ts',
  'src/app/api/suppliers/[id]/route.ts',
  // The staff list counts the warehouses of every branch.
  'src/app/api/users/route.ts',
  'src/app/api/users/[id]/warehouses/route.ts',
  // The vehicle sales.
  'src/app/api/vehicle-sales/[id]/route.ts',
  // The vehicles and their appointments and their service history.
  'src/app/api/vehicles/[id]/appointments/route.ts',
  'src/app/api/vehicles/[id]/route.ts',
  'src/app/api/vehicles/[id]/service-history/route.ts',
  // The inspections of the work orders.
  'src/app/api/work-orders/[id]/inspections/route.ts',
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/damage-marks/route.ts',
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route.ts',
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/responses/route.ts',
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/route.ts',

  // The server components that read the money tables through the privileged
  // connection (K9): they move to the scoped handle in station 1.9b.
  'src/app/(dashboard)/dashboard/page.tsx',
  'src/app/c/[slug]/appointments/[id]/page.tsx',
  'src/app/c/[slug]/purchases/[id]/page.tsx',
  'src/app/c/[slug]/sales/[id]/page.tsx',
  'src/app/c/[slug]/sales-orders/page.tsx',
  'src/app/c/[slug]/sales-orders/[id]/page.tsx',
]

/**
 * True when the scoped mode may be used.
 *
 * The flag stays false while the UNFILTERED_READ_ALLOWLIST is not empty: a
 * scoped person would see the data of the branches outside their scope, so
 * the server refuses `access_mode = 'scoped'` until every read path is
 * covered (R1).
 *
 * The SYSTEM_PATH_ALLOWLIST does NOT hold the flag. Its paths are the system
 * paths (the audit runner, the activity log, the tenant transaction itself):
 * they have no session of a person, so they carry no branch scope and can
 * never be closed. K1 makes them permanent, so counting them would keep the
 * gate closed forever (station 1.9, fix round 1, item 12).
 */
export const SCOPED_MODE_AVAILABLE = false
