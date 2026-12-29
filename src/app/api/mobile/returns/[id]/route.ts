import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import {
  mobileBearerCredential, mobileIngressRefusal, mobileRefusal, mobileUnavailableRefusal,
} from '@/lib/mobile/contract'
import { MOBILE_RETURN_OPERATION_ID_PATTERN } from '@/lib/mobile/return-schemas'
import { mobileOperationResponse, readMobileOperationStatus, withMobileOperationContext } from '@/lib/mobile/operations'
import { demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/mobile/returns/[id] — the read-only authoritative outcome of one
 * RETURN operation after a reconnect, restart or interrupted response
 * (037-D T029, FR-009). The id is the operation id the confirm carried, and
 * the answer is the same authoritative operation status the sale status
 * endpoint reports — the identical view fields — for the return kind only:
 * a sale operation under the same id answers the same 404 and is read
 * through /api/mobile/operations/[id]. The live session, membership, branch
 * scope and processReturns permission are re-read, and only an operation of
 * the bound branch inside the person's scope is answered; an unknown,
 * foreign, out-of-scope or other-kind id returns the same 404 and
 * discloses nothing.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params
  if (!MOBILE_RETURN_OPERATION_ID_PATTERN.test(id)) return mobileRefusal(404, 'NOT_FOUND')
  const ingress = mobileIngressRefusal(request, `/api/mobile/returns/${id}`)
  if (ingress) return ingress
  if (!demoSaleGateOpen()) return mobileRefusal(404, 'NOT_FOUND')
  try {
    if (!(await verifyDemoDatabase())) return mobileRefusal(404, 'NOT_FOUND')
    const session = await authenticateMobileCredential(mobileBearerCredential(request))
    if (!session.ok) return mobileRefusal(session.status, session.code)
    const binding = mobilePosBinding(session)
    if (!binding) return mobileRefusal(403, 'BRANCH_DENIED')
    const actor = await resolveMobilePosActor(session, binding)
    if (!actor) return mobileRefusal(403, 'BRANCH_DENIED')
    const guard = await withCurrentMobileSession(session, () =>
      withMobileOperationContext(session, actor, binding, async (tx, person, ctx) => {
        requireBranchAccess(scopeOf(person), ctx.branchId)
        return readMobileOperationStatus(tx, ctx, id, 'return')
      }, 'processReturns'))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileOperationResponse(guard.value)
  } catch {
    return mobileUnavailableRefusal('return status')
  }
}
