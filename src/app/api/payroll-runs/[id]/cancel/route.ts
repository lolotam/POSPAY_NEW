import { lockPayrollPeriods } from '@/lib/attendance/period-protection'
import { lockLegacyCommissionCutover } from '@/lib/commissions/legacy-cutover'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { withTenant, withTenantTransaction } from '@/lib/db'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { payrollRuns, salarySlips, tenants } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { planGLReversals, reverseGLEntries } from '@/lib/accounting/gl'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { cancelPayrollRunSchema, cancelSalonPayrollRunSchema } from '@/lib/validation/schemas/hr'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { AbortWrite, parseIdempotencyKey } from '@/lib/idempotency/server'
import { broadcastPayrollIds, cancelSalonPayrollRunInTx } from '@/lib/payroll/process'
import {
  requireFreshPayrollAuthorityWithScope,
  withPrivateNoStore,
  type PostCommit,
} from '@/lib/payroll/transaction'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

interface LegacyCancelBroadcast {
  runId: string
  slipIds: string[]
}

interface CancelRouteOutcome {
  response: NextResponse
  salonPostCommit?: PostCommit
  legacyBroadcast?: LegacyCancelBroadcast
}

async function runLegacyCancelPayrollRunInTx(
  db: TenantDb,
  session: TenantSessionContext,
  request: Request,
  id: string,
): Promise<{ response: NextResponse; broadcast: LegacyCancelBroadcast | null }> {
  const parsed = await validateBody(request, cancelPayrollRunSchema)
  if (!parsed.success) return { response: parsed.response, broadcast: null }
  const { cancellationReason } = parsed.data

  const run = await db.query.payrollRuns.findFirst({
    where: and(eq(payrollRuns.tenantId, session.user.tenantId), eq(payrollRuns.id, id)),
  })

  if (!run) {
    return {
      response: NextResponse.json({ error: 'Payroll run not found' }, { status: 404 }),
      broadcast: null,
    }
  }

  if (run.reviewVersion !== null) {
    return {
      response: NextResponse.json(
        { error: 'Salon payroll runs require the salon payroll workflow', code: 'SALON_PAYROLL_WORKFLOW_REQUIRED' },
        { status: 409 },
      ),
      broadcast: null,
    }
  }

  if (run.status === 'cancelled') {
    return {
      response: NextResponse.json({ error: 'Payroll run is already cancelled' }, { status: 400 }),
      broadcast: null,
    }
  }

  // The slips of the run are read BEFORE the first write of the ledger:
  // the plan of the transaction must know every voucher it reverses.
  const slips = await db.query.salarySlips.findMany({
    where: and(eq(salarySlips.tenantId, session.user.tenantId), eq(salarySlips.payrollRunId, id)),
  })

  // The ledger writes of this transaction span every fiscal year of the
  // vouchers it reverses: the voucher of the run and the vouchers of the
  // slips that were submitted on their own.
  //
  // The plan of the transaction collects them BEFORE the first write, so
  // the locks are taken in ONE order (the years by identifier, then the
  // accounts by identifier). A transaction that took an account and then
  // the row of a year would wait for the closing of that year while the
  // closing waits for the account (P1 of the review of PR 168).
  const glVouchers: { voucherType: string; voucherId: string }[] = []
  if (run.status === 'completed') {
    glVouchers.push({ voucherType: 'payroll_run', voucherId: id })
  }
  for (const slip of slips) {
    if (slip.status === 'submitted') {
      glVouchers.push({ voucherType: 'salary_slip', voucherId: slip.id })
    }
  }
  await planGLReversals(db, session.user.tenantId, glVouchers)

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
        .where(and(eq(salarySlips.tenantId, session.user.tenantId), eq(salarySlips.id, slip.id)))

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
    .where(and(eq(payrollRuns.tenantId, session.user.tenantId), eq(payrollRuns.id, id)))
    .returning()

  return {
    response: NextResponse.json(updated),
    broadcast: { runId: id, slipIds },
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return withPrivateNoStore(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
    }

    const permError = requirePermission(session, 'processPayroll')
    if (permError) return withPrivateNoStore(permError)

    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3). The quota lookup
    // reads the pool outside the transaction, so the refusal opens a short
    // transaction of its own.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    const quotaError = await requireQuota(session.user.tenantId, 'essential')
    if (quotaError) return withPrivateNoStore(quotaError)

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return withPrivateNoStore(paramsParsed.response)
    const id = paramsParsed.data.id.toLowerCase()

    const outcome = await withTenantTransaction(session, async (db): Promise<CancelRouteOutcome> => {
      // The period barrier is the first statement of every payroll write.
      await lockPayrollPeriods(db, session.user.tenantId)
      // The cutover takes the same tenants row this route reads; taking its
      // advisory lock right after the period barrier keeps one lock order.
      await lockLegacyCommissionCutover(db, session.user.tenantId)
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // The stored tenant row decides the flow: a stale session business type never
      // does (the salon gate below runs on the database, not on the session).
      const [tenant] = await db
        .select({ businessType: tenants.businessType, status: tenants.status })
        .from(tenants)
        .where(eq(tenants.id, session.user.tenantId))
        .for('share')
        .limit(1)
      if (!tenant) {
        return { response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
      }
      if (tenant.businessType !== 'salon') {
        const legacy = await runLegacyCancelPayrollRunInTx(db, session, request, id)
        return {
          response: legacy.response,
          legacyBroadcast: legacy.broadcast ?? undefined,
        }
      }
      if (tenant.status !== 'active') {
        return { response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
      }

      const { actor, scope } = await requireFreshPayrollAuthorityWithScope(db, session)

      const [run] = await db
        .select({ id: payrollRuns.id, reviewVersion: payrollRuns.reviewVersion })
        .from(payrollRuns)
        .where(and(eq(payrollRuns.tenantId, session.user.tenantId), eq(payrollRuns.id, id)))
        .limit(1)
      if (!run) {
        return { response: NextResponse.json({ error: 'Payroll run not found' }, { status: 404 }) }
      }
      if (run.reviewVersion === null) {
        const legacy = await runLegacyCancelPayrollRunInTx(db, session, request, id)
        return {
          response: legacy.response,
          legacyBroadcast: legacy.broadcast ?? undefined,
        }
      }

      const keyResult = parseIdempotencyKey(request)
      if ('error' in keyResult) return { response: keyResult.error }
      if (keyResult.key === null) {
        return {
          response: NextResponse.json({ error: 'Idempotency-Key header is required' }, { status: 400 }),
        }
      }
      const parsed = await validateBody(request, cancelSalonPayrollRunSchema, { strictBody: true })
      if (!parsed.success) return { response: parsed.response }

      const result = await cancelSalonPayrollRunInTx(
        db,
        session,
        scope,
        actor,
        keyResult.key,
        id,
        parsed.data,
      )
      return {
        response: result.response,
        salonPostCommit:
          !result.replayed && result.response.ok && result.postCommit
            ? result.postCommit
            : undefined,
      }
    })

    if (outcome.salonPostCommit) {
      broadcastPayrollIds(session.user.tenantId, outcome.salonPostCommit)
    }
    if (outcome.legacyBroadcast) {
      for (const slipId of outcome.legacyBroadcast.slipIds) {
        logAndBroadcast(session.user.tenantId, 'salary-slip', 'updated', slipId)
      }
      logAndBroadcast(session.user.tenantId, 'payroll-run', 'updated', outcome.legacyBroadcast.runId)
    }
    return withPrivateNoStore(outcome.response)
  } catch (error) {
    if (error instanceof AbortWrite) {
      return withPrivateNoStore(error.response)
    }
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return withPrivateNoStore(refusal)

    logError('api/payroll-runs/[id]/cancel', error)
    return withPrivateNoStore(
      NextResponse.json({ error: 'Failed to cancel payroll run' }, { status: 500 }),
    )
  }
}
