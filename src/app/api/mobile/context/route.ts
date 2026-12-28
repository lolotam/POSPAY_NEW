import { requireBranchAccess } from '@/lib/branches/scope'
import { BranchScopeError } from '@/lib/branches/errors'
import type { NextRequest } from 'next/server'
import { validateBody } from '@/lib/validation/helpers'
import { mobileContextSchema, resolveMobileContext } from '@/lib/mobile/context'
import { authenticateMobileCredential } from '@/lib/mobile/session'
import {
  loginBodyWithinLimit,
  mobileBearerCredential,
  mobileIngressRefusal,
  mobileJson,
  mobileRefusal,
  mobileUnavailableRefusal,
  withBoundedLoginBody,
} from '@/lib/mobile/contract'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function context(request: NextRequest, select: boolean): Promise<Response> {
  const ingress = mobileIngressRefusal(request, '/api/mobile/context')
  if (ingress) return ingress

  const session = await authenticateMobileCredential(mobileBearerCredential(request))
  if (!session.ok) return mobileRefusal(session.status, session.code)

  try {
    let selection
    if (select) {
      if (!loginBodyWithinLimit(request)) return mobileRefusal(400, 'INVALID_REQUEST')
      const parsed = await validateBody(withBoundedLoginBody(request), mobileContextSchema, { strictBody: true })
      if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')
      selection = parsed.data
    }
    const resolved = await resolveMobileContext(session, selection)
    if (resolved.kind === 'session') return mobileRefusal(401, 'UNAUTHENTICATED')
    if (resolved.kind === 'denied') return mobileRefusal(403, 'BRANCH_DENIED')
    const { companies, tenantId, branchId } = resolved.context
    if (branchId) {
      const company = companies.find(item => item.id === tenantId)
      requireBranchAccess({ mode: 'scoped', branchIds: company?.branches.map(branch => branch.id) ?? [] }, branchId)
    }
    return mobileJson(resolved.context)
  } catch (error) {
    if (error instanceof BranchScopeError) return mobileRefusal(403, 'BRANCH_DENIED')
    return mobileUnavailableRefusal('context')
  }
}

export function GET(request: NextRequest): Promise<Response> {
  return context(request, false)
}

export function POST(request: NextRequest): Promise<Response> {
  return context(request, true)
}
