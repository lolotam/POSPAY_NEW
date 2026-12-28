import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  MOBILE_POS_SALE_PATH, loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal,
  mobileRefusal, mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import { mobilePosSaleSchema } from '@/lib/mobile/pos-schemas'
import { parseKwdMills } from '@/lib/mobile/pos-money'
import {
  MAX_DEMO_BODY_BYTES, demoIdempotencyKey, demoSaleGateOpen, mobilePosBinding, mobilePosResponse,
  resolveMobilePosActor, verifyDemoDatabase, withMobilePosContext,
} from '@/lib/mobile/pos'
import { recordDemoSale } from '@/lib/mobile/pos-sale'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, MOBILE_POS_SALE_PATH)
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
    const idempotencyKey = demoIdempotencyKey(request)
    const parsed = await validateBody(withBoundedLoginBody(request, MAX_DEMO_BODY_BYTES), mobilePosSaleSchema, { strictBody: true })
    if (!parsed.success || !idempotencyKey) return mobileRefusal(400, 'INVALID_REQUEST')
    const clientTotalMills = parseKwdMills(parsed.data.total)
    if (clientTotalMills === null) return mobileRefusal(400, 'INVALID_REQUEST')
    const guard = await withCurrentMobileSession(session, async () => true)
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    const outcome = await withMobilePosContext(session, actor, binding, async (tx, person, ctx) => {
      requireBranchAccess(scopeOf(person), ctx.branchId)
      return recordDemoSale(tx, {
        ctx,
        shiftId: parsed.data.shiftId,
        idempotencyKey,
        customerId: parsed.data.customerId,
        lines: parsed.data.lines,
        clientTotal: parsed.data.total,
        clientTotalMills,
      })
    })
    return mobilePosResponse(outcome)
  } catch {
    return mobileUnavailableRefusal('demo sale')
  }
}
