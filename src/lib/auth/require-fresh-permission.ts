/**
 * The fresh permission read of a company (owner decision, 2026-12-12; the
 * third review of the station).
 *
 * The permission cache of the application answers the permission of a role
 * for up to five minutes, so a company that revokes a permission of a role
 * keeps it in the hands of its actors for the rest of that time. An operation
 * that writes money may not wait for a cache: it reads the role of the
 * person, the base role of its custom role, the overrides of the company and
 * the matrix of the modules from the rows themselves, INSIDE the transaction
 * of the request, and it decides on the state of the company at the instant
 * of the request.
 *
 * The helper is generic: it knows nothing about a station, and it is shared
 * with the payments of the close route, which copies it as it is.
 *
 *   - it takes ANY permission of the system, the company from the context of
 *     the transaction and the person who acts;
 *   - it answers a TYPED refusal, never an exception, so the caller turns
 *     the refusal into the answer of its route;
 *   - it uses no cache at all;
 *   - it fails CLOSED: a read that fails refuses the permission instead of
 *     admitting it on a guess.
 *
 * ONE snapshot, ONE statement.
 *
 * The state of the company is read in a SINGLE SQL statement, so the rows it
 * decides on belong to the same instant of the database. Under READ
 * COMMITTED, two statements may see two different states: a company that
 * changes the base role of a custom role and the overrides of that role in
 * one transaction would otherwise be seen half-applied, and a permission that
 * no approved state carries could be granted (P1-1 of the third review).
 *
 * The decision itself:
 *
 *   1. the person: the row of the user of the company, active. The id of the
 *      user is used alone when it is given; the account is the fallback when
 *      it is not, and several rows of the same account are refused
 *      (P2-3 of the third review). The refusal counts EVERY row of the
 *      account, active or not: a deactivated row of the same account still
 *      leaves the role of the person undecided (P1-2 of the fourth review);
 *   2. the membership of the account of the session in the company, read in
 *      the same snapshot: a membership that was DELETED (no row at all) and
 *      a membership that was DEACTIVATED both refuse the operation
 *      (P1-2 of the fourth review);
 *   3. the overrides that apply, in the order of hasPermission
 *      (src/lib/auth/roles.ts): the explicit permission of the custom role
 *      comes FIRST, the explicit permission of the role the custom role is
 *      based on comes SECOND, and the default of the system comes LAST. A
 *      level that carries rows decides alone: the most restrictive row of
 *      that level wins, but a refusal of one level is never overridden by a
 *      grant of another level (owner decision, 2026-12-13);
 *   4. the module that carries the permission: only an explicit row that
 *      closes the module for the role refuses it. A module with no row is
 *      enabled, exactly as the interface reads it.
 *
 * The owner holds every permission and it cannot be overridden, as
 * hasPermission (src/lib/auth/roles.ts) says.
 *
 * The helper and hasPermission answer the SAME question, so they answer it
 * the SAME way: the suite of the two of them runs one fixture matrix and
 * compares the two answers (the fourth review of the station).
 */

import { sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { ROLE_PERMISSIONS, type Permission, type UserRole } from './roles'

/**
 * The types of the helper are part of its contract: a caller that asks for a
 * permission names it with the type of the system, and reads the answer with
 * the types of the helper.
 */
export type { Permission, UserRole } from './roles'

/**
 * The module each permission opens, as the tabs of the product declare them
 * (src/lib/navigation/module-sidebar.ts and its route map).
 *
 * Only the permissions whose module is NOT in doubt are mapped here: the
 * module of a permission is the module that shows its screens, and a screen
 * of the module is closed when the company closes the module for the role.
 *
 * The permissions that are NOT in the map are permission-only: no module
 * owns them without a doubt, so the matrix of the modules never touches
 * them. They are manageTenant and manageUsers (the screens of the company
 * are shared by several modules), manageCommissions (the commissions screens
 * live in the settings module, but the settings module is not the owner of
 * the permission) and managePaymentConnectors (the connectors are a
 * configuration of the company and of the accounting, not of one module).
 */
export const PERMISSION_MODULE: Partial<Record<Permission, string>> = {
  // Stock: the items, the categories and the movements of the stock.
  manageItems: 'stock',
  manageCategories: 'stock',
  manageInventory: 'stock',
  // Selling: the sales of the company, the point of sale and its customers.
  createSales: 'selling',
  manageServiceAppointments: 'selling',
  collectServiceDeposits: 'selling',
  payServiceDepositRefunds: 'selling',
  approveServiceDepositExceptions: 'selling',
  manageSales: 'selling',
  voidSales: 'selling',
  processReturns: 'selling',
  managePOS: 'selling',
  manageCustomers: 'selling',
  manageCustomerCredit: 'selling',
  // Buying: the purchases, the suppliers and the requisitions of them.
  managePurchases: 'buying',
  createRequisitions: 'buying',
  approveRequisitions: 'buying',
  // HR: the employees, their contracts and their payroll.
  manageEmployees: 'hr',
  correctPastAttendance: 'hr',
  approveLeaveOvertime: 'hr',
  manageLeaveBalances: 'hr',
  manageSalaryComponents: 'hr',
  processPayroll: 'hr',
  viewPayroll: 'hr',
  // Accounting: the ledger, its configuration and its reports.
  manageAccounting: 'accounting',
  viewAccounting: 'accounting',
  // Reports: the reports of the company and the log of its activity.
  viewReports: 'reports',
  viewActivityLogs: 'reports',
  manageSavedReports: 'reports',
  // My portal: the slips, the commissions and the advances of the person.
  viewOwnPaySlips: 'my',
  viewOwnCommissions: 'my',
  requestAdvance: 'my',
  approveAdvances: 'my',
  disburseAdvances: 'my',
  // Settings: the configuration of the company.
  manageSettings: 'settings',
  manageFiles: 'settings',
  managePrintTemplates: 'settings',
  manageModuleAccess: 'settings',
  // Auto service: the work orders, the vehicles and the appointments.
  manageServiceTypes: 'auto-service',
  manageVehicleTypes: 'auto-service',
  manageInspectionTemplates: 'auto-service',
  manageVehicles: 'auto-service',
  manageWorkOrders: 'auto-service',
  manageAppointments: 'auto-service',
  manageInsuranceEstimates: 'auto-service',
  manageInsuranceCompanies: 'auto-service',
  // Restaurant: the orders and the tables.
  manageKitchenStations: 'restaurant',
  manageRestaurantOrders: 'restaurant',
  takeRestaurantOrders: 'restaurant',
  manageTables: 'restaurant',
  removeServiceCharge: 'restaurant',
  overrideDeliveryRules: 'restaurant',
  // Dealership: the dealers of the company.
  manageDealers: 'dealership',
}

/**
 * The stable code of a refusal. A caller maps every code to the answer of its
 * own route, and a refusal is never an exception.
 */
export type FreshPermissionRefusalCode =
  | 'NO_TENANT_CONTEXT'
  | 'NO_ACTIVE_ACTOR'
  | 'AMBIGUOUS_ACTOR'
  | 'MEMBERSHIP_MISSING'
  | 'MEMBERSHIP_INACTIVE'
  | 'PERMISSION_NOT_HELD'
  | 'MODULE_DISABLED'
  | 'PERMISSION_UNREADABLE'

function staffPermission(permission: Permission) {
  return permission === 'correctPastAttendance' || permission === 'approveLeaveOvertime' || permission === 'manageLeaveBalances'
}

// The caller enforces company scope. Check both HR paths in one module and membership snapshot.
export function freshBalanceAuthority(tx: TenantDb, actor: { id: string; accountId: string | null }) {
  return serialize(tx, () => readPermission(tx, {
    userId: actor.id, accountId: actor.accountId, permission: 'manageLeaveBalances',
  }, true))
}

/** What the caller asks the helper. */
export interface FreshPermissionRequest {
  /** The permission the operation needs. */
  permission: Permission
  /**
   * The tenant user of the person who acts. When it is given, it is the only
   * row the helper reads: the account is never a second chance for a row
   * that does not exist or that is not active.
   */
  userId?: string | null
  /**
   * The account of the person.
   *
   * It is the fallback of the person when no user id is given, and several
   * rows of the same account are refused: the role of the person would
   * otherwise be picked by the order of the rows. It is also the account
   * whose membership in the company the helper reads, so a membership that
   * was deleted or deactivated refuses the operation.
   */
  accountId?: string | null
}

/** The permission is held: the operation may go on. */
export interface FreshPermissionGranted {
  roleGranted?: boolean
  kind: 'granted'
  permission: Permission
  /**
   * The effective role of the person: the base role of its custom role, or
   * its own role. The decision of the permission is taken on this role.
   */
  role: UserRole
  /** The custom role of the person, when it has one. */
  customRoleId: string | null
}

/** The permission is not held: the operation is refused. */
export interface FreshPermissionRefused {
  kind: 'refused'
  code: FreshPermissionRefusalCode
  /** Why the permission was refused, in words. Never says what the operation would have done. */
  reason: string
  permission: Permission
}

/** The answer of the helper: the permission is held, or it is refused. */
export type FreshPermissionDecision = FreshPermissionGranted | FreshPermissionRefused

/** The state of the company, as the single snapshot of the helper sees it. */
interface FreshSnapshot {
  personalGrant: boolean
  validCustomRole: boolean
  validStaffIdentity: boolean
  /** The transaction carries the company of the request. */
  hasTenant: boolean
  /** The ACTIVE rows of the request: the person may be one of them. */
  actorCount: number
  /**
   * Every row of the request, active or not.
   *
   * The account of a session is the fallback of the person, and a company
   * that wrote a second row for it (a deactivated one, for instance) leaves
   * the role of the person undecided: the count of this field is the count
   * that refuses the request.
   */
  candidateCount: number
  /** The role of the person. */
  actorRole: UserRole | null
  /** The custom role of the person, when it has one. */
  actorCustomRoleId: string | null
  /** The role the permission is decided on. */
  effectiveRole: UserRole | null
  /** The explicit rows of the custom role of the person that refuse it. */
  customDenials: number
  /** The explicit rows of the custom role of the person that grant it. */
  customGrants: number
  /** The explicit rows of the role of the decision that refuse it. */
  roleDenials: number
  /** The explicit rows of the role of the decision that grant it. */
  roleGrants: number
  /**
   * The membership of the account of the session in the company: null when
   * the company has NO row for it (the membership was deleted), and the
   * membership is active or not.
   */
  membershipActive: boolean | null
  /**
   * The state of the module that carries the permission for the role of the
   * person: null when the company has no row for it, and the module is
   * enabled.
   */
  moduleEnabled: boolean | null
}

/** The refusal of the helper. */
function refused(
  permission: Permission,
  code: FreshPermissionRefusalCode,
  reason: string,
): FreshPermissionRefused {
  return { kind: 'refused', code, reason, permission }
}

/**
 * The number of the savepoint of the helper. Every call takes a savepoint of
 * its own, so two calls that overlap on one transaction never restore the
 * savepoint of the other (P2-2 of the third review).
 */
let savepointCounter = 0

/**
 * The calls that run on one transaction are serialized, so the savepoint of
 * one call is never released by another one.
 */
const transactionChains = new WeakMap<object, Promise<unknown>>()

/**
 * Runs the work after the previous work of the same transaction, whatever
 * that work answered.
 */
function serialize<T>(tx: object, work: () => Promise<T>): Promise<T> {
  const previous = transactionChains.get(tx) ?? Promise.resolve()
  const run = previous.then(work, work)
  transactionChains.set(
    tx,
    run.then(
      () => undefined,
      () => undefined,
    ),
  )
  return run
}

/**
 * The state of the company, read in ONE statement.
 *
 * The statement reads the row of the person, the base role of its custom
 * role, the overrides that apply to the permission and the state of the
 * module that carries it, so every row of the decision belongs to the same
 * instant of the database.
 */
async function readSnapshot(
  tx: TenantDb,
  request: FreshPermissionRequest,
  moduleKey: string | null,
): Promise<FreshSnapshot> {
  const userId = request.userId ?? null
  const accountId = request.accountId ?? null

  const result = await tx.execute(sql`
    WITH params AS (
      SELECT ${userId}::uuid AS user_id,
             ${accountId}::uuid AS account_id,
             ${request.permission}::text AS permission_key,
             ${moduleKey}::text AS module_key
    ),
    ctx AS (
      SELECT nullif(current_setting('app.tenant_id', true), '')::uuid AS tenant_id
    ),
    candidates AS (
      SELECT u.id, u.role::text AS role, u.custom_role_id, u.is_active, u.account_id
        FROM public.users u
        JOIN ctx ON ctx.tenant_id = u.tenant_id
        JOIN params p ON TRUE
       WHERE (p.user_id IS NOT NULL AND u.id = p.user_id)
          OR (p.user_id IS NULL AND p.account_id IS NOT NULL AND u.account_id = p.account_id)
    ),
    actor AS (
      SELECT * FROM candidates WHERE is_active
    ),
    custom_role AS (
      SELECT cr.base_role::text AS base_role
        FROM public.custom_roles cr
        JOIN ctx ON ctx.tenant_id = cr.tenant_id
       WHERE cr.id = (SELECT custom_role_id FROM actor LIMIT 1)
    ),
    effective AS (
      SELECT COALESCE(
               (SELECT base_role FROM custom_role),
               (SELECT role FROM actor LIMIT 1)
             )::text AS role
    ),
    custom_overrides AS (
      SELECT DISTINCT ro.id, ro.is_granted
        FROM public.role_permission_overrides ro
        JOIN ctx ON ctx.tenant_id = ro.tenant_id
        JOIN params p ON p.permission_key = ro.permission_key
       WHERE ro.role IS NULL
         AND ro.custom_role_id = (SELECT custom_role_id FROM actor LIMIT 1)
    ),
    role_overrides AS (
      SELECT DISTINCT ro.id, ro.is_granted
        FROM public.role_permission_overrides ro
        JOIN ctx ON ctx.tenant_id = ro.tenant_id
        JOIN params p ON p.permission_key = ro.permission_key
       WHERE ro.role IS NOT NULL
         AND ro.role::text = (SELECT role FROM effective)
    ),
    membership AS (
      SELECT at.is_active
        FROM public.account_tenants at
        JOIN ctx ON ctx.tenant_id = at.tenant_id
        JOIN params p ON p.account_id IS NOT NULL AND at.account_id = p.account_id
    ),
    module_state AS (
      SELECT ma.is_enabled
        FROM public.module_access ma
        JOIN ctx ON ctx.tenant_id = ma.tenant_id
        JOIN params p ON p.module_key = ma.module_key
       WHERE ma.role::text = (SELECT role FROM actor LIMIT 1)
    )
    SELECT
      (SELECT count(*)::int FROM ctx WHERE tenant_id IS NOT NULL) AS has_tenant,
      (SELECT count(*)::int FROM actor) AS actor_count,
      (SELECT count(*)::int FROM candidates) AS candidate_count,
      (SELECT role FROM actor LIMIT 1) AS actor_role,
      (SELECT custom_role_id::text FROM actor LIMIT 1) AS actor_custom_role_id,
      (SELECT role FROM effective) AS effective_role,
      (SELECT count(*)::int FROM custom_overrides WHERE NOT is_granted) AS custom_denials,
      (SELECT count(*)::int FROM custom_overrides WHERE is_granted) AS custom_grants,
      (SELECT count(*)::int FROM role_overrides WHERE NOT is_granted) AS role_denials,
      (SELECT count(*)::int FROM role_overrides WHERE is_granted) AS role_grants,
      (SELECT is_active FROM membership LIMIT 1) AS membership_active,
      ${staffPermission(request.permission) ? sql`
        EXISTS (
          SELECT 1 FROM actor a JOIN params p ON TRUE JOIN ctx ON TRUE
          JOIN public.tenants t ON t.id = ctx.tenant_id AND t.status = 'active'
          WHERE (p.account_id IS NULL OR a.account_id = p.account_id)
            AND (a.account_id IS NULL OR (
              (SELECT count(*) FROM public.users linked WHERE linked.tenant_id = ctx.tenant_id
                AND linked.account_id = a.account_id) = 1
              AND (SELECT count(*) = 1 AND bool_and(m.is_active) FROM public.account_tenants m
                WHERE m.tenant_id = ctx.tenant_id AND m.account_id = a.account_id)
            ))
        ) AS valid_staff_identity,
        ${request.permission === 'manageLeaveBalances' ? sql`false` : sql`EXISTS (
          SELECT 1 FROM ${request.permission === 'correctPastAttendance'
            ? sql`public.attendance_past_grants` : sql`public.leave_approval_grants`} g
          JOIN ctx ON ctx.tenant_id = g.tenant_id
          JOIN actor a ON a.id = g.user_id WHERE g.enabled)`} AS personal_grant,
        EXISTS (SELECT 1 FROM public.custom_roles cr
          JOIN ctx ON ctx.tenant_id = cr.tenant_id
          JOIN actor a ON a.custom_role_id = cr.id WHERE cr.is_active) AS valid_custom_role,
      ` : sql``}
      (SELECT is_enabled FROM module_state LIMIT 1) AS module_enabled
  `)

  const rows = (result as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? []
  const row = rows[0] ?? {}

  return {
    personalGrant: row.personal_grant === true,
    validCustomRole: row.valid_custom_role === true,
    validStaffIdentity: row.valid_staff_identity === true,
    hasTenant: Number(row.has_tenant ?? 0) > 0,
    actorCount: Number(row.actor_count ?? 0),
    candidateCount: Number(row.candidate_count ?? 0),
    actorRole: (row.actor_role as UserRole | null) ?? null,
    actorCustomRoleId: (row.actor_custom_role_id as string | null) ?? null,
    effectiveRole: (row.effective_role as UserRole | null) ?? null,
    customDenials: Number(row.custom_denials ?? 0),
    customGrants: Number(row.custom_grants ?? 0),
    roleDenials: Number(row.role_denials ?? 0),
    roleGrants: Number(row.role_grants ?? 0),
    membershipActive:
      row.membership_active === null || row.membership_active === undefined
        ? null
        : row.membership_active === true,
    moduleEnabled:
      row.module_enabled === null || row.module_enabled === undefined
        ? null
        : row.module_enabled === true,
  }
}

/**
 * The decision of the helper, taken on the snapshot of the company.
 */
function decide(
  snapshot: FreshSnapshot,
  permission: Permission,
  request: FreshPermissionRequest,
  allowHRRole: boolean,
): FreshPermissionDecision {
  if (!snapshot.hasTenant) {
    return refused(
      permission,
      'NO_TENANT_CONTEXT',
      'The transaction carries no company context, so no permission can be read.',
    )
  }

  if (snapshot.actorCount === 0) {
    return refused(
      permission,
      'NO_ACTIVE_ACTOR',
      'The person is not an active user of the company.',
    )
  }

  // The account of the session is the fallback of the person, and it is
  // never resolved by the order of the rows: a company that wrote a second
  // row for the account (a deactivated one, for instance) leaves the role of
  // the person undecided, so the count that refuses is the count of EVERY
  // row of the account, active or not.
  if (snapshot.candidateCount > 1) {
    return refused(
      permission,
      'AMBIGUOUS_ACTOR',
      'The account of the person has several rows in the company, so the role of the person is not decided.',
    )
  }

  const actorRole = snapshot.actorRole
  if (!actorRole) {
    return refused(
      permission,
      'NO_ACTIVE_ACTOR',
      'The person is not an active user of the company.',
    )
  }

  const customRoleId = snapshot.actorCustomRoleId
  const effectiveRole = snapshot.effectiveRole ?? actorRole

  // The membership of the account of the session, read in the SAME snapshot
  // as the role and the overrides: a membership that was deleted (no row at
  // all) and a membership that was deactivated both refuse the operation.
  // A session without an account (a local user of the company) has no
  // membership to read.
  if (request.accountId) {
    if (snapshot.membershipActive === null) {
      return refused(
        permission,
        'MEMBERSHIP_MISSING',
        'The access of the account to this company no longer exists.',
      )
    }
    if (snapshot.membershipActive === false) {
      return refused(
        permission,
        'MEMBERSHIP_INACTIVE',
        'The access of the account to this company is no longer active.',
      )
    }
  }

  // The owner holds every permission, and it cannot be overridden. The matrix
  // of the modules still applies to the owner: the interface hides a module
  // of the owner when the company closes it for the owner.
  //
  // The order of the levels is the order of hasPermission
  // (src/lib/auth/roles.ts): the explicit permission of the CUSTOM role
  // decides alone, the explicit permission of the role the custom role is
  // based on decides alone when the custom role carries no row, and the
  // default of the system answers when no level carries a row. Inside one
  // level the most restrictive row wins (owner decision, 2026-12-13).
  const holds =
    actorRole === 'owner' && !customRoleId
      ? true
      : snapshot.customDenials > 0
        ? false
        : snapshot.customGrants > 0
          ? true
          : snapshot.roleDenials > 0
            ? false
            : snapshot.roleGrants > 0
              ? true
              : (ROLE_PERMISSIONS[permission] as readonly string[]).includes(effectiveRole)

  const staff = staffPermission(permission)
  const hasPersonalSource = staff && permission !== 'manageLeaveBalances'
  if (staff && !snapshot.validStaffIdentity) {
    return refused(permission, 'NO_ACTIVE_ACTOR', 'Active company membership could not be verified.')
  }
  const denied = snapshot.customDenials > 0 || (snapshot.customGrants === 0 && snapshot.roleDenials > 0)
  const personal = hasPersonalSource && snapshot.personalGrant && !denied
  const companyHR = allowHRRole && permission === 'manageLeaveBalances' &&
    (effectiveRole === 'hr_manager' || effectiveRole === 'owner')
  if ((staff && customRoleId && !snapshot.validCustomRole) || (!holds && !personal && !companyHR)) {
    return refused(
      permission,
      'PERMISSION_NOT_HELD',
      'The person does not hold the permission in the company.',
    )
  }

  // The module that carries the permission: the role of the person is the
  // role of its own row, the role the interface reads the matrix with. Only
  // an explicit row that closes the module refuses the permission; a module
  // with no row is enabled (owner decision, 2026-12-13).
  if (snapshot.moduleEnabled === false) {
    return refused(
      permission,
      'MODULE_DISABLED',
      'The company closed the module that carries the permission for the role.',
    )
  }

  return { kind: 'granted', permission, role: effectiveRole, customRoleId, ...(hasPersonalSource && { roleGranted: holds }) }
}

/**
 * Answers whether the person holds the permission, from the state of the
 * company at the instant of the transaction, with no cache.
 *
 * @param tx - The tenant transaction of the request
 * @param request - The permission, the person, and the account of the person
 * @returns The permission is held, or the typed reason it is refused
 */
export async function requireFreshPermission(
  tx: TenantDb,
  request: FreshPermissionRequest,
): Promise<FreshPermissionDecision> {
  return serialize(tx, () => readPermission(tx, request))
}

/**
 * One call of the helper: the savepoint, the snapshot and the decision.
 */
async function readPermission(
  tx: TenantDb,
  request: FreshPermissionRequest,
  allowHRRole = false,
): Promise<FreshPermissionDecision> {
  const permission = request.permission
  const moduleKey = PERMISSION_MODULE[permission] ?? null
  const savepoint = `fresh_permission_${(savepointCounter += 1)}`

  // The read runs inside a savepoint: a read that fails aborts the whole
  // transaction of the caller in PostgreSQL, and a refusal of the helper must
  // leave the transaction of the caller usable.
  try {
    await tx.execute(sql`SAVEPOINT ${sql.raw(savepoint)}`)
  } catch {
    return refused(
      permission,
      'PERMISSION_UNREADABLE',
      'The permissions of the company could not be read.',
    )
  }

  try {
    const snapshot = await readSnapshot(tx, request, moduleKey)
    const decision = decide(snapshot, permission, request, allowHRRole)
    await tx.execute(sql`RELEASE SAVEPOINT ${sql.raw(savepoint)}`)
    return decision
  } catch {
    // The transaction of the caller is restored. A failure of the restore is
    // NOT swallowed: the caller has to know that its transaction is broken,
    // and it rolls it back itself (P2-2 of the third review).
    await tx.execute(sql`ROLLBACK TO SAVEPOINT ${sql.raw(savepoint)}`)
    await tx.execute(sql`RELEASE SAVEPOINT ${sql.raw(savepoint)}`)
    return refused(
      permission,
      'PERMISSION_UNREADABLE',
      'The permissions of the company could not be read.',
    )
  }
}
