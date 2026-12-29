import type { AccountAction, AccountRequest, Selection } from './account'

export const MOBILE_PROTOCOL_VERSION = 1 as const

export interface Versioned {
  version: typeof MOBILE_PROTOCOL_VERSION
}

export interface SessionConfiguration {
  configured: boolean
}

export interface SessionStatus {
  authenticated: boolean
}

export interface SignedIn {
  authenticated: true
}

export interface SignedOut {
  authenticated: false
}

export interface SignInInput {
  email: string
  password: string
}

export interface BranchReference {
  tenantId: string
  branchId: string
}

export interface BranchProof {
  id: string
  name: string
}

export interface CameraPermission {
  granted: boolean
}

// One explicit scan result (037-G FR-019): the bounded barcode string, or the
// current capability state. A previous grant is never kept — the result alone
// says whether the camera worked now.
export type CameraScan =
  | { status: 'scanned'; barcode: string }
  | { status: 'cancelled' }
  | { status: 'denied' }
  | { status: 'unsupported' }
  | { status: 'unreadable' }

// Native replies cross the bridge untrusted, so each method resolves `unknown`
// and the caller in api/ validates it before the UI reads a field.
export interface PosPayApiPlugin {
  configuration(input: Versioned): Promise<unknown>
  login(input: Versioned & SignInInput): Promise<unknown>
  status(input: Versioned): Promise<unknown>
  readBranch(input: Versioned & BranchReference): Promise<unknown>
  logout(input: Versioned): Promise<unknown>
}

export interface PosPayAccountPlugin {
  context(input: Versioned): Promise<unknown>
  selectContext(input: Versioned & Selection): Promise<unknown>
  account<A extends AccountAction>(input: Versioned & AccountRequest<A>): Promise<unknown>
  pendingLink(input: Versioned): Promise<unknown>
}

export interface PosPayDevicePlugin {
  cameraPermission(input: Versioned): Promise<unknown>
  scan(input: Versioned): Promise<unknown>
}

// Print bridge (037-G T045, FR-020). Two methods over the durable mobile
// print jobs of data-model.md "Print routing and delivery": list reads the
// original jobs of exactly one document (a confirmed demo sale or one kitchen
// station portion), deliver claims and runs one job through its registered
// destination. The page never touches document bytes, transport targets or
// the claim/outcome routes directly; native owns both the HTTP exchange and
// the certified adapters.
export type PrintDocumentKind = 'receipt' | 'kitchen'
export type PrintMode = 'automatic' | 'manual'
export type PrintTransport = 'lan' | 'bluetooth' | 'system' | 'pdf'
export type PrintJobState = 'unclaimed' | 'claimed' | 'not_sent' | 'accepted' | 'uncertain'
export type PrintOutcomeState = 'not_sent' | 'accepted' | 'uncertain'

export interface PrintJobView {
  jobId: string
  destinationId: string
  name: string
  mode: PrintMode
  transport: PrintTransport
  paperMm: 58 | 80 | null
  capabilityRevision: number
  state: PrintJobState
}

export interface PrintDeliverInput {
  jobId: string
  destinationId: string
  transport: PrintTransport
  paperMm: 58 | 80 | null
  capabilityRevision: number
  copy: boolean
}

export interface PosPayPrintPlugin {
  list(input: Versioned & { documentKind: PrintDocumentKind; documentId: string }): Promise<unknown>
  deliver(input: Versioned & PrintDeliverInput): Promise<unknown>
}

export interface SaleLineInput {
  itemId: string
  quantity: number
}

// Contract (specs/037-pospay-mobile/contracts/mobile.md): sale({
// idempotencyKey, shiftId, customerId?, lines, payment, total }). The
// idempotency key travels as the Idempotency-Key header only; native strips it
// from the body before posting.
export interface SaleDraft {
  shiftId: string
  customerId?: string
  lines: SaleLineInput[]
  payment: 'simulated'
  total: string
}

export interface PosPaySalePlugin {
  state(input: Versioned): Promise<unknown>
  open(input: Versioned & { openingCash: string }): Promise<unknown>
  sale(input: Versioned & SaleDraft & { idempotencyKey: string }): Promise<unknown>
  close(input: Versioned & { shiftId: string; countedCash: string }): Promise<unknown>
  // Scanner lookup (037-G FR-019): native posts only the bounded barcode and
  // returns the same item projection as the state read.
  lookup(input: Versioned & { barcode: string }): Promise<unknown>
}

// Draft contract (specs/037-pospay-mobile/contracts/mobile.md, "Sealed cart
// handoff"; 037c-contract.txt). Native alone holds the installation ID, the
// binding secret, revisions and content digests; the page passes business
// fields only. Sealed handles never appear in results and their contents only
// surface through the supervisor review calls below.
export interface DraftLineInput {
  itemId: string
  quantity: number
  price: Money
}

export type DraftHandleState = 'editable' | 'locked'
export type QuoteStatus = 'ready' | 'changed' | 'insufficient'

export interface DraftSaveInput {
  draftId?: string
  shiftId: string
  customerId?: string
  lines: DraftLineInput[]
}

export interface DraftIdInput {
  draftId: string
}

export interface PosPayDraftPlugin {
  bind(input: Versioned): Promise<unknown>
  list(input: Versioned): Promise<unknown>
  save(input: Versioned & DraftSaveInput): Promise<unknown>
  reveal(input: Versioned & DraftIdInput): Promise<unknown>
  quote(input: Versioned & DraftIdInput): Promise<unknown>
  discard(input: Versioned & DraftIdInput): Promise<unknown>
  lock(input: Versioned & DraftIdInput): Promise<unknown>
  seal(input: Versioned & DraftIdInput): Promise<unknown>
  supervisorLogin(input: Versioned & SignInInput): Promise<unknown>
  supervisorList(input: Versioned): Promise<unknown>
  reviewOpen(input: Versioned & DraftIdInput): Promise<unknown>
  reviewCheck(input: Versioned & DraftIdInput): Promise<unknown>
  reviewDiscard(input: Versioned & DraftIdInput): Promise<unknown>
  reviewEnd(input: Versioned & Partial<DraftIdInput>): Promise<unknown>
}

// Operation bridge (037-D T026; server routes of T023/T024). Reserve persists
// the proposed identity natively before sending and canonicalizes the answer;
// status and discover are strictly read-only recovery reads; close is the one
// explicit no-effect write; external start/record carry the collection
// boundary. No confirm method exists — the fenced confirm (037-D T025) is a
// separate contract. The page never sees the binding secret, the installation,
// the terms fingerprint or the native attempt identity.
export interface OperationReserveInput {
  draftId: string
  proposedOperationId?: string
}

export interface OperationIdInput {
  operationId: string
}

export interface OperationExternalStartInput {
  attemptKey?: string
  method: 'knet' | 'card'
  amount: Money
  terminalId: string
  businessDate: string
}

export interface OperationExternalEvidenceInput {
  legIndex: number
  terminalId: string
  businessDate: string
  currency: string
  reference: string
  actualAmount: string
  outcome: 'approved' | 'declined' | 'unknown' | 'partial'
  capturedAt: string
  approvalCode?: string
}

// The tender legs of one explicit confirmation. Cash carries the optional
// change handed back; knet/card are simulated terminal tenders and credit is
// the on-account tender of a named customer. The legs must collect the total
// exactly.
export interface OperationTenderInput {
  method: 'cash' | 'knet' | 'card' | 'credit'
  amount: Money
  change?: Money
}

export interface PosPayOperationsPlugin {
  reserve(input: Versioned & OperationReserveInput): Promise<unknown>
  status(input: Versioned & OperationIdInput): Promise<unknown>
  discover(input: Versioned): Promise<unknown>
  close(input: Versioned & OperationIdInput): Promise<unknown>
  externalStart(input: Versioned & OperationIdInput & OperationExternalStartInput): Promise<unknown>
  externalRecord(input: Versioned & OperationIdInput & OperationExternalEvidenceInput): Promise<unknown>
  forget(input: Versioned & OperationIdInput): Promise<unknown>
  confirm(input: Versioned & OperationIdInput & { tenders: OperationTenderInput[] }): Promise<unknown>
  pending(input: Versioned): Promise<unknown>
  returnPrepare(input: Versioned & { invoiceId: string; proposedOperationId?: string }): Promise<unknown>
  returnPreview(input: Versioned & { invoiceId: string }): Promise<unknown>
  returnConfirm(input: Versioned & {
    operationId: string
    invoiceId: string
    shiftId: string
    lines: { lineId: string; quantity: number }[]
    refunds: { tenderId: string; amount: Money }[]
  }): Promise<unknown>
  returnStatus(input: Versioned & OperationIdInput): Promise<unknown>
}

// Restaurant bridge (037-E1 T033). Eight actions over the shared
// /api/mobile/restaurant route; native strips the version and posts
// { action, input } so the page never sees the credential or the URL. The
// reply is the raw method result validated by the client in api/restaurant.ts.
export interface PosPayRestaurantPlugin {
  state(input: Versioned): Promise<unknown>
  orderCreate(input: Versioned & {
    orderType: 'dine_in' | 'takeaway' | 'delivery'
    items: Array<{ itemId: string; quantity: number }>
    tableId?: string
    deliveryAddress?: string
    deliveryPhone?: string
  }): Promise<unknown>
  orderSend(input: Versioned & { orderId: string }): Promise<unknown>
  orderStatus(input: Versioned & { orderId: string }): Promise<unknown>
  splitOrder(input: Versioned & { orderId: string; mode: 'equal'; partCount: number }): Promise<unknown>
  kitchenState(input: Versioned): Promise<unknown>
  kitchenAction(input: Versioned & { ticketId: string; action: 'all_ready' | 'mark_served' }): Promise<unknown>
  deliveryUpdate(input: Versioned & { orderId: string; deliveryStatus: 'dispatched' | 'delivered' }): Promise<unknown>
}

// Services bridge (037-E2 T034/T035). Twelve actions over the shared
// /api/mobile/services route; native strips the version and posts
// { action, input } so the page never sees the credential or the URL. The
// reply is the raw method result validated by the client in api/services.ts.
export interface PosPayServicesPlugin {
  state(input: Versioned): Promise<unknown>
  appointmentCreate(input: Versioned & {
    customerId: string
    staffUserId: string
    serviceItemIds: string[]
    scheduledDate: string
    scheduledTime: string
  }): Promise<unknown>
  appointmentUpdate(input: Versioned & {
    appointmentId: string
    expectedVersion: number
    staffUserId?: string
    serviceItemIds?: string[]
    scheduledDate?: string
    scheduledTime?: string
  }): Promise<unknown>
  appointmentStatus(input: Versioned & {
    appointmentId: string
    expectedVersion: number
    action: 'confirm' | 'arrive' | 'complete' | 'cancel' | 'no_show'
  }): Promise<unknown>
  serviceInvoice(input: Versioned & {
    appointmentId: string
    lines: Array<{ itemId: string; quantity: number; performers?: Array<{ userId: string; shareBps: number }> }>
  }): Promise<unknown>
  productSale(input: Versioned & {
    lines: Array<{ itemId: string; quantity: number }>
    customerId?: string
  }): Promise<unknown>
  workOrderCreate(input: Versioned & {
    customerId: string
    vehicleId: string
    odometerIn: number
    complaint?: string
    services?: Array<{ description: string; hours: number; rate: Money }>
    parts?: Array<{ itemId: string; quantity: number; unitPrice: Money }>
  }): Promise<unknown>
  workOrderUpdate(input: Versioned & {
    workOrderId: string
    expectedUpdatedAt: string
    status: 'draft' | 'confirmed' | 'in_progress' | 'completed' | 'invoiced' | 'cancelled'
  }): Promise<unknown>
  workOrderInvoice(input: Versioned & { workOrderId: string; expectedUpdatedAt: string }): Promise<unknown>
  vehicleCreate(input: Versioned & {
    customerId: string
    make: string
    model: string
    year: number
    vin?: string
    licensePlate?: string
  }): Promise<unknown>
  vehicleUpdate(input: Versioned & {
    vehicleId: string
    expectedUpdatedAt: string
    make?: string
    model?: string
    year?: number
    vin?: string
    licensePlate?: string
  }): Promise<unknown>
  vehicleSale(input: Versioned & {
    vehicleInventoryId: string
    customerId: string
    askingPrice: Money
    attemptId: string
  }): Promise<unknown>
}

// Management bridge (037-F T038–T040, FR-018). Fourteen actions over the
// shared /api/mobile/management route; native strips the version and posts
// { action, input } so the page never sees the credential or the URL. The
// reply is the raw method result validated by the client in api/management.ts.
// Bodies are strict: only the exact contract keys below pass, so an unknown
// key such as a credit limit or blocked flag is INVALID_REQUEST and changes
// nothing. A stock write and a collection are review/confirm operations: the
// client generates one operationId (UUID) when the review begins and reuses
// it for the confirm with the reserved reviewedRevision; a lost confirm reply
// is never retried — the client reads outcome({ operationId }) instead.
export type ManagementRoleName = 'owner' | 'manager' | 'cashier' | 'waiter' | 'stock_manager'

export interface ManagementMemberInput {
  staffUserId: string
  expectedVersion: number
  role: ManagementRoleName
  branchIds: string[]
}

export interface ManagementReportInput {
  kind: 'sales' | 'shifts'
  date: string
  branchId: string
}

export interface ManagementItemCreateInput {
  name: string
  sellingPrice: Money
  sku?: string
}

export interface ManagementItemUpdateInput {
  itemId: string
  expectedUpdatedAt: string
  name?: string
  sellingPrice?: Money
}

export interface ManagementCustomerCreateInput {
  name: string
  phone?: string
}

export interface ManagementCustomerUpdateInput {
  customerId: string
  expectedUpdatedAt: string
  name?: string
  phone?: string
}

export interface ManagementCountInput {
  operationId: string
  warehouseId: string
  itemId: string
  countedQuantity: number
  reviewedRevision?: number
}

export interface ManagementAdjustInput {
  operationId: string
  warehouseId: string
  itemId: string
  newQuantity: number
  reason?: string
  reviewedRevision?: number
}

export interface ManagementTransferInput {
  operationId: string
  fromWarehouseId: string
  toWarehouseId: string
  itemId: string
  quantity: number
  reviewedRevision?: number
}

export interface ManagementCollectInput {
  operationId: string
  customerId: string
  invoiceId: string
  amount: Money
  method: 'cash' | 'knet' | 'card'
  reviewedRevision?: number
}

export interface PosPayManagementPlugin {
  state(input: Versioned): Promise<unknown>
  teamUpdate(input: Versioned & ManagementMemberInput): Promise<unknown>
  report(input: Versioned & ManagementReportInput): Promise<unknown>
  invoice(input: Versioned & { saleId: string }): Promise<unknown>
  itemCreate(input: Versioned & ManagementItemCreateInput): Promise<unknown>
  itemUpdate(input: Versioned & ManagementItemUpdateInput): Promise<unknown>
  stockCount(input: Versioned & ManagementCountInput): Promise<unknown>
  stockAdjust(input: Versioned & ManagementAdjustInput): Promise<unknown>
  stockTransfer(input: Versioned & ManagementTransferInput): Promise<unknown>
  customerCreate(input: Versioned & ManagementCustomerCreateInput): Promise<unknown>
  customerUpdate(input: Versioned & ManagementCustomerUpdateInput): Promise<unknown>
  statement(input: Versioned & { customerId: string }): Promise<unknown>
  collect(input: Versioned & ManagementCollectInput): Promise<unknown>
  outcome(input: Versioned & { operationId: string }): Promise<unknown>
}

export const INPUT_LIMITS = {
  email: 254,
  password: 128,
  barcode: 128,
  branchId: 64,
  branchName: 200,
  money: 10, // '999999.999'
  receiptNo: 32,
  itemName: 200,
  lines: 200,
  rows: 500,
  quantity: 99999,
  terminalId: 64,
  reference: 255,
  currency: 3,
  businessDate: 10, // YYYY-MM-DD
  capturedAt: 35, // ISO 8601 with offset
  destinationName: 100, // mobile_print_destinations.name varchar(100)
} as const

// KWD amounts travel as decimal strings with exactly three fractional digits
// and stay below one million. `normalizeKwd` accepts what a cashier types
// ("12", "12.5", "12.500") and returns the exact wire form.
export type Money = string
export const KWD_PATTERN_SOURCE = '^[0-9]{1,6}\\.[0-9]{3}$'
const KWD_TYPED = /^\d{1,6}(?:\.\d{0,3})?$/
const KWD_MILLS = /^(\d{1,6})\.(\d{3})$/

export function normalizeKwd(value: string): string | null {
  const candidate = value.trim()
  if (!KWD_TYPED.test(candidate)) return null
  const [whole = '', typed = ''] = candidate.split('.')
  return `${whole}.${typed.padEnd(3, '0')}`
}

export function kwdMills(value: string): number | null {
  const match = KWD_MILLS.exec(value)
  if (!match) return null
  const mills = Number(`${match[1]}${match[2]}`)
  return Number.isSafeInteger(mills) ? mills : null
}

export function kwdFromMills(mills: number): string {
  const whole = Math.trunc(mills / 1000)
  const fraction = Math.abs(mills % 1000).toString().padStart(3, '0')
  return `${whole}.${fraction}`
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Shared by the request check and the form's native `pattern`, so the two cannot drift.
export const UUID_PATTERN_SOURCE = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'

export function normalizeUuid(value: string): string | null {
  const candidate = value.trim()
  return UUID_PATTERN.test(candidate) ? candidate.toLowerCase() : null
}

export function normalizeEmail(value: string): string | null {
  const candidate = value.trim()
  if (candidate.length === 0 || candidate.length > INPUT_LIMITS.email) return null
  const at = candidate.indexOf('@')
  return at > 0 && at < candidate.length - 1 && candidate.indexOf('@', at + 1) === -1 ? candidate : null
}
