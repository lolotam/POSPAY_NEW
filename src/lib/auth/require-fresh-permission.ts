/**
 * The fresh permission read of a company (owner decision, 2026-12-12).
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
 * The order of the sources is the one of hasPermission (src/lib/auth/roles.ts):
 *
 *   1. the explicit permission of the custom role of the actor;
 *   2. the base role of that custom role;
 *   3. the explicit override of the company for that role;
 *   4. the default of the system for that role.
 *
 * After the permission itself, the module that carries it is checked: a
 * company that closed a module for a role closes the permissions of that
 * module for the role too.
 */

import { and, eq, isNull, sql } from 'drizzle-orm'
import { customRoles, moduleAccess, rolePermissionOverrides, users } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { ROLE_PERMISSIONS, type Permission, type UserRole } from './roles'

/**
 * The module each permission opens, as the tabs of the product declare them
 * (src/lib/navigation/module-sidebar.ts). A permission that opens no module
 * is never affected by the matrix of the modules.
 */
export const PERMISSION_MODULE: Partial<Record<Permission, string>> = {
  manageItems: 'stock',
  managePurchases: 'buying',
  manageEmployees: 'hr',
  manageAccounting: 'accounting',
  viewReports: 'reports',
  viewOwnPaySlips: 'my',
  manageSettings: 'settings',
  manageCommissions: 'settings',
  createSales: 'selling',
}

/**
 * The stable code of a refusal. A caller maps every code to the answer of its
 * own route, and a refusal is never an exception.
 */
export type FreshPermissionRefusalCode =
  | 'NO_TENANT_CONTEXT'
  | 'NO_ACTIVE_ACTOR'
  | 'PERMISSION_NOT_HELD'
  | 'MODULE_DISABLED'
  | 'PERMISSION_UNREADABLE'

/** What the caller asks the helper. */
export interface FreshPermissionRequest {
  /** The permission the operation needs. */
  permission: Permission
  /** The tenant user of the person who acts. */
  userId: string
  /** The account of the person, when the session carries the account id. */
  accountId?: string | null
}

/** The permission is held: the operation may go on. */
export interface FreshPermissionGranted {
  kind: 'granted'
  permission: Permission
  /** The effective role of the person: the base role of its custom role, or its own role. */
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

/** The row of the person who acts in the company. */
interface FreshActor {
  role: UserRole
  customRoleId: string | null
}

/** The permission of the person, and the role it was decided on. */
interface FreshResolution {
  role: UserRole
  holds: boolean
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
 * The company of the transaction, read from its context. Null when the
 * transaction runs without one: the helper never guesses a company.
 */
async function readTenantOf(tx: TenantDb): Promise<string | null> {
  const result = await tx.execute(sql`SELECT current_setting('app.tenant_id', true) AS tenant_id`)
  const rows = (result as unknown as { rows?: Array<{ tenant_id?: string | null }> }).rows ?? []
  const tenantId = rows[0]?.tenant_id
  return tenantId && tenantId.length > 0 ? tenantId : null
}

/**
 * The ACTIVE row of the person in the company: by the id of the person
 * first, and by the account of the person after it (a session may carry the
 * account instead of the tenant user).
 */
async function readActiveActor(
  tx: TenantDb,
  tenantId: string,
  request: FreshPermissionRequest,
): Promise<FreshActor | null> {
  const columns = { role: users.role, customRoleId: users.customRoleId }

  const [byId] = await tx
    .select(columns)
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.id, request.userId),
        eq(users.isActive, true),
      ),
    )
    .limit(1)
  if (byId) return byId

  const accountId = request.accountId
  if (!accountId) return null

  const [byAccount] = await tx
    .select(columns)
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.accountId, accountId),
        eq(users.isActive, true),
      ),
    )
    .limit(1)
  return byAccount ?? null
}

/**
 * The permission of the person, read from the rows of the company, and the
 * effective role it was decided on.
 */
async function resolvePermission(
  tx: TenantDb,
  tenantId: string,
  actor: FreshActor,
  permission: Permission,
): Promise<FreshResolution> {
  // The owner holds every permission, and it cannot be overridden.
  if (actor.role === 'owner' && !actor.customRoleId) {
    return { role: actor.role, holds: true }
  }

  let role: UserRole = actor.role
  let holds = false
  let decided = false

  if (actor.customRoleId) {
    const explicit = await tx
      .select({ isGranted: rolePermissionOverrides.isGranted })
      .from(rolePermissionOverrides)
      .where(
        and(
          eq(rolePermissionOverrides.tenantId, tenantId),
          eq(rolePermissionOverrides.customRoleId, actor.customRoleId),
          isNull(rolePermissionOverrides.role),
          eq(rolePermissionOverrides.permissionKey, permission),
        ),
      )
    if (explicit.length > 0) {
      holds = explicit[explicit.length - 1].isGranted
      decided = true
    }

    const [custom] = await tx
      .select({ baseRole: customRoles.baseRole })
      .from(customRoles)
      .where(and(eq(customRoles.tenantId, tenantId), eq(customRoles.id, actor.customRoleId)))
      .limit(1)
    if (custom?.baseRole) role = custom.baseRole
  }

  if (!decided) {
    const override = await tx
      .select({ isGranted: rolePermissionOverrides.isGranted })
      .from(rolePermissionOverrides)
      .where(
        and(
          eq(rolePermissionOverrides.tenantId, tenantId),
          eq(rolePermissionOverrides.role, role),
          eq(rolePermissionOverrides.permissionKey, permission),
        ),
      )
    if (override.length > 0) {
      holds = override[override.length - 1].isGranted
    } else {
      const allowedRoles = ROLE_PERMISSIONS[permission] as readonly string[]
      holds = allowedRoles.includes(role)
    }
  }

  return { role, holds }
}

/**
 * Whether the company closed the module for the role. A row that says the
 * module is off closes it; the absence of a row says nothing.
 */
async function isModuleClosed(
  tx: TenantDb,
  tenantId: string,
  moduleKey: string,
  role: UserRole,
): Promise<boolean> {
  const rows = await tx
    .select({ isEnabled: moduleAccess.isEnabled })
    .from(moduleAccess)
    .where(
      and(
        eq(moduleAccess.tenantId, tenantId),
        eq(moduleAccess.moduleKey, moduleKey),
        eq(moduleAccess.role, role),
      ),
    )
    .limit(1)
  const row = rows[0]
  return row ? !row.isEnabled : false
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
  const permission = request.permission

  // The reads run inside a savepoint: a read that fails aborts the whole
  // transaction of the caller in PostgreSQL, and a refusal of the helper must
  // leave the transaction of the caller usable.
  try {
    await tx.execute(sql`SAVEPOINT fresh_permission_read`)
  } catch {
    return refused(
      permission,
      'PERMISSION_UNREADABLE',
      'The permissions of the company could not be read.',
    )
  }

  let decision: FreshPermissionDecision
  try {
    decision = await decidePermission(tx, request)
    await tx.execute(sql`RELEASE SAVEPOINT fresh_permission_read`)
    return decision
  } catch {
    try {
      await tx.execute(sql`ROLLBACK TO SAVEPOINT fresh_permission_read`)
      await tx.execute(sql`RELEASE SAVEPOINT fresh_permission_read`)
    } catch {
      // The transaction of the caller is lost anyway: the refusal stands.
    }
    // The permissions of the company could not be read: the operation is
    // refused, never admitted on a guess (fail closed).
    return refused(
      permission,
      'PERMISSION_UNREADABLE',
      'The permissions of the company could not be read.',
    )
  }
}

/**
 * The decision of the helper, read from the rows of the company.
 */
async function decidePermission(
  tx: TenantDb,
  request: FreshPermissionRequest,
): Promise<FreshPermissionDecision> {
  const permission = request.permission

  const tenantId = await readTenantOf(tx)
  if (!tenantId) {
    return refused(
      permission,
      'NO_TENANT_CONTEXT',
      'The transaction carries no company context, so no permission can be read.',
    )
  }

  const actor = await readActiveActor(tx, tenantId, request)
  if (!actor) {
    return refused(
      permission,
      'NO_ACTIVE_ACTOR',
      'The person is not an active user of the company.',
    )
  }

  const resolution = await resolvePermission(tx, tenantId, actor, permission)
  if (!resolution.holds) {
    return refused(
      permission,
      'PERMISSION_NOT_HELD',
      'The person does not hold the permission in the company.',
    )
  }

  const moduleKey = PERMISSION_MODULE[permission]
  if (moduleKey && (await isModuleClosed(tx, tenantId, moduleKey, resolution.role))) {
    return refused(
      permission,
      'MODULE_DISABLED',
      'The company closed the module that carries the permission for the role.',
    )
  }

  return {
    kind: 'granted',
    permission,
    role: resolution.role,
    customRoleId: actor.customRoleId,
  }
}
