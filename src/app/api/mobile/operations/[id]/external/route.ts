import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal, mobileRefusal,
  mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import {
  MOBILE_OPERATION_ID_PATTERN, MOBILE_OPERATION_MAX_BODY_BYTES, mobileOperationExternalSchema,
} from '@/lib/mobile/operation-schemas'
import {
  mobileOperationResponse, recordMobileExternalResult, startMobileExternalCollection,
  withMobileOperationContext,
} from '@/lib/mobile/operations'
import type { MobileExternalRecordView, MobileExternalStartView } from '@/lib/mobile/operations'
import { demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/mobile/operations/[id]/external — the online external-collection
 * boundary of one reserved operation (037-D T024, FR-010/FR-012).
 *
 * `action: 'start'` records the possibility of a collection on the server
 * BEFORE the staff is instructed to use an external terminal: one scoped
 * `pos_payment_attempts` row (state `pending`) is linked to the operation, so
 * exposure becomes durable and repeat collection and no-effect closure are
 * blocked from that moment. A repeat of the same attempt key replays the
 * current attempt and operation state — the lost-response answer — while a
 * different key on an open attempt or a generation under manual review is
 * refused.
 *
 * `action: 'record_terminal_evidence'` reports what the terminal actually
 * did through the shared terminal-attempt command: success with the approved
 * reference is recorded once and flags the operation `manual_review` (the
 * block survives a crash after approval and before settlement), a known
 * failure is reported without settling, and an unknown outcome keeps the
 * review block. The app never initiates a gateway charge and this path never
 * creates a sale: the settlement of the original operation (037-D T025)
 * alone commits it.
 *
 * After the live authorization the handler takes the operation row FOR
 * UPDATE (slot 0) and re-reads the live membership, branch and createSales
 * permission after the wait, so a revocation during the wait cannot act.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params
  if (!MOBILE_OPERATION_ID_PATTERN.test(id)) return mobileRefusal(404, 'NOT_FOUND')
  const ingress = mobileIngressRefusal(request, `/api/mobile/operations/${id}/external`)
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
      mobileOperationExternalSchema,
      { strictBody: true },
    )
    if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
    const command = parsed.data
    const guard = await withCurrentMobileSession(session, () =>
      withMobileOperationContext<MobileExternalStartView | MobileExternalRecordView>(session, actor, binding, async (tx, person, ctx) => {
        requireBranchAccess(scopeOf(person), ctx.branchId)
        if (command.action === 'start') {
          return startMobileExternalCollection(tx, {
            session, actor, binding, operationId: id,
            attemptKey: command.attemptKey,
            method: command.method,
            amount: command.amount,
            terminalId: command.terminalId,
            businessDate: command.businessDate,
          })
        }
        return recordMobileExternalResult(tx, { session, actor, binding, operationId: id, command })
      }))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileOperationResponse(guard.value)
  } catch {
    return mobileUnavailableRefusal('operation external')
  }
}
