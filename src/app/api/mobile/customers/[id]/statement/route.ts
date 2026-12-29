import type { NextRequest } from 'next/server'
import { requireBranchAccess } from '@/lib/branches/scope'
import {
  mobileBearerCredential, mobileIngressRefusal, mobileRefusal, mobileUnavailableRefusal,
} from '@/lib/mobile/contract'
import { mobileManagementResponse, runManagementStatement, withMobileManagementContext } from '@/lib/mobile/management'
import { demoSaleGateOpen, mobilePosBinding, resolveMobilePosActor, verifyDemoDatabase } from '@/lib/mobile/pos'
import { authenticateMobileCredential, withCurrentMobileSession } from '@/lib/mobile/session'

// GET /api/mobile/customers/[id]/statement — the branch-filtered customer
// statement of the daily management bridge (037-F T040, FR-018): the
// permitted invoice history of one customer with the balance and advances
// recomputed from the authorized rows of the caller's branch scope only, so
// a branch-only session never sees a company-wide credit figure. The live
// session, membership, branch scope and manageCustomers permission are
// re-read per call; an unknown or foreign customer id answers the same 404
// and discloses nothing.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const CUSTOMER_ID_PATTERN = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params
  if (!CUSTOMER_ID_PATTERN.test(id)) return mobileRefusal(404, 'NOT_FOUND')
  const ingress = mobileIngressRefusal(request, `/api/mobile/customers/${id}/statement`)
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
      withMobileManagementContext(session, actor, binding, async (tx, member, ctx, scope) => {
        requireBranchAccess(scope, ctx.branchId)
        return runManagementStatement(tx, member, ctx, scope, id)
      }))
    if (guard.kind !== 'ok') return mobileRefusal(401, 'UNAUTHENTICATED')
    return mobileManagementResponse(guard.value)
  } catch {
    return mobileUnavailableRefusal('demo statement')
  }
}
