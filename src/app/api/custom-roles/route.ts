import { mayChangeStaffRole } from '@/lib/attendance/past-grants'
import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { userRoleEnum, customRoles, rolePermissionOverrides } from '@/lib/db/schema'
import { and, eq, isNotNull } from 'drizzle-orm'
import { ROLE_PERMISSIONS, OWNER_ONLY_PERMISSIONS, checkRoleGrant, type Permission } from '@/lib/auth/roles'
import { resolveActiveActor, grantActorOf, actorPermissionRefusal } from '@/lib/auth/actor'
import { invalidatePermissionCache } from '@/lib/auth/permission-cache'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody } from '@/lib/validation/helpers'
import { createCustomRoleSchema } from '@/lib/validation/schemas/role-permissions'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

// GET /api/custom-roles — List custom roles for tenant
export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const roles = await db.select().from(customRoles).where(eq(customRoles.tenantId, session.user.tenantId))

      // Fetch permissions for each custom role
      const allOverrides = await db.select().from(rolePermissionOverrides).where(
        and(eq(rolePermissionOverrides.tenantId, session.user.tenantId), isNotNull(rolePermissionOverrides.customRoleId))
      )

      const permsByRole: Record<string, Record<string, boolean>> = {}
      for (const o of allOverrides) {
        if (o.customRoleId) {
          if (!permsByRole[o.customRoleId]) permsByRole[o.customRoleId] = {}
          permsByRole[o.customRoleId][o.permissionKey] = o.isGranted
        }
      }

      return NextResponse.json(
        roles.map(r => ({
          ...r,
          permissions: permsByRole[r.id] || {},
        }))
      )
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/custom-roles', error)
    return NextResponse.json({ error: 'Failed to fetch custom roles' }, { status: 500 })
  }
}

// POST /api/custom-roles — Create a new custom role
export async function POST(request: Request) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError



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

      const parsed = await validateBody(request, createCustomRoleSchema)
      if (!parsed.success) return parsed.response
      const { name, baseRole, description, color, permissions } = parsed.data
      // Cannot base on owner
      if (baseRole !== undefined && !(userRoleEnum.enumValues as readonly string[]).includes(baseRole)) {
        return NextResponse.json({ error: 'Invalid role' }, { status: 400 })
      }
      if (baseRole === 'owner') {
        return NextResponse.json({ error: 'Cannot create custom roles based on owner' }, { status: 400 })
      }

      if (!await mayChangeStaffRole(db, session, { base: baseRole, creating: true }, permissions)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }

      // QA-021: a custom role may not carry a permission its author does not
      // hold, and its base role follows the same rule as a role assignment.
      const grant = checkRoleGrant(grantActorOf(actor, session.user.tenantId), {
        role: baseRole,
        permissions: permissions ?? null,
      })
      if (!grant.allowed) {
        return NextResponse.json({ error: grant.message, code: grant.code }, { status: 403 })
      }

      // Generate slug from name
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 50)
      if (!slug) {
        return NextResponse.json({ error: 'Invalid role name' }, { status: 400 })
      }

      // Check slug uniqueness (RLS scopes query)
      const existing = await db.query.customRoles.findFirst({
        where: and(eq(customRoles.tenantId, session.user.tenantId), eq(customRoles.slug, slug)),
      })
      if (existing) {
        return { error: 'A custom role with this name already exists' }
      }

      // Create the custom role
      const [role] = await db.insert(customRoles).values({
        tenantId: session.user.tenantId,
        name,
        slug,
        baseRole: baseRole as typeof customRoles.baseRole.enumValues[number],
        description: description || null,
        color: color || null,
        createdBy: session.user.id,
      }).returning()

      // Insert permission overrides if provided
      if (permissions && Object.keys(permissions).length > 0) {
        const allPermissions = Object.keys(ROLE_PERMISSIONS) as Permission[]
        const toInsert: Array<{
          tenantId: string
          customRoleId: string
          permissionKey: string
          isGranted: boolean
          updatedBy: string
        }> = []

        for (const [permKey, granted] of Object.entries(permissions)) {
          if (!allPermissions.includes(permKey as Permission)) continue
          // Block owner-only permissions
          if (granted && OWNER_ONLY_PERMISSIONS.includes(permKey as Permission)) continue

          toInsert.push({
            tenantId: session.user.tenantId,
            customRoleId: role.id,
            permissionKey: permKey,
            isGranted: granted,
            updatedBy: session.user.id,
          })
        }

        if (toInsert.length > 0) {
          await db.insert(rolePermissionOverrides).values(toInsert)
        }
      }

      return { role }
    })

    if (result instanceof NextResponse) return result
    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: 400 })
    }

    invalidatePermissionCache(session.user.tenantId)
    logAndBroadcast(session.user.tenantId, 'settings', 'updated', 'role-permissions', { userId: session.user.id, entityName: result.role.name })

    return NextResponse.json(result.role, { status: 201 })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/custom-roles', error)
    return NextResponse.json({ error: 'Failed to create custom role' }, { status: 500 })
  }
}
