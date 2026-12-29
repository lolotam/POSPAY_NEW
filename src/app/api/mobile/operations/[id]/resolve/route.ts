import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal, mobileRefusal,
  mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import { MOBILE_OPERATION_ID_PATTERN, MOBILE_OPERATION_MAX_BODY_BYTES } from '@/lib/mobile/operation-schemas'
import { mobileOperationResponse, resolveMobileOperationReview, withMobileOperationContext } from '@/lib/mobile/operations'
import { demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { resolvePayment } from '@/lib/pos/terminal-attempt-core'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/mobile/operations/[id]/resolve — the authorized same-branch
 * manual review of a blocked operation (037-D T024, FR-010). A current
 * manager with a fresh `manageSales` read — re-read after the slot-0 wait —
 * records the permitted, auditable disposition through the shared
 * `resolve_terminal_payment` command: the reference is preserved, the
 * decision settles at most once and is audited on the attempt
 * (`resolvedBy`/`resolvedAt` plus the command and its hash). A verified
 * approval keeps the operation blocked in `manual_review` until the scoped
 * settlement of the original operation (037-D T025) commits the sale and the
 * final linkage together — this path never releases a confirmed external
 * collection and never creates a sale. A definitive verified decline or an
 * approved compensation seals the generation `closed_no_effect` and releases
 * the block. A terminal disposition and a terminal operation row are never
 * rewritten, and only a reviewer of the operation's own branch can act.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params
  if (!MOBILE_OPERATION_ID_PATTERN.test(id)) return mobileRefusal(404, 'NOT_FOUND')
  const ingress = mobileIngressRefusal(request, `/api/mobile/operations/${id}/resolve`)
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
      resolvePayment,
      { strictBody: true },
    )
    if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
    const guard = await withCurrentMobileSession(session, () =>
      withMobileOperationContext(session, actor, binding, async (tx, person, ctx) => {
        requireBranchAccess(scopeOf(person), ctx.branchId)
        return resolveMobileOperationReview(tx, {
          session, actor, binding, operationId: id, command: parsed.data,
        })
      }, 'manageSales'))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileOperationResponse(guard.value)
  } catch {
    return mobileUnavailableRefusal('operation resolve')
  }
}
