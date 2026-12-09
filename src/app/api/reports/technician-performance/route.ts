import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { scopeOf } from '@/lib/branches/scope'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { getTechnicianPerformance } from '@/lib/reports/business-specific'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewReports')
    if (permError) return permError

    if (session.user.businessType !== 'auto_service' && session.user.businessType !== 'dealership') {
      return NextResponse.json({ error: 'This report is only available for service-capable businesses' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const fromDate = searchParams.get('fromDate')
    const toDate = searchParams.get('toDate')

    if (!fromDate || !toDate) {
      return NextResponse.json({ error: 'fromDate and toDate are required' }, { status: 400 })
    }

    return await withTenant(session, async (db) => {
      // The scope of the person decides the branches of the report
      // (station 1.9b, B5 and B2).
      const scope = scopeOf(session)
      const currency = await getTenantCurrency(db, session.user.tenantId)
      const result = await getTechnicianPerformance(db, session.user.tenantId, {
        fromDate,
        toDate,
      }, currency, scope)
      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/technician-performance', error)
    return NextResponse.json({ error: 'Failed to fetch technician performance report' }, { status: 500 })
  }
}
