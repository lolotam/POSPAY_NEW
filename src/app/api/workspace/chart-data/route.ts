import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { getChartKeys, fetchChartData } from '@/lib/workspace/metrics'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

// GET chart data for a given chart key
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition C (B7): the workspace screens have no branch
      // dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const key = request.nextUrl.searchParams.get('key')
      if (!key) {
        return NextResponse.json({ error: 'key parameter is required' }, { status: 400 })
      }

      const allowedKeys = getChartKeys()
      if (!allowedKeys.includes(key)) {
        return NextResponse.json({ error: 'Invalid chart key' }, { status: 400 })
      }

      // The scope comes first, the tenant id last (station 1.9b and
      // station 3.4): the scope narrows the branches of the chart and the
      // tenant id decides the currency of the amounts.
      const data = await fetchChartData(scopeOf(session), db, key, session.user.tenantId)
      if (!data) {
        return NextResponse.json({ error: 'Chart data not found' }, { status: 404 })
      }
      return NextResponse.json(data)
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/workspace/chart-data', error)
    return NextResponse.json({ error: 'Failed to fetch chart data' }, { status: 500 })
  }
}
