import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db/tenant-context'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { validateSearchParams } from '@/lib/validation/helpers'
import { invalidRequest } from '@/lib/commissions/statements/http'
import { salonStatementStaffSchema } from '@/lib/validation/schemas/salon-statements'
import { authorizeSalonStatementOperation } from '@/lib/commissions/statements/access'
import { listSalonStatementStaff } from '@/lib/commissions/statements/read'
import { logError } from '@/lib/ai/error-logger'

// Station 4.6 (contracts/api.md section 3): the employee picker of the
// statement screens. The screen is company-wide, so a branch-limited person is
// refused before the staff of the company is read.

const NO_STORE = { 'Cache-Control': 'private, no-store' }

// GET the employees a statement may be prepared for
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      requireCompanyScreen(scopeOf(session))

      const access = await authorizeSalonStatementOperation(
        session,
        db,
        'management',
        session.user.id,
      )
      if (access.refusal) return access.refusal

      const parsed = validateSearchParams(request, salonStatementStaffSchema)
      if (!parsed.success) return await invalidRequest(parsed.response)

      const staff = await listSalonStatementStaff(db, session.user.tenantId, parsed.data)
      return NextResponse.json(staff, { headers: NO_STORE })
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/salon-statements/staff', error)
    return NextResponse.json({ error: 'Failed to fetch the statement staff' }, { status: 500 })
  }
}
