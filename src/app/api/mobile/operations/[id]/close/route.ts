import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import {
  mobileBearerCredential, mobileIngressRefusal, mobileRefusal, mobileUnavailableRefusal,
} from '@/lib/mobile/contract'
import { MOBILE_OPERATION_ID_PATTERN } from '@/lib/mobile/operation-schemas'
import { closeMobileOperation, mobileOperationResponse, withMobileOperationContext } from '@/lib/mobile/operations'
import { demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/mobile/operations/[id]/close — the serialized no-effect closure
 * (037-D T023, FR-009). After the live authorization the handler takes the
 * operation row FOR UPDATE (slot 0), and only after the wait the live
 * membership, branch and createSales permission are re-read before any
 * mutation. A close never erases a committed result, never touches a
 * generation under manual review — both are reported unchanged even with a
 * linked payment attempt — refuses an exposed pending generation, and
 * durably seals the old generation; the registry guard keeps a late confirm
 * of it refused. Only the initiating user of the bound branch may close.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params
  if (!MOBILE_OPERATION_ID_PATTERN.test(id)) return mobileRefusal(404, 'NOT_FOUND')
  const ingress = mobileIngressRefusal(request, `/api/mobile/operations/${id}/close`)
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
      withMobileOperationContext(session, actor, binding, async (tx, person) => {
        requireBranchAccess(scopeOf(person), binding.branchId)
        return closeMobileOperation(tx, { session, actor, binding, operationId: id })
      }))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileOperationResponse(guard.value)
  } catch {
    return mobileUnavailableRefusal('operation close')
  }
}
