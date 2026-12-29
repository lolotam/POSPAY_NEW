import type { NextRequest } from 'next/server'
import { requireBranchAccess } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  MOBILE_RESTAURANT_PATH, loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal,
  mobileRefusal, mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import { mobileRestaurantBodySchema } from '@/lib/mobile/restaurant-schemas'
import { MAX_DEMO_BODY_BYTES, demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { mobileRestaurantResponse, runMobileRestaurantAction, withMobileRestaurantContext } from '@/lib/mobile/restaurant'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

// The PosPayRestaurant v1 bridge endpoint (037-E1 T033): one POST of
// { action, input } over the shared demo branch ledger, 200 mobileJson for a
// raw method result and the mobileRefusal codes of the fixture contract.
// No data wrapper, no caller-trusted price and no offline queue.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, MOBILE_RESTAURANT_PATH)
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
    const parsed = await validateBody(withBoundedLoginBody(request, MAX_DEMO_BODY_BYTES), mobileRestaurantBodySchema, { strictBody: true })
    if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
    // The input of each action is judged against its own schema inside the
    // dispatcher; the refusals the fixture binds to 403/409 stay there.
    const guard = await withCurrentMobileSession(session, () =>
      withMobileRestaurantContext(session, actor, binding, async (tx, member, ctx, scope) => {
        requireBranchAccess(scope, ctx.branchId)
        return runMobileRestaurantAction(tx, member, ctx, parsed.data.action, parsed.data.input)
      }))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileRestaurantResponse(guard.value)
  } catch {
    return mobileUnavailableRefusal('demo restaurant')
  }
}
