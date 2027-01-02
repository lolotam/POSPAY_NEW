import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { getQuickListKeys, fetchQuickListData } from '@/lib/workspace/metrics'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

// GET quick list data for a given list key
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

      if (key === 'recent_purchase_orders') {
        const permissionError = requirePermission(session, 'managePurchases')
        if (permissionError) return permissionError
      }

      const allowedKeys = getQuickListKeys()
      if (!allowedKeys.includes(key)) {
        return NextResponse.json({ error: 'Invalid quick list key' }, { status: 400 })
      }

      const limitParam = request.nextUrl.searchParams.get('limit')
      const limit = limitParam ? Math.min(Math.max(parseInt(limitParam, 10) || 5, 1), 50) : 5

      const data = await fetchQuickListData(scopeOf(session), db, key, limit, session.user.tenantId)
      if (!data) {
        return NextResponse.json({ error: 'Quick list data not found' }, { status: 404 })
      }
      return NextResponse.json(data)
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/workspace/quick-list', error)
    return NextResponse.json({ error: 'Failed to fetch quick list data' }, { status: 500 })
  }
}
