import { and, asc, eq, gte, inArray, isNull, lt, ne, or } from 'drizzle-orm'
import type { BranchScope } from '@/lib/branches/scope'
import type { TenantDb } from '@/lib/db/tenant-context'
import { accountTenants, branches, customers, customRoles, payments, saleItems, sales, userScopes, users } from '@/lib/db/schema'
import { getRoleLevel } from '@/lib/auth/roles'
import { raiseSessionVersion } from '@/lib/auth/session-bump'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import { resolveTimeZone } from '@/i18n/formatting'
import { salesPeriod } from '@/lib/reports/sales-period'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import type { LinkedMobileMember } from './company-access'
import { activeMobileBranches, holdsMobilePermission } from './context'
import { previewMobileGrant } from './account-team'
import { formatKwdMills, parseKwdMills } from './pos-money'
import { demoCustomers, demoSaleLines, demoSaleTenders, demoSales, demoShifts } from './pos-schema'

// The daily management service of the team access and the reports (037-F T038,
// FR-018). Everything here runs inside the supplied tenant RLS transaction of
// the isolated Android demo: the caller's live permissions, branch scope,
// grant authority and the staff of the company are the REAL shared web records
// (users, user_scopes, custom_roles, branches, account_tenants) read with the
// established helpers (holdsMobilePermission, activeMobileBranches,
// previewMobileGrant), while the branch/day sales report and the invoice
// drilldown read BOTH sales ledgers of the demo — the demo POS receipts
// (mobile_demo.demo_sales, demo_sale_tenders, demo_sale_lines, receipt numbers
// DEMO-*) and the canonical shared invoices (sales, saleItems, payments: the
// 037-E2 invoices and the externally settled collections, with the customer
// debt on the header) — unioned once per receipt reference so a mirrored
// record can never count twice, and the shift report reads demo_shifts, the
// ledger the POS drawers actually write, so a report can never show an
// invoice or a shift that was never made.
//
// The contract is the PosPayManagement v1 surface of
// e2e/tests/mobile/management-fixture.ts (T036): one state read carries the
// caller's live permission bits, the branches of their scope, the roles they
// may hand out with their permission previews and the staff list of their
// scope; teamUpdate re-assigns one member's role and branches atomically under
// the existing grant authority (canModifyUser plus the fresh permission
// containment of the grant check, strictly below the caller's rank — peer
// escalation excluded), full target branch containment for a restricted caller
// (no company-wide, out-of-scope or partially overlapping targets, and every
// requested branch in scope under the lock) and a stale version check (the
// folded stamp of the locked row, advanced by every accepted write even inside
// one millisecond); report and invoice are scoped reads that answer FORBIDDEN
// without the permission and NOT_FOUND (never 403) for a foreign invoice.
// Money is a KWD string with exactly three fractional digits parsed at bigint
// mills; a day is a civil day in the tenant zone (salesPeriod). Every action
// input is validated strictly in this file: an unknown or wrongly typed key is
// refused before any record is read. The route (037-F) owns the endpoint, the
// session and the transaction; this module answers the step of one action.

export type ManagementPermissionName =
  | 'manageUsers' | 'viewReports' | 'managePOS' | 'manageItems'
  | 'manageInventory' | 'manageCustomers' | 'createSales'

export type ManagementRoleName = 'owner' | 'manager' | 'cashier' | 'waiter' | 'stock_manager'

/** A role a holder of manageUsers may hand out: the owner role is never one of them. */
export type ManagementAssignableRole = Exclude<ManagementRoleName, 'owner'>

export type ManagementMethod = 'cash' | 'knet' | 'card'

export type ManagementRefusalCode = 'INVALID_REQUEST' | 'NOT_FOUND' | 'FORBIDDEN' | 'STAFF_CHANGED'

export type MobileManagementStep<T> =
  | { ok: true; value: T }
  | { ok: false; status: 400 | 403 | 404 | 409; code: ManagementRefusalCode }

export type MobileManagementAction = 'teamUpdate' | 'report' | 'invoice'

/** The bound tenant, branch and user of the session context, like MobileServicesContext. */
export interface MobileManagementContext {
  tenantId: string
  branchId: string
  userId: string
}

export interface ManagementBranchView {
  id: string
  name: string
}

export interface ManagementRolePreview {
  role: ManagementAssignableRole
  permissions: ManagementPermissionName[]
}

export interface ManagementStaffView {
  userId: string
  name: string
  role: ManagementRoleName
  /** The branches of the person inside the caller's scope. */
  branchIds: string[]
  /** The optimistic version of the person: it changes with every write to their row. */
  version: number
  editable: boolean
}

/** The state read: roles and staff are present only for a holder of manageUsers. */
export interface ManagementTeamState {
  permissions: Record<ManagementPermissionName, boolean>
  branches: ManagementBranchView[]
  assignableRoles: ManagementAssignableRole[]
  roles?: ManagementRolePreview[]
  staff?: ManagementStaffView[]
}

export interface ManagementInvoiceRow {
  saleId: string
  invoiceNo: string
  date: string
  customerId: string
  customerName: string
  branchId: string
  branchName: string
  total: string
  paid: string
  due: string
}

export interface ManagementSalesReport {
  kind: 'sales'
  date: string
  branchId: string
  branchName: string
  invoices: ManagementInvoiceRow[]
  count: number
  total: string
}

export interface ManagementShiftRow {
  shiftId: string
  branchId: string
  branchName: string
  cashierName: string
  openingCash: string
  expectedCash: string
  countedCash: string
  variance: string
  status: 'open' | 'closed'
}

export interface ManagementShiftsReport {
  kind: 'shifts'
  date: string
  branchId: string
  branchName: string
  shifts: ManagementShiftRow[]
  totalExpected: string
  totalCounted: string
}

export interface ManagementInvoiceLine {
  itemId: string
  name: string
  quantity: number
  price: string
  subtotal: string
}

export interface ManagementInvoicePayment {
  method: ManagementMethod
  amount: string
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
  total: string
  payments: ManagementInvoicePayment[]
}

export type ManagementReportValue = ManagementSalesReport | ManagementShiftsReport

type ManagementRefusal = Extract<MobileManagementStep<never>, { ok: false }>

function refuse(status: 400 | 403 | 404 | 409, code: ManagementRefusalCode): ManagementRefusal {
  return { ok: false, status, code }
}

// The bounded surface of the workspace, matching the client limits
// (mobile/src/api/protocol.ts INPUT_LIMITS): a report never answers more rows
// than the client can read, and the staff list is bounded the same way.
const MAX_STAFF_ROWS = 500
const MAX_REPORT_ROWS = 500
const MAX_INVOICE_LINES = 200
const MAX_BRANCH_IDS = 50

const MANAGEMENT_ROLE_NAMES: readonly ManagementRoleName[] =
  ['owner', 'manager', 'cashier', 'waiter', 'stock_manager']
const ASSIGNABLE_ROLE_CANDIDATES: readonly ManagementAssignableRole[] =
  ['manager', 'cashier', 'waiter', 'stock_manager']
const MANAGEMENT_PERMISSION_NAMES: readonly ManagementPermissionName[] =
  ['manageUsers', 'viewReports', 'managePOS', 'manageItems', 'manageInventory', 'manageCustomers', 'createSales']

const TEAM_UPDATE_KEYS = ['staffUserId', 'expectedVersion', 'role', 'branchIds'] as const
const REPORT_KEYS = ['kind', 'date', 'branchId'] as const
const INVOICE_KEYS = ['saleId'] as const

const CIVIL_DAY = /^\d{4}-\d{2}-\d{2}$/
const UUID_PATTERN = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

// The demo ledger records the walk-in sale of the POS without a customer row;
// the workspace reports every invoice with a customer identity, and the seeded
// walk-in customer of the branch stands in for it when the sale carries none.
const WALK_IN_CUSTOMER_NAME = 'Walk-in Customer'

function isManagementRole(value: string): value is ManagementRoleName {
  return (MANAGEMENT_ROLE_NAMES as readonly string[]).includes(value)
}

function isManagementPermission(value: string): value is ManagementPermissionName {
  return (MANAGEMENT_PERMISSION_NAMES as readonly string[]).includes(value)
}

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
  return scope.mode === 'company' || scope.branchIds.includes(branchId)
}

// ---------------------------------------------------------------------------
// Money and days (the established demo rules)
// ---------------------------------------------------------------------------

/** Parses a stored demo amount at bigint mills; an unreadable amount is a server fault. */
function moneyMills(text: string): bigint {
  const mills = parseKwdMills(text)
  if (mills === null) throw new Error('DEMO_MANAGEMENT_MONEY_UNREADABLE')
  return mills
}

const kwd = formatKwdMills

const ZERO_MILLS = BigInt(0)

/** The business zone of the tenant (station 2.7). */
async function tenantZoneOf(tx: TenantDb, tenantId: string): Promise<string> {
  const settings = await getTenantPresentationSettings(tx, tenantId)
  return resolveTimeZone({ tenantTimeZone: settings.timezone })
}

/**
 * The instants of one civil day in the zone of the tenant (station 2.7), or
 * null when the day is not a civil day: a malformed date is a bad request.
 */
async function dayBoundsOf(
  tx: TenantDb,
  tenantId: string,
  date: string,
): Promise<{ start: Date; endExclusive: Date; zone: string } | null> {
  try {
    const zone = await tenantZoneOf(tx, tenantId)
    const period = salesPeriod({ fromDate: date, toDate: date, timeZone: zone })
    return { start: period.start, endExclusive: period.endExclusive, zone }
  } catch {
    return null
  }
}

/** The civil day of an instant in the zone of the tenant, as YYYY-MM-DD. */
function civilDayOf(instant: Date, zone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(instant)
}

// ---------------------------------------------------------------------------
// Staff versions (the stale check of a reassignment)
// ---------------------------------------------------------------------------

// The users row carries no version column, so the optimistic version of a
// member is derived from its row stamp: the milliseconds since a fixed epoch,
// folded into 1..1,000,000,000. The token changes with every millisecond of
// the stamp (every write of the web routes sets updated_at), never saturates,
// and folds only across 11,574 days between two writes — far outside the
// window between a workspace read and its reassignment. A token is always
// derived from the same stored stamp on both sides, so it round-trips exactly.
const STAFF_VERSION_EPOCH = Date.UTC(2020, 0, 1)
const STAFF_VERSION_SPAN = 1_000_000_000

function staffVersionOf(updatedAt: Date): number {
  const mills = updatedAt.getTime() - STAFF_VERSION_EPOCH
  if (!Number.isFinite(mills)) return 1
  const folded = ((mills % STAFF_VERSION_SPAN) + STAFF_VERSION_SPAN) % STAFF_VERSION_SPAN
  return folded + 1
}

// ---------------------------------------------------------------------------
// Effective roles (the live rule of readLinkedMobileMember, applied to a target)
// ---------------------------------------------------------------------------

/**
 * The role the decisions about a person are taken on: the base of their active
 * tenant-owned custom role, their own role otherwise. A person whose custom
 * role is missing or inactive, whose custom base is the owner or who is the
 * owner with a custom role is not a manageable member: the answer is null and
 * the caller treats the person as one that does not exist (fail closed, like
 * readLinkedMobileMember refuses such an actor).
 */
function effectiveRoleOf(
  row: { role: string; customRoleId: string | null },
  customBase: string | null,
): string | null {
  if (!row.customRoleId) return row.role
  if (!customBase || customBase === 'owner' || row.role === 'owner') return null
  return customBase
}

async function customBaseOf(tx: TenantDb, tenantId: string, customRoleId: string): Promise<string | null> {
  const [custom] = await tx.select({ baseRole: customRoles.baseRole }).from(customRoles).where(and(
    eq(customRoles.tenantId, tenantId), eq(customRoles.id, customRoleId), eq(customRoles.isActive, true),
  )).limit(1)
  return custom?.baseRole ?? null
}

/**
 * The reassignment authority of the caller over one role (the workspace's own
 * rule on top of the company's grant authority): the caller must outrank the
 * role strictly (a manager never hands out their own role or a higher one —
 * peer escalation is excluded here, while the web's company screens keep
 * their own rules), and the fresh grant check of the mobile team flows
 * (canModifyUser plus the permission containment of QA-021) must allow it.
 * The owner role is refused by the grant check itself. A `customRoleId` is
 * carried so the check reads every permission the person ends up with —
 * the overrides of their custom role included — never just the base role.
 */
async function holdsReassignmentAuthority(
  tx: TenantDb,
  member: LinkedMobileMember,
  role: ManagementRoleName,
  customRoleId: string | null = null,
): Promise<boolean> {
  if (getRoleLevel(role) >= getRoleLevel(member.effectiveRole)) return false
  return (await previewMobileGrant(tx, member, { role, customRoleId })) !== null
}

// ---------------------------------------------------------------------------
// State read
// ---------------------------------------------------------------------------

/**
 * The branches a person works in, expanded from their grants through the
 * branches of their activities (the rule of loadBranchScope), narrowed to the
 * active branches of the caller's scope. A company-wide person (and always the
 * owner) works in every branch of the caller's scope; a scoped person in the
 * branches of their grants.
 */
async function readManagementStaff(
  tx: TenantDb,
  ctx: MobileManagementContext,
  scope: BranchScope,
  scopeBranchIds: string[],
  assignableRoles: ManagementAssignableRole[],
): Promise<ManagementStaffView[]> {
  const rows = await tx.select({
    id: users.id,
    fullName: users.fullName,
    role: users.role,
    customRoleId: users.customRoleId,
    accessMode: users.accessMode,
    updatedAt: users.updatedAt,
  }).from(users).where(and(
    eq(users.tenantId, ctx.tenantId), eq(users.isActive, true), eq(users.isSuperAdmin, false),
  )).orderBy(asc(users.fullName), asc(users.id)).limit(MAX_STAFF_ROWS)

  const customIds = [...new Set(rows.map((row) => row.customRoleId).filter((id): id is string => id !== null))]
  const customBases = new Map<string, string>()
  if (customIds.length > 0) {
    const customRows = await tx.select({ id: customRoles.id, baseRole: customRoles.baseRole })
      .from(customRoles).where(and(
        eq(customRoles.tenantId, ctx.tenantId), inArray(customRoles.id, customIds), eq(customRoles.isActive, true),
      ))
    for (const row of customRows) customBases.set(row.id, row.baseRole)
  }

  // The workspace renders the five management roles only: a person of another
  // role (a technician of a workshop, for example) is not part of this surface.
  const visible = rows
    .map((row) => ({ row, effective: effectiveRoleOf(row, row.customRoleId ? customBases.get(row.customRoleId) ?? null : null) }))
    .filter((entry): entry is { row: (typeof rows)[number]; effective: ManagementRoleName } =>
      entry.effective !== null && isManagementRole(entry.effective))
  if (visible.length === 0) return []

  const grantRows = await tx.select({ userId: userScopes.userId, branchId: branches.id })
    .from(userScopes).innerJoin(branches, and(
      eq(branches.tenantId, userScopes.tenantId),
      or(eq(branches.id, userScopes.branchId), eq(branches.activityId, userScopes.activityId)),
    )).where(and(
      eq(userScopes.tenantId, ctx.tenantId),
      inArray(userScopes.userId, visible.map((entry) => entry.row.id)),
    ))
  const grantsByUser = new Map<string, string[]>()
  for (const row of grantRows) {
    const list = grantsByUser.get(row.userId) ?? []
    if (!list.includes(row.branchId)) list.push(row.branchId)
    grantsByUser.set(row.userId, list)
  }

  const views: ManagementStaffView[] = []
  for (const { row, effective } of visible) {
    // A company-wide person (and always the owner) works in every branch of
    // the caller's scope; the stored grants of a scoped person are narrowed to
    // it, exactly like the fixture answers the stored branches of the scope.
    const companyWide = row.role === 'owner' || row.accessMode !== 'scoped'
    const branchIds = companyWide
      ? scopeBranchIds
      : scopeBranchIds.filter((id) => (grantsByUser.get(row.id) ?? []).includes(id))
    if (branchIds.length === 0) continue
    // The edit the workspace offers is one the caller could finish: the role
    // is under their reassignment authority, the row is not their own, and —
    // for a restricted caller — the person's whole existing assignment sits
    // inside the caller's scope (no company-wide, out-of-scope or partially
    // overlapping targets), so the write would never widen anyone.
    const fullyContained = scope.mode === 'company' ||
      (!companyWide && (grantsByUser.get(row.id) ?? []).every((id) => scopeBranchIds.includes(id)))
    views.push({
      userId: row.id,
      name: row.fullName,
      role: effective,
      branchIds,
      version: staffVersionOf(row.updatedAt),
      editable: row.id !== ctx.userId.toLowerCase() && fullyContained &&
        effective !== 'owner' && assignableRoles.includes(effective),
    })
  }
  return views
}

/**
 * The state read of the management workspace: the caller's live permission
 * bits, the active branches of their scope and, for a holder of manageUsers,
 * the roles they may hand out with their permission previews and the staff of
 * their scope with their editable flags.
 */
export async function readManagementTeam(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
): Promise<ManagementTeamState> {
  const [manageUsers, viewReports, managePOS, manageItems, manageInventory, manageCustomers, createSales] =
    await Promise.all([
      holdsMobilePermission(tx, member, 'manageUsers'),
      holdsMobilePermission(tx, member, 'viewReports'),
      holdsMobilePermission(tx, member, 'managePOS'),
      holdsMobilePermission(tx, member, 'manageItems'),
      holdsMobilePermission(tx, member, 'manageInventory'),
      holdsMobilePermission(tx, member, 'manageCustomers'),
      holdsMobilePermission(tx, member, 'createSales'),
    ])
  const permissions: Record<ManagementPermissionName, boolean> = {
    manageUsers, viewReports, managePOS, manageItems, manageInventory, manageCustomers, createSales,
  }
  const branchRows = await activeMobileBranches(tx, ctx.tenantId, scope)
  const branchViews = branchRows.map((row) => ({ id: row.id, name: row.name }))

  const state: ManagementTeamState = { permissions, branches: branchViews, assignableRoles: [] }
  if (!manageUsers) return state

  // The roles the caller may hand out: the workspace's reassignment authority
  // (strictly below the caller's rank, plus the fresh grant check of the
  // mobile team flows) decides for every candidate; the preview lists the
  // management permissions the role would end up with. A caller whose
  // overrides are unreadable refuses through the established unreadable fault
  // of previewFreshRoleGrant, so the read never falls open.
  const assignableRoles: ManagementAssignableRole[] = []
  const roles: ManagementRolePreview[] = []
  for (const candidate of ASSIGNABLE_ROLE_CANDIDATES) {
    if (!(await holdsReassignmentAuthority(tx, member, candidate))) continue
    const preview = await previewMobileGrant(tx, member, { role: candidate })
    if (!preview) continue
    assignableRoles.push(candidate)
    roles.push({
      role: candidate,
      permissions: preview.filter((name) => isManagementPermission(name)),
    })
  }
  state.assignableRoles = assignableRoles
  state.roles = roles
  state.staff = await readManagementStaff(
    tx, ctx, scope, branchViews.map((branch) => branch.id), assignableRoles,
  )
  return state
}

// ---------------------------------------------------------------------------
// teamUpdate
// ---------------------------------------------------------------------------

/**
 * Re-assigns one member's role and branches in one transaction. The rules, in
 * the order the fixture answers: live manageUsers, strict body, the member
 * exists (404), nobody reassigns themself, their current role stays under the
 * grant authority of the caller, the new role too, every branch exists and
 * sits inside the caller's scope (403 for a foreign branch), and the version
 * of the locked row matches (409 STAFF_CHANGED). The write replaces the
 * branch grants with the requested list under a scoped access mode — never
 * company-wide — ends the sessions of the person when their authority really
 * changes and follows the row into the membership of their account.
 */
async function runTeamUpdate(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  input: unknown,
): Promise<MobileManagementStep<unknown>> {
  if (!(await holdsMobilePermission(tx, member, 'manageUsers'))) return refuse(403, 'FORBIDDEN')
  if (!isRecord(input) || !strictKeys(input, TEAM_UPDATE_KEYS)) return refuse(400, 'INVALID_REQUEST')

  const targetId = uuidOrNull(input.staffUserId)
  if (targetId === null) return refuse(404, 'NOT_FOUND')

  // The caller and the target are locked in ONE ascending-id statement (the
  // lock order of the scope route), so two reassignments that name each other
  // can never hold one row while waiting for the other, and the version check
  // below reads the row the write will land on.
  const lockedRows = await tx.select({
    id: users.id,
    fullName: users.fullName,
    role: users.role,
    customRoleId: users.customRoleId,
    isActive: users.isActive,
    isSuperAdmin: users.isSuperAdmin,
    accessMode: users.accessMode,
    accountId: users.accountId,
    updatedAt: users.updatedAt,
  }).from(users).where(and(
    eq(users.tenantId, ctx.tenantId),
    inArray(users.id, [...new Set([ctx.userId.toLowerCase(), targetId])]),
  )).orderBy(asc(users.id)).for('no key update')

  const actor = lockedRows.find((row) => row.id === ctx.userId.toLowerCase())
  if (!actor || !actor.isActive) return refuse(403, 'FORBIDDEN')

  const target = lockedRows.find((row) => row.id === targetId)
  if (!target || !target.isActive || target.isSuperAdmin) return refuse(404, 'NOT_FOUND')

  // The web guard holds here too: nobody changes their own role or scope.
  if (target.id === ctx.userId.toLowerCase()) return refuse(403, 'FORBIDDEN')

  // The role check comes after the member lookup, like the fixture answers.
  const requestedRole = input.role
  if (typeof requestedRole !== 'string' || !isManagementRole(requestedRole)) return refuse(403, 'FORBIDDEN')

  const customBase = target.customRoleId ? await customBaseOf(tx, ctx.tenantId, target.customRoleId) : null
  const effective = effectiveRoleOf(target, customBase)
  if (effective === null || !isManagementRole(effective)) return refuse(404, 'NOT_FOUND')

  // The reassignment authority over the person as they stand: the caller must
  // outrank them strictly (no peer or higher role), hold every permission they
  // currently end up with, and — for a restricted caller — their whole
  // existing assignment must already sit inside the caller's scope, so the
  // write never widens a company-wide, out-of-scope or partially overlapping
  // target. The owner role is refused here, like everywhere in the company.
  if (!(await holdsReassignmentAuthority(tx, member, effective, target.customRoleId))) {
    return refuse(403, 'FORBIDDEN')
  }
  if (scope.mode === 'scoped') {
    if (target.role === 'owner' || target.accessMode !== 'scoped') return refuse(403, 'FORBIDDEN')
    const existingGrants = await tx.select({ branchId: branches.id })
      .from(userScopes).innerJoin(branches, and(
        eq(branches.tenantId, userScopes.tenantId),
        or(eq(branches.id, userScopes.branchId), eq(branches.activityId, userScopes.activityId)),
      )).where(and(
        eq(userScopes.tenantId, ctx.tenantId), eq(userScopes.userId, target.id),
      ))
    if (!existingGrants.every((row) => branchInScope(scope, row.branchId))) return refuse(403, 'FORBIDDEN')
  }
  // The authority over the role they would end up with (QA-021, peer
  // escalation excluded): the owner role is refused by the grant check.
  if (!(await holdsReassignmentAuthority(tx, member, requestedRole))) return refuse(403, 'FORBIDDEN')

  const requested = input.branchIds
  if (!Array.isArray(requested) || requested.length === 0 || requested.length > MAX_BRANCH_IDS) {
    return refuse(400, 'INVALID_REQUEST')
  }
  const branchIds: string[] = []
  for (const entry of requested) {
    if (typeof entry !== 'string') return refuse(400, 'INVALID_REQUEST')
    const branchId = uuidOrNull(entry)
    if (branchId === null) return refuse(400, 'INVALID_REQUEST')
    if (!branchIds.includes(branchId)) branchIds.push(branchId)
  }
  const branchRows = await tx.select({ id: branches.id, isActive: branches.isActive })
    .from(branches).where(and(eq(branches.tenantId, ctx.tenantId), inArray(branches.id, branchIds)))
  const known = new Map(branchRows.map((row) => [row.id, row]))
  for (const branchId of branchIds) {
    if (!known.get(branchId)?.isActive) return refuse(400, 'INVALID_REQUEST')
    // Full target branch containment: every branch of the assignment sits
    // inside the scope of the caller, so the result is never wider than what
    // they may act in.
    if (!branchInScope(scope, branchId)) return refuse(403, 'FORBIDDEN')
  }

  // The stale check against the locked row: a change to the person since the
  // workspace read the list is STAFF_CHANGED, and nothing is written.
  if (typeof input.expectedVersion !== 'number' || !Number.isInteger(input.expectedVersion) ||
    staffVersionOf(target.updatedAt) !== input.expectedVersion) {
    return refuse(409, 'STAFF_CHANGED')
  }

  const roleChanged = effective !== requestedRole || target.customRoleId !== null
  // The stamp of the write advances by at least one millisecond past the
  // locked row's stamp, so two reassignments that land inside the same
  // millisecond still produce different versions and the second one is
  // STAFF_CHANGED for a client that read the first one's answer.
  const stamp = new Date(Math.max(Date.now(), target.updatedAt.getTime() + 1))
  const [updated] = await tx.update(users).set({
    role: requestedRole,
    // The requested built-in role takes over from a custom role only when the
    // authority of the person really changes; the sessions of the person end
    // in the same statement, like every web write of their role does.
    ...(roleChanged ? { customRoleId: null, sessionVersion: raiseSessionVersion } : {}),
    accessMode: 'scoped',
    updatedAt: stamp,
  }).where(and(eq(users.tenantId, ctx.tenantId), eq(users.id, target.id))).returning({ updatedAt: users.updatedAt })

  // The grants are replaced (the rule of the scope route): the person works in
  // exactly the requested branches of the caller's scope.
  await tx.delete(userScopes).where(and(
    eq(userScopes.tenantId, ctx.tenantId), eq(userScopes.userId, target.id),
  ))
  await tx.insert(userScopes).values(branchIds.map((branchId) => ({
    tenantId: ctx.tenantId, userId: target.id, activityId: null, branchId, createdBy: ctx.userId,
  })))

  // S-11: the role of a linked person is the role of their membership in this
  // company, so the membership follows the row in the same transaction.
  if (roleChanged && target.accountId) {
    await tx.update(accountTenants).set({
      role: requestedRole, isOwner: false, updatedAt: new Date(),
    }).where(and(
      eq(accountTenants.accountId, target.accountId), eq(accountTenants.tenantId, ctx.tenantId),
    ))
  }

  logAndBroadcast(ctx.tenantId, 'user', 'updated', target.id)

  // The requested branches are exactly the stored branches of the scope: the
  // answer reads like the fixture's view of the member after the write.
  return {
    ok: true as const,
    value: {
      userId: target.id,
      name: target.fullName,
      role: requestedRole,
      branchIds,
      version: staffVersionOf(updated.updatedAt),
      editable: true,
    } satisfies ManagementStaffView,
  }
}

// ---------------------------------------------------------------------------
// Reports (the demo receipts and the shared sales ledger, read together)
// ---------------------------------------------------------------------------

// The sources of the sales report and the invoice drilldown, and why they are
// read together: the demo POS receipts (037-D beta writer and the operations
// confirm, commitConfirmedSale) live ONLY in mobile_demo.demo_sales, with
// their lines on demo_sale_lines and their tender legs on demo_sale_tenders
// (receipt numbers DEMO-*); nothing copies them into the shared sales table,
// so the two sources never hold the same receipt. The shared sales table
// carries the canonical invoices of the demo tenant — the 037-E2 service,
// product and vehicle sales and the externally settled collections
// (writeCanonicalSettledSale, one payments row per verified terminal leg) —
// with the customer debt on their header (paidAmount below total). Returns
// (isReturn rows, negative totals) are separate documents and never part of
// the invoice list. The report unions both sources, refuses double-counting
// by invoice number (a canonical shared row wins over any mirror,
// defensively) and answers one list sorted by invoice number. Shifts stay on
// demo_shifts, the ledger the POS drawers actually write.

/**
 * The collected money of the given demo receipts: the sum of their tender legs
 * that are collections (cash, KNET and card — an on-account credit leg is the
 * receivable of the customer, never collected money).
 */
async function loadCollectedBySale(
  tx: TenantDb,
  ctx: MobileManagementContext,
  saleIds: string[],
): Promise<Map<string, bigint>> {
  const collected = new Map<string, bigint>()
  if (saleIds.length === 0) return collected
  const rows = await tx.select({
    saleId: demoSaleTenders.saleId, method: demoSaleTenders.method, amount: demoSaleTenders.amount,
  }).from(demoSaleTenders).where(and(
    eq(demoSaleTenders.tenantId, ctx.tenantId), inArray(demoSaleTenders.saleId, saleIds),
  )).orderBy(asc(demoSaleTenders.sortOrder), asc(demoSaleTenders.id))
  for (const row of rows) {
    if (row.method !== 'cash' && row.method !== 'knet' && row.method !== 'card') continue
    collected.set(row.saleId, (collected.get(row.saleId) ?? ZERO_MILLS) + moneyMills(row.amount))
  }
  return collected
}

/** Same-method legs merge into one payment row, in the order they were taken. */
function mergeMethodMills(
  rows: Array<{ method: string; amount: string }>,
): Array<{ method: ManagementMethod; mills: bigint }> {
  const byMethod: Array<{ method: ManagementMethod; mills: bigint }> = []
  for (const row of rows) {
    if (row.method !== 'cash' && row.method !== 'knet' && row.method !== 'card') continue
    const mills = moneyMills(row.amount)
    const entry = byMethod.find((candidate) => candidate.method === row.method)
    if (entry) entry.mills += mills
    else byMethod.push({ method: row.method, mills })
  }
  return byMethod
}

/**
 * The customer identities of the reported sales: the recorded customers of
 * both ledgers (the demo ledger and the shared customers table), and the
 * seeded walk-in customer of the branch for a sale without one (the sale
 * itself stands in as the identity when no walk-in row exists, so every
 * reported row stays a valid opaque customer id).
 */
interface CustomerDirectory {
  names: Map<string, string>
  walkInByBranch: Map<string, string>
}

async function loadCustomerDirectory(
  tx: TenantDb,
  ctx: MobileManagementContext,
  demoCustomerIds: string[],
  sharedCustomerIds: string[],
  branchIds: string[],
): Promise<CustomerDirectory> {
  const names = new Map<string, string>()
  const demoIds = [...new Set(demoCustomerIds)]
  if (demoIds.length > 0) {
    const rows = await tx.select({ id: demoCustomers.id, name: demoCustomers.name })
      .from(demoCustomers).where(and(
        eq(demoCustomers.tenantId, ctx.tenantId), inArray(demoCustomers.id, demoIds),
      ))
    for (const row of rows) names.set(row.id, row.name)
  }
  const sharedIds = [...new Set(sharedCustomerIds)]
  if (sharedIds.length > 0) {
    const rows = await tx.select({ id: customers.id, name: customers.name })
      .from(customers).where(and(
        eq(customers.tenantId, ctx.tenantId), inArray(customers.id, sharedIds),
      ))
    for (const row of rows) names.set(row.id, row.name)
  }
  const walkInByBranch = new Map<string, string>()
  if (branchIds.length > 0) {
    const rows = await tx.select({ id: demoCustomers.id, branchId: demoCustomers.branchId })
      .from(demoCustomers).where(and(
        eq(demoCustomers.tenantId, ctx.tenantId), inArray(demoCustomers.branchId, branchIds),
        eq(demoCustomers.name, WALK_IN_CUSTOMER_NAME), eq(demoCustomers.isActive, true),
      ))
    for (const row of rows) walkInByBranch.set(row.branchId, row.id)
  }
  return { names, walkInByBranch }
}

function customerOf(
  row: { id: string; customerId: string | null; branchId: string },
  directory: CustomerDirectory,
  snapshotName?: string | null,
): { customerId: string; customerName: string } {
  if (row.customerId) {
    // The header snapshot of a shared invoice stands for the name it was
    // written with; the live record answers when the snapshot is empty.
    return {
      customerId: row.customerId,
      customerName: snapshotName || directory.names.get(row.customerId) || 'Customer',
    }
  }
  const walkInId = directory.walkInByBranch.get(row.branchId)
  return {
    customerId: walkInId ?? row.id,
    customerName: WALK_IN_CUSTOMER_NAME,
  }
}

async function runSalesReport(
  tx: TenantDb,
  ctx: MobileManagementContext,
  branch: { id: string; name: string },
  date: string,
  bounds: { start: Date; endExclusive: Date },
): Promise<MobileManagementStep<unknown>> {
  // The demo receipts of the branch and day (the POS ledger).
  const demoRows = await tx.select({
    id: demoSales.id,
    receiptNo: demoSales.receiptNo,
    customerId: demoSales.customerId,
    branchId: demoSales.branchId,
    total: demoSales.total,
  }).from(demoSales).where(and(
    eq(demoSales.tenantId, ctx.tenantId),
    eq(demoSales.branchId, branch.id),
    gte(demoSales.createdAt, bounds.start),
    lt(demoSales.createdAt, bounds.endExclusive),
  )).orderBy(asc(demoSales.receiptNo), asc(demoSales.id)).limit(MAX_REPORT_ROWS)

  // The canonical shared invoices of the branch and day: the 037-E2 invoices
  // and the externally settled collections, with the customer debt on the
  // header. A return (isReturn, negative total) is a separate document, never
  // an invoice of the list; a voided invoice collected nothing.
  const sharedRows = await tx.select({
    id: sales.id,
    invoiceNo: sales.invoiceNo,
    customerId: sales.customerId,
    customerName: sales.customerName,
    branchId: sales.branchId,
    total: sales.total,
    paidAmount: sales.paidAmount,
  }).from(sales).where(and(
    eq(sales.tenantId, ctx.tenantId),
    eq(sales.branchId, branch.id),
    ne(sales.status, 'void'),
    eq(sales.isReturn, false),
    gte(sales.createdAt, bounds.start),
    lt(sales.createdAt, bounds.endExclusive),
  )).orderBy(asc(sales.invoiceNo), asc(sales.id)).limit(MAX_REPORT_ROWS)

  const collected = await loadCollectedBySale(tx, ctx, demoRows.map((row) => row.id))
  const directory = await loadCustomerDirectory(
    tx, ctx,
    demoRows.map((row) => row.customerId).filter((id): id is string => id !== null),
    sharedRows.map((row) => row.customerId).filter((id): id is string => id !== null),
    [branch.id],
  )

  // One list, keyed by the receipt reference: a canonical shared invoice is
  // written first, so a mirror of it in the demo ledger can never count twice.
  const byInvoiceNo = new Map<string, ManagementInvoiceRow>()
  for (const row of sharedRows) {
    const total = moneyMills(row.total)
    const paid = moneyMills(row.paidAmount)
    const customer = customerOf(row, directory, row.customerName)
    byInvoiceNo.set(row.invoiceNo, {
      saleId: row.id,
      invoiceNo: row.invoiceNo,
      date,
      customerId: customer.customerId,
      customerName: customer.customerName,
      branchId: row.branchId,
      branchName: branch.name,
      total: kwd(total),
      paid: kwd(paid),
      due: kwd(total - paid),
    })
  }
  for (const row of demoRows) {
    if (byInvoiceNo.has(row.receiptNo)) continue
    const total = moneyMills(row.total)
    const paid = collected.get(row.id) ?? ZERO_MILLS
    const customer = customerOf(row, directory)
    byInvoiceNo.set(row.receiptNo, {
      saleId: row.id,
      invoiceNo: row.receiptNo,
      date,
      customerId: customer.customerId,
      customerName: customer.customerName,
      branchId: row.branchId,
      branchName: branch.name,
      total: kwd(total),
      paid: kwd(paid),
      due: kwd(total - paid),
    })
  }

  let totalMills = ZERO_MILLS
  const invoices = [...byInvoiceNo.values()]
    .sort((left, right) => (left.invoiceNo < right.invoiceNo ? -1 : left.invoiceNo > right.invoiceNo ? 1 : 0))
    .slice(0, MAX_REPORT_ROWS)
  for (const invoice of invoices) totalMills += moneyMills(invoice.total)

  return {
    ok: true as const,
    value: {
      kind: 'sales' as const,
      date,
      branchId: branch.id,
      branchName: branch.name,
      invoices,
      count: invoices.length,
      total: kwd(totalMills),
    } satisfies ManagementSalesReport,
  }
}

async function runShiftsReport(
  tx: TenantDb,
  ctx: MobileManagementContext,
  branch: { id: string; name: string },
  date: string,
  bounds: { start: Date; endExclusive: Date },
): Promise<MobileManagementStep<unknown>> {
  const shiftRows = await tx.select({
    id: demoShifts.id,
    branchId: demoShifts.branchId,
    userId: demoShifts.userId,
    openingCash: demoShifts.openingCash,
    expectedCash: demoShifts.expectedCash,
    countedCash: demoShifts.countedCash,
    variance: demoShifts.variance,
    status: demoShifts.status,
  }).from(demoShifts).where(and(
    eq(demoShifts.tenantId, ctx.tenantId),
    eq(demoShifts.branchId, branch.id),
    gte(demoShifts.openedAt, bounds.start),
    lt(demoShifts.openedAt, bounds.endExclusive),
  )).orderBy(asc(demoShifts.openedAt), asc(demoShifts.id)).limit(MAX_REPORT_ROWS)

  const cashierIds = [...new Set(shiftRows.map((row) => row.userId))]
  const cashierNames = new Map<string, string>()
  if (cashierIds.length > 0) {
    const userRows = await tx.select({ id: users.id, fullName: users.fullName })
      .from(users).where(and(eq(users.tenantId, ctx.tenantId), inArray(users.id, cashierIds)))
    for (const row of userRows) cashierNames.set(row.id, row.fullName)
  }

  let totalExpectedMills = ZERO_MILLS
  let totalCountedMills = ZERO_MILLS
  const shifts: ManagementShiftRow[] = shiftRows.map((row) => {
    const expected = moneyMills(row.expectedCash)
    // A shift that is still open has counted nothing yet: the counted cash and
    // the variance carry zero until the cashier closes the drawer.
    const counted = row.countedCash === null ? ZERO_MILLS : moneyMills(row.countedCash)
    const varianceText = row.variance ?? '0.000'
    const variance = varianceText.startsWith('-')
      ? -moneyMills(varianceText.slice(1))
      : moneyMills(varianceText)
    totalExpectedMills += expected
    totalCountedMills += counted
    return {
      shiftId: row.id,
      branchId: row.branchId,
      branchName: branch.name,
      cashierName: cashierNames.get(row.userId) ?? row.userId,
      openingCash: kwd(moneyMills(row.openingCash)),
      expectedCash: kwd(expected),
      countedCash: kwd(counted),
      variance: kwd(variance),
      status: row.status === 'closed' ? 'closed' as const : 'open' as const,
    }
  })

  return {
    ok: true as const,
    value: {
      kind: 'shifts' as const,
      date,
      branchId: branch.id,
      branchName: branch.name,
      shifts,
      totalExpected: kwd(totalExpectedMills),
      totalCounted: kwd(totalCountedMills),
    } satisfies ManagementShiftsReport,
  }
}

async function runReport(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  input: unknown,
): Promise<MobileManagementStep<unknown>> {
  if (!isRecord(input) || !strictKeys(input, REPORT_KEYS)) return refuse(400, 'INVALID_REQUEST')
  if (input.kind !== 'sales' && input.kind !== 'shifts') return refuse(400, 'INVALID_REQUEST')
  const date = input.date
  if (typeof date !== 'string' || !CIVIL_DAY.test(date)) return refuse(400, 'INVALID_REQUEST')
  const branchId = uuidOrNull(input.branchId)
  if (branchId === null) return refuse(400, 'INVALID_REQUEST')

  const [branch] = await tx.select({ id: branches.id, name: branches.name, isActive: branches.isActive })
    .from(branches).where(and(
      eq(branches.tenantId, ctx.tenantId), eq(branches.id, branchId),
    )).limit(1)
  if (!branch || !branch.isActive) return refuse(400, 'INVALID_REQUEST')

  if (input.kind === 'sales') {
    if (!(await holdsMobilePermission(tx, member, 'viewReports'))) return refuse(403, 'FORBIDDEN')
    if (!branchInScope(scope, branch.id)) return refuse(403, 'FORBIDDEN')
    const bounds = await dayBoundsOf(tx, ctx.tenantId, date)
    if (!bounds) return refuse(400, 'INVALID_REQUEST')
    return runSalesReport(tx, ctx, branch, date, bounds)
  }

  if (!(await holdsMobilePermission(tx, member, 'managePOS'))) return refuse(403, 'FORBIDDEN')
  if (!branchInScope(scope, branch.id)) return refuse(403, 'FORBIDDEN')
  const bounds = await dayBoundsOf(tx, ctx.tenantId, date)
  if (!bounds) return refuse(400, 'INVALID_REQUEST')
  return runShiftsReport(tx, ctx, branch, date, bounds)
}

// ---------------------------------------------------------------------------
// Invoice drilldown (a demo receipt or a canonical shared invoice)
// ---------------------------------------------------------------------------

async function runDemoInvoiceDetail(
  tx: TenantDb,
  ctx: MobileManagementContext,
  sale: {
    id: string
    receiptNo: string
    createdAt: Date
    customerId: string | null
    branchId: string
    total: string
  },
): Promise<MobileManagementStep<unknown>> {
  const [branch] = await tx.select({ id: branches.id, name: branches.name })
    .from(branches).where(and(
      eq(branches.tenantId, ctx.tenantId), eq(branches.id, sale.branchId),
    )).limit(1)
  const branchName = branch?.name ?? sale.branchId

  const zone = await tenantZoneOf(tx, ctx.tenantId)
  const date = civilDayOf(sale.createdAt, zone)

  const lineRows = await tx.select({
    itemId: demoSaleLines.itemId,
    name: demoSaleLines.name,
    quantity: demoSaleLines.quantity,
    unitPrice: demoSaleLines.unitPrice,
    subtotal: demoSaleLines.subtotal,
  }).from(demoSaleLines).where(and(
    eq(demoSaleLines.tenantId, ctx.tenantId), eq(demoSaleLines.saleId, sale.id),
  )).orderBy(asc(demoSaleLines.id)).limit(MAX_INVOICE_LINES)

  const tenderRows = await tx.select({
    method: demoSaleTenders.method,
    amount: demoSaleTenders.amount,
  }).from(demoSaleTenders).where(and(
    eq(demoSaleTenders.tenantId, ctx.tenantId), eq(demoSaleTenders.saleId, sale.id),
  )).orderBy(asc(demoSaleTenders.sortOrder), asc(demoSaleTenders.id))

  const directory = await loadCustomerDirectory(
    tx, ctx, sale.customerId ? [sale.customerId] : [], [], [sale.branchId],
  )
  const customer = customerOf(sale, directory)

  return {
    ok: true as const,
    value: {
      saleId: sale.id,
      invoiceNo: sale.receiptNo,
      date,
      branchId: sale.branchId,
      branchName,
      customerId: customer.customerId,
      customerName: customer.customerName,
      lines: lineRows.map((line) => ({
        itemId: line.itemId,
        name: line.name,
        quantity: line.quantity,
        price: kwd(moneyMills(line.unitPrice)),
        subtotal: kwd(moneyMills(line.subtotal)),
      })),
      total: kwd(moneyMills(sale.total)),
      payments: mergeMethodMills(tenderRows)
        .map((entry) => ({ method: entry.method, amount: kwd(entry.mills) })),
    } satisfies ManagementInvoiceDetail,
  }
}

async function runSharedInvoiceDetail(
  tx: TenantDb,
  ctx: MobileManagementContext,
  sale: {
    id: string
    invoiceNo: string
    createdAt: Date
    customerId: string | null
    customerName: string | null
    branchId: string
    total: string
  },
): Promise<MobileManagementStep<unknown>> {
  const [branch] = await tx.select({ id: branches.id, name: branches.name })
    .from(branches).where(and(
      eq(branches.tenantId, ctx.tenantId), eq(branches.id, sale.branchId),
    )).limit(1)
  const branchName = branch?.name ?? sale.branchId

  const zone = await tenantZoneOf(tx, ctx.tenantId)
  const date = civilDayOf(sale.createdAt, zone)

  const lineRows = await tx.select({
    lineId: saleItems.id,
    itemId: saleItems.itemId,
    name: saleItems.itemName,
    quantity: saleItems.quantity,
    unitPrice: saleItems.unitPrice,
    total: saleItems.total,
  }).from(saleItems).where(and(
    eq(saleItems.tenantId, ctx.tenantId), eq(saleItems.saleId, sale.id),
  )).orderBy(asc(saleItems.id)).limit(MAX_INVOICE_LINES)

  // The recorded collections of the invoice: one payments row per verified
  // terminal leg of a settled collection, read in tender order. A voided
  // payment collected nothing, and an on-account credit leg is the customer's
  // debt, not collected money — the workspace reports the cash, KNET and card
  // legs, and an invoice whose money sits on the header alone (an 037-E2
  // invoice) shows an empty list, never a fabricated tender.
  const paymentRows = await tx.select({
    method: payments.method,
    amount: payments.amount,
  }).from(payments).where(and(
    eq(payments.tenantId, ctx.tenantId), eq(payments.saleId, sale.id), isNull(payments.voidedAt),
  )).orderBy(asc(payments.sortOrder), asc(payments.id))

  const directory = await loadCustomerDirectory(
    tx, ctx, [], sale.customerId ? [sale.customerId] : [], [sale.branchId],
  )
  const customer = customerOf(sale, directory, sale.customerName)

  return {
    ok: true as const,
    value: {
      saleId: sale.id,
      invoiceNo: sale.invoiceNo,
      date,
      branchId: sale.branchId,
      branchName,
      customerId: customer.customerId,
      customerName: customer.customerName,
      lines: lineRows
        .map((line) => {
          // The workspace reports integer quantities: a stored line of a
          // different precision (a restaurant part line, for example) is
          // projected to the nearest whole unit, and a line that rounds below
          // one whole unit is not part of this integer-quantity surface.
          const quantity = Math.round(Number(line.quantity))
          return {
            // A line without a catalog row (the externally settled sale
            // carries its reviewed names only) reads the line's own id as its
            // opaque item id.
            itemId: line.itemId ?? line.lineId,
            name: line.name,
            quantity,
            price: kwd(moneyMills(line.unitPrice)),
            subtotal: kwd(moneyMills(line.total)),
          }
        })
        .filter((line) => Number.isInteger(line.quantity) && line.quantity >= 1),
      total: kwd(moneyMills(sale.total)),
      payments: mergeMethodMills(paymentRows)
        .map((entry) => ({ method: entry.method, amount: kwd(entry.mills) })),
    } satisfies ManagementInvoiceDetail,
  }
}

async function runInvoiceDetail(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  input: unknown,
): Promise<MobileManagementStep<unknown>> {
  // The permission is judged before the body, like the fixture answers it.
  if (!(await holdsMobilePermission(tx, member, 'viewReports'))) return refuse(403, 'FORBIDDEN')
  if (!isRecord(input) || !strictKeys(input, INVOICE_KEYS)) return refuse(400, 'INVALID_REQUEST')

  const saleId = uuidOrNull(input.saleId)
  if (saleId === null) return refuse(404, 'NOT_FOUND')

  // The demo receipt first: the POS ledger holds the receipts of the branch.
  const [demoSale] = await tx.select({
    id: demoSales.id,
    receiptNo: demoSales.receiptNo,
    createdAt: demoSales.createdAt,
    customerId: demoSales.customerId,
    branchId: demoSales.branchId,
    total: demoSales.total,
  }).from(demoSales).where(and(
    eq(demoSales.tenantId, ctx.tenantId), eq(demoSales.id, saleId),
  )).limit(1)
  if (demoSale) {
    // An invoice of another branch is answered like one that does not exist:
    // the reader never learns that the row is there.
    if (!branchInScope(scope, demoSale.branchId)) return refuse(404, 'NOT_FOUND')
    return runDemoInvoiceDetail(tx, ctx, demoSale)
  }

  // The canonical shared invoice next: the 037-E2 invoices and the externally
  // settled collections live there.
  const [sharedSale] = await tx.select({
    id: sales.id,
    invoiceNo: sales.invoiceNo,
    createdAt: sales.createdAt,
    customerId: sales.customerId,
    customerName: sales.customerName,
    branchId: sales.branchId,
    total: sales.total,
  }).from(sales).where(and(
    eq(sales.tenantId, ctx.tenantId), eq(sales.id, saleId),
  )).limit(1)
  if (sharedSale) {
    if (!branchInScope(scope, sharedSale.branchId)) return refuse(404, 'NOT_FOUND')
    return runSharedInvoiceDetail(tx, ctx, sharedSale)
  }

  return refuse(404, 'NOT_FOUND')
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * One management action of the workspace inside the supplied tenant
 * transaction: the step answers the raw value of the fixture contract or the
 * refusal (400 bad body, 403 denied authority or scope, 404 a record the
 * caller must not learn about, 409 a stale member).
 */
export async function runManagementTeam(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  action: MobileManagementAction,
  input: unknown,
): Promise<MobileManagementStep<unknown>> {
  switch (action) {
    case 'teamUpdate': return runTeamUpdate(tx, member, ctx, scope, input)
    case 'report': return runReport(tx, member, ctx, scope, input)
    case 'invoice': return runInvoiceDetail(tx, member, ctx, scope, input)
    default: return refuse(400, 'INVALID_REQUEST')
  }
}
