import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { resolveBranchFilter } from '@/lib/branches'
import { scopeOf } from '@/lib/branches/scope'
import { scopeForBranchParam } from '@/lib/reports/branch-scope'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { getStockBalance } from '@/lib/reports/inventory'

export async function GET(request: NextRequest) {
  const session = await authWithCompany()
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const permError = requirePermission(session, 'viewReports')
  if (permError) return permError

  const tenantId = session.user.tenantId
  const searchParams = request.nextUrl.searchParams

  const categoryId = searchParams.get('categoryId') || undefined
  const belowReorderParam = searchParams.get('belowReorder')
  const belowReorder = belowReorderParam === 'true' ? true : undefined
  // The branch filter of the report (station 1.8). An absent value, an
  // empty value and "all" mean every branch.
  const branchParam = searchParams.get('branchId')

  const result = await withTenant(session, async (db) => {
    // The scope of the person decides the branches of the report, and the
    // branch the request names narrows it further (station 1.9b, B4).
    const scope = scopeOf(session)
    const branch = await resolveBranchFilter(db, tenantId, branchParam, scope)
    if (!branch.ok) {
      return { error: branch.error ?? 'Invalid branchId', reason: branch.reason, status: branch.status ?? 400 }
    }
    const currency = await getTenantCurrency(db, tenantId)
    return {
      data: await getStockBalance(
        db,
        tenantId,
        { categoryId, belowReorder },
        currency,
        scopeForBranchParam(scope, branch.branchIds)
      ),
    }
  })

  if ('error' in result) {
    return NextResponse.json({ error: result.error, reason: result.reason }, { status: result.status })
  }

  return NextResponse.json(result.data)
}
