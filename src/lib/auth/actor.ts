import { NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import type { CompanySession } from '@/lib/auth'
import { users } from '@/lib/db/schema'
import {
  hasPermission,
  type Permission,
  type RoleGrantActor,
} from './roles'

/**
 * The row of the person who acts in the company (QA-021, fix round 2).
 *
 * The session carries the role the JWT was signed with, which can be older
 * than the role of the person, so neither the guard of an operation nor the
 * grant check may read it. Both read this row instead: the ACTIVE row of the
 * caller in the company of the session, inside the tenant transaction.
 *
 * The session may carry the id of the account instead of the id of the person
 * of the company (src/lib/auth/resolve-user.ts), so the row is looked up by
 * the id first and by the account after it.
 */
export interface ActiveActor {
  id: string
  role: string
  customRoleId: string | null
}

export async function resolveActiveActor(
  db: TenantDb,
  session: CompanySession,
  options: { lock?: boolean } = {}
): Promise<ActiveActor | null> {
  const tenantId = session.user.tenantId
  const columns = { id: users.id, role: users.role, customRoleId: users.customRoleId }

  // A write that must not run on a row that changed after the check takes the row
  // of the actor with FOR UPDATE: no other transaction can change the role or the
  // state of the actor between the check and the write.
  const byIdQuery = db
    .select(columns)
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, session.user.id), eq(users.isActive, true)))
    .limit(1)
  const [byId] = await (options.lock ? byIdQuery.for('update') : byIdQuery)
  if (byId) return byId

  const accountId = session.user.accountId
  if (!accountId) return null

  const byAccountQuery = db
    .select(columns)
    .from(users)
    .where(
      and(eq(users.tenantId, tenantId), eq(users.accountId, accountId), eq(users.isActive, true))
    )
    .limit(1)
  const [byAccount] = await (options.lock ? byAccountQuery.for('update') : byAccountQuery)
  return byAccount ?? null
}

/** The actor of a grant check, built from the row of the caller. */
export function grantActorOf(actor: ActiveActor, tenantId: string): RoleGrantActor {
  return { role: actor.role, tenantId, customRoleId: actor.customRoleId }
}

/**
 * The refusal of an operation the actor may not run, read from the row of the
 * actor and not from the session. Null when the actor holds the permission.
 */
export function actorPermissionRefusal(
  actor: ActiveActor,
  tenantId: string,
  permission: Permission
): NextResponse | null {
  if (hasPermission(actor.role, permission, tenantId, actor.customRoleId)) return null
  return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 })
}
