import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { getMetricKeys, fetchMetrics } from '@/lib/workspace/metrics'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

// GET number card metric values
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

      const keysParam = request.nextUrl.searchParams.get('keys')
      if (!keysParam) {
        return NextResponse.json({ error: 'keys parameter is required' }, { status: 400 })
      }

      const requestedKeys = keysParam.split(',').map((k) => k.trim()).filter(Boolean)
      const allowedKeys = getMetricKeys()
      const validKeys = requestedKeys.filter((k) => allowedKeys.includes(k))

      if (validKeys.length === 0) {
        return NextResponse.json({ error: 'No valid metric keys provided' }, { status: 400 })
      }

      const results = await fetchMetrics(scopeOf(session), db, validKeys, session.user.tenantId)
      return NextResponse.json(results)
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/workspace/number-card', error)
    return NextResponse.json({ error: 'Failed to fetch metrics' }, { status: 500 })
  }
}
