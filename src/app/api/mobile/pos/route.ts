import type { NextRequest } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { readLinkedMobileMember } from '@/lib/mobile/company-access'
import { holdsMobilePermission } from '@/lib/mobile/context'
import {
  MOBILE_POS_PATH, mobileBearerCredential, mobileIngressRefusal, mobileRefusal, mobileUnavailableRefusal,
} from '@/lib/mobile/contract'
import {
  demoSaleGateOpen, mobilePosBinding, mobilePosResponse, readDemoPosState, resolveMobilePosActor,
  verifyDemoDatabase, withMobilePosContext,
} from '@/lib/mobile/pos'
import { authenticateMobileCredential } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, MOBILE_POS_PATH)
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
    const outcome = await withMobilePosContext(session, actor, binding, async (tx, person, ctx) => {
      requireBranchAccess(scopeOf(person), ctx.branchId)
      const state = await readDemoPosState(tx, ctx)
      // The permission projection (037-D T030): the live processReturns read
      // of the current verified member, carried only when granted — an
      // absent field denies, so an older client and a revoked member both
      // stay closed. The return endpoints keep their own fresh checks.
      const member = await readLinkedMobileMember(tx, binding.tenantId, session.accountId)
      if (!member || member.user.id !== actor.userId) return { ok: true as const, value: state }
      if (!(await holdsMobilePermission(tx, member, 'processReturns'))) {
        return { ok: true as const, value: state }
      }
      return { ok: true as const, value: { ...state, canProcessReturns: true as const } }
    })
    return mobilePosResponse(outcome)
  } catch {
    return mobileUnavailableRefusal('demo catalog')
  }
}
