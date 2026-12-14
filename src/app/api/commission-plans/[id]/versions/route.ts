import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { commissionPlans, commissionPlanVersions, users } from '@/lib/db/schema'
import { and, desc, eq, sql } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams, validateSearchParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import {
  commissionPlanVersionsListSchema,
  createCommissionPlanVersionSchema,
} from '@/lib/validation/schemas/commissions'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { commissionErrorResponse, freezePlanScope, planInvalidResponse } from '@/lib/commissions/rules'
import { isUniqueViolation } from '@/lib/branches/errors'
import { isActiveTenantStaff } from '@/lib/commissions/staff'
import { lockStaffRows } from '@/lib/commissions/versions'
import { acquireSalonRuleLock } from '@/lib/commissions/posting-rules'
import type { TenantDb } from '@/lib/db/tenant-context'

// The versions of a plan (station 4.4).
//
// A version is the assignment of a plan to a staff member from a date, with
// the body of the plan frozen at the moment of the assignment. A version that
// is in effect is never edited: the route offers no PUT and no DELETE, and a
// change is a new version with a later date.
//
// The sequence number of a version is the sequence of the staff member: the
// unique key of the table is (tenant, user, version), so the numbers of a
// staff member never repeat, whatever the plan they belong to.

// GET the versions of a plan.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageCommissions')
    if (permError) return permError

    return await withTenant(session, async (db) => {
      requireCompanyScreen(scopeOf(session))

      // The plans are the commission engine of the salon: a company of
      // another business type gets 404, so the route does not disclose that
      // it exists. The refusal comes after the refusals of the person (403)
      // and before the body of the request (400).
      const businessRefusal = requireSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      // The body of the request is read after the refusals of the person and
      // of the business type.
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const queryParsed = validateSearchParams(request, commissionPlanVersionsListSchema)
      if (!queryParsed.success) return queryParsed.response
      const { page, pageSize, all, userId } = queryParsed.data

      // The company of the plan is named in the read, and not only in the
      // RLS: a plan of another company must never be read.
      const plan = await db.query.commissionPlans.findFirst({
        where: and(
          eq(commissionPlans.tenantId, session.user.tenantId),
          eq(commissionPlans.id, id),
        ),
      })
      if (!plan) {
        return commissionErrorResponse(
          'COMMISSION_PLAN_NOT_FOUND',
          'The commission plan does not exist',
          404,
        )
      }

      const conditions = [
        eq(commissionPlanVersions.tenantId, session.user.tenantId),
        eq(commissionPlanVersions.planId, id),
      ]
      if (userId) conditions.push(eq(commissionPlanVersions.userId, userId))
      const whereClause = and(...conditions)

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(commissionPlanVersions)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      const rows = await db
        .select({
          id: commissionPlanVersions.id,
          planId: commissionPlanVersions.planId,
          userId: commissionPlanVersions.userId,
          userName: users.fullName,
          version: commissionPlanVersions.version,
          // The date is read as text: the driver turns a date into a local
          // midnight, and the day of the rule must not move with the time zone
          // of the server.
          effectiveFrom: sql<string>`${commissionPlanVersions.effectiveFrom}::text`,
          wholePeriod: commissionPlanVersions.wholePeriod,
          plan: commissionPlanVersions.plan,
          createdBy: commissionPlanVersions.createdBy,
          createdAt: commissionPlanVersions.createdAt,
        })
        .from(commissionPlanVersions)
        .leftJoin(users, eq(commissionPlanVersions.userId, users.id))
        .where(whereClause)
        .orderBy(desc(commissionPlanVersions.createdAt), desc(commissionPlanVersions.version))
        .limit(all ? 1000 : pageSize)
        .offset(all ? 0 : offset)

      return NextResponse.json({
        data: rows,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-plans/[id]/versions', error)
    return NextResponse.json({ error: 'Failed to fetch the commission plan versions' }, { status: 500 })
  }
}

// POST create the version of a plan for one staff member.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageCommissions')
    if (permError) return permError

    return await withTenant(session, async (db) => {
      // Station 1.9b: a company screen is refused before the body is read.
      requireCompanyScreen(scopeOf(session))

      // The plans are the commission engine of the salon: a company of
      // another business type gets 404, so the route does not disclose that
      // it exists. The refusal comes after the refusals of the person (403)
      // and before the body of the request (400).
      const businessRefusal = requireSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      // The id of the request is read after the refusals of the person and
      // of the business type.
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const parsed = await validateBody(request, createCommissionPlanVersionSchema)
      if (!parsed.success) return parsed.response
      const { userId, effectiveFrom, wholePeriod } = parsed.data

      // The company of the plan is named in the read, and not only in the
      // RLS: a plan of another company must never be read.
      const plan = await db.query.commissionPlans.findFirst({
        where: and(
          eq(commissionPlans.tenantId, session.user.tenantId),
          eq(commissionPlans.id, id),
        ),
      })
      if (!plan) {
        return commissionErrorResponse(
          'COMMISSION_PLAN_NOT_FOUND',
          'The commission plan does not exist',
          404,
        )
      }

      // The version names a staff member of the company: a person who is not
      // active staff of the tenant cannot carry a rule.
      const active = await isActiveTenantStaff(db, session.user.tenantId, userId)
      if (!active) {
        return commissionErrorResponse(
          'COMMISSION_STAFF_NOT_FOUND',
          'The staff member is not an active staff member of this company',
          404,
        )
      }

      let currentUserId: string
      try {
        currentUserId = await resolveUserIdRequired(session)
      } catch {
        return NextResponse.json(
          { error: 'The session does not name a staff member of this company' },
          { status: 400 },
        )
      }

      let result:
        | { created?: { id: string; version: number } }
        | { conflict: true }
        | { gone: true }
        | { invalidScope: string }
      try {
        result = await db.transaction(async (tx) => {
          // Station 4.5 (section 1.2, item 1): the assignment of a version takes
          // the exclusive side of the tenant rule lock before the head and the
          // staff rows it locks. A checkout that already selected its rules
          // under the shared side therefore never races with this assignment.
          await acquireSalonRuleLock(tx as unknown as TenantDb, session.user.tenantId, 'exclusive')

          // The row of the plan is locked first. The delete of the plan waits
          // for this lock, so a version is never written into a plan that is
          // being deleted, and the delete never wipes a version that is being
          // written.
          const lockedPlan = await tx
            .select({ id: commissionPlans.id, plan: commissionPlans.plan })
            .from(commissionPlans)
            .where(
              and(
                eq(commissionPlans.tenantId, session.user.tenantId),
                eq(commissionPlans.id, id),
              ),
            )
            .for('update')
          if (lockedPlan.length === 0) return { gone: true as const }

          // The copy the version freezes carries the scope of the lines
          // explicitly (station 4.5, decision A): a head of 4.4 has none and
          // means services, and a head that carries a value which is not a
          // scope is refused instead of being frozen.
          const frozen = freezePlanScope(lockedPlan[0].plan)
          if (!frozen.ok) return { invalidScope: frozen.reason }

          // The row of the staff member is locked before the date is checked
          // and before the number is read: two writers of the same staff
          // member never pass both checks, and never take the same number.
          await lockStaffRows(tx, session.user.tenantId, [userId])

          // One version per staff member and per date, over every plan: the
          // key of the spec is the staff member and the date, and a second
          // version from that date would leave the reader guessing which
          // rule is the current one.
          const duplicate = await tx
            .select({ id: commissionPlanVersions.id })
            .from(commissionPlanVersions)
            .where(
              and(
                eq(commissionPlanVersions.tenantId, session.user.tenantId),
                eq(commissionPlanVersions.userId, userId),
                eq(commissionPlanVersions.effectiveFrom, effectiveFrom),
              ),
            )
            .limit(1)
          if (duplicate.length > 0) return { conflict: true as const }

          // The sequence of the staff member, over every plan: the rows are
          // locked so two writers cannot take the same number.
          const existing = await tx
            .select({ version: commissionPlanVersions.version })
            .from(commissionPlanVersions)
            .where(
              and(
                eq(commissionPlanVersions.tenantId, session.user.tenantId),
                eq(commissionPlanVersions.userId, userId),
              ),
            )
            .orderBy(desc(commissionPlanVersions.version))
            .limit(1)
            .for('update')
          const nextVersion = (existing[0]?.version ?? 0) + 1

          const [created] = await tx
            .insert(commissionPlanVersions)
            .values({
              tenantId: session.user.tenantId,
              planId: id,
              userId,
              version: nextVersion,
              effectiveFrom,
              wholePeriod,
              // The body of the plan at the moment of the assignment: the
              // version keeps its own copy and never reads the head again.
              plan: frozen.plan,
              createdBy: currentUserId,
            })
            .returning()

          return { created }
        })
      } catch (error) {
        // Two writers that took the same sequence number of the staff member
        // are settled by the unique key of the table.
        if (isUniqueViolation(error, 'commission_plan_versions_tenant_id_user_id_version_key')) {
          return commissionErrorResponse(
            'COMMISSION_VERSION_CONFLICT',
            'Another version of this staff member was written at the same time',
            409,
          )
        }
        throw error
      }

      if ('gone' in result) {
        return commissionErrorResponse(
          'COMMISSION_PLAN_NOT_FOUND',
          'The commission plan does not exist',
          404,
        )
      }

      if ('invalidScope' in result) {
        return planInvalidResponse(result.invalidScope)
      }

      if ('conflict' in result) {
        return commissionErrorResponse(
          'COMMISSION_VERSION_EXISTS',
          'This staff member already has a version from that date',
          409,
        )
      }

      return NextResponse.json(result.created, { status: 201 })
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-plans/[id]/versions', error)
    return NextResponse.json({ error: 'Failed to create the commission plan version' }, { status: 500 })
  }
}
