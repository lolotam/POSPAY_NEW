import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal, mobileRefusal,
  mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import { readDraftBinding } from '@/lib/mobile/drafts'
import { confirmMobileReturn, type MobileReturnConfirmView } from '@/lib/mobile/return-confirm'
import { mobileOperationResponse, withMobileOperationContext } from '@/lib/mobile/operations'
import { demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { MOBILE_RETURN_MAX_BODY_BYTES, mobileReturnConfirmSchema } from '@/lib/mobile/return-schemas'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/mobile/returns/confirm — the transactionally fenced confirmation
 * of one linked return (037-D T029, FR-009/FR-013/FR-014). The handler
 * authorizes the live session first, then the confirming transaction takes
 * the operation row FOR UPDATE (slot 0 of the shared lock order) — reserving
 * it with the recomputed intent fingerprint when it does not exist yet —
 * re-reads the live membership, branch and processReturns permission after
 * the wait, locks the open demo shift (slot 1, the drawer the refund leaves)
 * and the original invoice in the shared order, validates the presented
 * lines and refund legs against the locked remaining amounts, and commits in
 * ONE transaction: the return record with its lines and refund legs, the
 * stock restock, the drawer movement, the receivable reduction of a credit
 * leg and the committed operation result. A repeated matching confirmation
 * returns the stored answer even after a lost response; a changed intent
 * under the same operation id is refused; a fresh partial return after a
 * committed one is a new operation. A refused intent rolls its reservation
 * back. No gateway is called and the shared /api/sales writer stays closed
 * to mobile clients.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, '/api/mobile/returns/confirm')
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
      mobileReturnConfirmSchema,
      { strictBody: true },
    )
    if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
    const claimed = readDraftBinding(parsed.data.binding, parsed.data.installationId)
    if (!claimed) return mobileRefusal(400, 'INVALID_REQUEST')
    // The server verifies the binding against the issued context, never
    // against a scope the page supplied; a stale or foreign binding seals.
    if (claimed.tenantId !== binding.tenantId || claimed.userId !== binding.userId || claimed.branchId !== binding.branchId) {
      return mobileRefusal(403, 'BRANCH_DENIED')
    }
    const guard = await withCurrentMobileSession(session, () =>
      withMobileOperationContext<MobileReturnConfirmView>(session, actor, binding, async (tx, person, ctx) => {
        requireBranchAccess(scopeOf(person), ctx.branchId)
        return confirmMobileReturn(tx, {
          session, actor, binding, person, input: parsed.data,
        })
      }, 'processReturns'))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileOperationResponse(guard.value)
  } catch {
    return mobileUnavailableRefusal('return confirm')
  }
}
