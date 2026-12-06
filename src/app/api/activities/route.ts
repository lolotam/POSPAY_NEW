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

// GET the activities of the tenant (active ones unless includeInactive=true)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageTenant')
    if (permError) return permError

    const parsed = validateSearchParams(request, activitiesListSchema)
    if (!parsed.success) return parsed.response
    const tenantId = session.user.tenantId

    return await withTenant(tenantId, async (db) => {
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

    const parsed = await validateBody(request, createActivitySchema)
    if (!parsed.success) return parsed.response
    const { name, nameAr, businessType } = parsed.data
    const tenantId = session.user.tenantId

    let created: typeof activities.$inferSelect
    try {
      const outcome = await withTenantTransaction(tenantId, async (db) => {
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
    logError('api/activities', error)
    return NextResponse.json({ error: 'Failed to create activity' }, { status: 500 })
  }
}
