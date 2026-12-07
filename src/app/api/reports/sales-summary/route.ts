import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { resolveBranchFilter } from '@/lib/branches'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { getSalesSummary } from '@/lib/reports/sales'
import { logError } from '@/lib/ai/error-logger'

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

    return await withTenant(session.user.tenantId, async (db) => {
      const branch = await resolveBranchFilter(db, session.user.tenantId, branchParam)
      if (!branch.ok) {
        return NextResponse.json({ error: branch.error }, { status: branch.status ?? 400 })
      }
      const currency = await getTenantCurrency(db, session.user.tenantId)
      const result = await getSalesSummary(db, session.user.tenantId, {
        fromDate,
        toDate,
        groupBy: groupBy || undefined,
        branchId: branch.branchId,
      }, currency)
      return NextResponse.json(result)
    })
  } catch (error) {
    logError('api/reports/sales-summary', error)
    return NextResponse.json({ error: 'Failed to fetch sales summary' }, { status: 500 })
  }
}
