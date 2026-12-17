import { mayChangeStaffRole } from '@/lib/attendance/past-grants'
import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { userRoleEnum, rolePermissionOverrides } from '@/lib/db/schema'
import { eq, and, sql } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { invalidatePermissionCache } from '@/lib/auth/permission-cache'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { resetRolePermissionsSchema } from '@/lib/validation/schemas/role-permissions'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { endSessionsWhere, notifySessionsEnded, peopleOfBuiltInRole } from '@/lib/auth/session-bump'

// POST /api/role-permissions/reset — Reset a role's permissions to system defaults
export async function POST(request: Request) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageTenant')
    if (permError) return permError

    const outcome = await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = await validateBody(request, resetRolePermissionsSchema)
      if (!parsed.success) return { error: parsed.response }

      const { role } = parsed.data

      if (!(userRoleEnum.enumValues as readonly string[]).includes(role)) {
        return { error: NextResponse.json({ error: 'Invalid role' }, { status: 400 }) }
      }
      if (role === 'owner') {
        return { error: NextResponse.json({ error: 'Owner permissions cannot be modified' }, { status: 400 }) }
      }

      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${'role-permissions:' + session.user.tenantId + ':' + role}, 0))`)
      if (!await mayChangeStaffRole(db, session, { base: role }, undefined)) {
        return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
      }

      const removed = await db
        .delete(rolePermissionOverrides)
        .where(
          and(
            eq(rolePermissionOverrides.tenantId, session.user.tenantId),
            eq(rolePermissionOverrides.role, role as typeof rolePermissionOverrides.role.enumValues[number]),
          )
        )
        .returning({ id: rolePermissionOverrides.id })

      // A reset that removes nothing is not a change: nothing ends. A reset that
      // removes overrides ends every session of the people the role reaches, in
      // the SAME transaction as the delete.
      const ended =
        removed.length > 0
          ? await endSessionsWhere(db, peopleOfBuiltInRole(session.user.tenantId, role))
          : []

      return { ok: true, ended }
    })

    if ('error' in outcome) return outcome.error

    invalidatePermissionCache(session.user.tenantId)
    // The live connections of the people whose sessions ended close after the commit.
    notifySessionsEnded(outcome.ended)
    logAndBroadcast(session.user.tenantId, 'settings', 'updated', 'role-permissions', { userId: session.user.id })

    return NextResponse.json({ success: true })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/role-permissions/reset', error)
    return NextResponse.json({ error: 'Failed to reset role permissions' }, { status: 500 })
  }
}
