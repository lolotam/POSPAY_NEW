import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { resolveBranchFilter } from '@/lib/branches'
import { scopeOf } from '@/lib/branches/scope'
import { scopeForBranchParam } from '@/lib/reports/branch-scope'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { getSalesSummary } from '@/lib/reports/sales'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import { resolveTimeZone } from '@/i18n/formatting'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { dateStringSchema } from '@/lib/validation/schemas/common'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewReports')
    if (permError) return permError

    const { searchParams } = new URL(request.url)
    const fromDate = searchParams.get('fromDate')
    const toDate = searchParams.get('toDate')
    // The branch filter of the report (station 1.8). An absent value, an
    // empty value and "all" mean every branch.
    const branchParam = searchParams.get('branchId')
    const groupBy = searchParams.get('groupBy') as 'day' | 'week' | 'month' | 'customer' | 'salesperson' | 'payment_method' | undefined

    if (!fromDate || !toDate) {
      return NextResponse.json({ error: 'fromDate and toDate are required' }, { status: 400 })
    }
    // A day is YYYY-MM-DD; anything else is a bad request, not a server error.
    if (!dateStringSchema.safeParse(fromDate).success || !dateStringSchema.safeParse(toDate).success) {
      return NextResponse.json({ error: 'fromDate and toDate must be YYYY-MM-DD' }, { status: 400 })
    }

    return await withTenant(session, async (db) => {
      // The scope of the person decides the branches of the report, and the
      // branch the request names narrows it further (station 1.9b, B4).
      const scope = scopeOf(session)
      const branch = await resolveBranchFilter(db, session.user.tenantId, branchParam, scope)
      if (!branch.ok) {
        return NextResponse.json({ error: branch.error, reason: branch.reason }, { status: branch.status ?? 400 })
      }
      const currency = await getTenantCurrency(db, session.user.tenantId)
      // The days of the report are the days of the tenant (station 2.7).
      const settings = await getTenantPresentationSettings(db, session.user.tenantId)
      const timeZone = resolveTimeZone({ tenantTimeZone: settings.timezone })
      const result = await getSalesSummary(db, session.user.tenantId, {
        fromDate,
        toDate,
        groupBy: groupBy || undefined,
        timeZone,
      }, currency, scopeForBranchParam(scope, branch.branchIds))
      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/sales-summary', error)
    return NextResponse.json({ error: 'Failed to fetch sales summary' }, { status: 500 })
  }
}
