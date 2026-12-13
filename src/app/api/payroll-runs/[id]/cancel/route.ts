import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { payrollRuns, salarySlips } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { reverseGLEntries } from '@/lib/accounting/gl'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { cancelPayrollRunSchema } from '@/lib/validation/schemas/hr'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'processPayroll')
    if (permError) return permError

    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3). The quota lookup
    // reads the pool outside the transaction, so the refusal opens a short
    // transaction of its own.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    const quotaError = await requireQuota(session.user.tenantId, 'essential')
    if (quotaError) return quotaError

    const result = await withTenantTransaction(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return { error: paramsParsed.response }
      const { id } = paramsParsed.data

      const parsed = await validateBody(request, cancelPayrollRunSchema)
      if (!parsed.success) return { error: parsed.response }
      const { cancellationReason } = parsed.data

      const run = await db.query.payrollRuns.findFirst({
        where: eq(payrollRuns.id, id),
      })

      if (!run) {
        return { error: NextResponse.json({ error: 'Payroll run not found' }, { status: 404 }) }
      }

      if (run.status === 'cancelled') {
        return { error: NextResponse.json({ error: 'Payroll run is already cancelled' }, { status: 400 }) }
      }

      // Reverse GL entries if the run was completed (had GL entries posted).
      //
      // A reversal that cannot be written is NOT swallowed: the transaction
      // of the cancellation rolls back and the route answers an error, so the
      // ledger never keeps the movement of a payroll run that was cancelled.
      // Nothing to reverse is not a failure: the writer answers an empty list
      // when the run never posted a voucher.
      if (run.status === 'completed') {
        await reverseGLEntries(db, session.user.tenantId, 'payroll_run', id)
      }

      // Cancel all associated salary slips
      const slips = await db.query.salarySlips.findMany({
        where: eq(salarySlips.payrollRunId, id),
      })

      const slipIds: string[] = []
      for (const slip of slips) {
        if (slip.status !== 'cancelled') {
          // Reverse individual GL entries if this slip was submitted independently
          // (slips submitted via payroll run process have GL under 'payroll_run' voucher, already reversed above)
          if (slip.status === 'submitted') {
            // The reversal is not swallowed either: a slip that cannot be
            // reversed cancels nothing (the writer answers an empty list when
            // the slip never posted a voucher of its own).
            await reverseGLEntries(db, session.user.tenantId, 'salary_slip', slip.id)
          }

          await db
            .update(salarySlips)
            .set({
              status: 'cancelled',
              cancelledAt: new Date(),
              cancelledBy: session.user.id,
              cancellationReason: `Payroll run cancelled: ${cancellationReason}`,
              updatedAt: new Date(),
            })
            .where(eq(salarySlips.id, slip.id))

          slipIds.push(slip.id)
        }
      }

      const [updated] = await db
        .update(payrollRuns)
        .set({
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: session.user.id,
          cancellationReason,
          updatedAt: new Date(),
        })
        .where(eq(payrollRuns.id, id))
        .returning()

      return { data: updated, slipIds, id }
    })

    if (!result) {
      return NextResponse.json({ error: 'Failed to cancel payroll run' }, { status: 500 })
    }
    if ('error' in result) {
      return result.error
    }

    // Broadcast after transaction commits
    for (const slipId of result.slipIds) {
      logAndBroadcast(session.user.tenantId, 'salary-slip', 'updated', slipId)
    }
    logAndBroadcast(session.user.tenantId, 'payroll-run', 'updated', result.id)

    return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/payroll-runs/[id]/cancel', error)
    return NextResponse.json({ error: 'Failed to cancel payroll run' }, { status: 500 })
  }
}
