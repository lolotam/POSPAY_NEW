import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  MOBILE_POS_LOOKUP_PATH, loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal,
  mobileRefusal, mobileUnavailableRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import { mobilePosLookupSchema } from '@/lib/mobile/pos-schemas'
import {
  MAX_DEMO_BODY_BYTES, demoLookupBarcode, demoSaleGateOpen, mobilePosBinding, mobilePosResponse,
  lookupDemoItem, resolveMobilePosActor, verifyDemoDatabase, withMobilePosContext,
} from '@/lib/mobile/pos'
import { authenticateMobileCredential } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, MOBILE_POS_LOOKUP_PATH)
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
    const parsed = await validateBody(withBoundedLoginBody(request, MAX_DEMO_BODY_BYTES), mobilePosLookupSchema, { strictBody: true })
    if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
    const barcode = demoLookupBarcode(parsed.data.barcode)
    if (!barcode) return mobileRefusal(400, 'INVALID_REQUEST')
    const outcome = await withMobilePosContext(session, actor, binding, async (tx, person, ctx) => {
      requireBranchAccess(scopeOf(person), ctx.branchId)
      return lookupDemoItem(tx, ctx, barcode)
    })
    return mobilePosResponse(outcome)
  } catch {
    return mobileUnavailableRefusal('demo lookup')
  }
}
