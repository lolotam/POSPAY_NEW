import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { resolveBranchFilter } from '@/lib/branches'
import { scopeOf } from '@/lib/branches/scope'
import { scopeForBranchParam } from '@/lib/reports/branch-scope'
import { getStockMovement } from '@/lib/reports/inventory'
import { readBranchTimeZone } from '@/lib/branches/read-timezone'

export async function GET(request: NextRequest) {
  const session = await authWithCompany()
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const permError = requirePermission(session, 'viewReports')
  if (permError) return permError

  const tenantId = session.user.tenantId
  const searchParams = request.nextUrl.searchParams

  const fromDate = searchParams.get('fromDate')
  const toDate = searchParams.get('toDate')

  if (!fromDate || !toDate) {
    return NextResponse.json(
      { error: 'fromDate and toDate are required' },
      { status: 400 }
    )
  }

  const itemId = searchParams.get('itemId') || undefined
  const movementType = searchParams.get('movementType') || undefined
  // The branch filter of the report (station 1.8). An absent value, an
  // empty value and "all" mean every branch.
  const branchParam = searchParams.get('branchId')

  // Validate UUID format for optional ID params
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (itemId && !UUID_RE.test(itemId)) {
    return NextResponse.json({ error: 'Invalid itemId format' }, { status: 400 })
  }

  const result = await withTenant(session, async (db) => {
    // The scope of the person decides the branches of the report, and the
    // branch the request names narrows it further (station 1.9b, B4).
    const scope = scopeOf(session)
    const branch = await resolveBranchFilter(db, tenantId, branchParam, scope)
    if (!branch.ok) {
      return { error: branch.error ?? 'Invalid branchId', reason: branch.reason, status: branch.status ?? 400 }
    }
    return {
      timeZone: branch.branchId ? await readBranchTimeZone(db, tenantId, branch.branchId) : null,
      data: await getStockMovement(db, tenantId, {
        fromDate,
        toDate,
        itemId,
        movementType,
      }, scopeForBranchParam(scope, branch.branchIds)),
    }
  })

  if ('error' in result) {
    return NextResponse.json({ error: result.error, reason: result.reason }, { status: result.status })
  }

  return NextResponse.json(result.data, result.timeZone
    ? { headers: { 'X-PosPay-Branch-Timezone': result.timeZone } }
    : undefined)
}
