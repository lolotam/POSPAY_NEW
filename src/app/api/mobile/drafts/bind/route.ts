import crypto from 'node:crypto'
import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  MOBILE_DRAFTS_BIND_PATH, loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal,
  mobileRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import { MOBILE_DRAFT_MAX_BODY_BYTES, mobileDraftBindSchema } from '@/lib/mobile/draft-schemas'
import { issueDraftBinding, mobileDraftResponse, withMobileDraftContext } from '@/lib/mobile/drafts'
import { mobilePosBinding, resolveMobilePosActor } from '@/lib/mobile/pos'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/mobile/drafts/bind — binds the installation of the device to the
 * current validated membership, tenant and branch after the live checks, and
 * hands back an opaque binding the page never sees. The installation id comes
 * from the request when the device already has one and is generated on the
 * server on first use; both rebind the same installation. No draft row is
 * stored and no cart content is accepted.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, MOBILE_DRAFTS_BIND_PATH)
  if (ingress) return ingress
  if (!loginBodyWithinLimit(request, MOBILE_DRAFT_MAX_BODY_BYTES)) return mobileRefusal(400, 'INVALID_REQUEST')
  try {
    const session = await authenticateMobileCredential(mobileBearerCredential(request))
    if (!session.ok) return mobileRefusal(session.status, session.code)
    const binding = mobilePosBinding(session)
    if (!binding) return mobileRefusal(403, 'BRANCH_DENIED')
    const actor = await resolveMobilePosActor(session, binding)
    if (!actor) return mobileRefusal(403, 'BRANCH_DENIED')
    const parsed = await validateBody(withBoundedLoginBody(request, MOBILE_DRAFT_MAX_BODY_BYTES), mobileDraftBindSchema, { strictBody: true })
    if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
    const installationId = parsed.data.installationId ?? crypto.randomUUID()
    const guard = await withCurrentMobileSession(session, () =>
      withMobileDraftContext(session, actor, binding, 'createSales', async (tx, person, ctx) => {
        requireBranchAccess(scopeOf(person), ctx.branchId)
        const issued = issueDraftBinding(installationId, ctx)
        if (!issued) return { kind: 'unavailable' } as const
        return {
          kind: 'ok',
          value: { installationId, binding: issued, tenantId: ctx.tenantId, branchId: ctx.branchId, userId: ctx.userId },
        } as const
      }))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileDraftResponse(guard.value)
  } catch {
    return mobileRefusal(503, 'VALIDATION_UNAVAILABLE')
  }
}
