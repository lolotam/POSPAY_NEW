import { requireBranchAccess } from '@/lib/branches/scope'
import { authenticated } from '@/lib/pos/offline/device'
import { grant } from '@/lib/pos/offline/grant'
import { validateBody } from '@/lib/validation/helpers'
import { grantRequest } from '@/lib/validation/schemas/offline-pos'

export async function POST(request: Request) {
  return authenticated(request, requireBranchAccess, async c => {
    const parsed = await validateBody(request, grantRequest)
    if (!parsed.success) return parsed.response
    return grant(c, parsed.data)
  })
}
