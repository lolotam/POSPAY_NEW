import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { scopeOf } from '@/lib/branches/scope'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import { getItemVelocity } from '@/lib/reports/business-specific'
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
      // The scope of the person decides the branches of the report
      // (station 1.9b, B5 and B2).
      const scope = scopeOf(session)
      const { currency, timezone: timeZone } = await getTenantPresentationSettings(db, session.user.tenantId)
      const result = await getItemVelocity(db, session.user.tenantId, { fromDate, toDate, timeZone }, currency, scope)
      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/item-velocity', error)
    return NextResponse.json({ error: 'Failed to fetch item velocity report' }, { status: 500 })
  }
}
