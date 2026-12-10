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
 * 1.9b part i emptied that list; the flag stays false until part iii, which
 * adds the branch policies of the operational tables, the document numbering
 * and the realtime part (B30, B31).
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
 * Branch-stamped tables guarded by a RESTRICTIVE `branch_scope_policy`
 * (0148 five money tables + 0150 eight operational tables; B29).
 */
export const RLS_BRANCH_TABLES: readonly string[] = [
  'appointments',
  'dayEndSessions',
  'heldSales',
  'payments',
  'posClosingEntries',
  'posOpeningEntries',
  'purchaseOrders',
  'purchases',
  'refunds',
  'restaurantOrders',
  'sales',
  'stockTransfers',
  'workOrders',
]

/**
 * Branch-stamped tables intentionally without branch RLS, guarded by
 * application filters instead (B29, section 6.2). Together with
 * `RLS_BRANCH_TABLES` they equal `BRANCH_STAMPED_TABLES`.
 */
export const NON_RLS_BRANCH_TABLES: Readonly<Record<string, string>> = {
  posProfiles: 'Joined for register names from sales and shifts of in-scope rows after a register moved branch; protected by F and D in part i.',
  stockMovements: 'Ledger whose balance aggregations and cross-branch transfer/return/receive transactions read movements across branches inside one transaction; protected by F in part i (OD-2).',
  warehouses: 'Joined across 39 routes for transfer destinations, purchase receipts and POS profiles; hiding rows would turn joins into NULLs; protected by W and F in part i.',
}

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
 * Station 1.9b part i emptied the list: every person handler that touches a
 * branch-stamped or a child table carries a disposition in
 * `HANDLER_DISPOSITIONS`, and the ratchet of section 4.5 of the spec proves
 * it (rules 1 to 5). The list stays in the module because the gate and the
 * ratchet read it: an entry may only come back with a decision of the owner,
 * and the ratchet fails while the list is not empty.
 */
export const UNFILTERED_READ_ALLOWLIST: readonly string[] = []

/**
 * True when the scoped mode may be used.
 *
 * The flag stays false until station 1.9b part iii (B30). Part i covered every
 * read path and emptied the UNFILTERED_READ_ALLOWLIST, but the branch
 * policies of the operational tables, the document numbering and the realtime
 * part have to land before the first scoped person is created. The server
 * refuses `access_mode = 'scoped'` while the flag is false (R1).
 *
 * The SYSTEM_PATH_ALLOWLIST does NOT hold the flag. Its paths are the system
 * paths (the audit runner, the activity log, the tenant transaction itself):
 * they have no session of a person, so they carry no branch scope and can
 * never be closed. K1 makes them permanent, so counting them would keep the
 * gate closed forever (station 1.9, fix round 1, item 12).
 */
export const SCOPED_MODE_AVAILABLE = false

/**
 * The child tables of appendix B: a row of them carries no branch stamp and
 * reaches a branch through its parent or through its warehouse.
 *
 * The list is the set the handler enumeration works with, next to
 * `BRANCH_STAMPED_TABLES`: a person handler that touches one of the two lists
 * needs a disposition in `HANDLER_DISPOSITIONS`.
 */
export const BRANCH_CHILD_TABLES: readonly string[] = [
  // Through a warehouse.
  'userWarehouses',
  'warehouseStock',
  'vehicleInventory',
  'dealers',
  'insuranceEstimates',
  'purchaseReceipts',
  'stockTakes',
  'itemBatches',
  'itemSerialNumbers',
  'serialNumberMovements',
  'purchaseRequisitionItems',
  'salesOrders',
  // Through a branch-stamped parent.
  'stockTransferItems',
  'posProfilePaymentMethods',
  'posProfileUsers',
  'posProfileItemGroups',
  'posOpeningBalances',
  'posClosingReconciliation',
  'saleItems',
  'vehicleSaleDetails',
  'workOrderServices',
  'workOrderParts',
  'workOrderAssignmentHistory',
  'coreReturns',
  'vehicleInspections',
  'kitchenOrders',
  'kitchenOrderItems',
  'purchaseItems',
  'purchaseOrderItems',
  'purchasePayments',
  'gatewayTransactions',
  'paymentAllocations',
  'dunnings',
  'commissions',
  'giftCardTransactions',
  'loyaltyTransactions',
  'dealerPayments',
  'dealerAllocations',
  'vehicleImports',
  // Through a child (two steps).
  'insuranceEstimateItems',
  'insuranceEstimateRevisions',
  'insuranceEstimateAttachments',
  'stockTakeItems',
  'salesOrderItems',
  'supplierQuotations',
  'supplierQuotationItems',
  'tradeInVehicles',
  'vehicleWarranties',
  'tableGroupMembers',
  'reservations',
  'layawayItems',
  'layawayPayments',
]

/**
 * The modules whose exported readers take the branch scope of the person (B5).
 *
 * A handler that filters inside one of these modules passes the scope to it, so
 * the ratchet accepts that call as the marker of a filter when the handler
 * itself names no `branchFilter`.
 */
export const SCOPE_AWARE_LIBRARIES: readonly string[] = [
  '@/lib/reports/sales',
  '@/lib/reports/inventory',
  '@/lib/reports/business-specific',
  '@/lib/workspace/metrics',
  '@/lib/ai/chat-tools',
  '@/lib/sales/outstanding',
  '@/lib/accounting/void-sale-credit',
  '@/lib/dealership/vehicle-imports-server',
  '@/lib/held-sales/references',
  '@/lib/inventory/serial-numbers',
]

/**
 * The files of the manifest that may import the privileged `db` of
 * `@/lib/db`, with the table they read with it (B6).
 *
 * A privileged read bypasses every policy, so a manifest file may only keep one
 * when it reads a table that carries no branch at all.
 */
export const PRIVILEGED_DB_REASONS: Readonly<Record<string, string>> = {
  'src/app/api/ai/chat/route.ts': 'tenants',
  'src/app/api/pos-opening-entries/[id]/close/route.ts': 'accounting_settings',
  'src/app/api/purchases/[id]/payments/route.ts': 'accounting_settings',
  'src/app/api/purchases/[id]/return/route.ts': 'accounting_settings',
  'src/app/api/users/route.ts': 'staff_invites, tenants',
  'src/app/api/warehouses/[id]/stock/route.ts': 'accounting_settings',
}

/** The dispositions of section 4.2 of the spec. */
export type HandlerDispositionCode = 'F' | 'D' | 'P' | 'W' | 'B' | 'C' | 'T'

export interface HandlerDisposition {
  /** The disposition of the handler. */
  d: HandlerDispositionCode
  /** Why the handler needs nothing; required for T. */
  reason?: string
}

/**
 * One entry per person handler that touches a branch-stamped or a child table:
 * `'<route file>#<METHOD>'`.
 *
 * The ratchet proves that every enumerated handler has an entry, that every
 * entry names a handler that exists, and that the closure of the handler names
 * a marker of the kind its disposition requires.
 */
export const HANDLER_DISPOSITIONS: Readonly<Record<string, HandlerDisposition>> = {
  'src/app/api/accounting/audit/route.ts#GET': { d: 'C', reason: 'Appendix A has no table row; its closing list and section 3.1 name accounting/audit C (raw SQL over the ledger).' },
  'src/app/api/accounting/dunnings/[id]/route.ts#GET': { d: 'C' },
  'src/app/api/accounting/dunnings/[id]/route.ts#PUT': { d: 'C' },
  'src/app/api/accounting/dunnings/route.ts#GET': { d: 'C' },
  'src/app/api/accounting/dunnings/route.ts#POST': { d: 'C' },
  'src/app/api/accounting/opening-balances/route.ts#GET': { d: 'C' },
  'src/app/api/accounting/opening-balances/route.ts#POST': { d: 'C' },
  'src/app/api/accounting/payment-entries/[id]/cancel/route.ts#POST': { d: 'B' },
  'src/app/api/accounting/payment-entries/outstanding-invoices/route.ts#GET': { d: 'C' },
  'src/app/api/accounting/payment-entries/route.ts#GET': { d: 'C', reason: 'Appendix A has no table row. A payment entry carries no branch; the accounting screens are OD-3 company screens.' },
  'src/app/api/accounting/payment-entries/route.ts#POST': { d: 'C', reason: 'Appendix A has no table row. The write touches no branch-stamped table; the accounting screens are OD-3 company screens.' },
  'src/app/api/accounting/payment-reconciliation/allocate/route.ts#POST': { d: 'C', reason: 'Appendix A has no table row. The handler belongs to the reconciliation screen, which appendix A marks C.' },
  'src/app/api/accounting/payment-reconciliation/reconcile/route.ts#POST': { d: 'B' },
  'src/app/api/accounting/payment-reconciliation/route.ts#GET': { d: 'C' },
  'src/app/api/accounting/payment-reconciliation/unreconcile/route.ts#POST': { d: 'B' },
  'src/app/api/accounting/reports/accounts-payable/route.ts#GET': { d: 'C' },
  'src/app/api/accounting/reports/accounts-receivable/route.ts#GET': { d: 'C' },
  'src/app/api/accounting/tax-templates/[id]/route.ts#DELETE': { d: 'T', reason: 'The tax templates are the configuration of the company: every branch prices with the same templates, the table carries no branch column and the handler reads no branch data.' },
  'src/app/api/accounting/tax-templates/[id]/route.ts#GET': { d: 'T', reason: 'The tax templates are the configuration of the company: every branch prices with the same templates, the table carries no branch column and the handler reads no branch data.' },
  'src/app/api/accounting/tax-templates/[id]/route.ts#PUT': { d: 'T', reason: 'The tax templates are the configuration of the company: every branch prices with the same templates, the table carries no branch column and the handler reads no branch data.' },
  'src/app/api/ai/chat/route.ts#POST': { d: 'C' },
  'src/app/api/ai/insights/route.ts#GET': { d: 'C' },
  'src/app/api/ai/rewrite-bug-report/route.ts#POST': { d: 'C', reason: 'Appendix A has no table row. The AI family is an OD-3 family without a branch link, so the screen is company-only.' },
  'src/app/api/ai/validate-action/route.ts#POST': { d: 'C' },
  'src/app/api/appointments/[id]/route.ts#DELETE': { d: 'B' },
  'src/app/api/appointments/[id]/route.ts#GET': { d: 'D' },
  'src/app/api/appointments/[id]/route.ts#PUT': { d: 'B' },
  'src/app/api/appointments/check-conflicts/route.ts#POST': { d: 'F' },
  'src/app/api/appointments/check-customer/route.ts#POST': { d: 'F' },
  'src/app/api/appointments/route.ts#GET': { d: 'F' },
  'src/app/api/appointments/route.ts#POST': { d: 'B' },
  'src/app/api/branches/[id]/assignments/route.ts#GET': { d: 'F' },
  'src/app/api/branches/[id]/assignments/route.ts#PATCH': { d: 'B' },
  'src/app/api/branches/route.ts#GET': { d: 'F' },
  'src/app/api/commission-payouts/[id]/route.ts#GET': { d: 'C' },
  'src/app/api/commission-payouts/[id]/route.ts#PUT': { d: 'C' },
  'src/app/api/commission-payouts/route.ts#POST': { d: 'C' },
  'src/app/api/commissions/[id]/route.ts#GET': { d: 'P' },
  'src/app/api/commissions/[id]/route.ts#PUT': { d: 'P' },
  'src/app/api/commissions/calculate/route.ts#POST': { d: 'C' },
  'src/app/api/commissions/route.ts#GET': { d: 'P' },
  'src/app/api/customers/[id]/route.ts#DELETE': { d: 'C' },
  'src/app/api/dashboard/stats/route.ts#GET': { d: 'F' },
  'src/app/api/dealer-allocations/[id]/route.ts#GET': { d: 'C' },
  'src/app/api/dealer-allocations/[id]/route.ts#PUT': { d: 'C' },
  'src/app/api/dealer-allocations/route.ts#GET': { d: 'C' },
  'src/app/api/dealer-allocations/route.ts#POST': { d: 'C' },
  'src/app/api/dealer-payments/[id]/confirm/route.ts#POST': { d: 'C' },
  'src/app/api/dealer-payments/[id]/route.ts#GET': { d: 'C' },
  'src/app/api/dealer-payments/[id]/route.ts#PUT': { d: 'C' },
  'src/app/api/dealer-payments/route.ts#GET': { d: 'C' },
  'src/app/api/dealer-payments/route.ts#POST': { d: 'C' },
  'src/app/api/dealers/[id]/balance/route.ts#GET': { d: 'W' },
  'src/app/api/dealers/[id]/route.ts#DELETE': { d: 'W' },
  'src/app/api/dealers/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/dealers/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/dealers/[id]/statement/route.ts#GET': { d: 'W' },
  'src/app/api/dealers/route.ts#GET': { d: 'W' },
  'src/app/api/dealers/route.ts#POST': { d: 'W' },
  'src/app/api/export/route.ts#GET': { d: 'F' },
  'src/app/api/gift-cards/[id]/redeem/route.ts#POST': { d: 'B' },
  'src/app/api/gift-cards/[id]/reload/route.ts#POST': { d: 'C' },
  'src/app/api/gift-cards/[id]/route.ts#DELETE': { d: 'C' },
  'src/app/api/gift-cards/[id]/route.ts#GET': { d: 'T', reason: 'A gift card is valid in every branch: the card carries no branch stamp and the sale that pays it carries the branch (OD-3).' },
  'src/app/api/held-sales/[id]/route.ts#DELETE': { d: 'B' },
  'src/app/api/held-sales/[id]/route.ts#GET': { d: 'D' },
  'src/app/api/held-sales/[id]/route.ts#PUT': { d: 'B' },
  'src/app/api/held-sales/route.ts#GET': { d: 'F' },
  'src/app/api/held-sales/route.ts#POST': { d: 'B' },
  'src/app/api/insurance-estimates/[id]/apply-template/route.ts#POST': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/attachments/link/route.ts#POST': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/attachments/route.ts#DELETE': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/attachments/route.ts#GET': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/attachments/route.ts#POST': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/convert/route.ts#POST': { d: 'B' },
  'src/app/api/insurance-estimates/[id]/items/route.ts#DELETE': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/items/route.ts#POST': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/items/route.ts#PUT': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/review/route.ts#PUT': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/revise/route.ts#POST': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/revisions/route.ts#GET': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/route.ts#DELETE': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/insurance-estimates/[id]/submit/route.ts#POST': { d: 'W' },
  'src/app/api/insurance-estimates/attachments/browse/route.ts#GET': { d: 'W' },
  'src/app/api/insurance-estimates/route.ts#GET': { d: 'W' },
  'src/app/api/insurance-estimates/route.ts#POST': { d: 'W' },
  'src/app/api/item-batches/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/item-batches/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/item-batches/route.ts#GET': { d: 'W' },
  'src/app/api/items/[id]/batches/route.ts#GET': { d: 'W' },
  'src/app/api/items/[id]/batches/route.ts#POST': { d: 'W' },
  'src/app/api/items/[id]/reservations/route.ts#GET': { d: 'W' },
  'src/app/api/items/[id]/route.ts#DELETE': { d: 'C' },
  'src/app/api/items/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/items/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/items/[id]/serial-numbers/route.ts#GET': { d: 'W' },
  'src/app/api/items/[id]/serial-numbers/route.ts#POST': { d: 'W' },
  'src/app/api/items/[id]/supplier-costs/route.ts#GET': { d: 'F' },
  'src/app/api/items/[id]/warehouse-stock/route.ts#GET': { d: 'W' },
  'src/app/api/items/barcode-lookup/route.ts#GET': { d: 'W' },
  'src/app/api/items/route.ts#GET': { d: 'W' },
  'src/app/api/items/route.ts#POST': { d: 'W' },
  'src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts#PUT': { d: 'P' },
  'src/app/api/kitchen-orders/[id]/route.ts#GET': { d: 'P' },
  'src/app/api/kitchen-orders/[id]/route.ts#PUT': { d: 'P' },
  'src/app/api/kitchen-orders/route.ts#GET': { d: 'P' },
  'src/app/api/layaways/[id]/complete/route.ts#POST': { d: 'B' },
  'src/app/api/layaways/[id]/forfeit/route.ts#POST': { d: 'C', reason: 'Appendix A has no row for this handler. The layaway family carries no branch (OD-3), so the screen is company-only.' },
  'src/app/api/layaways/[id]/payments/route.ts#GET': { d: 'C' },
  'src/app/api/layaways/[id]/payments/route.ts#POST': { d: 'C' },
  'src/app/api/layaways/[id]/route.ts#DELETE': { d: 'C' },
  'src/app/api/layaways/[id]/route.ts#GET': { d: 'C' },
  'src/app/api/layaways/route.ts#POST': { d: 'C' },
  'src/app/api/loyalty-transactions/route.ts#GET': { d: 'P' },
  'src/app/api/my/commissions/route.ts#GET': { d: 'T', reason: 'A person\'s own rows: the route filters by the session user, so it never shows the rows of another person.' },
  'src/app/api/pos-closing-entries/[id]/route.ts#GET': { d: 'D' },
  'src/app/api/pos-closing-entries/[id]/route.ts#PUT': { d: 'B' },
  'src/app/api/pos-closing-entries/route.ts#GET': { d: 'F' },
  'src/app/api/pos-daily-summary/route.ts#GET': { d: 'F' },
  'src/app/api/pos-opening-entries/[id]/close/route.ts#POST': { d: 'B' },
  'src/app/api/pos-opening-entries/[id]/route.ts#GET': { d: 'D' },
  'src/app/api/pos-opening-entries/[id]/route.ts#PUT': { d: 'B' },
  'src/app/api/pos-opening-entries/route.ts#GET': { d: 'F' },
  'src/app/api/pos-opening-entries/route.ts#POST': { d: 'B' },
  'src/app/api/pos-profiles/[id]/item-groups/route.ts#DELETE': { d: 'P' },
  'src/app/api/pos-profiles/[id]/item-groups/route.ts#GET': { d: 'P' },
  'src/app/api/pos-profiles/[id]/item-groups/route.ts#POST': { d: 'P' },
  'src/app/api/pos-profiles/[id]/item-groups/route.ts#PUT': { d: 'P' },
  'src/app/api/pos-profiles/[id]/payment-methods/route.ts#GET': { d: 'P' },
  'src/app/api/pos-profiles/[id]/payment-methods/route.ts#POST': { d: 'P' },
  'src/app/api/pos-profiles/[id]/route.ts#DELETE': { d: 'B' },
  'src/app/api/pos-profiles/[id]/route.ts#GET': { d: 'D' },
  'src/app/api/pos-profiles/[id]/route.ts#PUT': { d: 'B' },
  'src/app/api/pos-profiles/[id]/users/route.ts#DELETE': { d: 'B' },
  'src/app/api/pos-profiles/[id]/users/route.ts#GET': { d: 'P' },
  'src/app/api/pos-profiles/[id]/users/route.ts#POST': { d: 'B' },
  'src/app/api/pos-profiles/[id]/users/route.ts#PUT': { d: 'B' },
  'src/app/api/pos-profiles/route.ts#GET': { d: 'F' },
  'src/app/api/pos-profiles/route.ts#POST': { d: 'B' },
  'src/app/api/purchase-orders/[id]/attachments/route.ts#DELETE': { d: 'P' },
  'src/app/api/purchase-orders/[id]/attachments/route.ts#GET': { d: 'P' },
  'src/app/api/purchase-orders/[id]/attachments/route.ts#POST': { d: 'P' },
  'src/app/api/purchase-orders/[id]/create-invoice/route.ts#POST': { d: 'B' },
  'src/app/api/purchase-orders/[id]/items/[itemId]/route.ts#DELETE': { d: 'B' },
  'src/app/api/purchase-orders/[id]/items/[itemId]/route.ts#PUT': { d: 'B' },
  'src/app/api/purchase-orders/[id]/items/route.ts#DELETE': { d: 'B' },
  'src/app/api/purchase-orders/[id]/items/route.ts#GET': { d: 'P' },
  'src/app/api/purchase-orders/[id]/items/route.ts#POST': { d: 'B' },
  'src/app/api/purchase-orders/[id]/items/route.ts#PUT': { d: 'B' },
  'src/app/api/purchase-orders/[id]/receipts/route.ts#GET': { d: 'P' },
  'src/app/api/purchase-orders/[id]/receive/route.ts#POST': { d: 'B' },
  'src/app/api/purchase-orders/[id]/route.ts#DELETE': { d: 'B' },
  'src/app/api/purchase-orders/[id]/route.ts#GET': { d: 'D' },
  'src/app/api/purchase-orders/[id]/route.ts#PUT': { d: 'B' },
  'src/app/api/purchase-orders/bulk-action/route.ts#POST': { d: 'B' },
  'src/app/api/purchase-orders/route.ts#GET': { d: 'F' },
  'src/app/api/purchase-orders/route.ts#POST': { d: 'B' },
  'src/app/api/purchase-receipts/[id]/route.ts#DELETE': { d: 'B' },
  'src/app/api/purchase-receipts/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/purchase-receipts/route.ts#GET': { d: 'W' },
  'src/app/api/purchase-requisitions/[id]/approve/route.ts#POST': { d: 'C', reason: 'Appendix A has no row for this handler. The purchase requisition family is an OD-3 family (appendix A marks the rest of it C*).' },
  'src/app/api/purchase-requisitions/[id]/attachments/route.ts#DELETE': { d: 'C', reason: 'Appendix A has no row for this handler. The purchase requisition family is an OD-3 family (appendix A marks the rest of it C*).' },
  'src/app/api/purchase-requisitions/[id]/attachments/route.ts#GET': { d: 'C', reason: 'Appendix A has no row for this handler. The purchase requisition family is an OD-3 family (appendix A marks the rest of it C*).' },
  'src/app/api/purchase-requisitions/[id]/attachments/route.ts#POST': { d: 'C', reason: 'Appendix A has no row for this handler. The purchase requisition family is an OD-3 family (appendix A marks the rest of it C*).' },
  'src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts#POST': { d: 'B' },
  'src/app/api/purchase-requisitions/[id]/items/route.ts#GET': { d: 'C' },
  'src/app/api/purchase-requisitions/[id]/items/route.ts#POST': { d: 'C' },
  'src/app/api/purchase-requisitions/[id]/items/route.ts#PUT': { d: 'C' },
  'src/app/api/purchase-requisitions/[id]/reject/route.ts#POST': { d: 'C', reason: 'Appendix A has no row for this handler. The purchase requisition family is an OD-3 family (appendix A marks the rest of it C*).' },
  'src/app/api/purchase-requisitions/[id]/route.ts#GET': { d: 'C' },
  'src/app/api/purchase-requisitions/[id]/submit/route.ts#POST': { d: 'C' },
  'src/app/api/purchase-requisitions/route.ts#POST': { d: 'C' },
  'src/app/api/purchases/[id]/attachments/route.ts#DELETE': { d: 'P' },
  'src/app/api/purchases/[id]/attachments/route.ts#GET': { d: 'P' },
  'src/app/api/purchases/[id]/attachments/route.ts#POST': { d: 'P' },
  'src/app/api/purchases/[id]/items/[itemId]/route.ts#DELETE': { d: 'B' },
  'src/app/api/purchases/[id]/items/[itemId]/route.ts#PUT': { d: 'B' },
  'src/app/api/purchases/[id]/items/route.ts#GET': { d: 'P' },
  'src/app/api/purchases/[id]/items/route.ts#POST': { d: 'B' },
  'src/app/api/purchases/[id]/payments/route.ts#GET': { d: 'P' },
  'src/app/api/purchases/[id]/payments/route.ts#POST': { d: 'B' },
  'src/app/api/purchases/[id]/return/route.ts#POST': { d: 'B' },
  'src/app/api/purchases/[id]/route.ts#DELETE': { d: 'B' },
  'src/app/api/purchases/[id]/route.ts#GET': { d: 'D' },
  'src/app/api/purchases/[id]/route.ts#PUT': { d: 'B' },
  'src/app/api/purchases/route.ts#GET': { d: 'F' },
  'src/app/api/purchases/route.ts#POST': { d: 'B' },
  'src/app/api/refunds/route.ts#GET': { d: 'F' },
  'src/app/api/reports/aged-payables/route.ts#GET': { d: 'F' },
  'src/app/api/reports/category-sales/route.ts#GET': { d: 'F' },
  'src/app/api/reports/daily-sales/route.ts#GET': { d: 'F' },
  'src/app/api/reports/day-book/route.ts#GET': { d: 'C', reason: 'Appendix A has no row for this handler. The report reads the ledger of the company, which carries no branch, so the screen is company-only (OD-3, OD-4).' },
  'src/app/api/reports/expense-report/route.ts#GET': { d: 'C', reason: 'Appendix A has no row for this handler. The report reads the ledger of the company, which carries no branch, so the screen is company-only (OD-3, OD-4).' },
  'src/app/api/reports/food-cost-analysis/route.ts#GET': { d: 'F' },
  'src/app/api/reports/general-ledger/route.ts#GET': { d: 'C', reason: 'Appendix A has no row for this handler. The report reads the ledger of the company, which carries no branch, so the screen is company-only (OD-3, OD-4).' },
  'src/app/api/reports/item-profitability/route.ts#GET': { d: 'F' },
  'src/app/api/reports/item-velocity/route.ts#GET': { d: 'F' },
  'src/app/api/reports/job-card-profitability/route.ts#GET': { d: 'F' },
  'src/app/api/reports/margin-analysis/route.ts#GET': { d: 'F', reason: 'Appendix A has no row: section 3.1 lists this file as a raw-SQL reader to close by hand. The report reads sale_items joined to sales and filters the rows by the branch of the sale.' },
  'src/app/api/reports/menu-performance/route.ts#GET': { d: 'F' },
  'src/app/api/reports/parts-usage/route.ts#GET': { d: 'F' },
  'src/app/api/reports/payment-collection/route.ts#GET': { d: 'F' },
  'src/app/api/reports/peak-hours/route.ts#GET': { d: 'F' },
  'src/app/api/reports/purchase-by-supplier/route.ts#GET': { d: 'F' },
  'src/app/api/reports/purchase-summary/route.ts#GET': { d: 'F' },
  'src/app/api/reports/reorder-suggestions/route.ts#GET': { d: 'F' },
  'src/app/api/reports/sales-by-customer/route.ts#GET': { d: 'F' },
  'src/app/api/reports/sales-by-item/route.ts#GET': { d: 'F' },
  'src/app/api/reports/sales-pipeline/route.ts#GET': { d: 'W', reason: 'Appendix A has no row: section 3.1 lists this file as a raw-SQL reader to close by hand. The pipeline is built on vehicle_inventory and test_drives, which reach their branch through the stock location; the completed sales inside it are filtered on the branch of the sale.' },
  'src/app/api/reports/sales-summary/route.ts#GET': { d: 'F' },
  'src/app/api/reports/service-revenue/route.ts#GET': { d: 'F' },
  'src/app/api/reports/shrinkage-report/route.ts#GET': { d: 'W', reason: 'Appendix A has no row: section 3.1 lists this file as a raw-SQL reader to close by hand. The report reads stock_take_items joined to stock_takes and warehouses, so the rows are filtered by the branch of the stock location.' },
  'src/app/api/reports/stock-balance/route.ts#GET': { d: 'F' },
  'src/app/api/reports/stock-movement/route.ts#GET': { d: 'F' },
  'src/app/api/reports/supplier-performance/route.ts#GET': { d: 'F', reason: 'Appendix A has no row: section 3.1 lists this file as a raw-SQL reader to close by hand. The report reads purchase_orders and purchases in subqueries and filters both by their branch.' },
  'src/app/api/reports/table-turnover/route.ts#GET': { d: 'F' },
  'src/app/api/reports/tax-report/route.ts#GET': { d: 'F' },
  'src/app/api/reports/technician-performance/route.ts#GET': { d: 'F' },
  'src/app/api/reports/vehicle-aging/route.ts#GET': { d: 'W', reason: 'Appendix A has no row: section 3.1 lists this file as a raw-SQL reader to close by hand. The report reads vehicle_inventory joined to warehouses, so the rows are filtered by the branch of the stock location.' },
  'src/app/api/reports/warranty-tracker/route.ts#GET': { d: 'F', reason: 'Appendix A has no row: section 3.1 lists this file as a raw-SQL reader to close by hand. The report reads vehicle_warranties joined to sales and filters the rows by the branch of the sale.' },
  'src/app/api/reports/waste-analysis/route.ts#GET': { d: 'F', reason: 'Appendix A has no row: section 3.1 lists this file as a raw-SQL reader to close by hand. The report reads stock_movements and filters the rows by the branch of the movement.' },
  'src/app/api/reservations/[id]/route.ts#DELETE': { d: 'C' },
  'src/app/api/reservations/[id]/route.ts#GET': { d: 'C' },
  'src/app/api/reservations/[id]/route.ts#PUT': { d: 'C' },
  'src/app/api/reservations/route.ts#GET': { d: 'C' },
  'src/app/api/reservations/route.ts#POST': { d: 'C' },
  'src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts#DELETE': { d: 'B' },
  'src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts#PUT': { d: 'B' },
  'src/app/api/restaurant-orders/[id]/items/route.ts#GET': { d: 'P' },
  'src/app/api/restaurant-orders/[id]/items/route.ts#POST': { d: 'B' },
  'src/app/api/restaurant-orders/[id]/route.ts#DELETE': { d: 'B' },
  'src/app/api/restaurant-orders/[id]/route.ts#GET': { d: 'D' },
  'src/app/api/restaurant-orders/[id]/route.ts#PUT': { d: 'B' },
  'src/app/api/restaurant-orders/route.ts#GET': { d: 'F' },
  'src/app/api/restaurant-orders/route.ts#POST': { d: 'B' },
  'src/app/api/restaurant-tables/merge/[id]/route.ts#PUT': { d: 'C' },
  'src/app/api/restaurant-tables/merge/route.ts#POST': { d: 'C' },
  'src/app/api/sales-orders/[id]/create-invoice/route.ts#POST': { d: 'B' },
  'src/app/api/sales-orders/[id]/route.ts#DELETE': { d: 'W' },
  'src/app/api/sales-orders/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/sales-orders/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/sales-orders/route.ts#GET': { d: 'W' },
  'src/app/api/sales-orders/route.ts#POST': { d: 'W' },
  'src/app/api/sales/[id]/payment-link/check/route.ts#POST': { d: 'P' },
  'src/app/api/sales/[id]/payment-link/route.ts#GET': { d: 'P' },
  'src/app/api/sales/[id]/payment-link/route.ts#POST': { d: 'P' },
  'src/app/api/sales/[id]/payments/route.ts#GET': { d: 'P' },
  'src/app/api/sales/[id]/payments/route.ts#POST': { d: 'B' },
  'src/app/api/sales/[id]/route.ts#GET': { d: 'D' },
  'src/app/api/sales/[id]/route.ts#PUT': { d: 'B' },
  'src/app/api/sales/dashboard-stats/route.ts#GET': { d: 'F' },
  'src/app/api/sales/route.ts#GET': { d: 'F' },
  'src/app/api/sales/route.ts#POST': { d: 'B' },
  'src/app/api/search/route.ts#GET': { d: 'F' },
  'src/app/api/serial-numbers/[id]/movements/route.ts#GET': { d: 'W' },
  'src/app/api/serial-numbers/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/serial-numbers/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/serial-numbers/by-ids/route.ts#GET': { d: 'W' },
  'src/app/api/serial-numbers/route.ts#GET': { d: 'W' },
  'src/app/api/serial-numbers/search/route.ts#GET': { d: 'W' },
  'src/app/api/stock-adjustments/bulk/preview/route.ts#POST': { d: 'W' },
  'src/app/api/stock-adjustments/bulk/route.ts#POST': { d: 'B' },
  'src/app/api/stock-movements/route.ts#GET': { d: 'F' },
  'src/app/api/stock-takes/[id]/complete/route.ts#POST': { d: 'B' },
  'src/app/api/stock-takes/[id]/items/route.ts#PUT': { d: 'W' },
  'src/app/api/stock-takes/[id]/route.ts#DELETE': { d: 'W' },
  'src/app/api/stock-takes/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/stock-takes/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/stock-takes/route.ts#GET': { d: 'W' },
  'src/app/api/stock-takes/route.ts#POST': { d: 'W' },
  'src/app/api/stock-transfers/[id]/route.ts#DELETE': { d: 'B' },
  'src/app/api/stock-transfers/[id]/route.ts#GET': { d: 'D' },
  'src/app/api/stock-transfers/[id]/route.ts#PUT': { d: 'B' },
  'src/app/api/stock-transfers/route.ts#GET': { d: 'F' },
  'src/app/api/stock-transfers/route.ts#POST': { d: 'B' },
  'src/app/api/supplier-quotations/[id]/attachments/route.ts#DELETE': { d: 'C' },
  'src/app/api/supplier-quotations/[id]/attachments/route.ts#GET': { d: 'C' },
  'src/app/api/supplier-quotations/[id]/attachments/route.ts#POST': { d: 'C' },
  'src/app/api/supplier-quotations/[id]/convert-to-po/route.ts#POST': { d: 'B' },
  'src/app/api/supplier-quotations/[id]/items/route.ts#POST': { d: 'C' },
  'src/app/api/supplier-quotations/[id]/route.ts#DELETE': { d: 'C' },
  'src/app/api/supplier-quotations/[id]/route.ts#GET': { d: 'C' },
  'src/app/api/supplier-quotations/[id]/route.ts#PUT': { d: 'C' },
  'src/app/api/supplier-quotations/compare/route.ts#GET': { d: 'C' },
  'src/app/api/supplier-quotations/route.ts#GET': { d: 'C' },
  'src/app/api/supplier-quotations/route.ts#POST': { d: 'C' },
  'src/app/api/suppliers/[id]/balance-history/route.ts#GET': { d: 'F' },
  'src/app/api/suppliers/[id]/item-costs/route.ts#GET': { d: 'F' },
  'src/app/api/suppliers/[id]/performance/route.ts#GET': { d: 'F' },
  'src/app/api/suppliers/[id]/route.ts#DELETE': { d: 'C' },
  'src/app/api/test-drives/[id]/route.ts#DELETE': { d: 'W' },
  'src/app/api/test-drives/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/test-drives/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/test-drives/route.ts#GET': { d: 'W' },
  'src/app/api/test-drives/route.ts#POST': { d: 'W' },
  'src/app/api/trade-ins/[id]/route.ts#DELETE': { d: 'W' },
  'src/app/api/trade-ins/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/trade-ins/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/trade-ins/route.ts#GET': { d: 'W' },
  'src/app/api/trade-ins/route.ts#POST': { d: 'W' },
  'src/app/api/users/[id]/warehouses/route.ts#GET': { d: 'W' },
  'src/app/api/users/[id]/warehouses/route.ts#PUT': { d: 'W' },
  'src/app/api/users/route.ts#GET': { d: 'W' },
  'src/app/api/vehicle-documents/[id]/route.ts#DELETE': { d: 'W' },
  'src/app/api/vehicle-documents/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/vehicle-documents/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/vehicle-documents/expiring/route.ts#GET': { d: 'W' },
  'src/app/api/vehicle-documents/route.ts#GET': { d: 'W', reason: 'reads the documents of the vehicles of a stock location' },
  'src/app/api/vehicle-documents/route.ts#POST': { d: 'W' },
  'src/app/api/vehicle-expenses/[id]/route.ts#DELETE': { d: 'W' },
  'src/app/api/vehicle-expenses/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/vehicle-expenses/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/vehicle-expenses/route.ts#GET': { d: 'W' },
  'src/app/api/vehicle-expenses/route.ts#POST': { d: 'W' },
  'src/app/api/vehicle-imports/[id]/calculate-tax/route.ts#POST': { d: 'C' },
  'src/app/api/vehicle-imports/[id]/route.ts#DELETE': { d: 'C' },
  'src/app/api/vehicle-imports/[id]/route.ts#GET': { d: 'C' },
  'src/app/api/vehicle-imports/[id]/route.ts#PUT': { d: 'C' },
  'src/app/api/vehicle-imports/route.ts#GET': { d: 'C' },
  'src/app/api/vehicle-imports/route.ts#POST': { d: 'C' },
  'src/app/api/vehicle-inspections/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/vehicle-inspections/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/vehicle-inspections/route.ts#GET': { d: 'W', reason: 'reads the inspections of the vehicles of a stock location' },
  'src/app/api/vehicle-inspections/route.ts#POST': { d: 'W' },
  'src/app/api/vehicle-inventory/[id]/route.ts#DELETE': { d: 'W' },
  'src/app/api/vehicle-inventory/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/vehicle-inventory/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/vehicle-inventory/route.ts#GET': { d: 'W' },
  'src/app/api/vehicle-inventory/route.ts#POST': { d: 'W' },
  'src/app/api/vehicle-inventory/stats/route.ts#GET': { d: 'W' },
  'src/app/api/vehicle-sales/[id]/route.ts#DELETE': { d: 'P' },
  'src/app/api/vehicle-sales/[id]/route.ts#GET': { d: 'D' },
  'src/app/api/vehicle-sales/[id]/route.ts#PUT': { d: 'P' },
  'src/app/api/vehicle-sales/route.ts#GET': { d: 'F' },
  'src/app/api/vehicle-sales/route.ts#POST': { d: 'B' },
  'src/app/api/vehicle-warranties/[id]/route.ts#DELETE': { d: 'W' },
  'src/app/api/vehicle-warranties/[id]/route.ts#GET': { d: 'W' },
  'src/app/api/vehicle-warranties/[id]/route.ts#PUT': { d: 'W' },
  'src/app/api/vehicle-warranties/route.ts#GET': { d: 'W' },
  'src/app/api/vehicle-warranties/route.ts#POST': { d: 'W' },
  'src/app/api/vehicles/[id]/appointments/route.ts#GET': { d: 'F' },
  'src/app/api/vehicles/[id]/route.ts#DELETE': { d: 'C' },
  'src/app/api/vehicles/[id]/service-history/route.ts#GET': { d: 'F' },
  'src/app/api/warehouses/[id]/route.ts#DELETE': { d: 'B' },
  'src/app/api/warehouses/[id]/route.ts#GET': { d: 'D' },
  'src/app/api/warehouses/[id]/route.ts#PUT': { d: 'B' },
  'src/app/api/warehouses/[id]/stock/route.ts#GET': { d: 'W' },
  'src/app/api/warehouses/[id]/stock/route.ts#POST': { d: 'B' },
  'src/app/api/warehouses/route.ts#GET': { d: 'F' },
  'src/app/api/warehouses/route.ts#POST': { d: 'B' },
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/damage-marks/route.ts#DELETE': { d: 'P' },
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/damage-marks/route.ts#GET': { d: 'P' },
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/damage-marks/route.ts#POST': { d: 'P' },
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/damage-marks/route.ts#PUT': { d: 'P' },
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route.ts#DELETE': { d: 'P' },
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route.ts#GET': { d: 'P' },
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route.ts#POST': { d: 'P' },
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/responses/route.ts#GET': { d: 'P' },
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/responses/route.ts#POST': { d: 'P' },
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/route.ts#DELETE': { d: 'P' },
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/route.ts#GET': { d: 'P' },
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/route.ts#PUT': { d: 'P' },
  'src/app/api/work-orders/[id]/inspections/route.ts#GET': { d: 'P' },
  'src/app/api/work-orders/[id]/inspections/route.ts#POST': { d: 'P' },
  'src/app/api/work-orders/[id]/invoice/route.ts#POST': { d: 'B' },
  'src/app/api/work-orders/[id]/parts/route.ts#DELETE': { d: 'B' },
  'src/app/api/work-orders/[id]/parts/route.ts#POST': { d: 'B' },
  'src/app/api/work-orders/[id]/parts/route.ts#PUT': { d: 'B' },
  'src/app/api/work-orders/[id]/route.ts#DELETE': { d: 'B' },
  'src/app/api/work-orders/[id]/route.ts#GET': { d: 'D' },
  'src/app/api/work-orders/[id]/route.ts#PUT': { d: 'B' },
  'src/app/api/work-orders/[id]/services/route.ts#DELETE': { d: 'B' },
  'src/app/api/work-orders/[id]/services/route.ts#POST': { d: 'B' },
  'src/app/api/work-orders/[id]/services/route.ts#PUT': { d: 'B' },
  'src/app/api/work-orders/route.ts#GET': { d: 'F' },
  'src/app/api/work-orders/route.ts#POST': { d: 'B' },
  'src/app/api/workspace/chart-data/route.ts#GET': { d: 'C' },
  'src/app/api/workspace/number-card/route.ts#GET': { d: 'C' },
  'src/app/api/workspace/quick-list/route.ts#GET': { d: 'C' },
}
