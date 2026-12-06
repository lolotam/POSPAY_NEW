import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { resolveBranchFilter } from '@/lib/branches'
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

  const result = await withTenant(tenantId, async (db) => {
    const branch = await resolveBranchFilter(db, tenantId, branchParam)
    if (!branch.ok) {
      return { error: branch.error ?? 'Invalid branchId', status: branch.status ?? 400 }
    }
    const currency = await getTenantCurrency(db, tenantId)
    return {
      data: await getStockBalance(
        db,
        tenantId,
        { categoryId, belowReorder, branchId: branch.branchId },
        currency
      ),
    }
  })

  if ('error' in result) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }

  return NextResponse.json(result.data)
}
