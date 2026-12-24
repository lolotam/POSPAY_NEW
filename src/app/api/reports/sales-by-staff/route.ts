import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { branchFilter, resolveBranchFilter, scopeOf } from '@/lib/branches'
import { scopeForBranchParam } from '@/lib/reports/branch-scope'
import { sales } from '@/lib/db/schema'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import { getSalesByStaff } from '@/lib/reports/sales-by-staff'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { salesByStaffQuerySchema } from '@/lib/validation/schemas/sales'

// GET the sales by staff report (station 4.3).
//
// The report reads the lines of the sales of a period, splits every line over
// the people who served it, and adds the parts to the person of the line.
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewReports')
    if (permError) return permError

    // The dates and the branch of the report are checked before the query:
    // a date that is not a date is a bad request, never a failed query.
    // The branch filter of the report (station 1.8): an absent value, an
    // empty value and "all" mean every branch.
    const parsed = validateSearchParams(request, salesByStaffQuerySchema)
    if (!parsed.success) return parsed.response
    const { fromDate, toDate, branchId: branchParam } = parsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b, B4: the scope of the person decides the branches of
      // the report, and the branch the request names narrows it further.
      const scope = scopeOf(session)
      const branch = await resolveBranchFilter(db, session.user.tenantId, branchParam, scope)
      if (!branch.ok) {
        return NextResponse.json({ error: branch.error, reason: branch.reason }, { status: branch.status ?? 400 })
      }

      const { currency, timezone: timeZone } = await getTenantPresentationSettings(db, session.user.tenantId)

      // The tax of a line comes from the line itself, and the tax of a line
      // written before its breakdown was stored comes from the amounts of its
      // own sale. The setting of the company is not read: it changes over
      // time and cannot answer for a sale of the past.
      const result = await getSalesByStaff(
        db,
        session.user.tenantId,
        {
          fromDate,
          toDate,
          timeZone,
          branchId: branch.branchId,
          // Station 1.9: the report never shows a branch the reader may not
          // see, whatever branch the request asks for.
          scopeFilter: branchFilter(scopeForBranchParam(scope, branch.branchIds), sales.branchId),
        },
        currency,
      )

      return NextResponse.json(result)
    })
  } catch (error) {
    logError('api/reports/sales-by-staff', error)
    return NextResponse.json({ error: 'Failed to fetch sales by staff' }, { status: 500 })
  }
}
