import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { deleteFutureServiceOverride } from '@/lib/commissions/posting-rules'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { commissionErrorResponse } from '@/lib/commissions/rules'

// One override of a service for a staff member (station 4.4).
//
// The route is delete only: an override is a history of inputs, so it is
// never edited. An override that is not in effect yet may be removed; one
// that has already reached its date may not, because a period that was
// computed with it must not change.

// DELETE an override that is not in effect yet.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b: a company screen is refused before any read of the
      // company, and before the refusal of the business type.
      requireCompanyScreen(scopeOf(session))

      // The permission of the station comes before the business type of the
      // company: the refusal of the person comes before the refusal of the
      // company, the way the staff file of station 4.13 orders its refusals.
      const permError = requirePermission(session, 'manageCommissions')
      if (permError) return permError

      // The routes of the station are the routes of a salon company: a company
      // of another business type gets 404, so the route does not disclose that
      // it exists.
      const businessRefusal = requireSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      // The guard is the post-lock one of station 4.5: the exclusive rule lock,
      // the row lock, one sample of the clock, then the decision of the database
      // function the trigger of the table reads too. A delete that waited for its
      // locks across midnight sees the date of the instant it was granted.
      const outcome = await deleteFutureServiceOverride(db, {
        tenantId: session.user.tenantId,
        overrideId: id,
      })

      if (outcome === 'deleted') {
        return NextResponse.json({ success: true })
      }

      if (outcome === 'not_found') {
        return commissionErrorResponse(
          'COMMISSION_OVERRIDE_NOT_FOUND',
          'The commission override does not exist',
          404,
        )
      }

      return commissionErrorResponse(
        'COMMISSION_OVERRIDE_IN_EFFECT',
        'The commission override is already in effect and cannot be deleted',
        409,
      )
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-service-overrides/[id]', error)
    return NextResponse.json({ error: 'Failed to delete the commission override' }, { status: 500 })
  }
}
