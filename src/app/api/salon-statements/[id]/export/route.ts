import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db/tenant-context'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { validateParams } from '@/lib/validation/helpers'
import {
  invalidRequest,
  moneyRangeExceeded,
  statementNotFound,
} from '@/lib/commissions/statements/http'
import { SalonStatementAmountError } from '@/lib/commissions/statements/money'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { authorizeSalonStatementOperation } from '@/lib/commissions/statements/access'
import { readSalonStatementCsvSnapshot } from '@/lib/commissions/statements/read'
import {
  salonStatementCsvFilename,
  serializeSalonStatementCsv,
} from '@/lib/commissions/statements/csv'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { logError } from '@/lib/ai/error-logger'

// Station 4.6 (contracts/api.md section 10, contracts/csv.md): the complete file
// of one statement. The membership is read in one consistent snapshot, so the
// pagination of the screen cannot reduce it, and the answer is never stored.

export async function GET(
  _request: NextRequest,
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

      let snapshot: Awaited<ReturnType<typeof readSalonStatementCsvSnapshot>>
      try {
        snapshot = await readSalonStatementCsvSnapshot(
          db,
          session.user.tenantId,
          paramsParsed.data.id,
        )
      } catch (error) {
        if (error instanceof SalonStatementAmountError) return moneyRangeExceeded()
        throw error
      }
      if (!snapshot) return statementNotFound()

      return new NextResponse(serializeSalonStatementCsv(snapshot), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition':
            'attachment; filename="' + salonStatementCsvFilename(snapshot) + '"',
          'Cache-Control': 'private, no-store',
        },
      })
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/salon-statements/[id]/export', error)
    return NextResponse.json({ error: 'Failed to export the salon statement' }, { status: 500 })
  }
}
