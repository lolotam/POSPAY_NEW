import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { commissionPlans } from '@/lib/db/schema'
import { and, desc, eq, ilike, sql } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import {
  commissionPlansListSchema,
  createCommissionPlanSchema,
} from '@/lib/validation/schemas/commissions'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { isUniqueViolation } from '@/lib/branches/errors'
import {
  commissionErrorResponse,
  planInvalidResponse,
  validatePlanBody,
} from '@/lib/commissions/rules'
import { loadLatestVersionOwners, staffOfPlan } from '@/lib/commissions/versions'
import { acquireSalonRuleLock } from '@/lib/commissions/posting-rules'
import type { TenantDb } from '@/lib/db/tenant-context'

// The commission plans of the company (station 4.4).
//
// A plan is a named rule set with no branch: it belongs to the whole company,
// so the screen is company-only and a branch-limited person is refused before
// any read (B7, OD-3). The permission is the one of the old commission
// screens: manageCommissions.
//
// The body of a plan is the shape the engine validates. The API never decides
// what a plan means: it asks the engine, and a body the engine refuses is
// answered with 400 and the named code of the engine.

// GET the plans of the company.
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageCommissions')
    if (permError) return permError

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen.
      requireCompanyScreen(scopeOf(session))

      // The plans are the commission engine of the salon: a company of
      // another business type gets 404, so the route does not disclose that
      // it exists. The refusal comes after the refusals of the person (403)
      // and before the body of the request (400).
      const businessRefusal = requireSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      // The body of the request is read after the refusals of the person and
      // of the business type.
      const parsed = validateSearchParams(request, commissionPlansListSchema)
      if (!parsed.success) return parsed.response
      const { page, pageSize, all, search, isActive } = parsed.data

      // The company of the rows is named in every read, and not only in the
      // RLS: a reader of another company must never see a plan.
      const conditions = [eq(commissionPlans.tenantId, session.user.tenantId)]
      if (search) {
        conditions.push(ilike(commissionPlans.name, `%${escapeLikePattern(search)}%`))
      }
      if (isActive !== undefined) {
        conditions.push(eq(commissionPlans.isActive, isActive === 'true'))
      }
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(commissionPlans)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      const rows = await db
        .select({
          id: commissionPlans.id,
          name: commissionPlans.name,
          description: commissionPlans.description,
          plan: commissionPlans.plan,
          isActive: commissionPlans.isActive,
          createdBy: commissionPlans.createdBy,
          createdAt: commissionPlans.createdAt,
          updatedAt: commissionPlans.updatedAt,
        })
        .from(commissionPlans)
        .where(whereClause)
        .orderBy(desc(commissionPlans.updatedAt))
        .limit(all ? 1000 : pageSize)
        .offset(all ? 0 : offset)

      // The number of the staff on every plan of the page: one read of the
      // newest version of every staff member, so the list does not ask the
      // versions of every plan one by one. A staff member belongs to the plan
      // of its newest version: a person that moved to another plan is not
      // counted on the plan it left.
      const planIds = rows.map((row) => row.id)
      const staffCounts = new Map<string, number>()
      if (planIds.length > 0) {
        const owners = await loadLatestVersionOwners(db, session.user.tenantId)
        for (const planId of planIds) {
          staffCounts.set(planId, staffOfPlan(owners, planId).length)
        }
      }

      const data = rows.map((row) => ({
        ...row,
        staffCount: staffCounts.get(row.id) ?? 0,
      }))

      return NextResponse.json({
        data,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-plans', error)
    return NextResponse.json({ error: 'Failed to fetch the commission plans' }, { status: 500 })
  }
}

// POST create a plan of the company.
export async function POST(request: NextRequest) {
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

      // The body is read with keepNulls: an explicit null scope of the plan
      // (station 4.5, decision A) has to reach the schema and be refused, and
      // not be stripped into an absent field that means services.
      const parsed = await validateBody(request, createCommissionPlanSchema, {
        keepNulls: true,
      })
      if (!parsed.success) return parsed.response
      const { name, description, plan, isActive } = parsed.data

      // The engine decides what a plan means; a body it refuses never reaches
      // a column.
      const body = validatePlanBody(plan)
      if (!body.ok) return planInvalidResponse(body.reason)

      let currentUserId: string
      try {
        currentUserId = await resolveUserIdRequired(session)
      } catch {
        return NextResponse.json(
          { error: 'The session does not name a staff member of this company' },
          { status: 400 },
        )
      }

      // Station 4.5 (section 1.2, item 1): the creation of the head of a plan
      // takes the exclusive side of the tenant rule lock before it writes it.
      await acquireSalonRuleLock(db as unknown as TenantDb, session.user.tenantId, 'exclusive')

      try {
        const [created] = await db
          .insert(commissionPlans)
          .values({
            tenantId: session.user.tenantId,
            name,
            description: description ?? null,
            plan: body.plan,
            isActive: isActive ?? true,
            createdBy: currentUserId,
          })
          .returning()

        return NextResponse.json(created, { status: 201 })
      } catch (error) {
        // The name of a plan is unique inside the company.
        if (isUniqueViolation(error, 'commission_plans_tenant_id_name_key')) {
          return commissionErrorResponse(
            'COMMISSION_PLAN_NAME_EXISTS',
            'A commission plan with this name already exists',
            409,
          )
        }
        throw error
      }
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-plans', error)
    return NextResponse.json({ error: 'Failed to create the commission plan' }, { status: 500 })
  }
}
