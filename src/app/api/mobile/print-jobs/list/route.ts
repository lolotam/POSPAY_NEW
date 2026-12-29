import type { NextRequest } from 'next/server'
import { requireBranchAccess } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal, mobileJson, mobileRefusal,
  mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import {
  listMobilePrintJobs, mobilePrintRefusal, withMobilePrintContext, type MobilePrintListEntry,
} from '@/lib/mobile/print'
import { MOBILE_PRINT_MAX_BODY_BYTES, mobilePrintJobListSchema } from '@/lib/mobile/print-schemas'
import { demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/mobile/print-jobs/list — the scoped list of the original print
 * jobs of one document (037-G T044, FR-020). The body names the document kind
 * and id; the answer carries the active in-scope destinations and their job
 * state — jobId, destinationId, name, mode, transport, paperMm,
 * capabilityRevision and state — and never a target reference, so the page
 * cannot learn a raw endpoint. The live session, membership, branch and the
 * document kind's permission are re-read per call; a foreign document answers
 * an empty list.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, '/api/mobile/print-jobs/list')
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
      mobilePrintJobListSchema,
      { strictBody: true },
    )
    if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
    const guard = await withCurrentMobileSession(session, () =>
      withMobilePrintContext<{ jobs: MobilePrintListEntry[] }>(session, actor, binding, async (tx, member, scope) => {
        requireBranchAccess(scope, binding.branchId)
        return listMobilePrintJobs(tx, { binding, member, input: parsed.data })
      }))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    if (guard.value.kind === 'ok') return mobileJson({ jobs: guard.value.value.jobs })
    if (guard.value.kind === 'refused') {
      const refusal = mobilePrintRefusal(guard.value.code)
      return mobileRefusal(refusal.status, refusal.code)
    }
    return mobileRefusal(503, 'VALIDATION_UNAVAILABLE')
  } catch {
    return mobileUnavailableRefusal('print job list')
  }
}
