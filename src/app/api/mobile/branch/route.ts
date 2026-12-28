import type { NextRequest } from 'next/server'
import { withTenant, type TenantSessionContext } from '@/lib/db/tenant-context'
import { BranchScopeError } from '@/lib/branches/errors'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { validateSearchParams } from '@/lib/validation/helpers'
import {
  findMobileActor,
  hasCurrentCompanyAccess,
  mobileBranchQuerySchema,
  readActiveBranch,
} from '@/lib/mobile/company-access'
import {
  MOBILE_BRANCH_PATH,
  mobileBearerCredential,
  mobileIngressRefusal,
  mobileJson,
  mobileRefusal,
  mobileUnavailableRefusal,
} from '@/lib/mobile/contract'
import { authenticateMobileCredential } from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, MOBILE_BRANCH_PATH)
  if (ingress) return ingress

  const session = await authenticateMobileCredential(mobileBearerCredential(request))
  if (!session.ok) return mobileRefusal(session.status, session.code)

  const query = validateSearchParams(request, mobileBranchQuerySchema)
  if (!query.success) return mobileRefusal(400, 'INVALID_REQUEST')
  const { tenantId, branchId } = query.data

  try {
    const actor = await findMobileActor({ accountId: session.accountId, tenantId })
    if (!actor) return branchDenied()

    const person: TenantSessionContext = {
      user: { id: actor.userId, tenantId, accountId: session.accountId },
    }
    const branch = await withTenant(person, async (tx) => {
      if (!(await hasCurrentCompanyAccess(tx, actor))) return null
      requireBranchAccess(scopeOf(person), branchId)
      return readActiveBranch(tx, tenantId, branchId)
    })
    return branch ? mobileJson({ id: branch.id, name: branch.name }) : branchDenied()
  } catch (error) {
    if (error instanceof BranchScopeError) return branchDenied()
    return mobileUnavailableRefusal('branch read')
  }
}

function branchDenied(): ReturnType<typeof mobileRefusal> {
  return mobileRefusal(403, 'BRANCH_DENIED')
}
