import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { broadcastChange } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { reviewPayrollRunSchema } from '@/lib/validation/schemas/hr'
import { MoneyRangeError, MoneyScaleError } from '@/lib/money'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { PayrollCalculationError } from '@/lib/payroll/compute-salary-slip'
import { reviewSalonPayrollRun } from '@/lib/payroll/draft'
import { withPrivateNoStore } from '@/lib/payroll/transaction'

/**
 * The review of one salon payroll run (033 T050).
 *
 * The caller supplies the review version it saw and the full set of confirmed
 * candidate identities; the run refreshes every slip against the current locked
 * evidence and answers the replacement version with the per-slip change flags.
 * The whole write runs under the `payroll.review` idempotency envelope, and a
 * fresh review is broadcast only after the commit — never a replay, and never
 * a salary, only the id of the run.
 */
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
    // a scoped person is refused before any read (B7, OD-3) — and before the
    // body of the request is consumed.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return withPrivateNoStore(quotaError)

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return withPrivateNoStore(paramsParsed.response)
    const { id } = paramsParsed.data
    const normalizedId = id.toLowerCase()

    const parsed = await validateBody(request, reviewPayrollRunSchema, { strictBody: true })
    if (!parsed.success) return withPrivateNoStore(parsed.response)

    const response = await reviewSalonPayrollRun(session, request, normalizedId, parsed.data)

    // Only a fresh review is broadcast, never a replay.
    if (response.status === 200 && response.headers.get('Idempotent-Replay') !== 'true') {
      broadcastChange(session.user.tenantId, 'payroll-run', 'updated', normalizedId)
    }
    return response
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return withPrivateNoStore(refusal)

    logError('api/payroll-runs/[id]/review', error)
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return withPrivateNoStore(NextResponse.json({ error: error.message }, { status: 400 }))
    }
    if (error instanceof PayrollCalculationError) {
      return withPrivateNoStore(NextResponse.json({ error: error.message, code: error.code }, { status: 400 }))
    }
    return withPrivateNoStore(NextResponse.json({ error: 'Failed to review payroll run' }, { status: 500 }))
  }
}
