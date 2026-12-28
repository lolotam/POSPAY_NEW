import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal, mobileRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import {
  MOBILE_DRAFT_ID_PATTERN, MOBILE_DRAFT_MAX_BODY_BYTES, mobileDraftQuoteSchema,
} from '@/lib/mobile/draft-schemas'
import { mobileDraftResponse, quoteDraftCart, readDemoDraftCatalog, readDraftBinding, withMobileDraftContext } from '@/lib/mobile/drafts'
import { mobilePosBinding, resolveMobilePosActor } from '@/lib/mobile/pos'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/mobile/drafts/[draftId]/quote — revalidates an offline draft
 * against the live session, permission, prices and stock of the bound branch
 * and answers `ready`, `changed` or `insufficient` with the current prices
 * and total. The binding must be the one issued to this installation for the
 * session context; a mismatched scope seals the draft (403), a failed session
 * locks it pending revalidation (401). The quote is read-only: no draft row,
 * no cart content and no business write is ever stored.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ draftId: string }> }): Promise<Response> {
  const { draftId } = await params
  if (!MOBILE_DRAFT_ID_PATTERN.test(draftId)) return mobileRefusal(404, 'NOT_FOUND')
  const ingress = mobileIngressRefusal(request, `/api/mobile/drafts/${draftId}/quote`)
  if (ingress) return ingress
  if (!loginBodyWithinLimit(request, MOBILE_DRAFT_MAX_BODY_BYTES)) return mobileRefusal(400, 'INVALID_REQUEST')
  try {
    const session = await authenticateMobileCredential(mobileBearerCredential(request))
    if (!session.ok) return mobileRefusal(session.status, session.code)
    const binding = mobilePosBinding(session)
    if (!binding) return mobileRefusal(403, 'BRANCH_DENIED')
    const actor = await resolveMobilePosActor(session, binding)
    if (!actor) return mobileRefusal(403, 'BRANCH_DENIED')
    const parsed = await validateBody(withBoundedLoginBody(request, MOBILE_DRAFT_MAX_BODY_BYTES), mobileDraftQuoteSchema, { strictBody: true })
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
      withMobileDraftContext(session, actor, binding, 'createSales', async (tx, person, ctx) => {
        requireBranchAccess(scopeOf(person), ctx.branchId)
        return quoteDraftCart(tx, ctx, parsed.data.lines, demoCatalog)
      }))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileDraftResponse(guard.value)
  } catch {
    return mobileRefusal(503, 'VALIDATION_UNAVAILABLE')
  }
}
