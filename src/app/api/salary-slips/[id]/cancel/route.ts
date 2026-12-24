import { lockPayrollPeriods } from '@/lib/attendance/period-protection'
import { lockLegacyCommissionCutover } from '@/lib/commissions/legacy-cutover'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { withTenant, withTenantTransaction } from '@/lib/db'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { salarySlips, tenants } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { reverseGLEntries } from '@/lib/accounting/gl'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { cancelSalarySlipSchema, cancelSalonPayrollRunSchema } from '@/lib/validation/schemas/hr'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { AbortWrite, parseIdempotencyKey } from '@/lib/idempotency/server'
import { broadcastPayrollIds, cancelSalonSalarySlipInTx } from '@/lib/payroll/process'
import {
  requireFreshPayrollAuthorityWithScope,
  withPrivateNoStore,
  type PostCommit,
} from '@/lib/payroll/transaction'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

interface LegacyCancelSlipBroadcast {
  slipId: string
}

interface CancelSlipRouteOutcome {
  response: NextResponse
  salonPostCommit?: PostCommit
  legacyBroadcast?: LegacyCancelSlipBroadcast
}

async function runLegacyCancelSalarySlipInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  request: Request,
  id: string,
): Promise<{ response: NextResponse; broadcast: LegacyCancelSlipBroadcast | null }> {
  const parsed = await validateBody(request, cancelSalarySlipSchema)
  if (!parsed.success) return { response: parsed.response, broadcast: null }
  const { cancellationReason } = parsed.data

  const slip = await tx.query.salarySlips.findFirst({
    where: and(eq(salarySlips.tenantId, session.user.tenantId), eq(salarySlips.id, id)),
  })

  if (!slip) {
    return {
      response: NextResponse.json({ error: 'Salary slip not found' }, { status: 404 }),
      broadcast: null,
    }
  }

  if (slip.evidence !== null) {
    return {
      response: NextResponse.json(
        { error: 'Salon salary slips require the salon payroll workflow', code: 'SALON_PAYROLL_WORKFLOW_REQUIRED' },
        { status: 409 },
      ),
      broadcast: null,
    }
  }

  if (slip.status === 'cancelled') {
    return {
      response: NextResponse.json({ error: 'Salary slip is already cancelled' }, { status: 400 }),
      broadcast: null,
    }
  }

  // Reverse GL journal entries if submitted
  // Note: journalEntryId may not be set even when GL was posted (submit route doesn't store it),
  // so we check status only. reverseGLEntries safely returns [] if no entries exist.
  if (slip.status === 'submitted') {
    try {
      await reverseGLEntries(tx, session.user.tenantId, 'salary_slip', slip.id)
    } catch (glError) {
      logError('api/salary-slips/[id]/cancel/gl-reversal', glError)
    }
  }

  const [updated] = await tx
    .update(salarySlips)
    .set({
      status: 'cancelled',
      cancelledAt: new Date(),
      cancelledBy: session.user.id,
      cancellationReason,
      updatedAt: new Date(),
    })
    .where(and(eq(salarySlips.tenantId, session.user.tenantId), eq(salarySlips.id, id)))
    .returning()

  return {
    response: NextResponse.json(updated),
    broadcast: { slipId: id },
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

    const outcome = await withTenantTransaction(session, async (db): Promise<CancelSlipRouteOutcome> => {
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
        const legacy = await runLegacyCancelSalarySlipInTx(db, session, request, id)
        return {
          response: legacy.response,
          legacyBroadcast: legacy.broadcast ?? undefined,
        }
      }
      if (tenant.status !== 'active') {
        return { response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
      }

      const { actor, scope } = await requireFreshPayrollAuthorityWithScope(db, session)

      const [slip] = await db
        .select({ id: salarySlips.id, evidence: salarySlips.evidence })
        .from(salarySlips)
        .where(and(eq(salarySlips.tenantId, session.user.tenantId), eq(salarySlips.id, id)))
        .limit(1)
      if (!slip) {
        return { response: NextResponse.json({ error: 'Salary slip not found' }, { status: 404 }) }
      }
      if (slip.evidence === null) {
        const legacy = await runLegacyCancelSalarySlipInTx(db, session, request, id)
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

      const result = await cancelSalonSalarySlipInTx(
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
      logAndBroadcast(session.user.tenantId, 'salary-slip', 'updated', outcome.legacyBroadcast.slipId)
    }
    return withPrivateNoStore(outcome.response)
  } catch (error) {
    if (error instanceof AbortWrite) {
      return withPrivateNoStore(error.response)
    }
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return withPrivateNoStore(refusal)

    logError('api/salary-slips/[id]/cancel', error)
    return withPrivateNoStore(
      NextResponse.json({ error: 'Failed to cancel salary slip' }, { status: 500 }),
    )
  }
}
