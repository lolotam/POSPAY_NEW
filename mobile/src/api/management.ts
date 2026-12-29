import { invoke, isRecord, type BridgeResult } from './bridge'
import { hasNativePlugin, PosPayManagement } from './plugins'
import {
  INPUT_LIMITS, kwdMills, normalizeKwd, normalizeUuid, type ManagementAdjustInput,
  type ManagementCollectInput, type ManagementCountInput, type ManagementReportInput,
  type ManagementRoleName, type ManagementTransferInput, type Money,
} from './protocol'

// Management bridge (037-F T038–T040, FR-018): the daily management touch
// flows over the shared /api/mobile/management route. The contract is the
// PosPayManagement v1 surface of e2e/tests/mobile/management-fixture.ts: the
// caller's live permissions and branch scope come back in one state read and
// every write is re-authorized by the service. A stock write and a collection
// are review/confirm operations: the page generates one operationId (UUID)
// when the review begins, reuses it for the confirm with the reserved
// reviewedRevision, and never retries a confirm — an ambiguous reply is
// resolved through the read-only outcome(operationId) read. Money stays a KWD
// decimal string with exactly three fractional digits, quantities are
// integers, and ids are opaque UUIDs. Every native reply is validated before
// the UI reads a field, and the page never sees a credential or the URL.

export type ManagementPermissionName =
  | 'manageUsers' | 'viewReports' | 'managePOS' | 'manageItems' | 'manageInventory' | 'manageCustomers' | 'createSales'

export type { ManagementRoleName }
export type ManagementMethod = 'cash' | 'knet' | 'card'
export type ManagementOperationKind = 'stockCount' | 'stockAdjust' | 'stockTransfer' | 'collect'

export interface ManagementBranch {
  id: string
  name: string
}

export interface ManagementRolePreview {
  role: ManagementRoleName
  permissions: ManagementPermissionName[]
}

export interface ManagementStaffMember {
  userId: string
  name: string
  role: ManagementRoleName
  branchIds: string[]
  version: number
  editable: boolean
}

export interface ManagementItem {
  itemId: string
  name: string
  sku: string
  sellingPrice: Money
  updatedAt: string
}

export interface ManagementWarehouse {
  warehouseId: string
  name: string
  branchId: string
  branchName: string
}

export interface ManagementBalance {
  warehouseId: string
  itemId: string
  quantity: number
}

export interface ManagementCustomer {
  customerId: string
  name: string
  phone: string
  balance: Money
  advances: Money
  updatedAt: string
}

export interface ManagementState {
  permissions: Record<ManagementPermissionName, boolean>
  branches: ManagementBranch[]
  assignableRoles: ManagementRoleName[]
  roles?: ManagementRolePreview[]
  staff?: ManagementStaffMember[]
  items?: ManagementItem[]
  warehouses?: ManagementWarehouse[]
  balances?: ManagementBalance[]
  customers?: ManagementCustomer[]
}

export interface ManagementInvoiceRow {
  saleId: string
  invoiceNo: string
  date: string
  customerId: string
  customerName: string
  branchId: string
  branchName: string
  total: Money
  paid: Money
  due: Money
}

export interface SalesReport {
  kind: 'sales'
  date: string
  branchId: string
  branchName: string
  invoices: ManagementInvoiceRow[]
  count: number
  total: Money
}

export interface ManagementShiftRow {
  shiftId: string
  branchId: string
  branchName: string
  cashierName: string
  openingCash: Money
  expectedCash: Money
  countedCash: Money
  variance: Money
  status: 'open' | 'closed'
}

export interface ShiftsReport {
  kind: 'shifts'
  date: string
  branchId: string
  branchName: string
  shifts: ManagementShiftRow[]
  totalExpected: Money
  totalCounted: Money
}

export type ManagementReport = SalesReport | ShiftsReport

export interface ManagementInvoiceLine {
  itemId: string
  name: string
  quantity: number
  price: Money
  subtotal: Money
}

export interface ManagementInvoicePayment {
  method: ManagementMethod
  amount: Money
}

export interface ManagementInvoiceDetail {
  saleId: string
  invoiceNo: string
  date: string
  branchId: string
  branchName: string
  customerId: string
  customerName: string
  lines: ManagementInvoiceLine[]
  total: Money
  payments: ManagementInvoicePayment[]
}

export interface ManagementStatementRow {
  invoiceId: string
  invoiceNo: string
  date: string
  branchId: string
  branchName: string
  total: Money
  paid: Money
  due: Money
}

export interface ManagementStatement {
  customerId: string
  customerName: string
  phone: string
  balance: Money
  advances: Money
  rows: ManagementStatementRow[]
}

export interface CountTerms {
  warehouseId: string
  warehouseName: string
  itemId: string
  itemName: string
  countedQuantity: number
  currentQuantity: number
}

export interface CountResult {
  countId: string
  countNo: string
  warehouseId: string
  warehouseName: string
  itemId: string
  itemName: string
  currentQuantity: number
  countedQuantity: number
}

export interface AdjustTerms {
  warehouseId: string
  warehouseName: string
  itemId: string
  itemName: string
  currentQuantity: number
  newQuantity: number
  reason?: string
}

export interface AdjustResult {
  adjustmentId: string
  adjustmentNo: string
  warehouseId: string
  warehouseName: string
  itemId: string
  itemName: string
  previousQuantity: number
  newQuantity: number
}

export interface TransferTerms {
  fromWarehouseId: string
  fromWarehouseName: string
  toWarehouseId: string
  toWarehouseName: string
  itemId: string
  itemName: string
  quantity: number
  availableQuantity: number
}

export interface TransferResult {
  transferId: string
  transferNo: string
  fromWarehouseId: string
  fromWarehouseName: string
  toWarehouseId: string
  toWarehouseName: string
  itemId: string
  itemName: string
  quantity: number
}

export interface CollectTerms {
  customerId: string
  customerName: string
  invoiceId: string
  invoiceNo: string
  remaining: Money
  amount: Money
  method: ManagementMethod
  toAdvances: Money
}

export interface CollectReceipt {
  receiptId: string
  receiptNo: string
  customerId: string
  customerName: string
  invoiceId: string
  invoiceNo: string
  branchId: string
  amount: Money
  appliedAmount: Money
  advancesAmount: Money
  method: ManagementMethod
  collectedAt: string
}

export type CountEnvelope = OperationEnvelope<CountTerms, CountResult>
export type AdjustEnvelope = OperationEnvelope<AdjustTerms, AdjustResult>
export type TransferEnvelope = OperationEnvelope<TransferTerms, TransferResult>
export type CollectEnvelope = OperationEnvelope<CollectTerms, CollectReceipt>

export type OperationState = 'reserved' | 'in_progress' | 'committed' | 'closed_no_effect' | 'manual_review'

// The read-only authoritative answer for an ambiguous confirmation. A
// committed operation carries the stored result; the other states never
// unlock a resubmission on their own.
export interface OperationOutcome<TTerms, TResult> {
  operationId: string
  kind: ManagementOperationKind
  state: OperationState
  revision: number
  terms?: TTerms
  result?: TResult
  resultRef?: string
}

export interface OperationReserved<TTerms> {
  operationId: string
  state: 'reserved'
  revision: number
  terms: TTerms
}

export interface OperationCommitted<TResult> {
  operationId: string
  state: 'committed'
  revision: number
  result: TResult
}

export type OperationEnvelope<TTerms, TResult> = OperationReserved<TTerms> | OperationCommitted<TResult>

const MAX_ROWS = INPUT_LIMITS.rows
const MAX_LINES = INPUT_LIMITS.lines
const MAX_BRANCH_IDS = 50
const MAX_QUANTITY = 1_000_000
const MAX_REVISION = 1_000_000_000
const MAX_ITEM_NAME = 100
const MAX_CUSTOMER_NAME = 255
const MAX_SKU = 40
const MAX_TEXT = 500
const MAX_ORDER_NO = INPUT_LIMITS.receiptNo
const MAX_STAMP = INPUT_LIMITS.capturedAt
const MAX_NAME = INPUT_LIMITS.branchName
const MAX_PHONE = 30
const MAX_ROLE = 40
const SIGNED_MONEY = /^-?[0-9]{1,6}\.[0-9]{3}$/
const POSITIVE_MONEY = /^[0-9]{1,6}\.[0-9]{3}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const PHONE = /^[0-9+()\-.\s]{7,30}$/

const MANAGEMENT_ROLES: readonly ManagementRoleName[] =
  ['owner', 'manager', 'cashier', 'waiter', 'stock_manager']
const MANAGEMENT_PERMISSIONS: readonly ManagementPermissionName[] =
  ['manageUsers', 'viewReports', 'managePOS', 'manageItems', 'manageInventory', 'manageCustomers', 'createSales']
const MANAGEMENT_METHODS: readonly ManagementMethod[] = ['cash', 'knet', 'card']
const OPERATION_STATES: readonly OperationState[] =
  ['reserved', 'in_progress', 'committed', 'closed_no_effect', 'manual_review']

// Presence-only field check on purpose: the ledger stamps records it owns
// with bookkeeping fields the client never reads, and an exact-shape check
// would blind the whole workspace over fields it does not use. Every read
// field is still type-validated below.
function hasAll(value: Record<string, unknown>, ...fields: string[]): boolean {
  return fields.every((field) => Object.hasOwn(value, field))
}

function signedMoney(value: unknown): Money | undefined {
  return typeof value === 'string' && SIGNED_MONEY.test(value) ? value : undefined
}

function positiveMoney(value: unknown): Money | undefined {
  return typeof value === 'string' && POSITIVE_MONEY.test(value) ? value : undefined
}

function id(value: unknown): string | undefined {
  return typeof value === 'string' ? normalizeUuid(value) ?? undefined : undefined
}

function count(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : undefined
}

function name(value: unknown, limit: number = MAX_NAME): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= limit
    && !/\p{C}/u.test(value) ? value : undefined
}

function text(value: unknown, limit: number, allowEmpty = false): string | undefined {
  return typeof value === 'string' && value.length <= limit && !/\p{C}/u.test(value)
    && (allowEmpty || value.trim().length > 0) ? value : undefined
}

function stamp(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_STAMP && !/\p{C}/u.test(value)
    ? value : undefined
}

function flag(value: unknown): boolean {
  return value === true
}

function role(value: unknown): ManagementRoleName | undefined {
  return typeof value === 'string' && value.length <= MAX_ROLE
    && (MANAGEMENT_ROLES as readonly string[]).includes(value) ? value as ManagementRoleName : undefined
}

function permission(value: unknown): ManagementPermissionName | undefined {
  return typeof value === 'string' && (MANAGEMENT_PERMISSIONS as readonly string[]).includes(value)
    ? value as ManagementPermissionName : undefined
}

function method(value: unknown): ManagementMethod | undefined {
  return typeof value === 'string' && (MANAGEMENT_METHODS as readonly string[]).includes(value)
    ? value as ManagementMethod : undefined
}

function parsePermissions(value: unknown): Record<ManagementPermissionName, boolean> | undefined {
  if (!isRecord(value)) return undefined
  const permissions = {} as Record<ManagementPermissionName, boolean>
  for (const permissionName of MANAGEMENT_PERMISSIONS) {
    if (!Object.hasOwn(value, permissionName)) return undefined
    permissions[permissionName] = flag(value[permissionName])
  }
  return permissions
}

function parseBranch(value: unknown): ManagementBranch | undefined {
  if (!isRecord(value) || !hasAll(value, 'id', 'name')) return undefined
  const branchId = id(value.id)
  const branchName = name(value.name)
  if (branchId === undefined || branchName === undefined) return undefined
  return { id: branchId, name: branchName }
}

function parseRolePreview(value: unknown): ManagementRolePreview | undefined {
  if (!isRecord(value) || !hasAll(value, 'role', 'permissions')) return undefined
  const previewRole = role(value.role)
  if (previewRole === undefined || !Array.isArray(value.permissions) || value.permissions.length > MAX_ROWS) {
    return undefined
  }
  const permissions: ManagementPermissionName[] = []
  for (const entry of value.permissions) {
    const permissionName = permission(entry)
    if (permissionName === undefined) return undefined
    permissions.push(permissionName)
  }
  return { role: previewRole, permissions }
}

function parseStaffMember(value: unknown): ManagementStaffMember | undefined {
  if (!isRecord(value) || !hasAll(value, 'userId', 'name', 'role', 'branchIds', 'version', 'editable')) {
    return undefined
  }
  const userId = id(value.userId)
  const memberName = name(value.name, MAX_CUSTOMER_NAME)
  const memberRole = role(value.role)
  const version = count(value.version, 1, 1_000_000_000)
  if (userId === undefined || memberName === undefined || memberRole === undefined || version === undefined) {
    return undefined
  }
  if (!Array.isArray(value.branchIds) || value.branchIds.length > MAX_BRANCH_IDS
    || typeof value.editable !== 'boolean') {
    return undefined
  }
  const branchIds: string[] = []
  for (const entry of value.branchIds) {
    const branchId = id(entry)
    if (branchId === undefined) return undefined
    branchIds.push(branchId)
  }
  return { userId, name: memberName, role: memberRole, branchIds, version, editable: value.editable }
}

function parseItem(value: unknown): ManagementItem | undefined {
  if (!isRecord(value) || !hasAll(value, 'itemId', 'name', 'sku', 'sellingPrice', 'updatedAt')) return undefined
  const itemId = id(value.itemId)
  const itemName = name(value.name, MAX_ITEM_NAME)
  const sku = text(value.sku, MAX_SKU, true)
  const sellingPrice = positiveMoney(value.sellingPrice)
  const updatedAt = stamp(value.updatedAt)
  if (itemId === undefined || itemName === undefined || sku === undefined
    || sellingPrice === undefined || updatedAt === undefined) {
    return undefined
  }
  return { itemId, name: itemName, sku, sellingPrice, updatedAt }
}

function parseWarehouse(value: unknown): ManagementWarehouse | undefined {
  if (!isRecord(value) || !hasAll(value, 'warehouseId', 'name', 'branchId', 'branchName')) return undefined
  const warehouseId = id(value.warehouseId)
  const warehouseName = name(value.name)
  const branchId = id(value.branchId)
  const branchName = name(value.branchName)
  if (warehouseId === undefined || warehouseName === undefined || branchId === undefined
    || branchName === undefined) {
    return undefined
  }
  return { warehouseId, name: warehouseName, branchId, branchName }
}

function parseBalance(value: unknown): ManagementBalance | undefined {
  if (!isRecord(value) || !hasAll(value, 'warehouseId', 'itemId', 'quantity')) return undefined
  const warehouseId = id(value.warehouseId)
  const itemId = id(value.itemId)
  const quantity = count(value.quantity, 0, 2_000_000_000)
  if (warehouseId === undefined || itemId === undefined || quantity === undefined) return undefined
  return { warehouseId, itemId, quantity }
}

function parseCustomer(value: unknown): ManagementCustomer | undefined {
  if (!isRecord(value) || !hasAll(value, 'customerId', 'name', 'phone', 'balance', 'advances', 'updatedAt')) {
    return undefined
  }
  const customerId = id(value.customerId)
  const customerName = name(value.name, MAX_CUSTOMER_NAME)
  const phone = text(value.phone, MAX_PHONE, true)
  const balance = signedMoney(value.balance)
  const advances = signedMoney(value.advances)
  const updatedAt = stamp(value.updatedAt)
  if (customerId === undefined || customerName === undefined || phone === undefined
    || balance === undefined || advances === undefined || updatedAt === undefined) {
    return undefined
  }
  return { customerId, name: customerName, phone, balance, advances, updatedAt }
}

function parseState(value: unknown): ManagementState | undefined {
  if (!isRecord(value) || !hasAll(value, 'permissions', 'branches', 'assignableRoles')) return undefined
  const permissions = parsePermissions(value.permissions)
  if (permissions === undefined || !Array.isArray(value.branches) || value.branches.length > MAX_ROWS
    || !Array.isArray(value.assignableRoles) || value.assignableRoles.length > MANAGEMENT_ROLES.length) {
    return undefined
  }
  const branches: ManagementBranch[] = []
  for (const entry of value.branches) {
    const branch = parseBranch(entry)
    if (branch === undefined) return undefined
    branches.push(branch)
  }
  const assignableRoles: ManagementRoleName[] = []
  for (const entry of value.assignableRoles) {
    const assignable = role(entry)
    if (assignable === undefined) return undefined
    assignableRoles.push(assignable)
  }
  const bounded = (list: unknown): list is unknown[] => Array.isArray(list) && list.length <= MAX_ROWS
  const state: ManagementState = { permissions, branches, assignableRoles }
  if (value.roles !== undefined) {
    if (!bounded(value.roles)) return undefined
    const roles: ManagementRolePreview[] = []
    for (const entry of value.roles) {
      const preview = parseRolePreview(entry)
      if (preview === undefined) return undefined
      roles.push(preview)
    }
    state.roles = roles
  }
  if (value.staff !== undefined) {
    if (!bounded(value.staff)) return undefined
    const staff: ManagementStaffMember[] = []
    for (const entry of value.staff) {
      const member = parseStaffMember(entry)
      if (member === undefined) return undefined
      staff.push(member)
    }
    state.staff = staff
  }
  if (value.items !== undefined) {
    if (!bounded(value.items)) return undefined
    const items: ManagementItem[] = []
    for (const entry of value.items) {
      const item = parseItem(entry)
      if (item === undefined) return undefined
      items.push(item)
    }
    state.items = items
  }
  if (value.warehouses !== undefined) {
    if (!bounded(value.warehouses)) return undefined
    const warehouses: ManagementWarehouse[] = []
    for (const entry of value.warehouses) {
      const warehouse = parseWarehouse(entry)
      if (warehouse === undefined) return undefined
      warehouses.push(warehouse)
    }
    state.warehouses = warehouses
  }
  if (value.balances !== undefined) {
    if (!bounded(value.balances)) return undefined
    const balances: ManagementBalance[] = []
    for (const entry of value.balances) {
      const balance = parseBalance(entry)
      if (balance === undefined) return undefined
      balances.push(balance)
    }
    state.balances = balances
  }
  if (value.customers !== undefined) {
    if (!bounded(value.customers)) return undefined
    const customers: ManagementCustomer[] = []
    for (const entry of value.customers) {
      const customer = parseCustomer(entry)
      if (customer === undefined) return undefined
      customers.push(customer)
    }
    state.customers = customers
  }
  return state
}

function parseInvoiceRow(value: unknown): ManagementInvoiceRow | undefined {
  if (!isRecord(value) || !hasAll(value, 'saleId', 'invoiceNo', 'date', 'customerId', 'customerName',
    'branchId', 'branchName', 'total', 'paid', 'due')) {
    return undefined
  }
  const saleId = id(value.saleId)
  const invoiceNo = text(value.invoiceNo, MAX_ORDER_NO)
  const date = typeof value.date === 'string' && DATE.test(value.date) ? value.date : undefined
  const customerId = id(value.customerId)
  const customerName = name(value.customerName, MAX_CUSTOMER_NAME)
  const branchId = id(value.branchId)
  const branchName = name(value.branchName)
  const total = signedMoney(value.total)
  const paid = signedMoney(value.paid)
  const due = signedMoney(value.due)
  if (saleId === undefined || invoiceNo === undefined || date === undefined || customerId === undefined
    || customerName === undefined || branchId === undefined || branchName === undefined
    || total === undefined || paid === undefined || due === undefined) {
    return undefined
  }
  return { saleId, invoiceNo, date, customerId, customerName, branchId, branchName, total, paid, due }
}

function parseSalesReport(value: unknown): SalesReport | undefined {
  if (!isRecord(value) || value.kind !== 'sales' || !hasAll(value, 'date', 'branchId', 'branchName',
    'invoices', 'count', 'total')) {
    return undefined
  }
  const date = typeof value.date === 'string' && DATE.test(value.date) ? value.date : undefined
  const branchId = id(value.branchId)
  const branchName = name(value.branchName)
  const total = signedMoney(value.total)
  const rowCount = count(value.count, 0, MAX_ROWS)
  if (date === undefined || branchId === undefined || branchName === undefined || total === undefined
    || rowCount === undefined || !Array.isArray(value.invoices) || value.invoices.length > MAX_ROWS) {
    return undefined
  }
  const invoices: ManagementInvoiceRow[] = []
  for (const entry of value.invoices) {
    const invoice = parseInvoiceRow(entry)
    if (invoice === undefined) return undefined
    invoices.push(invoice)
  }
  return { kind: 'sales', date, branchId, branchName, invoices, count: rowCount, total }
}

function parseShiftRow(value: unknown): ManagementShiftRow | undefined {
  if (!isRecord(value) || !hasAll(value, 'shiftId', 'branchId', 'branchName', 'cashierName', 'openingCash',
    'expectedCash', 'countedCash', 'variance', 'status')) {
    return undefined
  }
  const shiftId = id(value.shiftId)
  const branchId = id(value.branchId)
  const branchName = name(value.branchName)
  const cashierName = name(value.cashierName, MAX_CUSTOMER_NAME)
  const openingCash = signedMoney(value.openingCash)
  const expectedCash = signedMoney(value.expectedCash)
  const countedCash = signedMoney(value.countedCash)
  const variance = signedMoney(value.variance)
  if (shiftId === undefined || branchId === undefined || branchName === undefined || cashierName === undefined
    || openingCash === undefined || expectedCash === undefined || countedCash === undefined
    || variance === undefined) {
    return undefined
  }
  const status = value.status === 'open' || value.status === 'closed' ? value.status : undefined
  if (status === undefined) return undefined
  return {
    shiftId, branchId, branchName, cashierName, openingCash, expectedCash, countedCash, variance, status,
  }
}

function parseShiftsReport(value: unknown): ShiftsReport | undefined {
  if (!isRecord(value) || value.kind !== 'shifts' || !hasAll(value, 'date', 'branchId', 'branchName',
    'shifts', 'totalExpected', 'totalCounted')) {
    return undefined
  }
  const date = typeof value.date === 'string' && DATE.test(value.date) ? value.date : undefined
  const branchId = id(value.branchId)
  const branchName = name(value.branchName)
  const totalExpected = signedMoney(value.totalExpected)
  const totalCounted = signedMoney(value.totalCounted)
  if (date === undefined || branchId === undefined || branchName === undefined || totalExpected === undefined
    || totalCounted === undefined || !Array.isArray(value.shifts) || value.shifts.length > MAX_ROWS) {
    return undefined
  }
  const shifts: ManagementShiftRow[] = []
  for (const entry of value.shifts) {
    const shift = parseShiftRow(entry)
    if (shift === undefined) return undefined
    shifts.push(shift)
  }
  return { kind: 'shifts', date, branchId, branchName, shifts, totalExpected, totalCounted }
}

function parseReport(value: unknown, kind: 'sales' | 'shifts'): ManagementReport | undefined {
  return kind === 'sales' ? parseSalesReport(value) : parseShiftsReport(value)
}

function parseInvoiceDetail(value: unknown): ManagementInvoiceDetail | undefined {
  if (!isRecord(value) || !hasAll(value, 'saleId', 'invoiceNo', 'date', 'branchId', 'branchName',
    'customerId', 'customerName', 'lines', 'total', 'payments')) {
    return undefined
  }
  const saleId = id(value.saleId)
  const invoiceNo = text(value.invoiceNo, MAX_ORDER_NO)
  const date = typeof value.date === 'string' && DATE.test(value.date) ? value.date : undefined
  const branchId = id(value.branchId)
  const branchName = name(value.branchName)
  const customerId = id(value.customerId)
  const customerName = name(value.customerName, MAX_CUSTOMER_NAME)
  const total = signedMoney(value.total)
  if (saleId === undefined || invoiceNo === undefined || date === undefined || branchId === undefined
    || branchName === undefined || customerId === undefined || customerName === undefined
    || total === undefined || !Array.isArray(value.lines) || value.lines.length > MAX_LINES
    || !Array.isArray(value.payments) || value.payments.length > MAX_LINES) {
    return undefined
  }
  const lines: ManagementInvoiceLine[] = []
  for (const entry of value.lines) {
    if (!isRecord(entry) || !hasAll(entry, 'itemId', 'name', 'quantity', 'price', 'subtotal')) return undefined
    const itemId = id(entry.itemId)
    const lineName = name(entry.name, MAX_ITEM_NAME)
    const quantity = count(entry.quantity, 1, MAX_QUANTITY)
    const price = signedMoney(entry.price)
    const subtotal = signedMoney(entry.subtotal)
    if (itemId === undefined || lineName === undefined || quantity === undefined || price === undefined
      || subtotal === undefined) {
      return undefined
    }
    lines.push({ itemId, name: lineName, quantity, price, subtotal })
  }
  const payments: ManagementInvoicePayment[] = []
  for (const entry of value.payments) {
    if (!isRecord(entry) || !hasAll(entry, 'method', 'amount')) return undefined
    const paymentMethod = method(entry.method)
    const amount = signedMoney(entry.amount)
    if (paymentMethod === undefined || amount === undefined) return undefined
    payments.push({ method: paymentMethod, amount })
  }
  return {
    saleId, invoiceNo, date, branchId, branchName, customerId, customerName, lines, total, payments,
  }
}

function parseStatement(value: unknown): ManagementStatement | undefined {
  if (!isRecord(value) || !hasAll(value, 'customerId', 'customerName', 'phone', 'balance', 'advances', 'rows')) {
    return undefined
  }
  const customerId = id(value.customerId)
  const customerName = name(value.customerName, MAX_CUSTOMER_NAME)
  const phone = text(value.phone, MAX_PHONE, true)
  const balance = signedMoney(value.balance)
  const advances = signedMoney(value.advances)
  if (customerId === undefined || customerName === undefined || phone === undefined || balance === undefined
    || advances === undefined || !Array.isArray(value.rows) || value.rows.length > MAX_ROWS) {
    return undefined
  }
  const rows: ManagementStatementRow[] = []
  for (const entry of value.rows) {
    if (!isRecord(entry) || !hasAll(entry, 'invoiceId', 'invoiceNo', 'date', 'branchId', 'branchName',
      'total', 'paid', 'due')) {
      return undefined
    }
    const invoiceId = id(entry.invoiceId)
    const invoiceNo = text(entry.invoiceNo, MAX_ORDER_NO)
    const date = typeof entry.date === 'string' && DATE.test(entry.date) ? entry.date : undefined
    const branchId = id(entry.branchId)
    const branchName = name(entry.branchName)
    const total = signedMoney(entry.total)
    const paid = signedMoney(entry.paid)
    const due = signedMoney(entry.due)
    if (invoiceId === undefined || invoiceNo === undefined || date === undefined || branchId === undefined
      || branchName === undefined || total === undefined || paid === undefined || due === undefined) {
      return undefined
    }
    rows.push({ invoiceId, invoiceNo, date, branchId, branchName, total, paid, due })
  }
  return { customerId, customerName, phone, balance, advances, rows }
}

function parseCountTerms(value: unknown): CountTerms | undefined {
  if (!isRecord(value) || !hasAll(value, 'warehouseId', 'warehouseName', 'itemId', 'itemName',
    'countedQuantity', 'currentQuantity')) {
    return undefined
  }
  const warehouseId = id(value.warehouseId)
  const warehouseName = name(value.warehouseName)
  const itemId = id(value.itemId)
  const itemName = name(value.itemName, MAX_ITEM_NAME)
  const countedQuantity = count(value.countedQuantity, 0, MAX_QUANTITY)
  const currentQuantity = count(value.currentQuantity, 0, 2_000_000_000)
  if (warehouseId === undefined || warehouseName === undefined || itemId === undefined
    || itemName === undefined || countedQuantity === undefined || currentQuantity === undefined) {
    return undefined
  }
  return { warehouseId, warehouseName, itemId, itemName, countedQuantity, currentQuantity }
}

function parseCountResult(value: unknown): CountResult | undefined {
  if (!isRecord(value) || !hasAll(value, 'countId', 'countNo', 'warehouseId', 'warehouseName', 'itemId',
    'itemName', 'currentQuantity', 'countedQuantity')) {
    return undefined
  }
  const countId = id(value.countId)
  const countNo = text(value.countNo, MAX_ORDER_NO)
  const warehouseId = id(value.warehouseId)
  const warehouseName = name(value.warehouseName)
  const itemId = id(value.itemId)
  const itemName = name(value.itemName, MAX_ITEM_NAME)
  const currentQuantity = count(value.currentQuantity, 0, 2_000_000_000)
  const countedQuantity = count(value.countedQuantity, 0, MAX_QUANTITY)
  if (countId === undefined || countNo === undefined || warehouseId === undefined || warehouseName === undefined
    || itemId === undefined || itemName === undefined || currentQuantity === undefined
    || countedQuantity === undefined) {
    return undefined
  }
  return { countId, countNo, warehouseId, warehouseName, itemId, itemName, currentQuantity, countedQuantity }
}

function parseAdjustTerms(value: unknown): AdjustTerms | undefined {
  if (!isRecord(value) || !hasAll(value, 'warehouseId', 'warehouseName', 'itemId', 'itemName',
    'currentQuantity', 'newQuantity')) {
    return undefined
  }
  const warehouseId = id(value.warehouseId)
  const warehouseName = name(value.warehouseName)
  const itemId = id(value.itemId)
  const itemName = name(value.itemName, MAX_ITEM_NAME)
  const currentQuantity = count(value.currentQuantity, 0, 2_000_000_000)
  const newQuantity = count(value.newQuantity, 0, MAX_QUANTITY)
  if (warehouseId === undefined || warehouseName === undefined || itemId === undefined
    || itemName === undefined || currentQuantity === undefined || newQuantity === undefined) {
    return undefined
  }
  const reason = value.reason === undefined ? undefined : text(value.reason, MAX_TEXT)
  if (value.reason !== undefined && reason === undefined) return undefined
  return {
    warehouseId, warehouseName, itemId, itemName, currentQuantity, newQuantity,
    ...(reason !== undefined ? { reason } : {}),
  }
}

function parseAdjustResult(value: unknown): AdjustResult | undefined {
  if (!isRecord(value) || !hasAll(value, 'adjustmentId', 'adjustmentNo', 'warehouseId', 'warehouseName',
    'itemId', 'itemName', 'previousQuantity', 'newQuantity')) {
    return undefined
  }
  const adjustmentId = id(value.adjustmentId)
  const adjustmentNo = text(value.adjustmentNo, MAX_ORDER_NO)
  const warehouseId = id(value.warehouseId)
  const warehouseName = name(value.warehouseName)
  const itemId = id(value.itemId)
  const itemName = name(value.itemName, MAX_ITEM_NAME)
  const previousQuantity = count(value.previousQuantity, 0, 2_000_000_000)
  const newQuantity = count(value.newQuantity, 0, MAX_QUANTITY)
  if (adjustmentId === undefined || adjustmentNo === undefined || warehouseId === undefined
    || warehouseName === undefined || itemId === undefined || itemName === undefined
    || previousQuantity === undefined || newQuantity === undefined) {
    return undefined
  }
  return {
    adjustmentId, adjustmentNo, warehouseId, warehouseName, itemId, itemName, previousQuantity, newQuantity,
  }
}

function parseTransferTerms(value: unknown): TransferTerms | undefined {
  if (!isRecord(value) || !hasAll(value, 'fromWarehouseId', 'fromWarehouseName', 'toWarehouseId',
    'toWarehouseName', 'itemId', 'itemName', 'quantity', 'availableQuantity')) {
    return undefined
  }
  const fromWarehouseId = id(value.fromWarehouseId)
  const fromWarehouseName = name(value.fromWarehouseName)
  const toWarehouseId = id(value.toWarehouseId)
  const toWarehouseName = name(value.toWarehouseName)
  const itemId = id(value.itemId)
  const itemName = name(value.itemName, MAX_ITEM_NAME)
  const quantity = count(value.quantity, 1, MAX_QUANTITY)
  const availableQuantity = count(value.availableQuantity, 0, 2_000_000_000)
  if (fromWarehouseId === undefined || fromWarehouseName === undefined || toWarehouseId === undefined
    || toWarehouseName === undefined || itemId === undefined || itemName === undefined
    || quantity === undefined || availableQuantity === undefined) {
    return undefined
  }
  return {
    fromWarehouseId, fromWarehouseName, toWarehouseId, toWarehouseName, itemId, itemName, quantity,
    availableQuantity,
  }
}

function parseTransferResult(value: unknown): TransferResult | undefined {
  if (!isRecord(value) || !hasAll(value, 'transferId', 'transferNo', 'fromWarehouseId', 'fromWarehouseName',
    'toWarehouseId', 'toWarehouseName', 'itemId', 'itemName', 'quantity')) {
    return undefined
  }
  const transferId = id(value.transferId)
  const transferNo = text(value.transferNo, MAX_ORDER_NO)
  const fromWarehouseId = id(value.fromWarehouseId)
  const fromWarehouseName = name(value.fromWarehouseName)
  const toWarehouseId = id(value.toWarehouseId)
  const toWarehouseName = name(value.toWarehouseName)
  const itemId = id(value.itemId)
  const itemName = name(value.itemName, MAX_ITEM_NAME)
  const quantity = count(value.quantity, 1, MAX_QUANTITY)
  if (transferId === undefined || transferNo === undefined || fromWarehouseId === undefined
    || fromWarehouseName === undefined || toWarehouseId === undefined || toWarehouseName === undefined
    || itemId === undefined || itemName === undefined || quantity === undefined) {
    return undefined
  }
  return {
    transferId, transferNo, fromWarehouseId, fromWarehouseName, toWarehouseId, toWarehouseName,
    itemId, itemName, quantity,
  }
}

function parseCollectTerms(value: unknown): CollectTerms | undefined {
  if (!isRecord(value) || !hasAll(value, 'customerId', 'customerName', 'invoiceId', 'invoiceNo', 'remaining',
    'amount', 'method', 'toAdvances')) {
    return undefined
  }
  const customerId = id(value.customerId)
  const customerName = name(value.customerName, MAX_CUSTOMER_NAME)
  const invoiceId = id(value.invoiceId)
  const invoiceNo = text(value.invoiceNo, MAX_ORDER_NO)
  const remaining = signedMoney(value.remaining)
  const amount = positiveMoney(value.amount)
  const collectMethod = method(value.method)
  const toAdvances = signedMoney(value.toAdvances)
  if (customerId === undefined || customerName === undefined || invoiceId === undefined
    || invoiceNo === undefined || remaining === undefined || amount === undefined
    || collectMethod === undefined || toAdvances === undefined) {
    return undefined
  }
  return { customerId, customerName, invoiceId, invoiceNo, remaining, amount, method: collectMethod, toAdvances }
}

function parseCollectReceipt(value: unknown): CollectReceipt | undefined {
  if (!isRecord(value) || !hasAll(value, 'receiptId', 'receiptNo', 'customerId', 'customerName', 'invoiceId',
    'invoiceNo', 'branchId', 'amount', 'appliedAmount', 'advancesAmount', 'method', 'collectedAt')) {
    return undefined
  }
  const receiptId = id(value.receiptId)
  const receiptNo = text(value.receiptNo, MAX_ORDER_NO)
  const customerId = id(value.customerId)
  const customerName = name(value.customerName, MAX_CUSTOMER_NAME)
  const invoiceId = id(value.invoiceId)
  const invoiceNo = text(value.invoiceNo, MAX_ORDER_NO)
  const branchId = id(value.branchId)
  const amount = positiveMoney(value.amount)
  const appliedAmount = signedMoney(value.appliedAmount)
  const advancesAmount = signedMoney(value.advancesAmount)
  const collectMethod = method(value.method)
  const collectedAt = stamp(value.collectedAt)
  if (receiptId === undefined || receiptNo === undefined || customerId === undefined
    || customerName === undefined || invoiceId === undefined || invoiceNo === undefined
    || branchId === undefined || amount === undefined || appliedAmount === undefined
    || advancesAmount === undefined || collectMethod === undefined || collectedAt === undefined) {
    return undefined
  }
  return {
    receiptId, receiptNo, customerId, customerName, invoiceId, invoiceNo, branchId, amount,
    appliedAmount, advancesAmount, method: collectMethod, collectedAt,
  }
}

// One parser per operation kind: the frozen terms and the stored result differ.
function envelopeParser<TTerms, TResult>(
  kind: ManagementOperationKind,
  parseTerms: (value: unknown) => TTerms | undefined,
  parseResult: (value: unknown) => TResult | undefined,
): (value: unknown) => OperationEnvelope<TTerms, TResult> | undefined {
  return (value: unknown) => {
    if (!isRecord(value) || !hasAll(value, 'operationId', 'state', 'revision')) return undefined
    const operationId = id(value.operationId)
    const revision = count(value.revision, 1, MAX_REVISION)
    if (operationId === undefined || revision === undefined) return undefined
    if (value.state === 'committed') {
      const result = parseResult(value.result)
      if (result === undefined) return undefined
      return { operationId, state: 'committed', revision, result }
    }
    if (value.state !== 'reserved') return undefined
    const terms = parseTerms(value.terms)
    if (terms === undefined) return undefined
    return { operationId, state: 'reserved', revision, terms }
  }
}

function outcomeParser<TTerms, TResult>(
  kind: ManagementOperationKind,
  parseTerms: (value: unknown) => TTerms | undefined,
  parseResult: (value: unknown) => TResult | undefined,
): (value: unknown) => OperationOutcome<TTerms, TResult> | undefined {
  return (value: unknown) => {
    if (!isRecord(value) || !hasAll(value, 'operationId', 'kind', 'state', 'revision')) return undefined
    const operationId = id(value.operationId)
    if (operationId === undefined || value.kind !== kind) return undefined
    const outcomeState = typeof value.state === 'string'
      && (OPERATION_STATES as readonly string[]).includes(value.state) ? value.state as OperationState : undefined
    const revision = count(value.revision, 1, MAX_REVISION)
    if (outcomeState === undefined || revision === undefined) return undefined
    const terms = value.terms === undefined ? undefined : parseTerms(value.terms)
    if (value.terms !== undefined && terms === undefined) return undefined
    const result = value.result === undefined ? undefined : parseResult(value.result)
    if (value.result !== undefined && result === undefined) return undefined
    const resultRef = value.resultRef === undefined ? undefined : text(value.resultRef, MAX_ORDER_NO)
    if (value.resultRef !== undefined && resultRef === undefined) return undefined
    return {
      operationId, kind, state: outcomeState, revision,
      ...(terms !== undefined ? { terms } : {}),
      ...(result !== undefined ? { result } : {}),
      ...(resultRef !== undefined ? { resultRef } : {}),
    }
  }
}

export interface MemberDraft {
  staffUserId: string
  expectedVersion: number
  role: ManagementRoleName
  branchIds: string[]
}

export interface ItemDraft {
  name: string
  sellingPrice: string
  sku?: string
}

export interface ItemPatch {
  itemId: string
  expectedUpdatedAt: string
  name?: string
  sellingPrice?: string
}

export interface CustomerDraft {
  name: string
  phone?: string
}

export interface CustomerPatch {
  customerId: string
  expectedUpdatedAt: string
  name?: string
  phone?: string
}

const PARSERS = {
  count: {
    envelope: envelopeParser<CountTerms, CountResult>('stockCount', parseCountTerms, parseCountResult),
    outcome: outcomeParser<CountTerms, CountResult>('stockCount', parseCountTerms, parseCountResult),
  },
  adjust: {
    envelope: envelopeParser<AdjustTerms, AdjustResult>('stockAdjust', parseAdjustTerms, parseAdjustResult),
    outcome: outcomeParser<AdjustTerms, AdjustResult>('stockAdjust', parseAdjustTerms, parseAdjustResult),
  },
  transfer: {
    envelope: envelopeParser<TransferTerms, TransferResult>('stockTransfer', parseTransferTerms, parseTransferResult),
    outcome: outcomeParser<TransferTerms, TransferResult>('stockTransfer', parseTransferTerms, parseTransferResult),
  },
  collect: {
    envelope: envelopeParser<CollectTerms, CollectReceipt>('collect', parseCollectTerms, parseCollectReceipt),
    outcome: outcomeParser<CollectTerms, CollectReceipt>('collect', parseCollectTerms, parseCollectReceipt),
  },
} as const

function unavailable<T>(): Promise<BridgeResult<T>> {
  return Promise.resolve({ ok: false, failure: 'bridge-unavailable' })
}

function badRequest<T>(): Promise<BridgeResult<T>> {
  return Promise.resolve({ ok: false, failure: 'bad-request' as const })
}

export const managementBridge = {
  state(): Promise<BridgeResult<ManagementState>> {
    if (!hasNativePlugin('PosPayManagement')) return unavailable()
    return invoke((version) => PosPayManagement.state(version), parseState)
  },

  teamUpdate(draft: MemberDraft): Promise<BridgeResult<ManagementStaffMember>> {
    const staffUserId = normalizeUuid(draft.staffUserId)
    const branchIds: string[] = []
    for (const entry of draft.branchIds) {
      const branchId = normalizeUuid(entry)
      if (branchId === null) return badRequest()
      branchIds.push(branchId)
    }
    if (staffUserId === null || !Number.isInteger(draft.expectedVersion) || draft.expectedVersion < 1
      || draft.expectedVersion > MAX_REVISION || role(draft.role) === undefined
      || branchIds.length === 0 || branchIds.length > MAX_BRANCH_IDS) {
      return badRequest()
    }
    if (!hasNativePlugin('PosPayManagement')) return unavailable()
    return invoke((version) => PosPayManagement.teamUpdate({
      ...version,
      staffUserId,
      expectedVersion: draft.expectedVersion,
      role: draft.role,
      branchIds,
    }), (value) => {
      const member = parseStaffMember(value)
      return member !== undefined && member.userId === staffUserId ? member : undefined
    })
  },

  report(input: ManagementReportInput): Promise<BridgeResult<ManagementReport>> {
    const branchId = normalizeUuid(input.branchId)
    if ((input.kind !== 'sales' && input.kind !== 'shifts') || !DATE.test(input.date) || branchId === null) {
      return badRequest()
    }
    if (!hasNativePlugin('PosPayManagement')) return unavailable()
    return invoke((version) => PosPayManagement.report({
      ...version, kind: input.kind, date: input.date, branchId,
    }), (value) => parseReport(value, input.kind))
  },

  invoice(saleId: string): Promise<BridgeResult<ManagementInvoiceDetail>> {
    const target = normalizeUuid(saleId)
    if (target === null) return badRequest()
    if (!hasNativePlugin('PosPayManagement')) return unavailable()
    return invoke((version) => PosPayManagement.invoice({ ...version, saleId: target }),
      (value) => {
        const invoice = parseInvoiceDetail(value)
        return invoice !== undefined && invoice.saleId === target ? invoice : undefined
      })
  },

  itemCreate(draft: ItemDraft): Promise<BridgeResult<ManagementItem>> {
    const trimmed = draft.name.trim()
    if (trimmed.length === 0 || trimmed.length > MAX_ITEM_NAME || positiveMoney(draft.sellingPrice) === undefined
      || (draft.sku !== undefined && draft.sku.trim().length > MAX_SKU)) {
      return badRequest()
    }
    if (!hasNativePlugin('PosPayManagement')) return unavailable()
    return invoke((version) => PosPayManagement.itemCreate({
      ...version,
      name: trimmed,
      sellingPrice: draft.sellingPrice,
      ...(draft.sku !== undefined && draft.sku.trim().length > 0 ? { sku: draft.sku.trim() } : {}),
    }), parseItem)
  },

  itemUpdate(patch: ItemPatch): Promise<BridgeResult<ManagementItem>> {
    const target = normalizeUuid(patch.itemId)
    if (target === null || stamp(patch.expectedUpdatedAt) === undefined) return badRequest()
    if (patch.name === undefined && patch.sellingPrice === undefined) return badRequest()
    if (patch.name !== undefined) {
      const trimmed = patch.name.trim()
      if (trimmed.length === 0 || trimmed.length > MAX_ITEM_NAME) return badRequest()
    }
    if (patch.sellingPrice !== undefined && positiveMoney(patch.sellingPrice) === undefined) return badRequest()
    if (!hasNativePlugin('PosPayManagement')) return unavailable()
    return invoke((version) => PosPayManagement.itemUpdate({
      ...version,
      itemId: target,
      expectedUpdatedAt: patch.expectedUpdatedAt,
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.sellingPrice !== undefined ? { sellingPrice: patch.sellingPrice } : {}),
    }), (value) => {
      const item = parseItem(value)
      return item !== undefined && item.itemId === target ? item : undefined
    })
  },

  stockCount(input: ManagementCountInput): Promise<BridgeResult<CountEnvelope>> {
    const warehouseId = normalizeUuid(input.warehouseId)
    const itemId = normalizeUuid(input.itemId)
    const operationId = normalizeUuid(input.operationId)
    if (warehouseId === null || itemId === null || operationId === null
      || count(input.countedQuantity, 0, MAX_QUANTITY) === undefined
      || (input.reviewedRevision !== undefined
        && count(input.reviewedRevision, 1, MAX_REVISION) === undefined)) {
      return badRequest()
    }
    if (!hasNativePlugin('PosPayManagement')) return unavailable()
    return invoke((version) => PosPayManagement.stockCount({
      ...version,
      operationId,
      warehouseId,
      itemId,
      countedQuantity: input.countedQuantity,
      ...(input.reviewedRevision !== undefined ? { reviewedRevision: input.reviewedRevision } : {}),
    }), PARSERS.count.envelope)
  },

  stockAdjust(input: ManagementAdjustInput): Promise<BridgeResult<AdjustEnvelope>> {
    const warehouseId = normalizeUuid(input.warehouseId)
    const itemId = normalizeUuid(input.itemId)
    const operationId = normalizeUuid(input.operationId)
    if (warehouseId === null || itemId === null || operationId === null
      || count(input.newQuantity, 0, MAX_QUANTITY) === undefined
      || (input.reason !== undefined
        && (input.reason.length > MAX_TEXT || /\p{C}/u.test(input.reason)))
      || (input.reviewedRevision !== undefined
        && count(input.reviewedRevision, 1, MAX_REVISION) === undefined)) {
      return badRequest()
    }
    if (!hasNativePlugin('PosPayManagement')) return unavailable()
    return invoke((version) => PosPayManagement.stockAdjust({
      ...version,
      operationId,
      warehouseId,
      itemId,
      newQuantity: input.newQuantity,
      ...(input.reason !== undefined && input.reason.trim().length > 0 ? { reason: input.reason } : {}),
      ...(input.reviewedRevision !== undefined ? { reviewedRevision: input.reviewedRevision } : {}),
    }), PARSERS.adjust.envelope)
  },

  stockTransfer(input: ManagementTransferInput): Promise<BridgeResult<TransferEnvelope>> {
    const fromWarehouseId = normalizeUuid(input.fromWarehouseId)
    const toWarehouseId = normalizeUuid(input.toWarehouseId)
    const itemId = normalizeUuid(input.itemId)
    const operationId = normalizeUuid(input.operationId)
    if (fromWarehouseId === null || toWarehouseId === null || itemId === null || operationId === null
      || fromWarehouseId === toWarehouseId || count(input.quantity, 1, MAX_QUANTITY) === undefined
      || (input.reviewedRevision !== undefined
        && count(input.reviewedRevision, 1, MAX_REVISION) === undefined)) {
      return badRequest()
    }
    if (!hasNativePlugin('PosPayManagement')) return unavailable()
    return invoke((version) => PosPayManagement.stockTransfer({
      ...version,
      operationId,
      fromWarehouseId,
      toWarehouseId,
      itemId,
      quantity: input.quantity,
      ...(input.reviewedRevision !== undefined ? { reviewedRevision: input.reviewedRevision } : {}),
    }), PARSERS.transfer.envelope)
  },

  customerCreate(draft: CustomerDraft): Promise<BridgeResult<ManagementCustomer>> {
    const trimmed = draft.name.trim()
    if (trimmed.length === 0 || trimmed.length > MAX_CUSTOMER_NAME) return badRequest()
    if (draft.phone !== undefined && draft.phone.trim().length > 0 && !PHONE.test(draft.phone.trim())) {
      return badRequest()
    }
    if (!hasNativePlugin('PosPayManagement')) return unavailable()
    return invoke((version) => PosPayManagement.customerCreate({
      ...version,
      name: trimmed,
      ...(draft.phone !== undefined && draft.phone.trim().length > 0 ? { phone: draft.phone.trim() } : {}),
    }), parseCustomer)
  },

  customerUpdate(patch: CustomerPatch): Promise<BridgeResult<ManagementCustomer>> {
    const target = normalizeUuid(patch.customerId)
    if (target === null || stamp(patch.expectedUpdatedAt) === undefined) return badRequest()
    if (patch.name === undefined && patch.phone === undefined) return badRequest()
    if (patch.name !== undefined) {
      const trimmed = patch.name.trim()
      if (trimmed.length === 0 || trimmed.length > MAX_CUSTOMER_NAME) return badRequest()
    }
    if (patch.phone !== undefined && patch.phone.trim().length > 0 && !PHONE.test(patch.phone.trim())) {
      return badRequest()
    }
    if (!hasNativePlugin('PosPayManagement')) return unavailable()
    return invoke((version) => PosPayManagement.customerUpdate({
      ...version,
      customerId: target,
      expectedUpdatedAt: patch.expectedUpdatedAt,
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.phone !== undefined ? { phone: patch.phone.trim() } : {}),
    }), (value) => {
      const customer = parseCustomer(value)
      return customer !== undefined && customer.customerId === target ? customer : undefined
    })
  },

  statement(customerId: string): Promise<BridgeResult<ManagementStatement>> {
    const target = normalizeUuid(customerId)
    if (target === null) return badRequest()
    if (!hasNativePlugin('PosPayManagement')) return unavailable()
    return invoke((version) => PosPayManagement.statement({ ...version, customerId: target }),
      (value) => {
        const statement = parseStatement(value)
        return statement !== undefined && statement.customerId === target ? statement : undefined
      })
  },

  collect(input: ManagementCollectInput): Promise<BridgeResult<CollectEnvelope>> {
    const customerId = normalizeUuid(input.customerId)
    const invoiceId = normalizeUuid(input.invoiceId)
    const operationId = normalizeUuid(input.operationId)
    const amount = normalizeKwd(input.amount)
    const mills = amount === null ? null : kwdMills(amount)
    if (customerId === null || invoiceId === null || operationId === null || amount === null
      || mills === null || mills <= 0 || method(input.method) === undefined
      || (input.reviewedRevision !== undefined
        && count(input.reviewedRevision, 1, MAX_REVISION) === undefined)) {
      return badRequest()
    }
    if (!hasNativePlugin('PosPayManagement')) return unavailable()
    return invoke((version) => PosPayManagement.collect({
      ...version,
      operationId,
      customerId,
      invoiceId,
      amount,
      method: input.method,
      ...(input.reviewedRevision !== undefined ? { reviewedRevision: input.reviewedRevision } : {}),
    }), PARSERS.collect.envelope)
  },

  outcomeCount(operationId: string): Promise<BridgeResult<OperationOutcome<CountTerms, CountResult>>> {
    return typedOutcome(operationId, PARSERS.count.outcome)
  },

  outcomeAdjust(operationId: string): Promise<BridgeResult<OperationOutcome<AdjustTerms, AdjustResult>>> {
    return typedOutcome(operationId, PARSERS.adjust.outcome)
  },

  outcomeTransfer(operationId: string): Promise<BridgeResult<OperationOutcome<TransferTerms, TransferResult>>> {
    return typedOutcome(operationId, PARSERS.transfer.outcome)
  },

  outcomeCollect(operationId: string): Promise<BridgeResult<OperationOutcome<CollectTerms, CollectReceipt>>> {
    return typedOutcome(operationId, PARSERS.collect.outcome)
  },
}

async function typedOutcome<TTerms, TResult>(
  operationId: string,
  parse: (value: unknown) => OperationOutcome<TTerms, TResult> | undefined,
): Promise<BridgeResult<OperationOutcome<TTerms, TResult>>> {
  const target = normalizeUuid(operationId)
  if (target === null) return badRequest()
  if (!hasNativePlugin('PosPayManagement')) return unavailable()
  return invoke((version) => PosPayManagement.outcome({ ...version, operationId: target }),
    (value) => {
      const outcome = parse(value)
      return outcome !== undefined && outcome.operationId === target ? outcome : undefined
    })
}

export function supportsManagement(): boolean {
  return hasNativePlugin('PosPayManagement')
}

export function isValidManagementDate(value: string): boolean {
  return DATE.test(value)
}

export function isValidManagementPhone(value: string): boolean {
  return value.trim().length === 0 || PHONE.test(value.trim())
}

export function normalizeManagementAmount(value: string): string | null {
  const normalized = normalizeKwd(value)
  if (normalized === null) return null
  const mills = kwdMills(normalized)
  return mills !== null && mills > 0 ? normalized : null
}
