import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { getMetricKeys, fetchMetrics } from '@/lib/workspace/metrics'
import { logError } from '@/lib/ai/error-logger'
import { hasPermission } from '@/lib/auth/roles'
import { isServiceCapableBusinessType } from '@/lib/business-type'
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
      const knownKeys = requestedKeys.filter((k) => allowedKeys.includes(k))

      if (knownKeys.length === 0) {
        return NextResponse.json({ error: 'No valid metric keys provided' }, { status: 400 })
      }

      // The appointments belong to the module of the service center: only the
      // companies of that module own them, and only a person that manages the
      // appointments of the company may read their number. The card of the
      // appointments is hidden from the others, so its metric is not read for
      // them: the answer of the metric is simply left out.
      const customRoleId = (session.user as Record<string, unknown>)?.customRoleId as string | undefined
      const mayReadAppointments =
        isServiceCapableBusinessType(session.user.businessType) &&
        hasPermission(session.user.role, 'manageAppointments', session.user.tenantId, customRoleId)
      const mayReadSuppliers = hasPermission(
        session.user.role, 'managePurchases', session.user.tenantId, customRoleId,
      )
      const validKeys = knownKeys.filter((key) =>
        (key !== 'today_appointments' || mayReadAppointments) &&
        (!['total_suppliers', 'pending_purchase_orders'].includes(key) || mayReadSuppliers),
      )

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
