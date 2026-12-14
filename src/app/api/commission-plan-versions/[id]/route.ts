import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { commissionPlanVersions, users } from '@/lib/db/schema'
import { and, eq, sql } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { commissionErrorResponse } from '@/lib/commissions/rules'

// One version of a plan (station 4.4).
//
// The route is read only: a version that is in effect is never edited, so
// there is no PUT and no PATCH. A change is a new version with a later date.

// GET one version of a plan.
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
      // The screen of a version has no branch dimension: a scoped person is
      // refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // A version of a plan belongs to the commission engine of the salon: a
      // company of another business type gets 404, so the route does not
      // disclose that it exists. The refusal comes after the refusals of the
      // person (403) and before the body of the request (400).
      const businessRefusal = requireSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      // The body of the request is read after the refusals of the person and
      // of the business type.
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const row = await db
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
        .where(
          and(
            eq(commissionPlanVersions.tenantId, session.user.tenantId),
            eq(commissionPlanVersions.id, id),
          ),
        )
        .limit(1)

      if (row.length === 0) {
        return commissionErrorResponse(
          'COMMISSION_VERSION_NOT_FOUND',
          'The commission plan version does not exist',
          404,
        )
      }

      return NextResponse.json(row[0])
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-plan-versions/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch the commission plan version' }, { status: 500 })
  }
}
