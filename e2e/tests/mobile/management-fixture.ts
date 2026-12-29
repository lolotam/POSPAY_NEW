// Test-only synthetic bridge extension for the isolated daily-management suite
// (T036, 037-F: FR-018).
//
// Builds on the recovery fixture: the packaged client (mobile/dist) is loaded
// from loopback, the Capacitor bridge is replaced by an in-page script, and
// the onboarding/recovery synthetic bridge already answers PosPayApi,
// PosPayAccount, PosPayDevice, PosPaySale, PosPayDraft and PosPayOperations.
// This extension adds the `PosPayManagement` plugin (version 1) at the native
// boundary, backed by a seeded two-branch company ledger (branches, warehouses,
// balances, staff, items, customers, invoices, shifts) persisted in page
// storage so a reload is a restart. Every call is re-authorized by the
// synthetic server against the seeded live permissions of the role (the same
// defaults as src/lib/auth/roles.ts), the caller's branch scope, and strict
// input keys (an unknown key, such as a credit limit or blocked flag, is
// INVALID_REQUEST and changes nothing). `faults.transferLostResponse` and
// `faults.collectLostResponse` commit the operation on the service and lose
// the response once, so the client must read the operation outcome instead of
// retrying. The page never sees a credential or a binding secret, and no
// production path is touched. This proves the client flows; it is not a native
// run.
//
// Minimal expected PosPayManagement bridge contract (T038/T039/T040 implement
// the client to it). Every method takes { version: 1, ...input } and answers a
// BridgeResult<T> through the shared invoke() helper; the native plugin maps
// it to POST /api/mobile/management { action, input } on the mobile API host
// and applies the shared recovery contract of specs/037-pospay-mobile/
// contracts/mobile.md. Unknown input keys are INVALID_REQUEST (strict bodies).
// Money is a KWD string with exactly three fractional digits; quantities are
// integers; ids are opaque UUIDs. A stock write and a collection are
// operations: the client generates one operationId (UUID) when the review
// begins and reuses it for the confirm and any outcome read. A call without
// reviewedRevision reserves and returns the frozen terms; a call with
// reviewedRevision equal to the reserved revision commits once and returns the
// committed result; the confirm call repeats the same input fields plus
// reviewedRevision; repeating the same confirm returns the same committed
// result without a second effect. A lost confirm response is never retried
// automatically: the client reads outcome({operationId}).
//
// - state({version}) -> {
//     permissions: { manageUsers, viewReports, managePOS, manageItems, manageInventory,
//       manageCustomers, createSales },      // the caller's live permissions
//     branches: [{ id, name }],              // the caller's branch scope
//     assignableRoles: string[],             // roles the caller may assign
//     roles: [{ role, permissions: string[] }], // role preview (manageUsers only)
//     staff: [{ userId, name, role, branchIds, version, editable }], // manageUsers only
//       branchIds are the stored branches inside the caller's scope; editable is
//       true when the member's role is in assignableRoles.
//     items: [{ itemId, name, sku, sellingPrice, updatedAt }],       // manageItems only
//     warehouses: [{ warehouseId, name, branchId, branchName }],     // manageInventory only
//     balances: [{ warehouseId, itemId, quantity }],                 // manageInventory only
//     customers: [{ customerId, name, phone, balance, advances, updatedAt }]
//   }                                                                 // manageCustomers only
//   customer.balance is the outstanding receivable (sum of dues of the
//   caller's in-scope invoices); advances is the recorded advance balance.
// - teamUpdate({staffUserId, expectedVersion, role, branchIds}) -> staff
//   Requires manageUsers. The member's current role must be in
//   assignableRoles, the new role must be in assignableRoles and every branch
//   must be in the caller's scope, else FORBIDDEN. STAFF_CHANGED (409) on a
//   stale version.
// - report({kind: 'sales' | 'shifts', date, branchId}) -> report
//   sales requires viewReports; shifts requires managePOS. branchId must be a
//   company branch inside the caller's scope, else FORBIDDEN.
//   sales -> { kind:'sales', date, branchId, branchName,
//     invoices: [{ saleId, invoiceNo, date, customerId, customerName, branchId,
//       branchName, total, paid, due }], count, total }
//   shifts -> { kind:'shifts', date, branchId, branchName,
//     shifts: [{ shiftId, branchId, branchName, cashierName, openingCash,
//       expectedCash, countedCash, variance, status }], totalExpected, totalCounted }
// - invoice({saleId}) -> { saleId, invoiceNo, date, branchId, branchName,
//     customerId, customerName, lines: [{ itemId, name, quantity, price, subtotal }],
//     total, payments: [{ method, amount }] }
//   Requires viewReports. An invoice outside the caller's scope is NOT_FOUND.
//   payments are aggregated per method (same-method collections merge).
// - itemCreate({name, sellingPrice, sku?}) -> item. Requires manageItems.
// - itemUpdate({itemId, expectedUpdatedAt, name?, sellingPrice?}) -> item.
//   Requires manageItems; at least one of name/sellingPrice; ITEM_CHANGED (409).
// - stockCount({operationId, warehouseId, itemId, countedQuantity, reviewedRevision?})
//     -> { operationId, state:'reserved', revision, terms } |
//        { operationId, state:'committed', revision, result }
//   Requires manageInventory; the warehouse must be in scope (FORBIDDEN). A
//   count records the counted quantity and creates no balance movement.
//   terms = { warehouseId, warehouseName, itemId, itemName, countedQuantity,
//     currentQuantity }. result = { countId, countNo, warehouseId, warehouseName,
//     itemId, itemName, currentQuantity, countedQuantity }.
// - stockAdjust({operationId, warehouseId, itemId, newQuantity, reason?, reviewedRevision?})
//     -> same review/confirm envelope
//   Requires manageInventory; the warehouse must be in scope.
//   terms = { warehouseId, warehouseName, itemId, itemName, currentQuantity,
//     newQuantity, reason? } (reason only when provided). result = { adjustmentId,
//     adjustmentNo, warehouseId, warehouseName, itemId, itemName,
//     previousQuantity, newQuantity }. STOCK_CHANGED (409) if the balance moved
//     since the reservation.
// - stockTransfer({operationId, fromWarehouseId, toWarehouseId, itemId, quantity,
//     reviewedRevision?}) -> same review/confirm envelope
//   Requires manageInventory; BOTH warehouses must be in the caller's scope
//   (FORBIDDEN otherwise, no partial move). terms = { fromWarehouseId,
//     fromWarehouseName, toWarehouseId, toWarehouseName, itemId, itemName,
//     quantity, availableQuantity }. result = { transferId, transferNo,
//     fromWarehouseId, fromWarehouseName, toWarehouseId, toWarehouseName,
//     itemId, itemName, quantity }. INSUFFICIENT_STOCK (409) if unavailable.
// - customerCreate({name, phone?}) -> customer. Requires manageCustomers.
// - customerUpdate({customerId, expectedUpdatedAt, name?, phone?}) -> customer.
//   Requires manageCustomers; at least one of name/phone; CUSTOMER_CHANGED (409).
//   Any other key (creditLimit, blocked, ...) is INVALID_REQUEST.
// - statement({customerId}) -> { customerId, customerName, phone, balance,
//     advances, rows: [{ invoiceId, invoiceNo, date, branchId, branchName,
//     total, paid, due }] }
//   Requires manageCustomers. Rows and balance cover only the caller's branch
//   scope: a branch-limited session never sees another branch's rows or sums.
// - collect({operationId, customerId, invoiceId, amount, method, reviewedRevision?})
//     -> same review/confirm envelope; method 'cash' | 'knet' | 'card'
//   Requires manageCustomers and createSales. The invoice must belong to the
//   customer and be inside the caller's branch scope, with a due amount (else
//   NOT_FOUND / COLLECTION_CHANGED); amount may exceed the due (the excess goes
//   to Customer Advances).
//   terms = { customerId, customerName, invoiceId, invoiceNo, remaining,
//     amount, method, toAdvances }. result (the single receipt) = { receiptId,
//     receiptNo, customerId, customerName, invoiceId, invoiceNo, branchId,
//     amount, appliedAmount, advancesAmount, method, collectedAt }.
//   COLLECTION_CHANGED (409) if the invoice due moved since the reservation.
// - outcome({operationId}) -> { operationId, kind, state, revision, terms?,
//     result?, resultRef? }
//   Read-only authoritative status of the operation: state is 'reserved' |
//   'in_progress' | 'committed' | 'closed_no_effect' | 'manual_review'; a
//   committed operation carries the stored result. Unknown ids are NOT_FOUND.
//   Never writes and never retries the confirmation.
// - Refusals: FORBIDDEN (403), INVALID_REQUEST (400), NOT_FOUND (404),
//   STAFF_CHANGED / ITEM_CHANGED / CUSTOMER_CHANGED / STOCK_CHANGED /
//   INSUFFICIENT_STOCK / REVIEW_STALE / COLLECTION_CHANGED (409),
//   MOBILE_VERSION_UNSUPPORTED (400), UNAUTHENTICATED (401), NETWORK_UNAVAILABLE
//   (lost-response fault: the write committed, the reply never arrived).
//
// Expected client surface (T038 team and reports, T039 catalog and stock, T040
// customers), rendered in the authenticated home for the current context. The
// top-level sections are regions (section aria-label) whose accessible names
// are "Team access" (when manageUsers), "Reports" (when viewReports or
// managePOS), "Catalog" (when manageItems), "Stock" (when manageInventory) and
// "Customers" (when manageCustomers). Each open panel is a region whose
// accessible name equals its heading; each record row is a listitem
// (role=listitem). Money shows through Kwd ("KWD 1.250"). Review, receipt,
// summary and result lists hold items written "Label: value" (the Kwd display
// is the value). Method labels: Cash, KNET, Card. Roles show their translated
// label and permission names show as raw names.
// - Team access (when manageUsers): list "Roles" (each row: the role label and
//   its permission names); list "Team members" (name, role label, branch names;
//   "Edit assignment" only when the row is editable). "Edit assignment" opens
//   region "Edit assignment": combobox "Role" (assignableRoles labels), one
//   checkbox per branch in scope labelled with the branch name (checked for the
//   member's branches), "Save assignment" (teamUpdate), "Close".
// - Reports (when viewReports or managePOS): combobox "Report branch" (scope
//   branches), date field "Report date" (type=date), "Run sales report" when
//   viewReports and "Run shift report" when managePOS. Sales result: list
//   "Sales report" (rows: invoice no, customer name, branch name, date, Kwd
//   total, "Open invoice") and list "Sales summary" ("Invoices: n", "Total
//   sales: KWD x"). Shift result: list "Shifts" (rows: cashier name, branch
//   name, "Opening cash: KWD x", "Expected cash: KWD x", "Counted cash: KWD x",
//   "Variance: KWD x", status Closed/Open) and list "Shifts summary" ("Total
//   expected: KWD x", "Total counted: KWD x"). "Open invoice" opens region
//   "Invoice INV-0001": customer, branch, date; list "Invoice lines" (rows:
//   name, "{quantity} × KWD {price}", Kwd subtotal); list "Invoice summary"
//   ("Total: KWD x"); list "Payments" ("Cash: KWD x" / "KNET: KWD x" /
//   "Card: KWD x"); "Close".
// - Catalog (when manageItems): region "Catalog", "New item" opens region "New
//   item" (fields "Item name", "Selling price", "SKU"; "Save item", "Close");
//   list "Items" (rows: name, SKU when present, Kwd price, "Edit item" opening
//   region "Edit item" with the same fields prefilled and "Save item").
//   itemUpdate sends itemId, expectedUpdatedAt and only the changed fields.
// - Stock (when manageInventory): region "Stock", list "Warehouse balances"
//   (rows: warehouse name, item name, "Quantity: n"; "Count stock", "Adjust
//   stock", "Transfer stock"). "Count stock" opens region "Stock count": field
//   "Counted quantity", "Review count" -> list "Review" ("Warehouse: …",
//   "Item: …", "Counted quantity: n", "Current quantity: n") and "Confirm
//   count" -> notice "Count recorded" and list "Result" ("Count no.: SC-0001");
//   "Close". "Adjust stock" opens region "Stock adjustment": fields "New
//   quantity", "Reason"; "Review adjustment" -> list "Review" ("Warehouse: …",
//   "Item: …", "Current quantity: n", "New quantity: n", "Reason: …" when
//   present) and "Confirm adjustment" -> notice "Adjustment recorded", list
//   "Result" ("Adjustment no.: ADJ-0001"); "Close". "Transfer stock" opens
//   region "Stock transfer": combobox "Destination warehouse" (the other
//   in-scope warehouses), field "Quantity", "Review transfer" -> list "Review"
//   ("From: …", "To: …", "Item: …", "Quantity: n") and "Confirm transfer" ->
//   notice "Transfer recorded", list "Result" ("Transfer no.: TR-0001");
//   "Close".
// - Customers (when manageCustomers): region "Customers", "New customer" opens
//   region "New customer" (fields "Customer name", "Phone"; "Save customer",
//   "Close"); list "Customers" (rows: name, phone, "Balance: KWD x", "Edit
//   customer", "Statement", and "Collect payment" when createSales). "Edit
//   customer" opens region "Edit customer" with the same fields prefilled and
//   "Save customer" (customerUpdate sends only the changed fields). "Statement"
//   opens region "Customer statement": customer name; list "Statement summary"
//   ("Balance: KWD x", "Advances: KWD x"); list "Statement rows" (rows: invoice
//   no, date, branch name, "Total: KWD x", "Paid: KWD x", "Due: KWD x");
//   "Close". "Collect payment" opens region "Collect payment": combobox
//   "Invoice" (options are the customer's in-scope statement rows with due > 0,
//   labelled "INV-0002 · KWD 5.000 due"); field "Amount"; combobox "Method"
//   (Cash, KNET, Card); "Review collection" -> list "Review" ("Customer: …",
//   "Invoice: …", "Amount: KWD x", "Method: Cash", "Remaining: KWD x", "To
//   customer advances: KWD x") and "Confirm collection" -> the panel becomes
//   region "Collection receipt" with list "Receipt" ("Receipt no.: RC-0001",
//   "Customer: …", "Invoice: …", "Amount: KWD x", "Applied to invoice: KWD x",
//   "Customer advances: KWD x", "Method: Cash") and "Close". Exactly one
//   receipt per collection; two synchronous taps send one confirmation.
// - Ambiguous confirm (a lost response or any failure of the confirm call):
//   the panel stays open, shows the alert "The result of the last action is
//   unknown. Check the operation before continuing." and a "Check the
//   operation" button, and hides the confirm button. Nothing is retried
//   automatically. "Check the operation" calls outcome({operationId}) and, for
//   a committed operation, shows the receipt or the recorded result.
// - No purchase, manufacturing, credit-limit or customer-blocking control is
//   rendered anywhere in the management workspace.

import { defaultSeed, type OnboardingSeed } from './onboarding-fixture'
import { syntheticRecoveryBridgeInit, type RecoverySeed } from './recovery-fixture'

export type ManagementPermissionName =
  | 'manageUsers' | 'viewReports' | 'managePOS' | 'manageItems' | 'manageInventory' | 'manageCustomers' | 'createSales'
export type ManagementRole = 'owner' | 'manager' | 'cashier' | 'waiter' | 'stock_manager'

export type ManagementFaults = {
  /** The transfer commits on the service and its confirm response is lost once. */
  transferLostResponse?: boolean
  /** The collection commits on the service and its confirm response is lost once. */
  collectLostResponse?: boolean
}

export type ManagementSeedData = {
  branches?: Array<{ id: string; name: string }>
  warehouses?: Array<{ warehouseId: string; name: string; branchId: string }>
  staff?: Array<{ userId?: string; name: string; role: ManagementRole; branchIds: string[]; version?: number }>
  items?: Array<{ itemId?: string; name: string; sku?: string; sellingPrice: string; updatedAt?: string }>
  balances?: Array<{ warehouseId: string; itemId: string; quantity: number }>
  customers?: Array<{ customerId?: string; name: string; phone?: string; updatedAt?: string }>
  invoices?: Array<{
    saleId?: string
    invoiceNo?: string
    branchId: string
    date: string
    customerId: string
    lines: Array<{ itemId: string; quantity: number }>
    payments?: Array<{ method: string; amount: string }>
  }>
  shifts?: Array<{
    shiftId?: string
    branchId: string
    date: string
    cashierName: string
    openingCash: string
    expectedCash: string
    countedCash: string
    variance: string
    status?: 'open' | 'closed'
  }>
}

export type ManagementSeedOptions = {
  branchIds?: string[]
  permissions?: Partial<Record<ManagementPermissionName, boolean>>
  faults?: ManagementFaults
  data?: ManagementSeedData
}

export type ManagementSeed = {
  role: ManagementRole
  permissions: Record<ManagementPermissionName, boolean>
  branchIds: string[]
  faults?: ManagementFaults
  data?: ManagementSeedData
}

export type ManagementAppSeed = Omit<OnboardingSeed, 'companies'> & RecoverySeed & {
  companies: NonNullable<OnboardingSeed['companies']>
  management: ManagementSeed
}

export const MANAGEMENT_APP_PASSWORD = 'Synthetic-Pass-037'

export const MANAGEMENT_COMPANY = { id: '37000000-0000-4000-8000-000000000037', name: 'Management Fixture' }
export const BRANCH_MAIN = { id: '37000000-0000-4000-8000-000000000067', name: 'Main Branch' }
export const BRANCH_MARINA = { id: '37000000-0000-4000-8000-000000000068', name: 'Marina Branch' }

export const WAREHOUSE_MAIN = { warehouseId: '37000000-0000-4000-8000-000000000201', name: 'Main Store', branchId: BRANCH_MAIN.id }
export const WAREHOUSE_BACKROOM = { warehouseId: '37000000-0000-4000-8000-000000000202', name: 'Main Backroom', branchId: BRANCH_MAIN.id }
export const WAREHOUSE_MARINA = { warehouseId: '37000000-0000-4000-8000-000000000203', name: 'Marina Store', branchId: BRANCH_MARINA.id }

export const ITEM_TEA = { itemId: '37000000-0000-4000-8000-000000000211', name: 'Green Tea', sku: 'TEA-01', sellingPrice: '1.250' }
export const ITEM_COFFEE = { itemId: '37000000-0000-4000-8000-000000000212', name: 'Arabic Coffee', sku: 'COF-01', sellingPrice: '2.500' }
export const ITEM_TEAPOT = { itemId: '37000000-0000-4000-8000-000000000213', name: 'Teapot', sku: 'POT-01', sellingPrice: '7.500' }

export const STAFF_OMAR = { userId: '37000000-0000-4000-8000-000000000231', name: 'Omar Saleh', role: 'owner' as const, branchIds: [BRANCH_MAIN.id, BRANCH_MARINA.id] }
export const STAFF_DANA = { userId: '37000000-0000-4000-8000-000000000232', name: 'Dana Khalid', role: 'manager' as const, branchIds: [BRANCH_MAIN.id] }
export const STAFF_SALEM = { userId: '37000000-0000-4000-8000-000000000233', name: 'Salem Yousef', role: 'cashier' as const, branchIds: [BRANCH_MAIN.id] }
export const STAFF_MAHA = { userId: '37000000-0000-4000-8000-000000000234', name: 'Maha Noor', role: 'stock_manager' as const, branchIds: [BRANCH_MAIN.id] }

export const CUSTOMER_NOURA = { customerId: '37000000-0000-4000-8000-000000000221', name: 'Noura Al-Sabah', phone: '55500011' }
export const CUSTOMER_HAMAD = { customerId: '37000000-0000-4000-8000-000000000222', name: 'Hamad Fadel', phone: '55500022' }

export const INVOICE_MAIN_NOURA = {
  saleId: '37000000-0000-4000-8000-000000000241', invoiceNo: 'INV-0001', branchId: BRANCH_MAIN.id, date: '2026-12-30',
  customerId: CUSTOMER_NOURA.customerId,
  lines: [{ itemId: ITEM_TEA.itemId, quantity: 2 }, { itemId: ITEM_COFFEE.itemId, quantity: 1 }],
  payments: [{ method: 'cash', amount: '2.000' }],
}
export const INVOICE_MARINA_NOURA = {
  saleId: '37000000-0000-4000-8000-000000000242', invoiceNo: 'INV-0002', branchId: BRANCH_MARINA.id, date: '2026-12-30',
  customerId: CUSTOMER_NOURA.customerId,
  lines: [{ itemId: ITEM_TEAPOT.itemId, quantity: 1 }],
  payments: [{ method: 'knet', amount: '2.500' }],
}
export const INVOICE_MAIN_HAMAD = {
  saleId: '37000000-0000-4000-8000-000000000243', invoiceNo: 'INV-0003', branchId: BRANCH_MAIN.id, date: '2026-12-29',
  customerId: CUSTOMER_HAMAD.customerId,
  lines: [{ itemId: ITEM_COFFEE.itemId, quantity: 2 }],
  payments: [{ method: 'cash', amount: '5.000' }],
}

export const SHIFT_MAIN_SALEM = {
  shiftId: '37000000-0000-4000-8000-000000000251', branchId: BRANCH_MAIN.id, date: '2026-12-30',
  cashierName: 'Salem Yousef', openingCash: '20.000', expectedCash: '35.000', countedCash: '34.500',
  variance: '-0.500', status: 'closed' as const,
}
export const SHIFT_MARINA_OMAR = {
  shiftId: '37000000-0000-4000-8000-000000000252', branchId: BRANCH_MARINA.id, date: '2026-12-30',
  cashierName: 'Omar Saleh', openingCash: '10.000', expectedCash: '22.000', countedCash: '22.000',
  variance: '0.000', status: 'closed' as const,
}
export const SHIFT_MAIN_PRIOR = {
  shiftId: '37000000-0000-4000-8000-000000000253', branchId: BRANCH_MAIN.id, date: '2026-12-29',
  cashierName: 'Salem Yousef', openingCash: '15.000', expectedCash: '15.000', countedCash: '15.000',
  variance: '0.000', status: 'closed' as const,
}

export const DAY = '2026-12-30'
export const PRIOR_DAY = '2026-12-29'

// The live permission defaults of the real roles (src/lib/auth/roles.ts) for
// the management capabilities. Owner and manager hold all seven; cashier holds
// createSales, managePOS and manageCustomers; waiter holds createSales and
// manageCustomers; stock_manager holds manageItems, manageInventory and
// viewReports.
export const ROLE_MANAGEMENT_PERMISSIONS: Record<ManagementRole, Record<ManagementPermissionName, boolean>> = {
  owner: { manageUsers: true, viewReports: true, managePOS: true, manageItems: true, manageInventory: true, manageCustomers: true, createSales: true },
  manager: { manageUsers: true, viewReports: true, managePOS: true, manageItems: true, manageInventory: true, manageCustomers: true, createSales: true },
  cashier: { manageUsers: false, viewReports: false, managePOS: true, manageItems: false, manageInventory: false, manageCustomers: true, createSales: true },
  waiter: { manageUsers: false, viewReports: false, managePOS: false, manageItems: false, manageInventory: false, manageCustomers: true, createSales: true },
  stock_manager: { manageUsers: false, viewReports: true, managePOS: false, manageItems: true, manageInventory: true, manageCustomers: false, createSales: false },
}

export function managementPermissions(
  role: ManagementRole, overrides: Partial<Record<ManagementPermissionName, boolean>> = {},
): Record<ManagementPermissionName, boolean> {
  return { ...ROLE_MANAGEMENT_PERMISSIONS[role], ...overrides }
}

function landingOf(role: ManagementRole): 'summary' | 'workspace' | 'pos' {
  if (role === 'cashier') return 'pos'
  if (role === 'owner' || role === 'manager') return 'summary'
  return 'workspace'
}

const MANAGEMENT_DEFAULTS: ManagementSeedData = {
  branches: [BRANCH_MAIN, BRANCH_MARINA],
  warehouses: [WAREHOUSE_MAIN, WAREHOUSE_BACKROOM, WAREHOUSE_MARINA],
  staff: [STAFF_OMAR, STAFF_DANA, STAFF_SALEM, STAFF_MAHA],
  items: [ITEM_TEA, ITEM_COFFEE, ITEM_TEAPOT],
  balances: [
    { warehouseId: WAREHOUSE_MAIN.warehouseId, itemId: ITEM_TEA.itemId, quantity: 12 },
    { warehouseId: WAREHOUSE_MAIN.warehouseId, itemId: ITEM_COFFEE.itemId, quantity: 5 },
    { warehouseId: WAREHOUSE_MAIN.warehouseId, itemId: ITEM_TEAPOT.itemId, quantity: 3 },
    { warehouseId: WAREHOUSE_BACKROOM.warehouseId, itemId: ITEM_TEA.itemId, quantity: 2 },
    { warehouseId: WAREHOUSE_MARINA.warehouseId, itemId: ITEM_TEA.itemId, quantity: 4 },
    { warehouseId: WAREHOUSE_MARINA.warehouseId, itemId: ITEM_TEAPOT.itemId, quantity: 2 },
  ],
  customers: [CUSTOMER_NOURA, CUSTOMER_HAMAD],
  invoices: [INVOICE_MAIN_NOURA, INVOICE_MARINA_NOURA, INVOICE_MAIN_HAMAD],
  shifts: [SHIFT_MAIN_SALEM, SHIFT_MARINA_OMAR, SHIFT_MAIN_PRIOR],
}

function mergeData(data: ManagementSeedData | undefined): ManagementSeedData {
  return {
    branches: data?.branches ?? MANAGEMENT_DEFAULTS.branches,
    warehouses: data?.warehouses ?? MANAGEMENT_DEFAULTS.warehouses,
    staff: data?.staff ?? MANAGEMENT_DEFAULTS.staff,
    items: data?.items ?? MANAGEMENT_DEFAULTS.items,
    balances: data?.balances ?? MANAGEMENT_DEFAULTS.balances,
    customers: data?.customers ?? MANAGEMENT_DEFAULTS.customers,
    invoices: data?.invoices ?? MANAGEMENT_DEFAULTS.invoices,
    shifts: data?.shifts ?? MANAGEMENT_DEFAULTS.shifts,
  }
}

export function managementSeed(
  role: ManagementRole,
  options: ManagementSeedOptions = {},
  app: Partial<ManagementAppSeed> = {},
): ManagementAppSeed {
  const branchIds = options.branchIds ?? (role === 'owner' ? [BRANCH_MAIN.id, BRANCH_MARINA.id] : [BRANCH_MAIN.id])
  return {
    ...defaultSeed(),
    authenticated: true,
    language: 'en',
    landing: landingOf(role),
    canManageUsers: role === 'owner' || role === 'manager',
    tenantId: MANAGEMENT_COMPANY.id,
    branchId: branchIds[0],
    companies: [{
      id: MANAGEMENT_COMPANY.id,
      name: MANAGEMENT_COMPANY.name,
      role,
      branches: [BRANCH_MAIN, BRANCH_MARINA].filter((branch) => branchIds.includes(branch.id))
        .map((branch) => ({ id: branch.id, name: branch.name })),
    }],
    accounts: [{ email: 'staff@example.test', password: MANAGEMENT_APP_PASSWORD, language: 'en' }],
    management: {
      role,
      permissions: managementPermissions(role, options.permissions),
      branchIds,
      faults: options.faults,
      data: mergeData(options.data),
    },
    ...app,
  }
}

export const syntheticManagementBridgeInit = syntheticRecoveryBridgeInit + String.raw`
(() => {
  const cap = window.Capacitor;
  const seed = window.__pospaySeed || {};
  const mseed = seed.management || {};
  const DATA = mseed.data || {};
  const previous = cap.nativePromise;
  const KEY = 'pospay.management.v1';

  const fail = (code, status, extra) => {
    const e = new Error(code); e.code = code;
    if (status) e.data = Object.assign({ status }, extra || {});
    throw e;
  };
  const mills = (text) => {
    const negative = String(text).charAt(0) === '-';
    const clean = negative ? String(text).slice(1) : String(text);
    const [whole, fraction] = clean.split('.');
    const value = Number(whole) * 1000 + Number((fraction || '0').padEnd(3, '0').slice(0, 3));
    return negative ? -value : value;
  };
  const kwd = (value) => {
    const negative = value < 0;
    const size = Math.abs(value);
    const whole = Math.floor(size / 1000);
    const fraction = size % 1000;
    return (negative ? '-' : '') + whole + '.' + String(fraction).padStart(3, '0');
  };
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const KWD = /^-?[0-9]{1,6}\.[0-9]{3}$/;
  const POSITIVE_KWD = /^[0-9]{1,6}\.[0-9]{3}$/;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const PHONE = /^[0-9+()\-.\s]{7,30}$/;
  const METHODS = ['cash', 'knet', 'card'];
  const ROLE_PERMS = {
    owner: { manageUsers: true, viewReports: true, managePOS: true, manageItems: true, manageInventory: true, manageCustomers: true, createSales: true },
    manager: { manageUsers: true, viewReports: true, managePOS: true, manageItems: true, manageInventory: true, manageCustomers: true, createSales: true },
    cashier: { manageUsers: false, viewReports: false, managePOS: true, manageItems: false, manageInventory: false, manageCustomers: true, createSales: true },
    waiter: { manageUsers: false, viewReports: false, managePOS: false, manageItems: false, manageInventory: false, manageCustomers: true, createSales: true },
    stock_manager: { manageUsers: false, viewReports: true, managePOS: false, manageItems: true, manageInventory: true, manageCustomers: false, createSales: false },
  };
  const ASSIGNABLE = {
    owner: ['manager', 'cashier', 'waiter', 'stock_manager'],
    manager: ['cashier', 'waiter'],
    cashier: [],
    waiter: [],
    stock_manager: [],
  };
  const COUNTERS = [
    'state', 'teamUpdate', 'report', 'invoice', 'itemCreate', 'itemUpdate', 'stockCount', 'stockAdjust',
    'stockTransfer', 'customerCreate', 'customerUpdate', 'statement', 'collect', 'outcome',
  ];

  function fresh() {
    const counters = {};
    for (const name of COUNTERS) counters[name] = 0;
    const state = {
      seeded: true,
      clock: 0,
      seq: { count: 0, adjustment: 0, transfer: 0, receipt: 0 },
      branches: {}, warehouses: {}, staff: {}, items: {}, balances: {}, customers: {}, invoices: {},
      shifts: [], operations: {}, receipts: [], counts: [], adjustments: [], transfers: [],
      calls: [], counters,
      permissions: Object.assign({}, mseed.permissions || {}),
      faults: Object.assign({}, mseed.faults || {}),
      scope: (mseed.branchIds || []).slice(),
    };
    for (const branch of DATA.branches || []) state.branches[branch.id] = Object.assign({}, branch);
    for (const warehouse of DATA.warehouses || []) state.warehouses[warehouse.warehouseId] = Object.assign({}, warehouse);
    for (const member of DATA.staff || []) {
      const userId = member.userId || crypto.randomUUID();
      state.staff[userId] = {
        userId, name: member.name, role: member.role,
        branchIds: member.branchIds.slice(), version: member.version || 1,
      };
    }
    for (const item of DATA.items || []) {
      const itemId = item.itemId || crypto.randomUUID();
      state.items[itemId] = {
        itemId, name: item.name, sku: item.sku || '', sellingPrice: item.sellingPrice,
        updatedAt: item.updatedAt || new Date(Date.now() + state.clock).toISOString(),
      };
    }
    for (const balance of DATA.balances || []) {
      state.balances[balance.warehouseId + '|' + balance.itemId] = {
        warehouseId: balance.warehouseId, itemId: balance.itemId, quantity: balance.quantity,
      };
    }
    for (const customer of DATA.customers || []) {
      const customerId = customer.customerId || crypto.randomUUID();
      state.customers[customerId] = {
        customerId, name: customer.name, phone: customer.phone || '', advancesMills: 0,
        updatedAt: customer.updatedAt || new Date(Date.now() + state.clock).toISOString(),
      };
    }
    for (const invoice of DATA.invoices || []) {
      const saleId = invoice.saleId || crypto.randomUUID();
      const lines = invoice.lines.map((line) => {
        const item = state.items[line.itemId];
        const price = item ? item.sellingPrice : '0.000';
        return {
          itemId: line.itemId, name: item ? item.name : line.itemId, quantity: line.quantity,
          price, subtotalMills: mills(price) * line.quantity,
        };
      });
      let totalMills = 0;
      for (const line of lines) totalMills += line.subtotalMills;
      state.invoices[saleId] = {
        saleId, invoiceNo: invoice.invoiceNo || ('INV-' + String(Object.keys(state.invoices).length + 1).padStart(4, '0')),
        branchId: invoice.branchId, date: invoice.date, customerId: invoice.customerId,
        lines, totalMills,
        payments: (invoice.payments || []).map((payment) => ({ method: payment.method, mills: mills(payment.amount) })),
      };
    }
    for (const shift of DATA.shifts || []) {
      state.shifts.push({
        shiftId: shift.shiftId || crypto.randomUUID(), branchId: shift.branchId, date: shift.date,
        cashierName: shift.cashierName, openingCash: shift.openingCash, expectedCash: shift.expectedCash,
        countedCash: shift.countedCash, variance: shift.variance, status: shift.status || 'closed',
      });
    }
    return state;
  }

  function stamp(state) {
    state.clock += 1;
    return new Date(Date.now() + state.clock).toISOString();
  }
  function load() {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.seeded) return parsed;
      }
    } catch (error) { /* a fresh store */ }
    const created = fresh();
    persist(created);
    return created;
  }
  function persist(state) {
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch (error) { /* ignore */ }
  }

  function allowed(state, permission) {
    return state.permissions && state.permissions[permission] === true;
  }
  function inScope(state, branchId) {
    return state.scope.indexOf(branchId) !== -1;
  }
  function assignable(role) {
    return ASSIGNABLE[role] || [];
  }
  function keysOk(input, required, optional) {
    const permitted = required.concat(optional || []);
    for (const key of Object.keys(input)) if (permitted.indexOf(key) === -1) return false;
    for (const key of required) if (!(key in input)) return false;
    return true;
  }
  function text(value, limit) {
    return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= limit;
  }
  function branchName(state, branchId) {
    return state.branches[branchId] ? state.branches[branchId].name : branchId;
  }
  function invoicePaidMills(invoice) {
    let paid = 0;
    for (const payment of invoice.payments) paid += payment.mills;
    return paid;
  }
  function viewInvoice(state, invoice) {
    const customer = state.customers[invoice.customerId];
    const paid = invoicePaidMills(invoice);
    return {
      saleId: invoice.saleId, invoiceNo: invoice.invoiceNo, date: invoice.date,
      branchId: invoice.branchId, branchName: branchName(state, invoice.branchId),
      customerId: invoice.customerId, customerName: customer ? customer.name : invoice.customerId,
      total: kwd(invoice.totalMills), paid: kwd(paid), due: kwd(invoice.totalMills - paid),
    };
  }
  function viewCustomer(state, customer) {
    let balance = 0;
    for (const invoice of Object.values(state.invoices)) {
      if (invoice.customerId !== customer.customerId || !inScope(state, invoice.branchId)) continue;
      balance += invoice.totalMills - invoicePaidMills(invoice);
    }
    return {
      customerId: customer.customerId, name: customer.name, phone: customer.phone,
      balance: kwd(balance), advances: kwd(customer.advancesMills), updatedAt: customer.updatedAt,
    };
  }
  function viewStaff(state, member) {
    return {
      userId: member.userId, name: member.name, role: member.role,
      branchIds: member.branchIds.filter((id) => state.branches[id] && inScope(state, id)),
      version: member.version, editable: assignable(mseed.role).indexOf(member.role) !== -1,
    };
  }
  function viewItem(item) {
    return { itemId: item.itemId, name: item.name, sku: item.sku, sellingPrice: item.sellingPrice, updatedAt: item.updatedAt };
  }
  function viewWarehouse(state, warehouse) {
    return {
      warehouseId: warehouse.warehouseId, name: warehouse.name,
      branchId: warehouse.branchId, branchName: branchName(state, warehouse.branchId),
    };
  }
  function warehouseInScope(state, warehouseId) {
    const warehouse = state.warehouses[warehouseId];
    if (!warehouse) fail('NOT_FOUND', 404);
    if (!inScope(state, warehouse.branchId)) fail('FORBIDDEN', 403);
    return warehouse;
  }
  function balanceOf(state, warehouseId, itemId) {
    return state.balances[warehouseId + '|' + itemId] || null;
  }
  function requireBalance(state, warehouseId, itemId) {
    const balance = balanceOf(state, warehouseId, itemId);
    if (!balance) fail('NOT_FOUND', 404);
    return balance;
  }

  function operationEnvelope(op) {
    if (op.state === 'committed') return { operationId: op.operationId, state: 'committed', revision: op.revision, result: copy(op.result) };
    return { operationId: op.operationId, state: op.state, revision: op.revision, terms: copy(op.terms) };
  }

  // One review/confirm operation: no reviewedRevision reserves and returns the
  // frozen terms; the matching reviewedRevision commits once; any repeat
  // returns the stored committed result without a second effect.
  function runOperation(state, kind, input, prepare, commit) {
    const operationId = input.operationId;
    if (typeof operationId !== 'string' || !UUID.test(operationId)) fail('INVALID_REQUEST', 400);
    const existing = state.operations[operationId];
    if (existing) {
      if (existing.kind !== kind) fail('INVALID_REQUEST', 400);
      if (existing.state === 'closed_no_effect') fail('REVIEW_STALE', 409);
      if (existing.state === 'committed') {
        if (input.reviewedRevision !== existing.revision) fail('REVIEW_STALE', 409);
        return { envelope: operationEnvelope(existing), committed: false };
      }
      if (input.reviewedRevision === undefined) return { envelope: operationEnvelope(existing), committed: false };
      if (input.reviewedRevision !== existing.revision) fail('REVIEW_STALE', 409);
      const result = commit(state, existing);
      existing.state = 'committed';
      existing.result = result;
      existing.resultRef = result.receiptNo || result.countNo || result.adjustmentNo || result.transferNo || result.receiptId;
      return { envelope: operationEnvelope(existing), committed: true };
    }
    if (input.reviewedRevision !== undefined) fail('REVIEW_STALE', 409);
    const terms = prepare(state);
    const op = { operationId, kind, state: 'reserved', revision: 1, terms };
    state.operations[operationId] = op;
    return { envelope: operationEnvelope(op), committed: false };
  }

  function lostResponse(state, fault) {
    if (!state.faults || !state.faults[fault]) return;
    state.faults[fault] = false;
    fail('NETWORK_UNAVAILABLE', 0);
  }

  function managementDispatch(method, options) {
    if (!options || options.version !== 1) fail('MOBILE_VERSION_UNSUPPORTED', 400);
    if (!window.__pospayState || !window.__pospayState.authenticated) fail('UNAUTHENTICATED', 401);
    const state = load();
    const input = {};
    for (const key of Object.keys(options)) if (key !== 'version') input[key] = options[key];
    state.calls.push({ method: 'management.' + method, input: copy(input) });
    if (COUNTERS.indexOf(method) !== -1) state.counters[method] += 1;

    try {
      const result = dispatchMethod(state, method, input);
      persist(state);
      return result;
    } catch (error) {
      persist(state);
      throw error;
    }
  }

  function dispatchMethod(state, method, input) {
    switch (method) {
      case 'state': {
        const result = {
          permissions: Object.assign({}, state.permissions),
          branches: Object.values(state.branches)
            .filter((branch) => inScope(state, branch.id))
            .map((branch) => ({ id: branch.id, name: branch.name })),
          assignableRoles: assignable(mseed.role).slice(),
        };
        if (allowed(state, 'manageUsers')) {
          result.roles = assignable(mseed.role).map((role) => ({ role, permissions: Object.keys(ROLE_PERMS[role]).filter((name) => ROLE_PERMS[role][name]) }));
          result.staff = Object.values(state.staff)
            .filter((member) => member.branchIds.some((id) => inScope(state, id)))
            .map((member) => viewStaff(state, member));
        }
        if (allowed(state, 'manageItems')) {
          result.items = Object.values(state.items).map(viewItem)
            .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
        }
        if (allowed(state, 'manageInventory')) {
          result.warehouses = Object.values(state.warehouses)
            .filter((warehouse) => inScope(state, warehouse.branchId))
            .map((warehouse) => viewWarehouse(state, warehouse));
          result.balances = Object.values(state.balances)
            .filter((balance) => { const warehouse = state.warehouses[balance.warehouseId]; return warehouse && inScope(state, warehouse.branchId); })
            .map((balance) => ({ warehouseId: balance.warehouseId, itemId: balance.itemId, quantity: balance.quantity }));
        }
        if (allowed(state, 'manageCustomers')) {
          result.customers = Object.values(state.customers).map((customer) => viewCustomer(state, customer));
        }
        return result;
      }

      case 'teamUpdate': {
        if (!allowed(state, 'manageUsers')) fail('FORBIDDEN', 403);
        if (!keysOk(input, ['staffUserId', 'expectedVersion', 'role', 'branchIds'])) fail('INVALID_REQUEST', 400);
        const member = state.staff[input.staffUserId];
        if (!member) fail('NOT_FOUND', 404);
        const roles = assignable(mseed.role);
        if (roles.indexOf(member.role) === -1) fail('FORBIDDEN', 403);
        if (roles.indexOf(input.role) === -1) fail('FORBIDDEN', 403);
        if (!Array.isArray(input.branchIds) || input.branchIds.length === 0 || input.branchIds.length > 50) fail('INVALID_REQUEST', 400);
        for (const branchId of input.branchIds) {
          if (typeof branchId !== 'string' || !state.branches[branchId]) fail('INVALID_REQUEST', 400);
          if (!inScope(state, branchId)) fail('FORBIDDEN', 403);
        }
        if (member.version !== input.expectedVersion) fail('STAFF_CHANGED', 409);
        member.role = input.role;
        member.branchIds = Object.keys(state.branches).filter((id) => input.branchIds.indexOf(id) !== -1);
        member.version += 1;
        return viewStaff(state, member);
      }

      case 'report': {
        if (!keysOk(input, ['kind', 'date', 'branchId'])) fail('INVALID_REQUEST', 400);
        if (typeof input.kind !== 'string' || (input.kind !== 'sales' && input.kind !== 'shifts')) fail('INVALID_REQUEST', 400);
        if (typeof input.date !== 'string' || !DATE.test(input.date)) fail('INVALID_REQUEST', 400);
        if (!state.branches[input.branchId]) fail('INVALID_REQUEST', 400);
        if (input.kind === 'sales') {
          if (!allowed(state, 'viewReports')) fail('FORBIDDEN', 403);
          if (!inScope(state, input.branchId)) fail('FORBIDDEN', 403);
          const invoices = Object.values(state.invoices)
            .filter((invoice) => invoice.date === input.date && invoice.branchId === input.branchId)
            .sort((left, right) => (left.invoiceNo < right.invoiceNo ? -1 : left.invoiceNo > right.invoiceNo ? 1 : 0))
            .map((invoice) => viewInvoice(state, invoice));
          let total = 0;
          for (const invoice of invoices) total += mills(invoice.total);
          return {
            kind: 'sales', date: input.date, branchId: input.branchId, branchName: branchName(state, input.branchId),
            invoices, count: invoices.length, total: kwd(total),
          };
        }
        if (!allowed(state, 'managePOS')) fail('FORBIDDEN', 403);
        if (!inScope(state, input.branchId)) fail('FORBIDDEN', 403);
        const shifts = state.shifts
          .filter((shift) => shift.date === input.date && shift.branchId === input.branchId)
          .map((shift) => Object.assign({}, shift, { branchName: branchName(state, shift.branchId) }));
        let totalExpected = 0;
        let totalCounted = 0;
        for (const shift of shifts) { totalExpected += mills(shift.expectedCash); totalCounted += mills(shift.countedCash); }
        return {
          kind: 'shifts', date: input.date, branchId: input.branchId, branchName: branchName(state, input.branchId),
          shifts, totalExpected: kwd(totalExpected), totalCounted: kwd(totalCounted),
        };
      }

      case 'invoice': {
        if (!allowed(state, 'viewReports')) fail('FORBIDDEN', 403);
        if (!keysOk(input, ['saleId'])) fail('INVALID_REQUEST', 400);
        const invoice = state.invoices[input.saleId];
        if (!invoice || !inScope(state, invoice.branchId)) fail('NOT_FOUND', 404);
        const view = viewInvoice(state, invoice);
        const byMethod = [];
        for (const payment of invoice.payments) {
          const entry = byMethod.find((candidate) => candidate.method === payment.method);
          if (entry) entry.mills += payment.mills;
          else byMethod.push({ method: payment.method, mills: payment.mills });
        }
        return {
          saleId: invoice.saleId, invoiceNo: invoice.invoiceNo, date: invoice.date,
          branchId: invoice.branchId, branchName: view.branchName,
          customerId: invoice.customerId, customerName: view.customerName,
          lines: invoice.lines.map((line) => ({
            itemId: line.itemId, name: line.name, quantity: line.quantity,
            price: line.price, subtotal: kwd(line.subtotalMills),
          })),
          total: kwd(invoice.totalMills),
          payments: byMethod.map((entry) => ({ method: entry.method, amount: kwd(entry.mills) })),
        };
      }

      case 'itemCreate': {
        if (!allowed(state, 'manageItems')) fail('FORBIDDEN', 403);
        if (!keysOk(input, ['name', 'sellingPrice'], ['sku'])) fail('INVALID_REQUEST', 400);
        if (!text(input.name, 100)) fail('INVALID_REQUEST', 400);
        if (typeof input.sellingPrice !== 'string' || !POSITIVE_KWD.test(input.sellingPrice)) fail('INVALID_REQUEST', 400);
        if (input.sku !== undefined && (typeof input.sku !== 'string' || input.sku.trim().length > 40)) fail('INVALID_REQUEST', 400);
        const itemId = crypto.randomUUID();
        state.items[itemId] = {
          itemId, name: input.name.trim(), sku: input.sku ? input.sku.trim() : '',
          sellingPrice: input.sellingPrice, updatedAt: stamp(state),
        };
        return viewItem(state.items[itemId]);
      }

      case 'itemUpdate': {
        if (!allowed(state, 'manageItems')) fail('FORBIDDEN', 403);
        if (!keysOk(input, ['itemId', 'expectedUpdatedAt'], ['name', 'sellingPrice'])) fail('INVALID_REQUEST', 400);
        if (input.name === undefined && input.sellingPrice === undefined) fail('INVALID_REQUEST', 400);
        const item = state.items[input.itemId];
        if (!item) fail('NOT_FOUND', 404);
        if (input.name !== undefined && !text(input.name, 100)) fail('INVALID_REQUEST', 400);
        if (input.sellingPrice !== undefined && (typeof input.sellingPrice !== 'string' || !POSITIVE_KWD.test(input.sellingPrice))) fail('INVALID_REQUEST', 400);
        if (item.updatedAt !== input.expectedUpdatedAt) fail('ITEM_CHANGED', 409);
        if (input.name !== undefined) item.name = input.name.trim();
        if (input.sellingPrice !== undefined) item.sellingPrice = input.sellingPrice;
        item.updatedAt = stamp(state);
        return viewItem(item);
      }

      case 'stockCount': {
        if (!allowed(state, 'manageInventory')) fail('FORBIDDEN', 403);
        if (!keysOk(input, ['operationId', 'warehouseId', 'itemId', 'countedQuantity'], ['reviewedRevision'])) fail('INVALID_REQUEST', 400);
        if (!Number.isInteger(input.countedQuantity) || input.countedQuantity < 0 || input.countedQuantity > 1000000) fail('INVALID_REQUEST', 400);
        const warehouse = warehouseInScope(state, input.warehouseId);
        const item = state.items[input.itemId];
        if (!item) fail('NOT_FOUND', 404);
        const { envelope, committed } = runOperation(state, 'stockCount', input, (current) => {
          const balance = requireBalance(current, warehouse.warehouseId, item.itemId);
          return {
            warehouseId: warehouse.warehouseId, warehouseName: warehouse.name,
            itemId: item.itemId, itemName: item.name,
            countedQuantity: input.countedQuantity, currentQuantity: balance.quantity,
          };
        }, (current, op) => {
          current.seq.count += 1;
          const result = {
            countId: crypto.randomUUID(), countNo: 'SC-' + String(current.seq.count).padStart(4, '0'),
            warehouseId: op.terms.warehouseId, warehouseName: op.terms.warehouseName,
            itemId: op.terms.itemId, itemName: op.terms.itemName,
            currentQuantity: op.terms.currentQuantity, countedQuantity: op.terms.countedQuantity,
          };
          current.counts.push(result);
          return result;
        });
        return envelope;
      }

      case 'stockAdjust': {
        if (!allowed(state, 'manageInventory')) fail('FORBIDDEN', 403);
        if (!keysOk(input, ['operationId', 'warehouseId', 'itemId', 'newQuantity'], ['reason', 'reviewedRevision'])) fail('INVALID_REQUEST', 400);
        if (!Number.isInteger(input.newQuantity) || input.newQuantity < 0 || input.newQuantity > 1000000) fail('INVALID_REQUEST', 400);
        if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.trim().length > 500)) fail('INVALID_REQUEST', 400);
        const warehouse = warehouseInScope(state, input.warehouseId);
        const item = state.items[input.itemId];
        if (!item) fail('NOT_FOUND', 404);
        const { envelope, committed } = runOperation(state, 'stockAdjust', input, (current) => {
          const balance = requireBalance(current, warehouse.warehouseId, item.itemId);
          const terms = {
            warehouseId: warehouse.warehouseId, warehouseName: warehouse.name,
            itemId: item.itemId, itemName: item.name,
            currentQuantity: balance.quantity, newQuantity: input.newQuantity,
          };
          if (input.reason !== undefined && input.reason.trim().length > 0) terms.reason = input.reason.trim();
          return terms;
        }, (current, op) => {
          const balance = requireBalance(current, op.terms.warehouseId, op.terms.itemId);
          if (balance.quantity !== op.terms.currentQuantity) fail('STOCK_CHANGED', 409);
          const previousQuantity = balance.quantity;
          balance.quantity = op.terms.newQuantity;
          current.seq.adjustment += 1;
          const result = {
            adjustmentId: crypto.randomUUID(), adjustmentNo: 'ADJ-' + String(current.seq.adjustment).padStart(4, '0'),
            warehouseId: op.terms.warehouseId, warehouseName: op.terms.warehouseName,
            itemId: op.terms.itemId, itemName: op.terms.itemName,
            previousQuantity, newQuantity: op.terms.newQuantity,
          };
          current.adjustments.push(result);
          return result;
        });
        return envelope;
      }

      case 'stockTransfer': {
        if (!allowed(state, 'manageInventory')) fail('FORBIDDEN', 403);
        if (!keysOk(input, ['operationId', 'fromWarehouseId', 'toWarehouseId', 'itemId', 'quantity'], ['reviewedRevision'])) fail('INVALID_REQUEST', 400);
        if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 1000000) fail('INVALID_REQUEST', 400);
        if (input.fromWarehouseId === input.toWarehouseId) fail('INVALID_REQUEST', 400);
        const from = warehouseInScope(state, input.fromWarehouseId);
        const to = warehouseInScope(state, input.toWarehouseId);
        const item = state.items[input.itemId];
        if (!item) fail('NOT_FOUND', 404);
        const { envelope, committed } = runOperation(state, 'stockTransfer', input, (current) => {
          const balance = requireBalance(current, from.warehouseId, item.itemId);
          if (balance.quantity < input.quantity) fail('INSUFFICIENT_STOCK', 409);
          return {
            fromWarehouseId: from.warehouseId, fromWarehouseName: from.name,
            toWarehouseId: to.warehouseId, toWarehouseName: to.name,
            itemId: item.itemId, itemName: item.name,
            quantity: input.quantity, availableQuantity: balance.quantity,
          };
        }, (current, op) => {
          const source = requireBalance(current, op.terms.fromWarehouseId, op.terms.itemId);
          if (source.quantity < op.terms.quantity) fail('INSUFFICIENT_STOCK', 409);
          source.quantity -= op.terms.quantity;
          const key = op.terms.toWarehouseId + '|' + op.terms.itemId;
          if (current.balances[key]) current.balances[key].quantity += op.terms.quantity;
          else current.balances[key] = { warehouseId: op.terms.toWarehouseId, itemId: op.terms.itemId, quantity: op.terms.quantity };
          current.seq.transfer += 1;
          const result = {
            transferId: crypto.randomUUID(), transferNo: 'TR-' + String(current.seq.transfer).padStart(4, '0'),
            fromWarehouseId: op.terms.fromWarehouseId, fromWarehouseName: op.terms.fromWarehouseName,
            toWarehouseId: op.terms.toWarehouseId, toWarehouseName: op.terms.toWarehouseName,
            itemId: op.terms.itemId, itemName: op.terms.itemName, quantity: op.terms.quantity,
          };
          current.transfers.push(result);
          return result;
        });
        if (committed) lostResponse(state, 'transferLostResponse');
        return envelope;
      }

      case 'customerCreate': {
        if (!allowed(state, 'manageCustomers')) fail('FORBIDDEN', 403);
        if (!keysOk(input, ['name'], ['phone'])) fail('INVALID_REQUEST', 400);
        if (!text(input.name, 255)) fail('INVALID_REQUEST', 400);
        if (input.phone !== undefined && (typeof input.phone !== 'string' || (input.phone.trim().length > 0 && !PHONE.test(input.phone.trim())))) fail('INVALID_REQUEST', 400);
        const customerId = crypto.randomUUID();
        state.customers[customerId] = {
          customerId, name: input.name.trim(), phone: input.phone ? input.phone.trim() : '',
          advancesMills: 0, updatedAt: stamp(state),
        };
        return viewCustomer(state, state.customers[customerId]);
      }

      case 'customerUpdate': {
        if (!allowed(state, 'manageCustomers')) fail('FORBIDDEN', 403);
        if (!keysOk(input, ['customerId', 'expectedUpdatedAt'], ['name', 'phone'])) fail('INVALID_REQUEST', 400);
        if (input.name === undefined && input.phone === undefined) fail('INVALID_REQUEST', 400);
        const customer = state.customers[input.customerId];
        if (!customer) fail('NOT_FOUND', 404);
        if (input.name !== undefined && !text(input.name, 255)) fail('INVALID_REQUEST', 400);
        if (input.phone !== undefined && (typeof input.phone !== 'string' || (input.phone.trim().length > 0 && !PHONE.test(input.phone.trim())))) fail('INVALID_REQUEST', 400);
        if (customer.updatedAt !== input.expectedUpdatedAt) fail('CUSTOMER_CHANGED', 409);
        if (input.name !== undefined) customer.name = input.name.trim();
        if (input.phone !== undefined) customer.phone = input.phone.trim();
        customer.updatedAt = stamp(state);
        return viewCustomer(state, customer);
      }

      case 'statement': {
        if (!allowed(state, 'manageCustomers')) fail('FORBIDDEN', 403);
        if (!keysOk(input, ['customerId'])) fail('INVALID_REQUEST', 400);
        const customer = state.customers[input.customerId];
        if (!customer) fail('NOT_FOUND', 404);
        const rows = Object.values(state.invoices)
          .filter((invoice) => invoice.customerId === customer.customerId && inScope(state, invoice.branchId))
          .map((invoice) => viewInvoice(state, invoice))
          .sort((left, right) => (left.date !== right.date ? (left.date < right.date ? -1 : 1)
            : (left.invoiceNo < right.invoiceNo ? -1 : left.invoiceNo > right.invoiceNo ? 1 : 0)))
          .map((row) => ({
            invoiceId: row.saleId, invoiceNo: row.invoiceNo, date: row.date,
            branchId: row.branchId, branchName: row.branchName,
            total: row.total, paid: row.paid, due: row.due,
          }));
        let balance = 0;
        for (const row of rows) balance += mills(row.due);
        return {
          customerId: customer.customerId, customerName: customer.name, phone: customer.phone,
          balance: kwd(balance), advances: kwd(customer.advancesMills), rows,
        };
      }

      case 'collect': {
        if (!allowed(state, 'manageCustomers') || !allowed(state, 'createSales')) fail('FORBIDDEN', 403);
        if (!keysOk(input, ['operationId', 'customerId', 'invoiceId', 'amount', 'method'], ['reviewedRevision'])) fail('INVALID_REQUEST', 400);
        if (typeof input.amount !== 'string' || !POSITIVE_KWD.test(input.amount) || mills(input.amount) <= 0) fail('INVALID_REQUEST', 400);
        if (METHODS.indexOf(input.method) === -1) fail('INVALID_REQUEST', 400);
        const customer = state.customers[input.customerId];
        const invoice = state.invoices[input.invoiceId];
        if (!customer || !invoice || invoice.customerId !== customer.customerId || !inScope(state, invoice.branchId)) fail('NOT_FOUND', 404);
        const amountMills = mills(input.amount);
        const { envelope, committed } = runOperation(state, 'collect', input, (current) => {
          const remaining = invoice.totalMills - invoicePaidMills(invoice);
          if (remaining <= 0) fail('COLLECTION_CHANGED', 409);
          const toAdvances = Math.max(0, amountMills - remaining);
          return {
            customerId: customer.customerId, customerName: customer.name,
            invoiceId: invoice.saleId, invoiceNo: invoice.invoiceNo,
            remaining: kwd(remaining), amount: input.amount, method: input.method, toAdvances: kwd(toAdvances),
          };
        }, (current, op) => {
          const remaining = invoice.totalMills - invoicePaidMills(invoice);
          if (remaining !== mills(op.terms.remaining)) fail('COLLECTION_CHANGED', 409);
          const applied = Math.min(amountMills, remaining);
          const advances = amountMills - applied;
          invoice.payments.push({ method: input.method, mills: applied });
          customer.advancesMills += advances;
          current.seq.receipt += 1;
          const receipt = {
            receiptId: crypto.randomUUID(), receiptNo: 'RC-' + String(current.seq.receipt).padStart(4, '0'),
            customerId: customer.customerId, customerName: customer.name,
            invoiceId: invoice.saleId, invoiceNo: invoice.invoiceNo, branchId: invoice.branchId,
            amount: input.amount, appliedAmount: kwd(applied), advancesAmount: kwd(advances),
            method: input.method, collectedAt: stamp(current),
          };
          current.receipts.push(receipt);
          return receipt;
        });
        if (committed) lostResponse(state, 'collectLostResponse');
        return envelope;
      }

      case 'outcome': {
        if (!keysOk(input, ['operationId'])) fail('INVALID_REQUEST', 400);
        const op = state.operations[input.operationId];
        if (!op) fail('NOT_FOUND', 404);
        return {
          operationId: op.operationId, kind: op.kind, state: op.state, revision: op.revision,
          ...(op.state === 'reserved' ? { terms: copy(op.terms) } : {}),
          ...(op.result ? { result: copy(op.result) } : {}),
          ...(op.resultRef ? { resultRef: op.resultRef } : {}),
        };
      }

      default:
        fail('INVALID_REQUEST', 400);
    }
  }

  cap.PluginHeaders.push({
    name: 'PosPayManagement',
    methods: COUNTERS.map((name) => ({ name, rtype: 'promise' })),
  });

  cap.nativePromise = (plugin, method, options) => {
    if (plugin === 'PosPayManagement') {
      return new Promise((resolve, reject) => {
        try { resolve(managementDispatch(method, options)); } catch (error) { reject(error); }
      });
    }
    return previous(plugin, method, options);
  };

  window.__pospayManagement = {
    snapshot() {
      const state = load();
      return copy({
        staff: Object.values(state.staff),
        items: Object.values(state.items),
        warehouses: Object.values(state.warehouses),
        balances: Object.values(state.balances),
        customers: Object.values(state.customers).map((customer) => viewCustomer(state, customer)),
        invoices: Object.values(state.invoices).map((invoice) => viewInvoice(state, invoice)),
        shifts: state.shifts,
        operations: state.operations,
        receipts: state.receipts,
        counts: state.counts,
        adjustments: state.adjustments,
        transfers: state.transfers,
        calls: state.calls,
        counters: state.counters,
        faults: state.faults,
      });
    },
  };
})();
`
