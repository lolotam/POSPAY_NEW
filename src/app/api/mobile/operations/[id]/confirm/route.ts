import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal, mobileRefusal,
  mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import { readDraftBinding } from '@/lib/mobile/drafts'
import {
  MOBILE_OPERATION_ID_PATTERN, MOBILE_OPERATION_MAX_BODY_BYTES, mobileOperationConfirmSchema,
} from '@/lib/mobile/operation-schemas'
import { confirmMobileOperation, type MobileOperationConfirmView } from '@/lib/mobile/operation-confirm'
import { mobileOperationResponse, withMobileOperationContext } from '@/lib/mobile/operations'
import { demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/mobile/operations/[id]/confirm — the transactionally fenced
 * confirmation of one reserved sale operation (037-D T025, FR-008/FR-009/
 * FR-012/FR-013). The request re-presents the frozen terms of the
 * reservation (bound draft binding, shift, customer, reviewed lines), the
 * accepted revision, the active confirmation generation and the reviewed
 * terms fingerprint, plus the simulated tenders that collect the total. The
 * handler authorizes the live session first, then the confirming transaction
 * takes the operation row FOR UPDATE (slot 0 of the shared lock order),
 * re-reads the live membership, branch and createSales permission after the
 * wait, and commits in ONE transaction: the authoritative receipt, the
 * tenders with cash kept and change, the stock deduction, the deduplicated
 * receipt output intent, the committed operation result and — for a
 * generation under manual review — the matched approved external attempt.
 * A repeated matching confirmation returns the stored result even after a
 * lost response; a changed cart, a stale revision or a closed generation is
 * refused. No gateway is called and the beta demo sale route is untouched.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params
  if (!MOBILE_OPERATION_ID_PATTERN.test(id)) return mobileRefusal(404, 'NOT_FOUND')
  const ingress = mobileIngressRefusal(request, `/api/mobile/operations/${id}/confirm`)
  if (ingress) return ingress
  if (!demoSaleGateOpen()) return mobileRefusal(404, 'NOT_FOUND')
  if (!loginBodyWithinLimit(request, MOBILE_OPERATION_MAX_BODY_BYTES)) return mobileRefusal(400, 'INVALID_REQUEST')
  try {
    if (!(await verifyDemoDatabase())) return mobileRefusal(404, 'NOT_FOUND')
    const session = await authenticateMobileCredential(mobileBearerCredential(request))
    if (!session.ok) return mobileRefusal(session.status, session.code)
    const binding = mobilePosBinding(session)
    if (!binding) return mobileRefusal(403, 'BRANCH_DENIED')
    const actor = await resolveMobilePosActor(session, binding)
    if (!actor) return mobileRefusal(403, 'BRANCH_DENIED')
    const parsed = await validateBody(
      withBoundedLoginBody(request, MOBILE_OPERATION_MAX_BODY_BYTES),
      mobileOperationConfirmSchema,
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
      withMobileOperationContext<MobileOperationConfirmView>(session, actor, binding, async (tx, person, ctx) => {
        requireBranchAccess(scopeOf(person), ctx.branchId)
        return confirmMobileOperation(tx, {
          session, actor, binding, operationId: id, person, input: parsed.data,
        })
      }))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileOperationResponse(guard.value)
  } catch {
    return mobileUnavailableRefusal('operation confirm')
  }
}
