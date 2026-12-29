import type { NextRequest } from 'next/server'
import { requireBranchAccess } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  MOBILE_MANAGEMENT_PATH, loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal,
  mobileRefusal, mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import { MAX_DEMO_BODY_BYTES, demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { mobileManagementBodySchema, mobileManagementResponse, runManagementAction, withMobileManagementContext } from '@/lib/mobile/management'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

// The PosPayManagement v1 bridge endpoint (037-F T038–T040): one POST of
// { action, input } over the shared records of the bound tenant and branch,
// 200 mobileJson for a raw method result and the mobileRefusal codes of the
// management fixture contract. No data wrapper, no caller-trusted figure and
// no offline queue. The four review/confirm actions reserve and commit
// through the mobile_operations engine inside the same transaction.
// No business-type restriction: the daily management surface serves every
// demo tenant.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, MOBILE_MANAGEMENT_PATH)
  if (ingress) return ingress
  if (!demoSaleGateOpen()) return mobileRefusal(404, 'NOT_FOUND')
  if (!loginBodyWithinLimit(request, MAX_DEMO_BODY_BYTES)) return mobileRefusal(400, 'INVALID_REQUEST')
  try {
    if (!(await verifyDemoDatabase())) return mobileRefusal(404, 'NOT_FOUND')
    const session = await authenticateMobileCredential(mobileBearerCredential(request))
    if (!session.ok) return mobileRefusal(session.status, session.code)
    const binding = mobilePosBinding(session)
    if (!binding) return mobileRefusal(403, 'BRANCH_DENIED')
    const actor = await resolveMobilePosActor(session, binding)
    if (!actor) return mobileRefusal(403, 'BRANCH_DENIED')
    const parsed = await validateBody(withBoundedLoginBody(request, MAX_DEMO_BODY_BYTES), mobileManagementBodySchema, { strictBody: true })
    if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
    // The input of each action is judged strictly inside the module that
    // serves it; the refusals the fixture binds to 403/409 stay there.
    const guard = await withCurrentMobileSession(session, () =>
      withMobileManagementContext(session, actor, binding, async (tx, member, ctx, scope) => {
        requireBranchAccess(scope, ctx.branchId)
        return runManagementAction(tx, member, ctx, scope, parsed.data.action, parsed.data.input)
      }))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileManagementResponse(guard.value)
  } catch {
    return mobileUnavailableRefusal('demo management')
  }
}
