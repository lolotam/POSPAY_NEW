import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { resolveBranchFilter } from '@/lib/branches'
import { scopeOf } from '@/lib/branches/scope'
import { scopeForBranchParam } from '@/lib/reports/branch-scope'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import { getSalesByItem } from '@/lib/reports/sales'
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
    const categoryId = searchParams.get('categoryId')

    // Validate UUID format for optional ID params
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    if (categoryId && !UUID_RE.test(categoryId)) {
      return NextResponse.json({ error: 'Invalid categoryId format' }, { status: 400 })
    }

    if (!fromDate || !toDate) {
      return NextResponse.json({ error: 'fromDate and toDate are required' }, { status: 400 })
    }
    if (!dateStringSchema.safeParse(fromDate).success || !dateStringSchema.safeParse(toDate).success) {
      return NextResponse.json({ error: 'Invalid fromDate or toDate' }, { status: 400 })
    }

    return await withTenant(session, async (db) => {
      // The scope of the person decides the branches of the report, and the
      // branch the request names narrows it further (station 1.9b, B4).
      const scope = scopeOf(session)
      const branch = await resolveBranchFilter(db, session.user.tenantId, branchParam, scope)
      if (!branch.ok) {
        return NextResponse.json({ error: branch.error, reason: branch.reason }, { status: branch.status ?? 400 })
      }
      const { currency, timezone: timeZone } = await getTenantPresentationSettings(db, session.user.tenantId)
      const result = await getSalesByItem(db, session.user.tenantId, {
        fromDate,
        toDate,
        timeZone,
        categoryId: categoryId || undefined,
      }, currency, scopeForBranchParam(scope, branch.branchIds))
      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/sales-by-item', error)
    return NextResponse.json({ error: 'Failed to fetch sales by item' }, { status: 500 })
  }
}
