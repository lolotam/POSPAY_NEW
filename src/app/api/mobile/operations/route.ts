import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  MOBILE_OPERATIONS_PATH, loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal,
  mobileRefusal, mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import { readDemoDraftCatalog, readDraftBinding } from '@/lib/mobile/drafts'
import { MOBILE_OPERATION_MAX_BODY_BYTES, mobileOperationReserveSchema } from '@/lib/mobile/operation-schemas'
import { discoverMobileOperations, mobileOperationResponse, reserveMobileOperation, withMobileOperationContext } from '@/lib/mobile/operations'
import { demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/mobile/operations — reserves the scoped sale operation of one
 * bound draft (037-D T023, FR-009). The server revalidates the live session,
 * membership, branch scope, createSales permission, prices, stock and the
 * open demo shift read-only, then freezes the intent: the canonical
 * operation id, the accepted revision and the reviewed terms fingerprint. A
 * repeat reserve returns the same unresolved operation, a stale intent is
 * refused and a material change is answered with `review_required`. Reserve
 * holds no payment and creates no sale or kitchen effect.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, MOBILE_OPERATIONS_PATH)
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
    const parsed = await validateBody(withBoundedLoginBody(request, MOBILE_OPERATION_MAX_BODY_BYTES), mobileOperationReserveSchema, { strictBody: true })
    if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
    const claimed = readDraftBinding(parsed.data.binding, parsed.data.installationId)
    if (!claimed) return mobileRefusal(400, 'INVALID_REQUEST')
    // The server verifies the binding against the issued context, never
    // against a scope the page supplied; a stale or foreign binding seals.
    if (claimed.tenantId !== binding.tenantId || claimed.userId !== binding.userId || claimed.branchId !== binding.branchId) {
      return mobileRefusal(403, 'BRANCH_DENIED')
    }
    const demoCatalog = await readDemoDraftCatalog()
    const guard = await withCurrentMobileSession(session, () =>
      withMobileOperationContext(session, actor, binding, async (tx, person, ctx) => {
        requireBranchAccess(scopeOf(person), ctx.branchId)
        return reserveMobileOperation(tx, ctx, parsed.data, demoCatalog)
      }))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileOperationResponse(guard.value)
  } catch {
    return mobileUnavailableRefusal('operation reserve')
  }
}

/**
 * GET /api/mobile/operations — discovers the outstanding operations of the
 * bound branch after a local data loss. The read is scoped by the live
 * session context, the fresh actor scope and RLS, and carries no result
 * payload: only the unresolved work index the client may resume.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, MOBILE_OPERATIONS_PATH)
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
        return discoverMobileOperations(tx, ctx)
      }))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileOperationResponse(guard.value)
  } catch {
    return mobileUnavailableRefusal('operation discovery')
  }
}
