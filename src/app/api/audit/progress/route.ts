import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { getAuditProgress } from '@/lib/audit/runner'
import { withTenant } from '@/lib/db'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// GET — poll for audit progress
export async function GET() {
  const session = await authWithCompany()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const permError = requirePermission(session, 'viewActivityLogs')
  if (permError) return permError

  try {
    return await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
      return NextResponse.json(getAuditProgress(session.user.tenantId))
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
