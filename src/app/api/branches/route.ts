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
  hierarchyErrorResponse,
  isUniqueViolation,
  isValidTimeZone,
  lockHierarchy,
} from '@/lib/branches'
import { branchFilter, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

// GET the branches of the tenant with their activity and their assignment counts
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Station 1.9, section 6: the owner of the company reads the
    // branches, and so does a person who manages the staff AND works in
    // every branch of the company (the manager and the system manager of
    // decision D3). A person without the permission to manage the staff
    // reads nothing here.
    const tenantError = requirePermission(session, 'manageTenant')
    const staffError = tenantError ? requirePermission(session, 'manageUsers') : null
    if (staffError) return staffError

    const parsed = validateSearchParams(request, branchesListSchema)
    if (!parsed.success) return parsed.response
    const tenantId = session.user.tenantId

    return await withTenant(session, async (db) => {
      // The scope of the caller is loaded by the transaction. A person who
      // manages the staff but is limited to some branches may not read the
      // branches of the whole company.
      if (tenantError && scopeOf(session).mode !== 'company') {
        return NextResponse.json(
          {
            error: 'Only a company-wide user can read the branches of the company.',
            reason: 'SCOPE_EDIT_REQUIRES_COMPANY',
          },
          { status: 403 }
        )
      }

      // The scope of the caller, read inside the transaction that loaded
      // it (station 1.9b).
      const scope = scopeOf(session)

      const conditions = [eq(branches.tenantId, tenantId)]

      // Station 1.9b (F): a branch belongs to itself, so the branch of a row
      // of the branch list is its own id. A scoped person reads only the
      // branches of their scope; the rows of the other branches are absent.
      const scopedBranches = branchFilter(scope, branches.id)
      if (scopedBranches) conditions.push(scopedBranches)

      if (!parsed.data.includeInactive) {
        conditions.push(eq(branches.isActive, true))
      }

      // The counts carry the same filter as the rows they belong to (B10):
      // the counter of a stock location or of a register of another branch
      // is never read by a scoped person.
      const warehouseCounts = db
        .select({
          branchId: warehouses.branchId,
          count: sql<number>`count(*)::int`.as('warehouse_count'),
        })
        .from(warehouses)
        .where(and(
          eq(warehouses.tenantId, tenantId),
          isNotNull(warehouses.branchId),
          branchFilter(scope, warehouses.branchId),
        ))
        .groupBy(warehouses.branchId)
        .as('warehouse_counts')
      const profileCounts = db
        .select({
          branchId: posProfiles.branchId,
          count: sql<number>`count(*)::int`.as('pos_profile_count'),
        })
        .from(posProfiles)
        .where(and(
          eq(posProfiles.tenantId, tenantId),
          isNotNull(posProfiles.branchId),
          branchFilter(scope, posProfiles.branchId),
        ))
        .groupBy(posProfiles.branchId)
        .as('profile_counts')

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
          kitchenOutput: branches.kitchenOutput,
          timezone: branches.timezone,
          isDefault: branches.isDefault,
          isActive: branches.isActive,
          createdAt: branches.createdAt,
          updatedAt: branches.updatedAt,
          activityName: activities.name,
          activityNameAr: activities.nameAr,
          activityIsActive: activities.isActive,
          warehouseCount: warehouseCounts.count,
          posProfileCount: profileCounts.count,
        })
        .from(branches)
        .innerJoin(
          activities,
          and(eq(branches.activityId, activities.id), eq(branches.tenantId, activities.tenantId))
        )
        .leftJoin(warehouseCounts, eq(warehouseCounts.branchId, branches.id))
        .leftJoin(profileCounts, eq(profileCounts.branchId, branches.id))
        .where(and(...conditions))
        .orderBy(desc(branches.isDefault), asc(branches.name), asc(branches.id))

      return NextResponse.json(
        rows.map((row) => ({
          ...row,
          warehouseCount: row.warehouseCount ?? 0,
          posProfileCount: row.posProfileCount ?? 0,
        }))
      )
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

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

    const tenantId = session.user.tenantId

    let created: typeof branches.$inferSelect
    try {
      const outcome = await withTenantTransaction(session, async (db) => {
        // Station 1.9b: a screen with no branch dimension is a company screen:
        // a scoped person is refused before any read (B7, OD-3).
        requireCompanyScreen(scopeOf(session))
        const parsed = await validateBody(request, createBranchSchema)
        if (!parsed.success) return { kind: 'invalid' as const, response: parsed.response }
        const { activityId, name, nameAr, code, address, phone, timezone } = parsed.data
        if (timezone && !isValidTimeZone(timezone)) {
          return { kind: 'invalid' as const, response: NextResponse.json({ error: 'Invalid timezone' }, { status: 400 }) }
        }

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

      if (outcome.kind === 'invalid') return outcome.response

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
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/branches', error)
    return NextResponse.json({ error: 'Failed to create branch' }, { status: 500 })
  }
}
