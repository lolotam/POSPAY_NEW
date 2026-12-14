/**
 * POSPAY #6b: the end of the sessions of a person.
 *
 * `users.session_version` is the number every session of a person is bound to:
 * the jwt callback compares it for equality at every refresh, so a statement
 * that raises it ends every session that was opened before it, whatever the
 * `iat` of the cookie. This module carries the two halves of that write:
 *
 *   - the statement that raises the version, which always runs in the SAME
 *     transaction as the write it belongs to;
 *   - the notice that closes the live WebSocket and SSE connections of the
 *     people whose version rose, which always runs AFTER the commit, so a
 *     connection is never closed for a write that was rolled back.
 *
 * The heartbeat of the WebSocket server reads the version again (B23 sweep), so
 * a connection that was registered after the notice is closed as well.
 */

import { and, eq, isNull, or, sql, type SQL } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { notifyUserScopeChanged } from '@/lib/websocket/broadcast'

/** The roles the column of a person carries. */
type UserRole = typeof users.role.enumValues[number]

/** A person whose sessions were ended by a write. */
export interface EndedSessions {
  tenantId: string
  userId: string
}

/** The value a statement sets to raise the version of the sessions by one. */
export const raiseSessionVersion = sql`${users.sessionVersion} + 1`

/**
 * Raises the version of the sessions of every person a predicate reaches, in
 * the transaction of the caller, and answers the people it reached.
 */
export async function endSessionsWhere(
  db: TenantDb,
  where: SQL | undefined,
): Promise<EndedSessions[]> {
  const rows = await db
    .update(users)
    .set({ sessionVersion: raiseSessionVersion })
    .where(where)
    .returning({ tenantId: users.tenantId, userId: users.id })
  return rows
}

/** The people of a company who hold a custom role. */
export function peopleOfCustomRole(tenantId: string, customRoleId: string): SQL {
  return and(eq(users.tenantId, tenantId), eq(users.customRoleId, customRoleId)) as SQL
}

/**
 * The people of a company a change of a built-in role reaches: the people of
 * the role itself, and the people whose custom role is based on it, whose
 * permissions fall back to that role when the custom role carries no row.
 */
export function peopleOfBuiltInRole(tenantId: string, role: string): SQL {
  return or(
    and(eq(users.tenantId, tenantId), eq(users.role, role as UserRole), isNull(users.customRoleId)),
    sql`${users.tenantId} = ${tenantId} AND ${users.customRoleId} IN (
      SELECT id FROM custom_roles WHERE tenant_id = ${tenantId} AND base_role::text = ${role}
    )`,
  ) as SQL
}

/**
 * The people of a company whose row carries a role: the matrix of the modules
 * is read with the role of the row, whatever custom role the person holds.
 */
export function peopleWithRole(tenantId: string, role: string): SQL {
  return and(eq(users.tenantId, tenantId), eq(users.role, role as UserRole)) as SQL
}

/**
 * True when two sets of stored permission overrides carry exactly the same rows.
 *
 * A key that is present in one set and absent in the other is a change, even
 * when the row says "not granted": the absence of a row falls back to the
 * default of the role, so a row that denies a permission the role has by
 * default is a real change of what the sessions may claim.
 */
export function samePermissionSet(
  a: Record<string, boolean>,
  b: Record<string, boolean>,
): boolean {
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!(key in a) || !(key in b)) return false
    if (a[key] !== b[key]) return false
  }
  return true
}

/**
 * Tells the live connections of every person of the list that their sessions
 * are over. It runs after the commit of the write that raised the version.
 */
export function notifySessionsEnded(rows: EndedSessions[]): void {
  const seen = new Set<string>()
  for (const row of rows) {
    const key = `${row.tenantId}:${row.userId}`
    if (seen.has(key)) continue
    seen.add(key)
    notifyUserScopeChanged(row.tenantId, row.userId, 'disconnect')
  }
}
