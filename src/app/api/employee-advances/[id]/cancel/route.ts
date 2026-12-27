import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { withTenantTransaction } from '@/lib/db'
import { employeeAdvances, tenants } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { GLAccountInvalidError, GLFiscalYearClosedError, GLFiscalYearNotFoundError, reverseGLEntries } from '@/lib/accounting/gl'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { cancelEmployeeAdvanceSchema } from '@/lib/validation/schemas/hr'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hasLiveAdvanceRecoveries } from '@/lib/payroll/recovery'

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
    const result = await withTenantTransaction(session, async (db) => {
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

      // Reverse GL entries if advance was disbursed (GL posted during
      // disbursement). The reversal is NOT swallowed (033 payroll corrections
      // §4.3, same fail-closed rule as the payroll-run cancel): a refusal of
      // the ledger rolls the whole transaction back before the cancellation
      // can commit. An empty reversal list is a legitimate no-op: the advance
      // never posted a voucher (no default accounts configured at
      // disbursement, or an imported historical advance), or its voucher is
      // already reversed (the double-reversal guard answers []).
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
      return NextResponse.json(updated)
    })

    if (cancelledId !== null) {
      logAndBroadcast(session.user.tenantId, 'employee-advance', 'updated', cancelledId)
      logAndBroadcast(session.user.tenantId, 'gl-entry', 'updated', cancelledId)
    }

    return result
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    // Route-local mapping of the typed ledger refusals (033 payroll
    // corrections §4.3). The transaction of withTenantTransaction has already
    // rolled back before this catch runs, so the advance keeps its prior
    // status and the ledger keeps its rows: every answer below is produced
    // AFTER the rollback, and none of them broadcasts (cancelledId stays
    // null). The shared glRefusal stays 400-only; the closed-year 409 is
    // mapped here and nowhere else. Typed refusals never pass through the
    // generic 500 logError path, so SQL and infrastructure failures stay
    // separated in monitoring.
    if (error instanceof GLFiscalYearClosedError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 409, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }
    if (error instanceof GLFiscalYearNotFoundError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 400, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }
    if (error instanceof GLAccountInvalidError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 400, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    logError('api/employee-advances/[id]/cancel', error)
    return NextResponse.json({ error: 'Failed to cancel employee advance' }, { status: 500 })
  }
}
