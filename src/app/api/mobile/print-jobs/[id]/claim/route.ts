import type { NextRequest } from 'next/server'
import { requireBranchAccess } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal, mobileJson, mobileRefusal,
  mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import {
  claimMobilePrintJob, mobilePrintRefusal, withMobilePrintContext, type MobilePrintClaimView,
} from '@/lib/mobile/print'
import { MOBILE_PRINT_MAX_BODY_BYTES, mobilePrintJobClaimSchema, mobilePrintJobIdPattern } from '@/lib/mobile/print-schemas'
import { demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/mobile/print-jobs/[id]/claim — the single claim of one print job
 * (037-G T044, FR-020). The handler authorizes the live session first, then
 * the transaction locks the job row FOR UPDATE, re-reads the live membership,
 * branch and the document kind's permission after the wait, verifies the
 * presented capability against the current registration, and only then
 * claims: an original answers its prepared document once — the shared kitchen
 * original is stamped in the same transaction the browser print route runs —
 * and an explicit marked copy is a fresh row of the same document. A stale
 * capability, a claimed or uncertain original and a portion the browser
 * already stamped are refused with the job untouched.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params
  if (!mobilePrintJobIdPattern.test(id)) return mobileRefusal(404, 'NOT_FOUND')
  const ingress = mobileIngressRefusal(request, `/api/mobile/print-jobs/${id}/claim`)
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
      mobilePrintJobClaimSchema,
      { strictBody: true },
    )
    if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
    const guard = await withCurrentMobileSession(session, () =>
      withMobilePrintContext<MobilePrintClaimView>(session, actor, binding, async (tx, member, scope) => {
        requireBranchAccess(scope, binding.branchId)
        return claimMobilePrintJob(tx, {
          actor, binding, member, scope, jobId: id, input: parsed.data,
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
    return mobileUnavailableRefusal('print job claim')
  }
}
