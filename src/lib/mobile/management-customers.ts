import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { findOpenShiftOfCashier } from '@/lib/branches/operations'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { BranchScopeError } from '@/lib/branches/errors'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  branches,
  customerCreditTransactions,
  customers,
  documentCounters,
  payments,
  sales,
} from '@/lib/db/schema'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { resolveTimeZone } from '@/i18n/formatting'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import type { LinkedMobileMember } from './company-access'
import { holdsMobilePermission } from './context'
import { formatKwdMills, parseKwdMills } from './pos-money'
import { demoShifts } from './pos-schema'

// The customer domain of the daily management workspace (037-F T040, FR-018).
// Everything here runs inside the supplied tenant RLS transaction of the
// isolated Android demo and reads and writes the REAL shared web records
// (customers, sales, payments, customer_credit_transactions, document_counters)
// with the established helpers (holdsMobilePermission, BranchScope), so the
// mobile workspace and the web screens never disagree on a customer, an
// invoice or a collection. There is no shadow ledger and no new table.
//
// The contract is the PosPayManagement v1 surface of
// e2e/tests/mobile/management-fixture.ts (T036):
//
//   readManagementCustomers  — the `customers` projection of the state read:
//     [{ customerId, name, phone, balance, advances, updatedAt }], where
//     balance is the outstanding receivable over the invoices of the caller's
//     branch scope only and advances is the customer's recorded store credit
//     (customers.balance). Present only for a holder of manageCustomers.
//   customerCreate({ name, phone? }) -> customer. Strict body: creditLimit,
//     blocked and every other key is INVALID_REQUEST; a customer of this
//     surface never gets credit or blocking fields from the mobile.
//   customerUpdate({ customerId, expectedUpdatedAt, name?, phone? }) ->
//     customer (CUSTOMER_CHANGED 409 on a stale timestamp, 400 on an empty
//     edit).
//   statement({ customerId }) -> { customerId, customerName, phone, balance,
//     advances, rows: [{ invoiceId, invoiceNo, date, branchId, branchName,
//     total, paid, due }] } — rows and balance cover the caller's branch scope
//     only; a foreign branch never appears.
//   collect({ operationId, customerId, invoiceId, amount, method,
//     reviewedRevision? }) — the review/confirm collection (manageCustomers +
//     createSales). The invoice must belong to the customer and sit inside the
//     caller's scope with a due above zero (else NOT_FOUND / the
//     COLLECTION_CHANGED fence); the excess over the due goes to Customer
//     Advances (customers.balance + one 'overpayment'
//     customer_credit_transactions row) and never over-reduces the receivable
//     (FR-013). The cash of a receipt is attributed once to the collector's
//     open drawer at the branch of the invoice (FR-011): the open demo shift
//     is preferred while it is open and the commit raises its expected cash by
//     the full amount, otherwise the canonical pos_opening_entries shift is
//     taken and the payment row is linked to it, never both; a cash
//     collection with neither open shift is SHIFT_NOT_OPEN (409) and a
//     non-cash receipt touches no drawer. The answer of one collect step is
//     the frozen terms plus a
//     JSON-safe snapshot of the reviewed debt and a commit closure: the caller
//     (the operation registry of the route, NOT this module) owns the whole
//     operation lifecycle — it locks its registry row first (slot 0),
//     fingerprints the business input plus terms plus snapshot, compares the
//     fingerprint on the confirm (a moved due is COLLECTION_CHANGED), executes
//     the commit closure once inside the same transaction and stores the
//     outcome. This module performs no registry write of its own and never
//     stores a result, so a repeated confirmation replays the stored result
//     without a second effect.
//   canReadCollectionOutcome — the read-only guard behind outcome(operationId)
//     for a collect operation: it rechecks the live permissions and the
//     invoice of the frozen terms (existence, customer and branch scope) even
//     after the invoice is fully paid, so a settled collection stays
//     answerable to the person who could have made it and to nobody else.
//
// Money is a KWD string with exactly three fractional digits parsed at bigint
// mills. Every action input is validated strictly in this file: an unknown or
// wrongly typed key is refused before any record is read. The invoice row of a
// collection is locked FOR UPDATE (the slot-1 analogue) while the terms are
// computed, so the fingerprint of the confirm is authoritative, and the commit
// writes the payment row, the invoice settlement, the advance and its ledger
// row under that lock and the FOR UPDATE lock of the customer row. The open
// drawer of a cash collection is locked before the invoice (the
// shift-before-sale order of every financial writer) and its identity is part
// of the frozen snapshot, so the confirm rechecks it after the wait.

export type ManagementMethod = 'cash' | 'knet' | 'card'

export type ManagementCustomersRefusalCode =
  | 'INVALID_REQUEST' | 'NOT_FOUND' | 'FORBIDDEN' | 'CUSTOMER_CHANGED'
  | 'COLLECTION_CHANGED' | 'SHIFT_NOT_OPEN'

export type ManagementCustomersAction = 'customerCreate' | 'customerUpdate' | 'statement' | 'collect'

/** The bound tenant, branch and user of the session context, like the team module. */
export interface ManagementCustomersContext {
  tenantId: string
  branchId: string
  userId: string
}

export interface ManagementCustomerView {
  customerId: string
  name: string
  phone: string
  /** The outstanding receivable over the invoices of the caller's branch scope. */
  balance: string
  /** The recorded store credit of the customer (customers.balance). */
  advances: string
  updatedAt: string
}

export interface ManagementStatementRow {
  invoiceId: string
  invoiceNo: string
  date: string
  branchId: string
  branchName: string
  total: string
  paid: string
  due: string
}

export interface ManagementStatement {
  customerId: string
  customerName: string
  phone: string
  /** The sum of the dues of the returned rows: the in-scope receivable. */
  balance: string
  advances: string
  rows: ManagementStatementRow[]
}

/** The frozen terms of one collection, exactly the keys the fixture answers. */
export interface ManagementCollectionTerms {
  customerId: string
  customerName: string
  invoiceId: string
  invoiceNo: string
  remaining: string
  amount: string
  method: ManagementMethod
  toAdvances: string
}

/**
 * The JSON-safe snapshot of the reviewed debt: every quantity as a decimal
 * string of bigint mills, so the caller can fingerprint and store it without
 * loss. The commit writes exactly these quantities — the fingerprint fence
 * (the caller's) guarantees the invoice still holds them when it runs.
 */
export interface ManagementCollectionSnapshot {
  customerId: string
  invoiceId: string
  branchId: string
  method: ManagementMethod
  invoiceTotalMills: string
  invoicePaidMills: string
  remainingMills: string
  amountMills: string
  appliedMills: string
  toAdvancesMills: string
  /**
   * The kind of the collector's open drawer the cash belongs to (FR-011):
   * 'demo' for the open demo shift whose expected cash the commit raises,
   * 'canonical' for the shared pos_opening_entries shift the payment row is
   * linked to, and '' for a non-cash receipt that touches no drawer.
   */
  shiftKind: '' | 'demo' | 'canonical'
  /** The id of that drawer, or '' when the receipt touches none. */
  shiftId: string
}

/** The single receipt of one committed collection, exactly the fixture keys. */
export interface ManagementCollectionReceipt {
  receiptId: string
  receiptNo: string
  customerId: string
  customerName: string
  invoiceId: string
  invoiceNo: string
  branchId: string
  amount: string
  appliedAmount: string
  advancesAmount: string
  method: ManagementMethod
  collectedAt: string
}

export interface ManagementCollectionCommitResult {
  /** The canonical result reference — the receipt number. */
  resultRef: string
  result: ManagementCollectionReceipt
}

/** The write the caller executes once, inside the same transaction, on a matching confirm. */
export type ManagementCollectionCommit = () => Promise<ManagementCollectionCommitResult>

export type ManagementCustomersStep =
  | { ok: true; value: ManagementCustomerView | ManagementStatement }
  | {
    ok: true
    terms: ManagementCollectionTerms
    snapshot: ManagementCollectionSnapshot
    commit: ManagementCollectionCommit
  }
  | { ok: false; status: 400 | 403 | 404 | 409; code: ManagementCustomersRefusalCode }

type ManagementRefusal = Extract<ManagementCustomersStep, { ok: false }>

function refuse(status: 400 | 403 | 404 | 409, code: ManagementCustomersRefusalCode): ManagementRefusal {
  return { ok: false, status, code }
}

// The bounded surface of the workspace, matching the client limits
// (mobile/src/api/protocol.ts INPUT_LIMITS): a statement never answers more
// rows than the client can read, and the customers list is bounded the same
// way.
const MAX_ROWS = 500

const CUSTOMER_CREATE_KEYS = ['name'] as const
const CUSTOMER_CREATE_OPTIONAL_KEYS = ['phone'] as const
const CUSTOMER_UPDATE_KEYS = ['customerId', 'expectedUpdatedAt'] as const
const CUSTOMER_UPDATE_OPTIONAL_KEYS = ['name', 'phone'] as const
const STATEMENT_KEYS = ['customerId'] as const
const COLLECT_KEYS = ['operationId', 'customerId', 'invoiceId', 'amount', 'method'] as const
const COLLECT_OPTIONAL_KEYS = ['reviewedRevision'] as const

// The wire shapes of the fixture and the client: a positive KWD string with
// exactly three fractional digits below one million, a phone of 7 to 30
// digits/plus/brackets/dashes/dots/spaces (empty allowed), a customer name of
// at most 255 non-blank characters.
const POSITIVE_KWD = /^[0-9]{1,6}\.[0-9]{3}$/
const PHONE = /^[0-9+()\-.\s]{7,30}$/
const UUID_PATTERN = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

const ZERO_MILLS = BigInt(0)
const ONE_MILL = BigInt(1)

// BigInt(...) calls instead of literals keep the file inside the project's
// TypeScript target.
const COUNTER_START = BigInt(1)

// The per-tenant series of the collection receipt numbers inside the shared
// document_counters registry (station 1.10). No other writer numbers
// collection receipts, so the series is this module's alone.
const RECEIPT_COUNTER_SERIES = 'RC'
const RECEIPT_PREFIX = 'RC-'
const RECEIPT_PAD = 4

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Strict body shape: exactly the known keys, every required key present. */
function strictKeys(
  input: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const allowed = new Set([...required, ...optional])
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) return false
  }
  for (const key of required) {
    if (!(key in input)) return false
  }
  return true
}

function uuidOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  return UUID_PATTERN.test(value) ? value.toLowerCase() : null
}

function branchInScope(scope: BranchScope, branchId: string): boolean {
  try {
    requireBranchAccess(scope, branchId)
    return true
  } catch (error) {
    if (error instanceof BranchScopeError) return false
    throw error
  }
}

// ---------------------------------------------------------------------------
// Money and days (the established demo rules)
// ---------------------------------------------------------------------------

/** Parses a stored amount at bigint mills; an unreadable amount is a server fault. */
function storedMills(text: string): bigint {
  const negative = text.startsWith('-')
  const mills = parseKwdMills(negative ? text.slice(1) : text)
  if (mills === null) throw new Error('MANAGEMENT_CUSTOMERS_MONEY_UNREADABLE')
  return negative ? -mills : mills
}

const kwd = formatKwdMills

/** The business zone of the tenant (station 2.7). */
async function tenantZoneOf(tx: TenantDb, tenantId: string): Promise<string> {
  const settings = await getTenantPresentationSettings(tx, tenantId)
  return resolveTimeZone({ tenantTimeZone: settings.timezone })
}

/** The civil day of an instant in the zone of the tenant, as YYYY-MM-DD. */
function civilDayOf(instant: Date, zone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(instant)
}

// ---------------------------------------------------------------------------
// Customer reads (the state projection and the statement)
// ---------------------------------------------------------------------------

interface CustomerRecord {
  id: string
  name: string
  phone: string | null
  balance: string
  updatedAt: Date
}

function customerView(row: CustomerRecord, balanceMills: bigint): ManagementCustomerView {
  return {
    customerId: row.id,
    name: row.name,
    phone: row.phone ?? '',
    balance: kwd(balanceMills < ZERO_MILLS ? ZERO_MILLS : balanceMills),
    advances: kwd(storedMills(row.balance)),
    updatedAt: row.updatedAt.toISOString(),
  }
}

async function readCustomerRecord(
  tx: TenantDb,
  ctx: ManagementCustomersContext,
  customerId: string,
): Promise<CustomerRecord | null> {
  const [row] = await tx.select({
    id: customers.id,
    name: customers.name,
    phone: customers.phone,
    balance: customers.balance,
    updatedAt: customers.updatedAt,
  }).from(customers).where(and(
    eq(customers.tenantId, ctx.tenantId), eq(customers.id, customerId), isNull(customers.archivedAt),
  )).limit(1)
  return row ?? null
}

/**
 * The outstanding receivable of the given customers over their invoices of the
 * caller's branch scope, one aggregate over the shared sales ledger: a voided
 * invoice owes nothing and a return never carries a receivable, and a foreign
 * branch amount never enters the sum.
 */
async function loadScopedReceivables(
  tx: TenantDb,
  ctx: ManagementCustomersContext,
  scope: BranchScope,
  customerIds: string[],
): Promise<Map<string, bigint>> {
  const balances = new Map<string, bigint>()
  if (customerIds.length === 0) return balances
  if (scope.mode === 'scoped' && scope.branchIds.length === 0) return balances
  const rows = await tx.select({
    customerId: sales.customerId,
    due: sql<string>`GREATEST(COALESCE(SUM(${sales.total} - ${sales.paidAmount}), 0), 0)::numeric(14,3)::text`,
  }).from(sales).where(and(
    eq(sales.tenantId, ctx.tenantId),
    inArray(sales.customerId, customerIds),
    ne(sales.status, 'void'),
    eq(sales.isReturn, false),
    scope.mode === 'scoped' ? inArray(sales.branchId, scope.branchIds) : undefined,
  )).groupBy(sales.customerId)
  for (const row of rows) {
    const customerId = row.customerId
    if (customerId) balances.set(customerId, storedMills(row.due))
  }
  return balances
}

/**
 * The customers projection of the state read: every live customer of the
 * company with the receivable of the caller's branch scope and the recorded
 * advances. A caller without manageCustomers projects an empty list — the
 * route attaches the key only for a holder of the permission.
 */
export async function readManagementCustomers(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: ManagementCustomersContext,
  scope: BranchScope,
): Promise<{ customers?: ManagementCustomerView[] }> {
  if (!(await holdsMobilePermission(tx, member, 'manageCustomers'))) return {}

  const rows = await tx.select({
    id: customers.id,
    name: customers.name,
    phone: customers.phone,
    balance: customers.balance,
    updatedAt: customers.updatedAt,
  }).from(customers).where(and(
    eq(customers.tenantId, ctx.tenantId), isNull(customers.archivedAt),
  )).orderBy(asc(customers.name), asc(customers.id)).limit(MAX_ROWS)
  if (rows.length === 0) return { customers: [] }

  const balances = await loadScopedReceivables(
    tx, ctx, scope, rows.map((row) => row.id),
  )
  return {
    customers: rows.map((row) => customerView(row, balances.get(row.id) ?? ZERO_MILLS)),
  }
}

/**
 * The customer statement: the in-scope invoices of one customer, the civil day
 * of each in the tenant zone, sorted by day and invoice number, with the
 * balance equal to the sum of the returned rows — the displayed surface and
 * its total can never disagree.
 */
async function runStatement(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: ManagementCustomersContext,
  scope: BranchScope,
  input: unknown,
): Promise<ManagementCustomersStep> {
  if (!(await holdsMobilePermission(tx, member, 'manageCustomers'))) return refuse(403, 'FORBIDDEN')
  if (!isRecord(input) || !strictKeys(input, STATEMENT_KEYS)) return refuse(400, 'INVALID_REQUEST')

  const customerId = uuidOrNull(input.customerId)
  if (customerId === null) return refuse(404, 'NOT_FOUND')

  const customer = await readCustomerRecord(tx, ctx, customerId)
  if (!customer) return refuse(404, 'NOT_FOUND')

  if (scope.mode === 'scoped' && scope.branchIds.length === 0) {
    return {
      ok: true,
      value: {
        customerId: customer.id, customerName: customer.name, phone: customer.phone ?? '',
        balance: kwd(ZERO_MILLS), advances: kwd(storedMills(customer.balance)), rows: [],
      } satisfies ManagementStatement,
    }
  }

  const rows = await tx.select({
    id: sales.id,
    invoiceNo: sales.invoiceNo,
    createdAt: sales.createdAt,
    branchId: sales.branchId,
    branchName: branches.name,
    total: sales.total,
    paidAmount: sales.paidAmount,
  }).from(sales).innerJoin(branches, and(
    eq(branches.tenantId, sales.tenantId), eq(branches.id, sales.branchId),
  )).where(and(
    eq(sales.tenantId, ctx.tenantId),
    eq(sales.customerId, customerId),
    ne(sales.status, 'void'),
    eq(sales.isReturn, false),
    scope.mode === 'scoped' ? inArray(sales.branchId, scope.branchIds) : undefined,
  )).orderBy(asc(sales.createdAt), asc(sales.invoiceNo), asc(sales.id)).limit(MAX_ROWS)

  const zone = await tenantZoneOf(tx, ctx.tenantId)
  const statementRows: ManagementStatementRow[] = rows
    .map((row) => {
      const totalMills = storedMills(row.total)
      const paidMills = storedMills(row.paidAmount)
      return {
        invoiceId: row.id,
        invoiceNo: row.invoiceNo,
        date: civilDayOf(row.createdAt, zone),
        branchId: row.branchId,
        branchName: row.branchName,
        total: kwd(totalMills),
        paid: kwd(paidMills),
        due: kwd(totalMills - paidMills),
      }
    })
    .sort((left, right) => {
      if (left.date !== right.date) return left.date < right.date ? -1 : 1
      if (left.invoiceNo !== right.invoiceNo) return left.invoiceNo < right.invoiceNo ? -1 : 1
      return 0
    })

  let balanceMills = ZERO_MILLS
  for (const row of statementRows) balanceMills += storedMills(row.due)

  return {
    ok: true,
    value: {
      customerId: customer.id,
      customerName: customer.name,
      phone: customer.phone ?? '',
      balance: kwd(balanceMills < ZERO_MILLS ? ZERO_MILLS : balanceMills),
      advances: kwd(storedMills(customer.balance)),
      rows: statementRows,
    } satisfies ManagementStatement,
  }
}

// ---------------------------------------------------------------------------
// customerCreate and customerUpdate (the strict profile maintenance)
// ---------------------------------------------------------------------------

/** Validates the shared profile fields; null means the value is refused. */
function profilePatchOf(
  input: Record<string, unknown>,
): { name?: string; phone?: string } | null {
  const patch: { name?: string; phone?: string } = {}
  if (input.name !== undefined) {
    if (typeof input.name !== 'string') return null
    const name = input.name.trim()
    if (name.length === 0 || name.length > 255) return null
    patch.name = name
  }
  if (input.phone !== undefined) {
    if (typeof input.phone !== 'string') return null
    const phone = input.phone.trim()
    if (phone.length > 0 && !PHONE.test(phone)) return null
    patch.phone = phone
  }
  return patch
}

async function runCustomerCreate(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: ManagementCustomersContext,
  input: unknown,
): Promise<ManagementCustomersStep> {
  if (!(await holdsMobilePermission(tx, member, 'manageCustomers'))) return refuse(403, 'FORBIDDEN')
  if (!isRecord(input) || !strictKeys(input, CUSTOMER_CREATE_KEYS, CUSTOMER_CREATE_OPTIONAL_KEYS)) {
    return refuse(400, 'INVALID_REQUEST')
  }
  const patch = profilePatchOf(input)
  if (patch === null || patch.name === undefined) return refuse(400, 'INVALID_REQUEST')

  const [row] = await tx.insert(customers).values({
    tenantId: ctx.tenantId,
    name: patch.name,
    phone: patch.phone ?? '',
  }).returning({
    id: customers.id,
    name: customers.name,
    phone: customers.phone,
    balance: customers.balance,
    updatedAt: customers.updatedAt,
  })

  logAndBroadcast(ctx.tenantId, 'customer', 'created', row.id)

  // A fresh customer carries no invoice and no advance.
  return { ok: true, value: customerView(row, ZERO_MILLS) }
}

async function runCustomerUpdate(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: ManagementCustomersContext,
  scope: BranchScope,
  input: unknown,
): Promise<ManagementCustomersStep> {
  if (!(await holdsMobilePermission(tx, member, 'manageCustomers'))) return refuse(403, 'FORBIDDEN')
  if (!isRecord(input) || !strictKeys(input, CUSTOMER_UPDATE_KEYS, CUSTOMER_UPDATE_OPTIONAL_KEYS)) {
    return refuse(400, 'INVALID_REQUEST')
  }
  if (input.name === undefined && input.phone === undefined) return refuse(400, 'INVALID_REQUEST')
  const patch = profilePatchOf(input)
  if (patch === null) return refuse(400, 'INVALID_REQUEST')

  const customerId = uuidOrNull(input.customerId)
  if (customerId === null) return refuse(404, 'NOT_FOUND')

  // The locked row is the one the write lands on: the stale check below is
  // authoritative, and the stamp of the write advances past the locked row's
  // stamp, so two edits that land inside one millisecond still produce
  // different versions (the team module's rule).
  const [locked] = await tx.select({
    id: customers.id,
    name: customers.name,
    phone: customers.phone,
    balance: customers.balance,
    updatedAt: customers.updatedAt,
  }).from(customers).where(and(
    eq(customers.tenantId, ctx.tenantId), eq(customers.id, customerId), isNull(customers.archivedAt),
  )).for('update').limit(1)
  if (!locked) return refuse(404, 'NOT_FOUND')

  if (input.expectedUpdatedAt !== locked.updatedAt.toISOString()) {
    return refuse(409, 'CUSTOMER_CHANGED')
  }

  const stamp = new Date(Math.max(Date.now(), locked.updatedAt.getTime() + 1))
  const [row] = await tx.update(customers).set({
    ...patch,
    updatedAt: stamp,
  }).where(and(
    eq(customers.tenantId, ctx.tenantId), eq(customers.id, locked.id),
  )).returning({
    id: customers.id,
    name: customers.name,
    phone: customers.phone,
    balance: customers.balance,
    updatedAt: customers.updatedAt,
  })

  logAndBroadcast(ctx.tenantId, 'customer', 'updated', row.id)

  const balances = await loadScopedReceivables(tx, ctx, scope, [row.id])
  return { ok: true, value: customerView(row, balances.get(row.id) ?? ZERO_MILLS) }
}

// ---------------------------------------------------------------------------
// collect (the review/confirm collection of one invoice)
// ---------------------------------------------------------------------------

/** The columns of the invoice a collection reads, on the plain and the locked path alike. */
const COLLECTIBLE_SALE_COLUMNS = {
  id: sales.id,
  invoiceNo: sales.invoiceNo,
  customerId: sales.customerId,
  branchId: sales.branchId,
  total: sales.total,
  paidAmount: sales.paidAmount,
  status: sales.status,
  isReturn: sales.isReturn,
}

interface CollectibleSale {
  id: string
  invoiceNo: string
  customerId: string | null
  branchId: string
  total: string
  paidAmount: string
  status: string
  isReturn: boolean
}

/**
 * The rules an invoice must hold to be a collectible debt of this surface:
 * the same answer on the plain read (before the drawer is locked) and on the
 * locked read (after every wait). An invoice the caller must not learn about,
 * a return and a voided invoice are NOT_FOUND — none of them is a collectible
 * debt of this surface.
 */
function collectibleSaleRefusal(
  sale: CollectibleSale,
  customer: { id: string },
  scope: BranchScope,
): ManagementRefusal | null {
  if (sale.customerId !== customer.id || sale.isReturn || sale.status === 'void') {
    return refuse(404, 'NOT_FOUND')
  }
  if (!branchInScope(scope, sale.branchId)) return refuse(404, 'NOT_FOUND')
  return null
}

/** The open drawer of the collector the cash belongs to: demo first, then canonical. */
interface CollectorDrawer {
  kind: 'demo' | 'canonical'
  id: string
}

/**
 * Locks the open drawer of the collector at the given branch (FR-011): the
 * open demo shift of the POS drawer first — at most one per collector and
 * branch — otherwise the canonical pos_opening_entries shift the web finds
 * with findOpenShiftOfCashier. Both lookups lock the row FOR UPDATE, so the
 * commit writes the drawer under the lock it was checked on and the recheck
 * of the confirm is authoritative. Null means no open shift at all.
 */
async function lockCollectorDrawer(
  tx: TenantDb,
  ctx: ManagementCustomersContext,
  branchId: string,
): Promise<CollectorDrawer | null> {
  const [demo] = await tx.select({ id: demoShifts.id })
    .from(demoShifts).where(and(
      eq(demoShifts.tenantId, ctx.tenantId),
      eq(demoShifts.branchId, branchId),
      eq(demoShifts.userId, ctx.userId),
      eq(demoShifts.status, 'open'),
    )).orderBy(desc(demoShifts.openedAt), desc(demoShifts.id)).limit(1).for('update')
  if (demo) return { kind: 'demo', id: demo.id }
  const canonical = await findOpenShiftOfCashier(tx, ctx.tenantId, ctx.userId, branchId, 'update')
  if (canonical) return { kind: 'canonical', id: canonical.id }
  return null
}

/**
 * One collect step of the review/confirm operation. The caller (the operation
 * registry of the route) owns the lifecycle: it presents the whole input on
 * the reserve and on the confirm, and this module answers the frozen terms,
 * the JSON-safe snapshot and the commit closure of the CURRENT debt. The
 * invoice row is locked FOR UPDATE before the terms are computed, so the
 * fingerprint the caller stores on the reserve and re-computes on the confirm
 * is an authoritative comparison: any movement of the invoice between the two
 * steps (a payment, a refund, an edit) lands in the snapshot and is refused
 * by the caller as COLLECTION_CHANGED. The open drawer of a cash collection is
 * resolved and locked before the invoice, its identity is frozen into the
 * snapshot, and the confirm re-resolves it after the wait: a drawer that
 * closed or changed moves the fingerprint, and a cash collection whose drawer
 * is gone is SHIFT_NOT_OPEN. The commit closure performs every
 * write — the payment row, the settlement of the invoice, the drawer effect
 * and the excess into Customer Advances — and is executed by the caller once,
 * inside the same transaction, only on a matching confirm. The
 * reviewedRevision of the input is deliberately not judged here: its
 * comparison against the stored revision of the registry row (REVIEW_STALE)
 * belongs to the caller, exactly like the fixture's operation runner.
 */
async function runCollect(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: ManagementCustomersContext,
  scope: BranchScope,
  input: unknown,
): Promise<ManagementCustomersStep> {
  if (!(await holdsMobilePermission(tx, member, 'manageCustomers')) ||
    !(await holdsMobilePermission(tx, member, 'createSales'))) {
    return refuse(403, 'FORBIDDEN')
  }
  if (!isRecord(input) || !strictKeys(input, COLLECT_KEYS, COLLECT_OPTIONAL_KEYS)) {
    return refuse(400, 'INVALID_REQUEST')
  }

  const operationId = uuidOrNull(input.operationId)
  if (operationId === null) return refuse(400, 'INVALID_REQUEST')

  const amount = input.amount
  if (typeof amount !== 'string' || !POSITIVE_KWD.test(amount)) return refuse(400, 'INVALID_REQUEST')
  const amountMills = parseKwdMills(amount)
  if (amountMills === null || amountMills <= ZERO_MILLS) return refuse(400, 'INVALID_REQUEST')

  const method = input.method
  if (method !== 'cash' && method !== 'knet' && method !== 'card') return refuse(400, 'INVALID_REQUEST')

  const customerId = uuidOrNull(input.customerId)
  const invoiceId = uuidOrNull(input.invoiceId)
  if (customerId === null || invoiceId === null) return refuse(404, 'NOT_FOUND')

  const customer = await readCustomerRecord(tx, ctx, customerId)
  if (!customer) return refuse(404, 'NOT_FOUND')

  // The branch of the invoice is read before any lock: the drawer of the
  // collector has to be a shift of the branch of the invoice (the web's own
  // rule). This read locks nothing, so the order of the locks does not change.
  const [saleView] = await tx.select(COLLECTIBLE_SALE_COLUMNS).from(sales).where(and(
    eq(sales.tenantId, ctx.tenantId), eq(sales.id, invoiceId),
  )).limit(1)
  if (!saleView) return refuse(404, 'NOT_FOUND')
  const viewRefusal = collectibleSaleRefusal(saleView, customer, scope)
  if (viewRefusal) return viewRefusal

  // FR-011: the cash of a collection belongs once to the open drawer of the
  // collector at the branch of the invoice. The open demo shift of the POS
  // drawer is preferred (the commit raises its expected cash by the full
  // amount); otherwise the canonical pos_opening_entries shift of the web is
  // taken and the payment row is linked to it; never both. A cash collection
  // with neither is refused before any write, and a non-cash receipt touches
  // no drawer at all.
  const drawer = method === 'cash'
    ? await lockCollectorDrawer(tx, ctx, saleView.branchId)
    : null
  if (method === 'cash' && !drawer) return refuse(409, 'SHIFT_NOT_OPEN')

  // Slot 1: the invoice row FOR UPDATE — the fence of the collection. Two
  // collections of one invoice serialize here, whoever reserved first; the
  // second one computes its terms on the settled invoice and is refused. The
  // drawer is locked before the invoice (the shift-before-sale order of every
  // financial writer), so a collection and a concurrent writer of the same
  // shift and invoice can never deadlock.
  const [sale] = await tx.select(COLLECTIBLE_SALE_COLUMNS).from(sales).where(and(
    eq(sales.tenantId, ctx.tenantId), eq(sales.id, invoiceId),
  )).for('update').limit(1)
  if (!sale) return refuse(404, 'NOT_FOUND')

  // The locked row is the one the terms are computed on: the same refusal
  // rules are re-checked authoritatively after every wait.
  const lockedRefusal = collectibleSaleRefusal(sale, customer, scope)
  if (lockedRefusal) return lockedRefusal
  if (drawer && sale.branchId !== saleView.branchId) return refuse(409, 'COLLECTION_CHANGED')

  const totalMills = storedMills(sale.total)
  const paidMills = storedMills(sale.paidAmount)
  const remainingMills = totalMills - paidMills
  // A settled invoice is a moved collection, not a fresh one: the fence code
  // of the fixture, answered at the reservation already.
  if (remainingMills <= ZERO_MILLS) return refuse(409, 'COLLECTION_CHANGED')

  const appliedMills = amountMills < remainingMills ? amountMills : remainingMills
  const toAdvancesMills = amountMills - appliedMills

  const terms: ManagementCollectionTerms = {
    customerId: customer.id,
    customerName: customer.name,
    invoiceId: sale.id,
    invoiceNo: sale.invoiceNo,
    remaining: kwd(remainingMills),
    amount,
    method,
    toAdvances: kwd(toAdvancesMills),
  }
  const snapshot: ManagementCollectionSnapshot = {
    customerId: customer.id,
    invoiceId: sale.id,
    branchId: sale.branchId,
    method,
    invoiceTotalMills: totalMills.toString(),
    invoicePaidMills: paidMills.toString(),
    remainingMills: remainingMills.toString(),
    amountMills: amountMills.toString(),
    appliedMills: appliedMills.toString(),
    toAdvancesMills: toAdvancesMills.toString(),
    shiftKind: drawer?.kind ?? '',
    shiftId: drawer?.id ?? '',
  }

  return {
    ok: true,
    terms,
    snapshot,
    commit: () => commitCollection(tx, ctx, sale, customer, snapshot),
  }
}

/**
 * The single write of one committed collection, inside the transaction the
 * caller owns: one payments row (the gross amount taken, the part that
 * settled the invoice in applied_amount, and the canonical pos_opening_entries
 * shift linked when the collection was bound to one), the settlement of the
 * invoice (paid_amount and the completed status at the total), the full cash
 * of the receipt added once to the expected cash of an open demo drawer, and
 * — only when the receipt carried more than the due — the excess into
 * Customer Advances with one 'overpayment' ledger row, written under the FOR
 * UPDATE lock of the customer row so a concurrent advance of the same
 * customer never loses an update. The receipt number comes from the
 * per-tenant 'RC' series of the shared document counters; the payment row is
 * the receipt's own id.
 */
async function commitCollection(
  tx: TenantDb,
  ctx: ManagementCustomersContext,
  sale: {
    id: string
    invoiceNo: string
    branchId: string
  },
  customer: { id: string; name: string },
  snapshot: ManagementCollectionSnapshot,
): Promise<ManagementCollectionCommitResult> {
  const amountMills = BigInt(snapshot.amountMills)
  const appliedMills = BigInt(snapshot.appliedMills)
  const toAdvancesMills = BigInt(snapshot.toAdvancesMills)
  const totalMills = BigInt(snapshot.invoiceTotalMills)
  const paidBeforeMills = BigInt(snapshot.invoicePaidMills)
  const branchId = snapshot.branchId
  const createdAt = new Date()

  const [order] = await tx.select({
    next: sql<number>`COALESCE(MAX(${payments.sortOrder}), -1) + 1`,
  }).from(payments).where(and(
    eq(payments.tenantId, ctx.tenantId), eq(payments.saleId, sale.id),
  ))

  const [payment] = await tx.insert(payments).values({
    tenantId: ctx.tenantId,
    saleId: sale.id,
    branchId,
    amount: kwd(amountMills),
    appliedAmount: kwd(appliedMills),
    method: snapshot.method,
    receivedBy: ctx.userId,
    // FR-011: a canonical drawer holds this money through the payment row it
    // is linked to (the drawer reports read cash through the row); a demo
    // drawer is raised directly below and the row names no shift. Never both.
    ...(snapshot.shiftKind === 'canonical' ? { posOpeningEntryId: snapshot.shiftId } : {}),
    sortOrder: order.next,
    createdAt,
  }).returning({ id: payments.id })

  // The demo drawer receives the full cash of the receipt — the overpayment
  // credited to the customer stays in the drawer — added atomically on the
  // server side, once, on the row the collect step locked FOR UPDATE.
  if (snapshot.shiftKind === 'demo') {
    await tx.update(demoShifts).set({
      expectedCash: sql`${demoShifts.expectedCash} + ${kwd(amountMills)}::numeric`,
    }).where(and(
      eq(demoShifts.tenantId, ctx.tenantId), eq(demoShifts.id, snapshot.shiftId),
    ))
  }

  const [counter] = await tx.insert(documentCounters).values({
    tenantId: ctx.tenantId,
    series: RECEIPT_COUNTER_SERIES,
    lastValue: COUNTER_START,
  }).onConflictDoUpdate({
    target: [documentCounters.tenantId, documentCounters.series],
    set: { lastValue: sql`${documentCounters.lastValue} + ${ONE_MILL}` },
  }).returning({ lastValue: documentCounters.lastValue })
  const receiptNo = `${RECEIPT_PREFIX}${counter.lastValue.toString().padStart(RECEIPT_PAD, '0')}`

  // The receivable is reduced only by the part that settled the invoice: the
  // excess never over-reduces it (FR-013).
  const paidAfterMills = paidBeforeMills + appliedMills
  await tx.update(sales).set({
    paidAmount: kwd(paidAfterMills > totalMills ? totalMills : paidAfterMills),
    status: paidAfterMills >= totalMills ? 'completed' : 'partial',
  }).where(and(eq(sales.tenantId, ctx.tenantId), eq(sales.id, sale.id)))

  if (toAdvancesMills > ZERO_MILLS) {
    // The locked row is the one the write lands on, so the balance after the
    // advance is exact under a concurrent advance of the same customer.
    const [locked] = await tx.select({ balance: customers.balance })
      .from(customers).where(and(
        eq(customers.tenantId, ctx.tenantId), eq(customers.id, customer.id),
      )).for('update').limit(1)
    const balanceAfterMills = storedMills(locked?.balance ?? '0.000') + toAdvancesMills
    await tx.insert(customerCreditTransactions).values({
      tenantId: ctx.tenantId,
      customerId: customer.id,
      type: 'overpayment',
      amount: kwd(toAdvancesMills),
      balanceAfter: kwd(balanceAfterMills),
      referenceType: 'sale',
      referenceId: sale.id,
      notes: `Overpayment for ${sale.invoiceNo}`,
      createdBy: ctx.userId,
      createdAt,
    })
    await tx.update(customers).set({
      balance: kwd(balanceAfterMills),
      updatedAt: createdAt,
    }).where(and(
      eq(customers.tenantId, ctx.tenantId), eq(customers.id, customer.id),
    ))
  }

  return {
    resultRef: receiptNo,
    result: {
      receiptId: payment.id,
      receiptNo,
      customerId: customer.id,
      customerName: customer.name,
      invoiceId: sale.id,
      invoiceNo: sale.invoiceNo,
      branchId,
      amount: kwd(amountMills),
      appliedAmount: kwd(appliedMills),
      advancesAmount: kwd(toAdvancesMills),
      method: snapshot.method,
      collectedAt: createdAt.toISOString(),
    },
  }
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * One customer action of the management workspace inside the supplied tenant
 * transaction: the step answers the raw value of the fixture contract, the
 * frozen collect operation (terms, snapshot and the commit closure the caller
 * executes once), or the refusal (400 bad body, 403 denied authority or
 * scope, 404 a record the caller must not learn about, 409 a stale profile, a
 * moved collection or a cash collection without an open drawer).
 */
export async function runManagementCustomers(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: ManagementCustomersContext,
  scope: BranchScope,
  action: ManagementCustomersAction,
  input: unknown,
): Promise<ManagementCustomersStep> {
  switch (action) {
    case 'customerCreate': return runCustomerCreate(tx, member, ctx, input)
    case 'customerUpdate': return runCustomerUpdate(tx, member, ctx, scope, input)
    case 'statement': return runStatement(tx, member, ctx, scope, input)
    case 'collect': return runCollect(tx, member, ctx, scope, input)
    default: return refuse(400, 'INVALID_REQUEST')
  }
}

/**
 * The read-only guard behind outcome(operationId) for a collect operation:
 * the frozen terms of the registry carry the customer and the invoice, and
 * the caller may read the outcome only while it holds the permissions of a
 * collection and the invoice still exists, still belongs to that customer and
 * still sits inside the branch scope — even after it is fully paid, so a
 * settled collection stays answerable. Any other shape answers false.
 */
export async function canReadCollectionOutcome(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: ManagementCustomersContext,
  scope: BranchScope,
  terms: Record<string, unknown>,
): Promise<boolean> {
  if (!(await holdsMobilePermission(tx, member, 'manageCustomers')) ||
    !(await holdsMobilePermission(tx, member, 'createSales'))) {
    return false
  }
  const customerId = uuidOrNull(terms.customerId)
  const invoiceId = uuidOrNull(terms.invoiceId)
  if (customerId === null || invoiceId === null) return false

  const [sale] = await tx.select({
    customerId: sales.customerId,
    branchId: sales.branchId,
  }).from(sales).where(and(
    eq(sales.tenantId, ctx.tenantId), eq(sales.id, invoiceId),
  )).limit(1)
  if (!sale || sale.customerId !== customerId) return false
  return branchInScope(scope, sale.branchId)
}
