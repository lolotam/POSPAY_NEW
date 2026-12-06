import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { activities, branches, posProfiles, warehouses } from '@/lib/db/schema'
import { and, asc, desc, eq, isNotNull, sql } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { branchesListSchema, createBranchSchema } from '@/lib/validation/schemas/branches'
import {
  checkBranchAllowance,
  getActivity,
  hierarchyConflictResponse,
  isUniqueViolation,
  isValidTimeZone,
  lockHierarchy,
} from '@/lib/branches'

// GET the branches of the tenant with their activity and their assignment counts
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageTenant')
    if (permError) return permError

    const parsed = validateSearchParams(request, branchesListSchema)
    if (!parsed.success) return parsed.response
    const tenantId = session.user.tenantId

    return await withTenant(tenantId, async (db) => {
      const conditions = [eq(branches.tenantId, tenantId)]
      if (!parsed.data.includeInactive) {
        conditions.push(eq(branches.isActive, true))
      }

      const rows = await db
        .select({
          id: branches.id,
          tenantId: branches.tenantId,
          activityId: branches.activityId,
          name: branches.name,
          nameAr: branches.nameAr,
          code: branches.code,
          address: branches.address,
          phone: branches.phone,
          timezone: branches.timezone,
          isDefault: branches.isDefault,
          isActive: branches.isActive,
          createdAt: branches.createdAt,
          updatedAt: branches.updatedAt,
          activityName: activities.name,
          activityNameAr: activities.nameAr,
          activityIsActive: activities.isActive,
        })
        .from(branches)
        .innerJoin(
          activities,
          and(eq(branches.activityId, activities.id), eq(branches.tenantId, activities.tenantId))
        )
        .where(and(...conditions))
        .orderBy(desc(branches.isDefault), asc(branches.name), asc(branches.id))

      const warehouseCounts = await db
        .select({ branchId: warehouses.branchId, count: sql<number>`count(*)::int` })
        .from(warehouses)
        .where(and(eq(warehouses.tenantId, tenantId), isNotNull(warehouses.branchId)))
        .groupBy(warehouses.branchId)
      const profileCounts = await db
        .select({ branchId: posProfiles.branchId, count: sql<number>`count(*)::int` })
        .from(posProfiles)
        .where(and(eq(posProfiles.tenantId, tenantId), isNotNull(posProfiles.branchId)))
        .groupBy(posProfiles.branchId)

      const warehouseCountByBranch = new Map(
        warehouseCounts.map((row) => [row.branchId, Number(row.count)])
      )
      const profileCountByBranch = new Map(
        profileCounts.map((row) => [row.branchId, Number(row.count)])
      )

      return NextResponse.json(
        rows.map((row) => ({
          ...row,
          warehouseCount: warehouseCountByBranch.get(row.id) ?? 0,
          posProfileCount: profileCountByBranch.get(row.id) ?? 0,
        }))
      )
    })
  } catch (error) {
    logError('api/branches', error)
    return NextResponse.json({ error: 'Failed to fetch branches' }, { status: 500 })
  }
}

// POST create a new branch
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageTenant')
    if (permError) return permError

    const parsed = await validateBody(request, createBranchSchema)
    if (!parsed.success) return parsed.response
    const { activityId, name, nameAr, code, address, phone, timezone } = parsed.data
    const tenantId = session.user.tenantId

    if (timezone && !isValidTimeZone(timezone)) {
      return NextResponse.json({ error: 'Invalid timezone' }, { status: 400 })
    }

    let created: typeof branches.$inferSelect
    try {
      const outcome = await withTenantTransaction(tenantId, async (db) => {
        // The hierarchy lock comes first: the default of the tenant and the
        // code uniqueness are read under it.
        await lockHierarchy(db, tenantId)

        const activity = await getActivity(db, tenantId, activityId)
        if (!activity) {
          return { kind: 'notFound' as const }
        }
        if (!activity.isActive) {
          return {
            kind: 'conflict' as const,
            reason: 'ACTIVITY_INACTIVE' as const,
            message: 'A branch needs an active activity.',
          }
        }

        await checkBranchAllowance(db, tenantId)

        const existing = await db
          .select({ id: branches.id })
          .from(branches)
          .where(and(eq(branches.tenantId, tenantId), eq(branches.code, code)))
          .limit(1)
        if (existing.length > 0) {
          return {
            kind: 'conflict' as const,
            reason: 'BRANCH_CODE_TAKEN' as const,
            message: 'A branch with this code already exists.',
          }
        }

        const [row] = await db
          .insert(branches)
          .values({
            tenantId,
            activityId,
            name,
            nameAr: nameAr?.trim() || null,
            code,
            address: address?.trim() || null,
            phone: phone?.trim() || null,
            timezone: timezone?.trim() || null,
            isDefault: false,
            isActive: true,
          })
          .returning()

        return { kind: 'created' as const, row }
      })

      if (outcome.kind === 'notFound') {
        return NextResponse.json({ error: 'Activity not found' }, { status: 404 })
      }
      if (outcome.kind === 'conflict') {
        return hierarchyConflictResponse(outcome.reason, outcome.message)
      }
      created = outcome.row
    } catch (error) {
      // The database settles concurrent duplicates per tenant.
      if (isUniqueViolation(error, 'branches_tenant_id_code_key')) {
        return hierarchyConflictResponse(
          'BRANCH_CODE_TAKEN',
          'A branch with this code already exists.'
        )
      }
      throw error
    }

    logAndBroadcast(tenantId, 'branch', 'created', created.id)

    return NextResponse.json(created, { status: 201 })
  } catch (error) {
    logError('api/branches', error)
    return NextResponse.json({ error: 'Failed to create branch' }, { status: 500 })
  }
}
