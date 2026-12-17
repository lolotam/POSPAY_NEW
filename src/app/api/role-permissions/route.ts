import { mayChangeStaffRole } from '@/lib/attendance/past-grants'
import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { userRoleEnum, rolePermissionOverrides, customRoles } from '@/lib/db/schema'
import { eq, and, isNotNull, sql } from 'drizzle-orm'
import { requirePermission, ROLE_PERMISSIONS, OWNER_ONLY_PERMISSIONS, type Permission } from '@/lib/auth/roles'
import { invalidatePermissionCache } from '@/lib/auth/permission-cache'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { updateRolePermissionsSchema } from '@/lib/validation/schemas/role-permissions'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { endSessionsWhere, notifySessionsEnded, peopleOfBuiltInRole, samePermissionSet } from '@/lib/auth/session-bump'

// GET /api/role-permissions — List all overrides for the tenant
export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageTenant')
    if (permError) return permError

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const [overrides, roles] = await Promise.all([
        db.select().from(rolePermissionOverrides).where(
          and(eq(rolePermissionOverrides.tenantId, session.user.tenantId), isNotNull(rolePermissionOverrides.role))
        ),
        db.select().from(customRoles).where(eq(customRoles.tenantId, session.user.tenantId)),
      ])

      // Group overrides by role
      const builtinOverrides: Record<string, Record<string, boolean>> = {}
      for (const o of overrides) {
        if (o.role) {
          if (!builtinOverrides[o.role]) builtinOverrides[o.role] = {}
          builtinOverrides[o.role][o.permissionKey] = o.isGranted
        }
      }

      // Get custom role overrides
      const customRoleOverrides = await db.select().from(rolePermissionOverrides).where(
        and(eq(rolePermissionOverrides.tenantId, session.user.tenantId), isNotNull(rolePermissionOverrides.customRoleId))
      )

      const customRolePerms: Record<string, Record<string, boolean>> = {}
      for (const o of customRoleOverrides) {
        if (o.customRoleId) {
          if (!customRolePerms[o.customRoleId]) customRolePerms[o.customRoleId] = {}
          customRolePerms[o.customRoleId][o.permissionKey] = o.isGranted
        }
      }

      return NextResponse.json({
        builtinOverrides,
        customRoles: roles.map(r => ({
          ...r,
          permissions: customRolePerms[r.id] || {},
        })),
        systemDefaults: ROLE_PERMISSIONS,
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/role-permissions', error)
    return NextResponse.json({ error: 'Failed to fetch role permissions' }, { status: 500 })
  }
}

// PUT /api/role-permissions — Bulk upsert overrides for a built-in role
export async function PUT(request: Request) {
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

      const parsed = await validateBody(request, updateRolePermissionsSchema)
      if (!parsed.success) return { error: parsed.response }

      const { role, overrides } = parsed.data

      // Cannot modify owner permissions
      if (!(userRoleEnum.enumValues as readonly string[]).includes(role)) {
        return { error: NextResponse.json({ error: 'Invalid role' }, { status: 400 }) }
      }
      if (role === 'owner') {
        return { error: NextResponse.json({ error: 'Owner permissions cannot be modified' }, { status: 400 }) }
      }

      // Validate permission keys
      const allPermissions = Object.keys(ROLE_PERMISSIONS) as Permission[]
      for (const key of Object.keys(overrides)) {
        if (!allPermissions.includes(key as Permission)) {
          return { error: NextResponse.json({ error: `Invalid permission: ${key}` }, { status: 400 }) }
        }
        // Cannot grant owner-only permissions to non-owner roles
        if (overrides[key] === true && OWNER_ONLY_PERMISSIONS.includes(key as Permission)) {
          return { error: NextResponse.json({ error: `Permission "${key}" can only be assigned to owners` }, { status: 400 }) }
        }
      }

      // S-18 (round 3): the writers of the overrides of one role of one company
      // are serialized, so the delete and the insert below never collide on the
      // unique index of the table and the rows they answer are the rows of this
      // write.
      await db.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`role-permissions:${session.user.tenantId}:${role}`}, 0))`
      )

      if (!await mayChangeStaffRole(db, session, { base: role }, overrides)) {
        return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
      }

      // Delete existing overrides for this role. S-18 (round 3): the rows the
      // delete really removes are the state this write runs on. The decision of
      // the bump is taken on them and on the rows the insert really writes, never
      // on a read that ran before the writes: a request that commits between a
      // read and a write would be written back without ending the sessions it
      // reached.
      const removed = await db
        .delete(rolePermissionOverrides)
        .where(
          and(
            eq(rolePermissionOverrides.tenantId, session.user.tenantId),
            eq(rolePermissionOverrides.role, role as typeof rolePermissionOverrides.role.enumValues[number]),
          )
        )
        .returning({
          permissionKey: rolePermissionOverrides.permissionKey,
          isGranted: rolePermissionOverrides.isGranted,
        })

      // An explicit past-correction denial also overrides personal access.
      // Insert new overrides (only where they differ from system defaults)
      const systemDefaults = ROLE_PERMISSIONS as Record<string, readonly string[]>
      const toInsert: Array<{
        tenantId: string
        role: typeof rolePermissionOverrides.role.enumValues[number]
        permissionKey: string
        isGranted: boolean
        updatedBy: string
      }> = []

      for (const [permKey, granted] of Object.entries(overrides)) {
        const systemDefault = systemDefaults[permKey]?.includes(role) ?? false
        if (['correctPastAttendance', 'approveLeaveOvertime', 'manageLeaveBalances'].includes(permKey) || granted !== systemDefault) {
          toInsert.push({
            tenantId: session.user.tenantId,
            role: role as typeof rolePermissionOverrides.role.enumValues[number],
            permissionKey: permKey,
            isGranted: granted,
            updatedBy: session.user.id,
          })
        }
      }

      const inserted =
        toInsert.length > 0
          ? await db
              .insert(rolePermissionOverrides)
              .values(toInsert)
              .returning({
                permissionKey: rolePermissionOverrides.permissionKey,
                isGranted: rolePermissionOverrides.isGranted,
              })
          : []

      const removedPermissions: Record<string, boolean> = Object.fromEntries(
        removed.map((row) => [row.permissionKey, row.isGranted])
      )
      // Only the overrides that differ from the system defaults are stored, so
      // they are the ones the sessions of the people carry.
      const nextPermissions: Record<string, boolean> = Object.fromEntries(
        inserted.map((row) => [row.permissionKey, row.isGranted])
      )
      // A real change ends every session of the people the role reaches, in the
      // SAME transaction as the write: the people of the role itself, and the
      // people whose custom role falls back to it.
      const ended = samePermissionSet(removedPermissions, nextPermissions)
        ? []
        : await endSessionsWhere(db, peopleOfBuiltInRole(session.user.tenantId, role))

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

    logError('api/role-permissions', error)
    return NextResponse.json({ error: 'Failed to update role permissions' }, { status: 500 })
  }
}
