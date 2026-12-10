import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { commissionServiceOverrides } from '@/lib/db/schema'
import { and, eq, gt, sql } from 'drizzle-orm'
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

    const permError = requirePermission(session, 'manageCommissions')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      requireCompanyScreen(scopeOf(session))

      // The date is compared by the database, with the same current date the
      // trigger of the table uses.
      const deleted = await db
        .delete(commissionServiceOverrides)
        .where(
          and(
            eq(commissionServiceOverrides.tenantId, session.user.tenantId),
            eq(commissionServiceOverrides.id, id),
            gt(commissionServiceOverrides.effectiveFrom, sql`CURRENT_DATE`),
          ),
        )
        .returning({ id: commissionServiceOverrides.id })

      if (deleted.length > 0) {
        return NextResponse.json({ success: true })
      }

      const existing = await db
        .select({ id: commissionServiceOverrides.id })
        .from(commissionServiceOverrides)
        .where(
          and(
            eq(commissionServiceOverrides.tenantId, session.user.tenantId),
            eq(commissionServiceOverrides.id, id),
          ),
        )
        .limit(1)

      if (existing.length === 0) {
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
