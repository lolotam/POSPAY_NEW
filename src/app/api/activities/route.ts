import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { activities } from '@/lib/db/schema'
import { and, asc, desc, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { activitiesListSchema, createActivitySchema } from '@/lib/validation/schemas/branches'
import { hierarchyConflictResponse, isUniqueViolation, lockHierarchy } from '@/lib/branches'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

// GET the activities of the tenant (active ones unless includeInactive=true)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Station 1.9, section 6: the owner of the company reads the
    // activities, and so does a person who manages the staff AND works in
    // every branch of the company (the manager and the system manager of
    // decision D3). A person without the permission to manage the staff
    // reads nothing here.
    const tenantError = requirePermission(session, 'manageTenant')
    const staffError = tenantError ? requirePermission(session, 'manageUsers') : null
    if (staffError) return staffError

    const parsed = validateSearchParams(request, activitiesListSchema)
    if (!parsed.success) return parsed.response
    const tenantId = session.user.tenantId

    return await withTenant(session, async (db) => {
      // The scope of the caller is loaded by the transaction. A person who
      // manages the staff but is limited to some branches may not read the
      // activities of the whole company.
      if (tenantError && scopeOf(session).mode !== 'company') {
        return NextResponse.json(
          {
            error: 'Only a company-wide user can read the activities of the company.',
            reason: 'SCOPE_EDIT_REQUIRES_COMPANY',
          },
          { status: 403 }
        )
      }

      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const conditions = [eq(activities.tenantId, tenantId)]
      if (!parsed.data.includeInactive) {
        conditions.push(eq(activities.isActive, true))
      }

      const rows = await db
        .select({
          id: activities.id,
          tenantId: activities.tenantId,
          name: activities.name,
          nameAr: activities.nameAr,
          businessType: activities.businessType,
          isDefault: activities.isDefault,
          isActive: activities.isActive,
          createdAt: activities.createdAt,
          updatedAt: activities.updatedAt,
        })
        .from(activities)
        .where(and(...conditions))
        .orderBy(desc(activities.isDefault), asc(activities.name), asc(activities.id))

      return NextResponse.json(rows)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/activities', error)
    return NextResponse.json({ error: 'Failed to fetch activities' }, { status: 500 })
  }
}

// POST create a new activity
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageTenant')
    if (permError) return permError

    const tenantId = session.user.tenantId

    let created: typeof activities.$inferSelect
    try {
      const outcome = await withTenantTransaction(session, async (db) => {
        // Station 1.9b: a screen with no branch dimension is a company screen:
        // a scoped person is refused before any read (B7, OD-3).
        requireCompanyScreen(scopeOf(session))
        const parsed = await validateBody(request, createActivitySchema)
        if (!parsed.success) return { kind: 'invalid' as const, response: parsed.response }
        const { name, nameAr, businessType } = parsed.data

        // The hierarchy lock comes first: the default of the tenant and the
        // uniqueness of the name are read under it.
        await lockHierarchy(db, tenantId)

        const existing = await db
          .select({ id: activities.id })
          .from(activities)
          .where(and(eq(activities.tenantId, tenantId), eq(activities.name, name)))
          .limit(1)
        if (existing.length > 0) {
          return {
            kind: 'conflict' as const,
            reason: 'ACTIVITY_NAME_TAKEN' as const,
            message: 'An activity with this name already exists.',
          }
        }

        const [created] = await db
          .insert(activities)
          .values({
            tenantId,
            name,
            nameAr: nameAr?.trim() || null,
            businessType,
            isDefault: false,
            isActive: true,
          })
          .returning()

        return { kind: 'created' as const, row: created }
      })

      if (outcome.kind === 'invalid') return outcome.response

      if (outcome.kind === 'conflict') {
        return hierarchyConflictResponse(outcome.reason, outcome.message)
      }
      created = outcome.row
    } catch (error) {
      // The database settles concurrent duplicates per tenant.
      if (isUniqueViolation(error, 'activities_tenant_id_name_key')) {
        return hierarchyConflictResponse(
          'ACTIVITY_NAME_TAKEN',
          'An activity with this name already exists.'
        )
      }
      throw error
    }

    logAndBroadcast(tenantId, 'activity', 'created', created.id)

    return NextResponse.json(created, { status: 201 })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/activities', error)
    return NextResponse.json({ error: 'Failed to create activity' }, { status: 500 })
  }
}
