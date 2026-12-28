/**
 * POSPAY #6b, round 3 (S-07): the grant check of a write that decides under a
 * lock.
 *
 * `checkRoleGrant` answers from the permission cache of the application, which
 * is up to five minutes old. A write that takes the sessions of another person
 * (the revoke of the sessions of a person) decides inside a lock on the rows of
 * both persons, so it may not read a state the company already changed: a
 * permission the company granted to the role of the target a minute ago would
 * still be invisible, and the actor would end the sessions of a person who
 * holds more than the actor does.
 *
 * This module reads the state from the rows, in ONE statement, and applies the
 * SAME rules as `checkRoleGrant`: it calls it with a reader of its snapshot, so
 * the order of the rules and the order of the levels of a permission are the
 * ones of `hasPermission` — the explicit row of the custom role decides first,
 * the explicit row of the role the custom role is based on decides second, and
 * the default of the system answers last.
 *
 * Two differences from the cache, both fail closed:
 *   - when one level carries several rows for one permission, the most
 *     restrictive row wins (the rule of requireFreshPermission, owner decision
 *     2026-12-13), where the cache kept the last row it happened to read;
 *   - a read that fails refuses the grant. It never answers on a guess.
 *
 * The matrix of the modules is not part of the grant check: `hasPermission`
 * does not read it either.
 */

import { sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  ROLE_PERMISSIONS,
  checkRoleGrant,
  type Permission,
  type RoleGrantActor,
  type RoleGrantHolds,
  type RoleGrantTarget,
} from './roles'

/** The code of a grant that could not be read from the rows. */
export const ROLE_GRANT_UNREADABLE = 'ROLE_GRANT_UNREADABLE'

/**
 * The answer of the fresh grant check: the grant is allowed, or it is refused
 * with the code of the refusal. `unreadable` tells a refusal that comes from a
 * failed read, so a caller may treat it as a fault of the database.
 */
export type FreshRoleGrantDecision =
  | { kind: 'allowed' }
  | { kind: 'refused'; code: string; reason: string; unreadable: boolean }

/** The state the decision is taken on, read in one statement. */
interface GrantSnapshot {
  /** The role the permissions of the actor are decided on. */
  actorEffectiveRole: string
  /** The role the permissions of the target are decided on. */
  targetEffectiveRole: string
  /** customRoleId -> permission key -> the most restrictive row of that key. */
  custom: Map<string, Map<string, boolean>>
  /** built-in role -> permission key -> the most restrictive row of that key. */
  role: Map<string, Map<string, boolean>>
}

/**
 * The state of the company the grant check reads, in ONE statement.
 *
 * The statement reads the base role of the custom role of the actor and of the
 * target, and every override row that applies to one of the two sides, so the
 * rows of the decision belong to the same instant of the database. The company
 * is the one of the transaction: an actor that names another company reads
 * nothing and the check refuses.
 *
 * @returns The snapshot, or null when the transaction carries no company
 */
async function readSnapshot(
  tx: TenantDb,
  actor: RoleGrantActor,
  target: RoleGrantTarget,
): Promise<GrantSnapshot | null> {
  const result = await tx.execute(sql`
    WITH ctx AS (
      SELECT nullif(current_setting('app.tenant_id', true), '')::uuid AS tenant_id
    ),
    p AS (
      SELECT ${actor.role}::text AS actor_role,
             ${actor.customRoleId ?? null}::uuid AS actor_custom_role_id,
             ${target.role}::text AS target_role,
             ${target.customRoleId ?? null}::uuid AS target_custom_role_id,
             ${actor.tenantId ?? null}::uuid AS tenant_id
    ),
    actor_custom AS (
      SELECT cr.base_role::text AS base_role
        FROM public.custom_roles cr
        JOIN ctx ON ctx.tenant_id = cr.tenant_id
        JOIN p ON cr.id = p.actor_custom_role_id
    ),
    target_custom AS (
      SELECT cr.base_role::text AS base_role
        FROM public.custom_roles cr
        JOIN ctx ON ctx.tenant_id = cr.tenant_id
        JOIN p ON cr.id = p.target_custom_role_id
    ),
    actor_effective AS (
      SELECT CASE
               WHEN p.actor_custom_role_id IS NULL THEN p.actor_role
               ELSE COALESCE((SELECT base_role FROM actor_custom), p.actor_role)
             END AS role
        FROM p
    ),
    target_effective AS (
      SELECT CASE
               WHEN p.target_custom_role_id IS NULL THEN p.target_role
               ELSE COALESCE((SELECT base_role FROM target_custom), p.target_role)
             END AS role
        FROM p
    ),
    overrides AS (
      SELECT ro.custom_role_id::text AS custom_role_id,
             ro.role::text AS role,
             ro.permission_key,
             ro.is_granted
        FROM public.role_permission_overrides ro
        JOIN ctx ON ctx.tenant_id = ro.tenant_id
        CROSS JOIN p
        CROSS JOIN actor_effective ae
        CROSS JOIN target_effective te
       WHERE (ro.role IS NULL AND ro.custom_role_id IN (p.actor_custom_role_id, p.target_custom_role_id))
          OR (ro.role IS NOT NULL AND (ro.role::text = ae.role OR ro.role::text = te.role))
    )
    SELECT
      (SELECT count(*)::int
         FROM ctx, p
        WHERE ctx.tenant_id IS NOT NULL
          AND (p.tenant_id IS NULL OR ctx.tenant_id = p.tenant_id)) AS has_tenant,
      (SELECT role FROM actor_effective) AS actor_effective_role,
      (SELECT role FROM target_effective) AS target_effective_role,
      o.custom_role_id,
      o.role,
      o.permission_key,
      o.is_granted
    FROM (SELECT 1) AS one
    LEFT JOIN overrides o ON TRUE
  `)

  const rows = (result as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? []
  const [first] = rows
  if (!first) return null
  if (Number(first.has_tenant ?? 0) === 0) return null

  const custom = new Map<string, Map<string, boolean>>()
  const role = new Map<string, Map<string, boolean>>()
  for (const row of rows) {
    const permissionKey = row.permission_key
    if (typeof permissionKey !== 'string') continue
    const isGranted = row.is_granted === true
    const customRoleId = typeof row.custom_role_id === 'string' ? row.custom_role_id : null
    const builtInRole = typeof row.role === 'string' ? row.role : null

    const levels = customRoleId ? custom : builtInRole ? role : null
    const level = customRoleId ?? builtInRole
    if (!levels || level === null) continue

    let bucket = levels.get(level)
    if (!bucket) {
      bucket = new Map<string, boolean>()
      levels.set(level, bucket)
    }
    // The most restrictive row of a level wins: a refusal is never undone by
    // a second row of the same level.
    bucket.set(permissionKey, bucket.has(permissionKey) ? bucket.get(permissionKey) === true && isGranted : isGranted)
  }

  return {
    actorEffectiveRole: typeof first.actor_effective_role === 'string' ? first.actor_effective_role : '',
    targetEffectiveRole: typeof first.target_effective_role === 'string' ? first.target_effective_role : '',
    custom,
    role,
  }
}

/** The key of one side of the check: the role of the row and its custom role. */
function sideKey(role: string, customRoleId: string | null): string {
  return `${role}\u0000${customRoleId ?? ''}`
}

/**
 * The reader of the snapshot, with the order of the levels of `hasPermission`
 * (src/lib/auth/roles.ts).
 *
 * A side the snapshot does not carry answers false: a reader that is asked for
 * a role it never read refuses the permission instead of guessing it.
 */
function holdsOf(
  snapshot: GrantSnapshot,
  actor: RoleGrantActor,
  target: RoleGrantTarget,
): RoleGrantHolds {
  const sides = new Map<string, string>([
    [sideKey(actor.role, actor.customRoleId ?? null), snapshot.actorEffectiveRole],
    [sideKey(target.role, target.customRoleId ?? null), snapshot.targetEffectiveRole],
  ])

  return (role, permission: Permission, _tenantId, customRoleId) => {
    if (!role) return false
    const id = customRoleId ?? null

    // The owner holds every permission and it cannot be overridden.
    if (role === 'owner' && !id) return true

    const effective = sides.get(sideKey(role, id))
    if (effective === undefined) return false

    // 1. The explicit row of the custom role decides alone.
    if (id) {
      const explicit = snapshot.custom.get(id)?.get(permission)
      if (explicit !== undefined) return explicit
    }

    // 2. The explicit row of the role the custom role is based on.
    const override = snapshot.role.get(effective)?.get(permission)
    if (override !== undefined) return override

    // 3. The default of the system.
    return (ROLE_PERMISSIONS[permission] as readonly string[]).includes(effective)
  }
}

/**
 * Answers whether the actor may hand out the role of the target, from the rows
 * of the company at the instant of the transaction, with no cache.
 *
 * @param tx - The tenant transaction of the request
 * @param actor - The person who acts, read from its locked row
 * @param target - The role that is handed out, read from its locked row
 * @returns The grant is allowed, or the typed reason it is refused
 */
async function freshGrant(
  tx: TenantDb,
  actor: RoleGrantActor,
  target: RoleGrantTarget,
): Promise<{ decision: FreshRoleGrantDecision; holds: RoleGrantHolds | null }> {
  let snapshot: GrantSnapshot | null
  try {
    snapshot = await readSnapshot(tx, actor, target)
  } catch {
    snapshot = null
  }

  if (!snapshot) {
    return {
      decision: {
        kind: 'refused',
        code: ROLE_GRANT_UNREADABLE,
        reason: 'The permissions of the company could not be read.',
        unreadable: true,
      },
      holds: null,
    }
  }

  const holds = holdsOf(snapshot, actor, target)
  const check = checkRoleGrant(actor, target, holds)
  return {
    decision: check.allowed ? { kind: 'allowed' } : { kind: 'refused', code: check.code, reason: check.message, unreadable: false },
    holds,
  }
}

export async function checkFreshRoleGrant(tx: TenantDb, actor: RoleGrantActor, target: RoleGrantTarget) {
  return (await freshGrant(tx, actor, target)).decision
}

export async function previewFreshRoleGrant(tx: TenantDb, actor: RoleGrantActor, target: RoleGrantTarget) {
  const { decision, holds } = await freshGrant(tx, actor, target)
  if (!holds || decision.kind !== 'allowed') return { decision, permissions: [] }
  const permissions = (Object.keys(ROLE_PERMISSIONS) as Permission[])
    .filter((permission) => holds(target.role, permission, actor.tenantId, target.customRoleId ?? null))
  return { decision, permissions }
}
