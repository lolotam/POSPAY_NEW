import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { commissionPlans, commissionPlanVersions } from '@/lib/db/schema'
import { and, eq, sql } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { updateCommissionPlanSchema } from '@/lib/validation/schemas/commissions'
import type { CommissionPlanWire } from '@/lib/commissions/engine'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { isUniqueViolation } from '@/lib/branches/errors'
import { acquireSalonRuleLock } from '@/lib/commissions/posting-rules'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  commissionErrorResponse,
  planInvalidResponse,
  validatePlanBody,
} from '@/lib/commissions/rules'

// One commission plan of the company (station 4.4).
//
// The head of a plan is a draft (Q4): the edit writes the body of the head
// and never touches a version. The versions keep their own frozen copy, so a
// period that was already computed never changes under the reader. The new
// body reaches the staff only through a new version, made per employee or
// through the explicit bulk action of the versions.
//
// The plan carries no branch, so the screen is company-only (B7, OD-3).

// GET one plan with the number of its versions.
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

      // The id of the request is read after the refusals of the person and
      // of the business type.
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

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

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(commissionPlanVersions)
        .where(
          and(
            eq(commissionPlanVersions.tenantId, session.user.tenantId),
            eq(commissionPlanVersions.planId, id),
          ),
        )

      return NextResponse.json({ ...plan, versionCount: Number(count) })
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-plans/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch the commission plan' }, { status: 500 })
  }
}

// PUT edit the head of a plan. The edit is a draft: no version is touched.
export async function PUT(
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

      const parsed = await validateBody(request, updateCommissionPlanSchema, {
        keepNulls: true,
      })
      if (!parsed.success) return parsed.response
      const { name, description, plan, isActive } = parsed.data

      let body: CommissionPlanWire | undefined
      if (plan !== undefined) {
        const checked = validatePlanBody(plan)
        if (!checked.ok) return planInvalidResponse(checked.reason)
        body = checked.plan
      }

      // Station 4.5 (section 1.2, item 1): an edit of the head takes the
      // exclusive side of the tenant rule lock before it reads the head.
      await acquireSalonRuleLock(db as unknown as TenantDb, session.user.tenantId, 'exclusive')

      const current = await db.query.commissionPlans.findFirst({
        where: and(
          eq(commissionPlans.tenantId, session.user.tenantId),
          eq(commissionPlans.id, id),
        ),
      })
      if (!current) {
        return commissionErrorResponse(
          'COMMISSION_PLAN_NOT_FOUND',
          'The commission plan does not exist',
          404,
        )
      }

      try {
        const [updated] = await db
          .update(commissionPlans)
          .set({
            ...(name !== undefined ? { name } : {}),
            ...(description !== undefined ? { description } : {}),
            ...(body !== undefined ? { plan: body } : {}),
            ...(isActive !== undefined ? { isActive } : {}),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(commissionPlans.tenantId, session.user.tenantId),
              eq(commissionPlans.id, id),
            ),
          )
          .returning()

        // The head is a draft: the change reaches the staff only through a
        // new version, so the answer says how many versions were touched.
        const [{ count }] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(commissionPlanVersions)
          .where(
            and(
              eq(commissionPlanVersions.tenantId, session.user.tenantId),
              eq(commissionPlanVersions.planId, id),
            ),
          )

        return NextResponse.json({
          ...updated,
          draft: true,
          versionsAffected: 0,
          versionCount: Number(count),
        })
      } catch (error) {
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

    logError('api/commission-plans/[id]', error)
    return NextResponse.json({ error: 'Failed to update the commission plan' }, { status: 500 })
  }
}

// DELETE a plan. A plan with versions is never deleted: the versions are the
// rules of the staff and they belong to the periods that were computed.
export async function DELETE(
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

      // The id of the request is read after the refusals of the person and
      // of the business type.
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      // Station 4.5 (section 1.2, item 1): the deletion of the head takes the
      // exclusive side of the tenant rule lock before it locks the row.
      await acquireSalonRuleLock(db as unknown as TenantDb, session.user.tenantId, 'exclusive')

      // The row of the plan is locked before the versions are counted. An
      // assignment that runs at the same time waits for this lock, so the
      // delete either sees the version it wrote and refuses, or the
      // assignment finds no plan and answers 404. Without the lock the
      // delete could wipe a version that was written between the count and
      // the delete.
      const locked = await db
        .select({ id: commissionPlans.id })
        .from(commissionPlans)
        .where(
          and(
            eq(commissionPlans.tenantId, session.user.tenantId),
            eq(commissionPlans.id, id),
          ),
        )
        .for('update')
      if (locked.length === 0) {
        return commissionErrorResponse(
          'COMMISSION_PLAN_NOT_FOUND',
          'The commission plan does not exist',
          404,
        )
      }

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(commissionPlanVersions)
        .where(
          and(
            eq(commissionPlanVersions.tenantId, session.user.tenantId),
            eq(commissionPlanVersions.planId, id),
          ),
        )
      if (Number(count) > 0) {
        return commissionErrorResponse(
          'COMMISSION_PLAN_HAS_VERSIONS',
          'The commission plan has versions and cannot be deleted',
          409,
        )
      }

      await db
        .delete(commissionPlans)
        .where(
          and(
            eq(commissionPlans.tenantId, session.user.tenantId),
            eq(commissionPlans.id, id),
          ),
        )

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-plans/[id]', error)
    return NextResponse.json({ error: 'Failed to delete the commission plan' }, { status: 500 })
  }
}
