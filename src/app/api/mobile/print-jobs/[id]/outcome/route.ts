import type { NextRequest } from 'next/server'
import { requireBranchAccess } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal, mobileJson, mobileRefusal,
  mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import {
  mobilePrintRefusal, recordMobilePrintOutcome, withMobilePrintContext,
} from '@/lib/mobile/print'
import { MOBILE_PRINT_MAX_BODY_BYTES, mobilePrintJobIdPattern, mobilePrintJobOutcomeSchema } from '@/lib/mobile/print-schemas'
import { demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/mobile/print-jobs/[id]/outcome — the single delivery outcome of
 * one claimed print job (037-G T044, FR-020). The same scope and permission
 * as the claim; the job must be claimed, so an outcome is recorded once and a
 * proven not_sent original is the only state a fresh claim may take again. An
 * outcome never retries a delivery and never writes a business effect.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params
  if (!mobilePrintJobIdPattern.test(id)) return mobileRefusal(404, 'NOT_FOUND')
  const ingress = mobileIngressRefusal(request, `/api/mobile/print-jobs/${id}/outcome`)
  if (ingress) return ingress
  if (!demoSaleGateOpen()) return mobileRefusal(404, 'NOT_FOUND')
  if (!loginBodyWithinLimit(request, MOBILE_PRINT_MAX_BODY_BYTES)) return mobileRefusal(400, 'INVALID_REQUEST')
  try {
    if (!(await verifyDemoDatabase())) return mobileRefusal(404, 'NOT_FOUND')
    const session = await authenticateMobileCredential(mobileBearerCredential(request))
    if (!session.ok) return mobileRefusal(session.status, session.code)
    const binding = mobilePosBinding(session)
    if (!binding) return mobileRefusal(403, 'BRANCH_DENIED')
    const actor = await resolveMobilePosActor(session, binding)
    if (!actor) return mobileRefusal(403, 'BRANCH_DENIED')
    const parsed = await validateBody(
      withBoundedLoginBody(request, MOBILE_PRINT_MAX_BODY_BYTES),
      mobilePrintJobOutcomeSchema,
      { strictBody: true },
    )
    if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
    const guard = await withCurrentMobileSession(session, () =>
      withMobilePrintContext<{ jobId: string; state: string }>(session, actor, binding, async (tx, member, scope) => {
        requireBranchAccess(scope, binding.branchId)
        return recordMobilePrintOutcome(tx, {
          binding, member, jobId: id, input: parsed.data,
        })
      }))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    if (guard.value.kind === 'ok') return mobileJson(guard.value.value)
    if (guard.value.kind === 'refused') {
      const refusal = mobilePrintRefusal(guard.value.code)
      return mobileRefusal(refusal.status, refusal.code)
    }
    return mobileRefusal(503, 'VALIDATION_UNAVAILABLE')
  } catch {
    return mobileUnavailableRefusal('print job outcome')
  }
}
