import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { resolveBranchFilter } from '@/lib/branches'
import { scopeOf } from '@/lib/branches/scope'
import { scopeForBranchParam } from '@/lib/reports/branch-scope'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import { getCategorySales } from '@/lib/reports/business-specific'
import { dateStringSchema } from '@/lib/validation/schemas/common'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'

const dateRangeSchema = z.object({
  fromDate: dateStringSchema,
  toDate: dateStringSchema,
})

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewReports')
    if (permError) return permError

    if (session.user.businessType !== 'supermarket') {
      return NextResponse.json({ error: 'This report is only available for supermarket businesses' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const fromDateParam = searchParams.get('fromDate')
    const toDateParam = searchParams.get('toDate')
    // The branch filter of the report (station 1.8). An absent value, an
    // empty value and "all" mean every branch.
    const branchParam = searchParams.get('branchId')

    if (!fromDateParam || !toDateParam) {
      return NextResponse.json({ error: 'fromDate and toDate are required' }, { status: 400 })
    }
    const dates = dateRangeSchema.safeParse({ fromDate: fromDateParam, toDate: toDateParam })
    if (!dates.success) {
      return NextResponse.json(
        {
          error: 'fromDate and toDate must be real calendar dates in YYYY-MM-DD format',
          details: dates.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        },
        { status: 400 }
      )
    }
    const { fromDate, toDate } = dates.data

    return await withTenant(session, async (db) => {
      // The scope of the person decides the branches of the report, and the
      // branch the request names narrows it further (station 1.9b, B4).
      const scope = scopeOf(session)
      const branch = await resolveBranchFilter(db, session.user.tenantId, branchParam, scope)
      if (!branch.ok) {
        return NextResponse.json({ error: branch.error, reason: branch.reason }, { status: branch.status ?? 400 })
      }
      const { currency, timezone: timeZone } = await getTenantPresentationSettings(db, session.user.tenantId)
      const result = await getCategorySales(
        db,
        session.user.tenantId,
        { fromDate, toDate, timeZone },
        currency,
        scopeForBranchParam(scope, branch.branchIds)
      )
      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/category-sales', error)
    return NextResponse.json({ error: 'Failed to fetch category sales report' }, { status: 500 })
  }
}
