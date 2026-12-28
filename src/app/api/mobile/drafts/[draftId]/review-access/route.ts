import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { validateBody } from '@/lib/validation/helpers'
import {
  loginBodyWithinLimit, mobileBearerCredential, mobileIngressRefusal, mobileJson, mobileRefusal, withBoundedLoginBody,
} from '@/lib/mobile/contract'
import {
  MOBILE_DRAFT_ID_PATTERN, MOBILE_DRAFT_MAX_BODY_BYTES, mobileDraftReviewSchema,
} from '@/lib/mobile/draft-schemas'
import {
  auditDraftReview, isDraftDisposed, issueDraftGrant, mobileDraftResponse, readDraftBinding, readDraftGrant,
  withMobileDraftContext, type MobileDraftResult,
} from '@/lib/mobile/drafts'
import { mobilePosBinding, resolveMobilePosActor } from '@/lib/mobile/pos'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type ReviewStep =
  | { kind: 'open'; grant: string; expiresAt: number }
  | { kind: 'done' }
  | { kind: 'invalid' }
  | { kind: 'denied' }
  | { kind: 'unavailable' }

function reviewValueResponse(value: ReviewStep): Response {
  switch (value.kind) {
    case 'open': return mobileJson({ grant: value.grant, expiresAt: value.expiresAt })
    case 'done': return mobileJson({ success: true })
    case 'invalid': return mobileRefusal(400, 'INVALID_REQUEST')
    case 'denied': return mobileRefusal(403, 'BRANCH_DENIED')
    case 'unavailable': return mobileRefusal(503, 'VALIDATION_UNAVAILABLE')
  }
}

/**
 * POST /api/mobile/drafts/[draftId]/review-access — limited online review of
 * one sealed local draft. The supervisor signs in separately on the same
 * installation, so the request carries the installation binding of the issuer
 * and the live session of the reviewer: the two must share the tenant and the
 * branch, and the issuer may never review their own draft. `open` issues a
 * five-minute grant bound to installation, draft, revision, digest, scope and
 * supervisor; `check` revalidates a grant; `discard` and `expire` record the
 * audited disposal. A disposal is terminal: the audited record closes the
 * handle, so no later open, check — even with the old grant — or second
 * disposal succeeds. `check` and `discard` always require a grant; only the
 * owner's expiry report may come without one. The cart contents never reach
 * the server, no grant ever becomes a sale, and every grant and disposal is
 * written to the audit log.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ draftId: string }> }): Promise<Response> {
  const { draftId } = await params
  if (!MOBILE_DRAFT_ID_PATTERN.test(draftId)) return mobileRefusal(404, 'NOT_FOUND')
  const ingress = mobileIngressRefusal(request, `/api/mobile/drafts/${draftId}/review-access`)
  if (ingress) return ingress
  if (!loginBodyWithinLimit(request, MOBILE_DRAFT_MAX_BODY_BYTES)) return mobileRefusal(400, 'INVALID_REQUEST')
  try {
    const session = await authenticateMobileCredential(mobileBearerCredential(request))
    if (!session.ok) return mobileRefusal(session.status, session.code)
    const binding = mobilePosBinding(session)
    if (!binding) return mobileRefusal(403, 'BRANCH_DENIED')
    const actor = await resolveMobilePosActor(session, binding)
    if (!actor) return mobileRefusal(403, 'BRANCH_DENIED')
    const parsed = await validateBody(withBoundedLoginBody(request, MOBILE_DRAFT_MAX_BODY_BYTES), mobileDraftReviewSchema, { strictBody: true })
    if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
    const claimed = readDraftBinding(parsed.data.binding, parsed.data.installationId)
    if (!claimed) return mobileRefusal(400, 'INVALID_REQUEST')
    // Supervisor and sealed installation must share the same tenant and
    // branch; the issuer user of the binding may differ from the session user.
    if (claimed.tenantId !== binding.tenantId || claimed.branchId !== binding.branchId) {
      return mobileRefusal(403, 'BRANCH_DENIED')
    }
    // The owner's own expiry report needs no permission; every supervisor
    // action re-reads the live manageSales authority inside the transaction.
    const permission = parsed.data.action === 'expire' && !parsed.data.grant ? null : 'manageSales' as const
    const guard = await withCurrentMobileSession(session, () =>
      withMobileDraftContext<ReviewStep>(session, actor, binding, permission, async (tx, person, ctx): Promise<MobileDraftResult<ReviewStep>> => {
        requireBranchAccess(scopeOf(person), ctx.branchId)
        const { action, installationId, revision, digest, grant } = parsed.data
        // An audited disposal is terminal: nothing may touch the handle again.
        if (await isDraftDisposed(tx, ctx.tenantId, draftId)) return { kind: 'denied' }
        if (action === 'open') {
          if (claimed.userId === ctx.userId) return { kind: 'denied' }
          const issued = issueDraftGrant({
            installationId,
            draftId,
            revision,
            digest,
            tenantId: ctx.tenantId,
            branchId: ctx.branchId,
            issuerUserId: claimed.userId,
            supervisorUserId: ctx.userId,
          })
          if (!issued) return { kind: 'unavailable' }
          await auditDraftReview(tx, {
            tenantId: ctx.tenantId, userId: ctx.userId, draftId, action: 'open', revision, digest, installationId,
          })
          return { kind: 'ok', value: { kind: 'open', grant: issued.grant, expiresAt: issued.expiresAt } }
        }
        if (action === 'check' || action === 'discard') {
          // A live grant is required, whatever the caller's role or permission.
          if (!grant) return { kind: 'invalid', code: 'INVALID_REQUEST' }
          const fields = readDraftGrant(grant, {
            installationId,
            draftId,
            revision,
            digest,
            tenantId: ctx.tenantId,
            branchId: ctx.branchId,
            issuerUserId: claimed.userId,
          })
          if (!fields || fields.supervisorUserId !== ctx.userId) return { kind: 'denied' }
          if (action === 'discard') {
            await auditDraftReview(tx, {
              tenantId: ctx.tenantId, userId: ctx.userId, draftId, action, revision, digest, installationId,
            })
          }
          return { kind: 'ok', value: { kind: 'done' } }
        }
        // action === 'expire': the supervisor reports the expired review with
        // their grant; without a grant only the owner reports the disposal of
        // their own sealed draft, and nobody else learns anything.
        if (grant) {
          const fields = readDraftGrant(grant, {
            installationId,
            draftId,
            revision,
            digest,
            tenantId: ctx.tenantId,
            branchId: ctx.branchId,
            issuerUserId: claimed.userId,
          })
          if (!fields || fields.supervisorUserId !== ctx.userId) return { kind: 'denied' }
        } else if (claimed.userId !== ctx.userId) {
          return { kind: 'denied' }
        }
        await auditDraftReview(tx, {
          tenantId: ctx.tenantId, userId: ctx.userId, draftId, action: 'expire', revision, digest, installationId,
        })
        return { kind: 'ok', value: { kind: 'done' } }
      }))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    const result = guard.value
    // The denied, permission, invalid and unavailable outcomes of the draft
    // context answer the contract refusal codes through the shared mapper.
    if (result.kind === 'ok') return reviewValueResponse(result.value)
    return mobileDraftResponse(result)
  } catch {
    return mobileRefusal(503, 'VALIDATION_UNAVAILABLE')
  }
}
