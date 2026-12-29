import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal, mobileRefusal,
  mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import { readDraftBinding } from '@/lib/mobile/drafts'
import { mobileOperationResponse, withMobileOperationContext } from '@/lib/mobile/operations'
import { demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { previewMobileReturn } from '@/lib/mobile/return'
import { MOBILE_RETURN_MAX_BODY_BYTES, mobileReturnPreviewSchema } from '@/lib/mobile/return-schemas'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/mobile/returns/preview — the read-only returnable view of one
 * original invoice of the bound branch (037-D T029, FR-013). The live
 * session, membership, branch scope and processReturns permission are
 * re-read, and the answer carries the remaining quantity of every line and
 * the remaining refundable balance of every tender, prior partial returns
 * included. Nothing is locked and nothing is written; the confirm re-reads
 * the same view under the original-invoice lock and refuses any intent the
 * preview could not have promised. A wrong-branch or unknown invoice answers
 * the same 404 and discloses nothing.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, '/api/mobile/returns/preview')
  if (ingress) return ingress
  if (!demoSaleGateOpen()) return mobileRefusal(404, 'NOT_FOUND')
  if (!loginBodyWithinLimit(request, MOBILE_RETURN_MAX_BODY_BYTES)) return mobileRefusal(400, 'INVALID_REQUEST')
  try {
    if (!(await verifyDemoDatabase())) return mobileRefusal(404, 'NOT_FOUND')
    const session = await authenticateMobileCredential(mobileBearerCredential(request))
    if (!session.ok) return mobileRefusal(session.status, session.code)
    const binding = mobilePosBinding(session)
    if (!binding) return mobileRefusal(403, 'BRANCH_DENIED')
    const actor = await resolveMobilePosActor(session, binding)
    if (!actor) return mobileRefusal(403, 'BRANCH_DENIED')
    const parsed = await validateBody(
      withBoundedLoginBody(request, MOBILE_RETURN_MAX_BODY_BYTES),
      mobileReturnPreviewSchema,
      { strictBody: true },
    )
    if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
    const claimed = readDraftBinding(parsed.data.binding, parsed.data.installationId)
    if (!claimed) return mobileRefusal(400, 'INVALID_REQUEST')
    // The server verifies the binding against the issued context, never
    // against a scope the page supplied.
    if (claimed.tenantId !== binding.tenantId || claimed.userId !== binding.userId || claimed.branchId !== binding.branchId) {
      return mobileRefusal(403, 'BRANCH_DENIED')
    }
    const guard = await withCurrentMobileSession(session, () =>
      withMobileOperationContext(session, actor, binding, async (tx, person, ctx) => {
        requireBranchAccess(scopeOf(person), ctx.branchId)
        return previewMobileReturn(tx, ctx, parsed.data.invoiceId)
      }, 'processReturns'))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileOperationResponse(guard.value)
  } catch {
    return mobileUnavailableRefusal('return preview')
  }
}
