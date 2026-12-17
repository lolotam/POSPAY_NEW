import { mayChangeStaffRole } from '@/lib/attendance/past-grants'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { userRoleEnum, customRoles, rolePermissionOverrides, users } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { requirePermission, ROLE_PERMISSIONS, OWNER_ONLY_PERMISSIONS, checkRoleGrant, type Permission } from '@/lib/auth/roles'
import { resolveActiveActor, grantActorOf, actorPermissionRefusal } from '@/lib/auth/actor'
import { invalidatePermissionCache } from '@/lib/auth/permission-cache'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateCustomRoleSchema } from '@/lib/validation/schemas/role-permissions'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { endSessionsWhere, notifySessionsEnded, peopleOfCustomRole, samePermissionSet } from '@/lib/auth/session-bump'

// PUT /api/custom-roles/[id] — Update a custom role
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const result = await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // QA-021 (fix round 2): the guard of the operation and the grant check
      // both read the ACTIVE row of the caller in this company inside the
      // transaction, never the role the session was signed with.
      const actor = await resolveActiveActor(db, session)
      if (!actor) {
        return NextResponse.json({ error: 'Only a staff user of the company may define a role' }, { status: 403 })
      }
      const permError = actorPermissionRefusal(actor, session.user.tenantId, 'manageTenant')
      if (permError) return permError

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, updateCustomRoleSchema)
      if (!parsed.success) return parsed.response
      const { name, baseRole, description, color, isActive, permissions } = parsed.data
      if (baseRole !== undefined && !(userRoleEnum.enumValues as readonly string[]).includes(baseRole)) {
        return NextResponse.json({ error: 'Invalid role' }, { status: 400 })
      }
      if (baseRole === 'owner') {
        return NextResponse.json({ error: 'Cannot base custom roles on owner' }, { status: 400 })
      }

      // S-18 (round 3): the row of the role is locked before anything is read
      // from it. Every writer of this role takes the same lock, so the state the
      // decision of the bump is taken on is the state the write runs on.
      const [existing] = await db
        .select()
        .from(customRoles)
        .where(and(eq(customRoles.tenantId, session.user.tenantId), eq(customRoles.id, id)))
        .for('update')
      if (!existing) return { error: 'Custom role not found', status: 404 }

      // QA-021: the role the update would leave behind is checked as a whole
      // (base role + the overrides it would carry), before anything is written.
      const resultingBaseRole = baseRole ?? existing.baseRole
      if (!await mayChangeStaffRole(db, session, { base: resultingBaseRole, previous: existing.baseRole, id,
        activationChanged: isActive !== undefined && isActive !== existing.isActive }, permissions)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
      // The overrides the role carries now. The grant check needs the permissions
      // the update would leave behind, and the sessions of the people who hold the
      // role end only when this write really changes them (#6b).
      const currentOverrides = await db
        .select({
          permissionKey: rolePermissionOverrides.permissionKey,
          isGranted: rolePermissionOverrides.isGranted,
        })
        .from(rolePermissionOverrides)
        .where(and(eq(rolePermissionOverrides.tenantId, session.user.tenantId), eq(rolePermissionOverrides.customRoleId, id)))
      const currentPermissions: Record<string, boolean> = Object.fromEntries(
        currentOverrides.map((o) => [o.permissionKey, o.isGranted])
      )
      const resultingPermissions: Record<string, boolean> = permissions ?? currentPermissions
      const grant = checkRoleGrant(grantActorOf(actor, session.user.tenantId), {
        role: resultingBaseRole,
        permissions: resultingPermissions,
      })
      if (!grant.allowed) {
        return NextResponse.json({ error: grant.message, code: grant.code }, { status: 403 })
      }

      // Build update data
      const updateData: Record<string, unknown> = { updatedAt: new Date() }
      if (name !== undefined) {
        updateData.name = name
        updateData.slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 50)
      }
      if (baseRole !== undefined) updateData.baseRole = baseRole
      if (description !== undefined) updateData.description = description
      if (color !== undefined) updateData.color = color
      if (isActive !== undefined) updateData.isActive = isActive

      // The overrides this write would leave behind: only the keys the route
      // keeps (a known permission, and never an owner-only one that is granted).
      const allPermissions = Object.keys(ROLE_PERMISSIONS) as Permission[]
      const toInsert: Array<{
        tenantId: string
        customRoleId: string
        permissionKey: string
        isGranted: boolean
        updatedBy: string
      }> = []

      if (permissions !== undefined) {
        for (const [permKey, granted] of Object.entries(permissions)) {
          if (!allPermissions.includes(permKey as Permission)) continue
          if (granted && OWNER_ONLY_PERMISSIONS.includes(permKey as Permission)) continue

          toInsert.push({
            tenantId: session.user.tenantId,
            customRoleId: id,
            permissionKey: permKey,
            isGranted: granted,
            updatedBy: session.user.id,
          })
        }
      }

      const [updated] = await db.update(customRoles)
        .set(updateData)
        .where(and(eq(customRoles.tenantId, session.user.tenantId), eq(customRoles.id, id)))
        .returning()

      // Update permissions if provided. S-18 (round 3): the permissions are
      // compared from the rows the delete really removed and the rows the insert
      // really wrote, never from the read above. A request that commits between
      // that read and these writes leaves rows the delete removes, and those rows
      // are part of the change.
      let removedPermissions = currentPermissions
      let nextPermissions = currentPermissions
      if (permissions !== undefined) {
        const removed = await db
          .delete(rolePermissionOverrides)
          .where(and(eq(rolePermissionOverrides.tenantId, session.user.tenantId), eq(rolePermissionOverrides.customRoleId, id)))
          .returning({
            permissionKey: rolePermissionOverrides.permissionKey,
            isGranted: rolePermissionOverrides.isGranted,
          })
        removedPermissions = Object.fromEntries(
          removed.map((row) => [row.permissionKey, row.isGranted])
        )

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
        nextPermissions = Object.fromEntries(
          inserted.map((row) => [row.permissionKey, row.isGranted])
        )
      }

      // What the sessions of the people who hold the role may claim changes only
      // when the permissions, the base role or the state of the role changes. A
      // name, a colour or a description is not part of a session. The base role
      // and the state come from the locked row above.
      const claimsChanged =
        !samePermissionSet(removedPermissions, nextPermissions) ||
        (baseRole !== undefined && baseRole !== existing.baseRole) ||
        (isActive !== undefined && isActive !== existing.isActive)

      // A real change ends every session of every person who holds the role, in
      // the SAME transaction as the write.
      const ended = claimsChanged
        ? await endSessionsWhere(db, peopleOfCustomRole(session.user.tenantId, id))
        : []

      return { role: updated, ended }
    })

    if (result instanceof NextResponse) return result
    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: (result as { status?: number }).status || 400 })
    }

    invalidatePermissionCache(session.user.tenantId)
    // The live connections of the people whose sessions ended close after the commit.
    notifySessionsEnded(result.ended)
    logAndBroadcast(session.user.tenantId, 'settings', 'updated', 'role-permissions', { userId: session.user.id })

    return NextResponse.json(result.role)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/custom-roles/[id]', error)
    return NextResponse.json({ error: 'Failed to update custom role' }, { status: 500 })
  }
}

// DELETE /api/custom-roles/[id] — Delete a custom role
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageTenant')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    const result = await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // Check role exists
      const [existing] = await db.select({ baseRole: customRoles.baseRole }).from(customRoles)
        .where(and(eq(customRoles.tenantId, session.user.tenantId), eq(customRoles.id, id))).for('update')
      if (!existing) return { error: 'Custom role not found', status: 404 }

      if (!await mayChangeStaffRole(db, session, { base: existing.baseRole, id }, undefined)) {
        return { error: 'Forbidden', status: 403 }
      }

      // Check no users are assigned to this custom role
      const assignedUser = await db.query.users.findFirst({
        where: and(eq(users.tenantId, session.user.tenantId), eq(users.customRoleId, id)),
        columns: { id: true },
      })
      if (assignedUser) {
        return { error: 'Cannot delete a custom role that has users assigned to it. Reassign users first.' }
      }

      // Delete permission overrides (CASCADE should handle this, but be explicit)
      await db.delete(rolePermissionOverrides).where(
        and(eq(rolePermissionOverrides.tenantId, session.user.tenantId), eq(rolePermissionOverrides.customRoleId, id))
      )

      // Delete the custom role
      await db.delete(customRoles).where(and(eq(customRoles.tenantId, session.user.tenantId), eq(customRoles.id, id)))

      return { success: true }
    })

    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: (result as { status?: number }).status || 400 })
    }

    invalidatePermissionCache(session.user.tenantId)
    logAndBroadcast(session.user.tenantId, 'settings', 'updated', 'role-permissions', { userId: session.user.id })

    return NextResponse.json({ success: true })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/custom-roles/[id]', error)
    return NextResponse.json({ error: 'Failed to delete custom role' }, { status: 500 })
  }
}
