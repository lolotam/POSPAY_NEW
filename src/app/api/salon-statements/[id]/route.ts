import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db/tenant-context'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { validateParams, validateSearchParams } from '@/lib/validation/helpers'
import { invalidRequest, moneyRangeExceeded, statementNotFound } from '@/lib/commissions/statements/http'
import { SalonStatementAmountError } from '@/lib/commissions/statements/money'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { salonStatementDetailSchema } from '@/lib/validation/schemas/salon-statements'
import { authorizeSalonStatementOperation } from '@/lib/commissions/statements/access'
import { readSalonStatement } from '@/lib/commissions/statements/read'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { logError } from '@/lib/ai/error-logger'

// Station 4.6 (contracts/api.md section 6): one statement of the company, with
// its exact totals, its event evidence and its carried sources. A statement of
// another company is answered like a statement that does not exist.

const NO_STORE = { 'Cache-Control': 'private, no-store' }

// GET one salon statement
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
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

      // The routes of the station are the routes of a salon company: a company
      // of another business type gets 404, so the route does not disclose that
      // it exists. The refusal of the business type comes after the refusal
      // of the person (the scope of the screen and the permission of the
      // station), the way the staff file of station 4.13 orders its refusals.
      const businessRefusal = requireSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return await invalidRequest(paramsParsed.response)

      const parsed = validateSearchParams(request, salonStatementDetailSchema)
      if (!parsed.success) return await invalidRequest(parsed.response)

      let statement: Awaited<ReturnType<typeof readSalonStatement>>
      try {
        statement = await readSalonStatement(
          db,
          session.user.tenantId,
          paramsParsed.data.id,
          parsed.data,
        )
      } catch (error) {
        if (error instanceof SalonStatementAmountError) return moneyRangeExceeded()
        throw error
      }
      if (!statement) return statementNotFound()

      return NextResponse.json(statement, { headers: NO_STORE })
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/salon-statements/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch the salon statement' }, { status: 500 })
  }
}
