import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { withTenantTransaction } from '@/lib/db'
import { employeeAdvances, tenants } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import {
  GLAccountInvalidError,
  GLFiscalYearClosedError,
  GLFiscalYearNotFoundError,
  reverseGLEntries,
} from '@/lib/accounting/gl'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { cancelEmployeeAdvanceSchema } from '@/lib/validation/schemas/hr'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hasLiveAdvanceRecoveries } from '@/lib/payroll/recovery'

const PRIVATE_NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' }

/**
 * Maps the ledger's typed refusals for this route only.
 *
 * The shared glRefusal() is a 400-only mapper and is not extended for the
 * closed fiscal year (409). The transaction already rolled back before this
 * runs, and the body carries the refusal's stable code and message.
 */
function typedGLRefusalResponse(error: unknown): NextResponse | null {
  if (error instanceof GLFiscalYearClosedError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: 409, headers: PRIVATE_NO_STORE_HEADERS },
    )
  }
  if (error instanceof GLFiscalYearNotFoundError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
    )
  }
  if (error instanceof GLAccountInvalidError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
    )
  }
  return null
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'approveAdvances')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    let cancelledId: string | null = null
    const { value: result, effects } = await withDeferredEffects(() => withTenantTransaction(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, cancelEmployeeAdvanceSchema)
      if (!parsed.success) return parsed.response
      const { cancellationReason } = parsed.data

      // Station 0189: lock tenants FOR KEY SHARE before employee_advances
      // (FOR UPDATE) and reverseGLEntries (tenant_usage, slot 12), matching
      // company deletion (tenants FOR UPDATE -> child tables -> tenant_usage).
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, session.user.tenantId))
        .for('key share')
        .limit(1)

      // Lock the advance row FOR UPDATE so the cancellation serializes with a
      // payroll run applying recoveries against the same advance. Both
      // predicates are bound to the session tenant.
      const [advance] = await db
        .select()
        .from(employeeAdvances)
        .where(and(eq(employeeAdvances.tenantId, session.user.tenantId), eq(employeeAdvances.id, id)))
        .for('update')

      if (!advance) {
        return NextResponse.json({ error: 'Employee advance not found' }, { status: 404 })
      }

      if (advance.status === 'cancelled') {
        return NextResponse.json({ error: 'Advance cannot be cancelled in current status' }, { status: 400 })
      }

      if (await hasLiveAdvanceRecoveries(db, session.user.tenantId, advance.id)) {
        return NextResponse.json(
          {
            error: 'Advance cannot be cancelled while live payroll recoveries exist',
            code: 'ADVANCE_HAS_LIVE_RECOVERIES',
          },
          { status: 409, headers: { 'Cache-Control': 'private, no-store' } },
        )
      }

      if (advance.status === 'fully_recovered') {
        return NextResponse.json({ error: 'Advance cannot be cancelled in current status' }, { status: 400 })
      }

      // Reverse GL entries if advance was disbursed (GL posted during disbursement).
      // A reversal that cannot be written is NOT swallowed: the error rolls the
      // transaction back before the route answers, so the ledger never keeps the
      // movement of an advance that reports cancelled. An empty reversal (already
      // reversed, or disbursed without a posted voucher) is a legitimate no-op.
      if (advance.status === 'disbursed' || advance.status === 'partially_recovered') {
        await reverseGLEntries(db, session.user.tenantId, 'employee_advance', advance.id)
      }

      const [updated] = await db
        .update(employeeAdvances)
        .set({
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: session.user.id,
          cancellationReason,
          updatedAt: new Date(),
        })
        .where(and(eq(employeeAdvances.tenantId, session.user.tenantId), eq(employeeAdvances.id, id)))
        .returning()

      cancelledId = id
      return NextResponse.json(updated, { headers: PRIVATE_NO_STORE_HEADERS })
    }))

    if (cancelledId !== null) {
      // The ledger's broadcasts and activity rows waited for the commit; release
      // them before the advance's own broadcast.
      flushEffects(effects)
      logAndBroadcast(session.user.tenantId, 'employee-advance', 'updated', cancelledId)
      logAndBroadcast(session.user.tenantId, 'gl-entry', 'updated', cancelledId)
    }

    return result
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    // The ledger's typed refusals are mapped route-locally after the rollback.
    const typedRefusal = typedGLRefusalResponse(error)
    if (typedRefusal) return typedRefusal

    logError('api/employee-advances/[id]/cancel', error)
    return NextResponse.json({ error: 'Failed to cancel employee advance' }, { status: 500 })
  }
}
