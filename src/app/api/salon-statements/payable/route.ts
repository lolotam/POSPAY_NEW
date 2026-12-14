import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db/tenant-context'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { validateSearchParams } from '@/lib/validation/helpers'
import { invalidRequest, moneyRangeExceeded } from '@/lib/commissions/statements/http'
import { SalonStatementAmountError } from '@/lib/commissions/statements/money'
import { salonStatementsPayableSchema } from '@/lib/validation/schemas/salon-statements'
import { authorizeSalonStatementOperation } from '@/lib/commissions/statements/access'
import { listPayableSalonStatements } from '@/lib/commissions/statements/read'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { logError } from '@/lib/ai/error-logger'

// Station 4.6 (contracts/api.md section 8): the settlement queue of the
// accounting payer. The answer carries the minimum a settlement needs, and the
// permission is the one of the settlement itself: Manage Accounting.

const NO_STORE = { 'Cache-Control': 'private, no-store' }

// GET the approved salon statements that are payable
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
        'settlement',
        session.user.id,
      )
      if (access.refusal) return access.refusal

      // The routes of the station are the routes of a salon company: a company
      // of another business type gets 404, so the route does not disclose that
      // it exists. The refusal of the business type comes after the refusal
      // of the person (the scope of the screen and the permission of the
      // station), the way the staff file of station 4.13 orders its refusals.
      const businessRefusal = requireSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      const parsed = validateSearchParams(request, salonStatementsPayableSchema)
      if (!parsed.success) return await invalidRequest(parsed.response)

      let payable: Awaited<ReturnType<typeof listPayableSalonStatements>>
      try {
        payable = await listPayableSalonStatements(db, session.user.tenantId, parsed.data)
      } catch (error) {
        // The amount of a statement leaves the supported range: the answer
        // is a refusal of the request, and not a failure of the server
        // (P2 of the fourth review).
        if (error instanceof SalonStatementAmountError) return moneyRangeExceeded()
        throw error
      }
      return NextResponse.json(payable, { headers: NO_STORE })
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/salon-statements/payable', error)
    return NextResponse.json({ error: 'Failed to fetch the payable salon statements' }, { status: 500 })
  }
}
