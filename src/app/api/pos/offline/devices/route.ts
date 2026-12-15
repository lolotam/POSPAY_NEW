import { requireBranchAccess } from '@/lib/branches/scope'
import { authenticated, list } from '@/lib/pos/offline/device'
import { enroll } from '@/lib/pos/offline/device'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { enrollment, branchQuery } from '@/lib/validation/schemas/offline-pos'

export async function POST(request: Request) {
  return authenticated(request, requireBranchAccess, async c => {
    const parsed = await validateBody(request, enrollment)
    if (!parsed.success) return parsed.response
    return enroll(c, request, parsed.data)
  })
}

export async function GET(request: Request) {
  return authenticated(request, requireBranchAccess, async c => {
    const parsed = validateSearchParams(request, branchQuery)
    if (!parsed.success) return parsed.response
    return list(c, parsed.data.branchId)
  })
}
