import { requireBranchAccess } from '@/lib/branches/scope'
import { authenticated } from '@/lib/pos/offline/device'
import { ready } from '@/lib/pos/offline/snapshot'
import { validateBody } from '@/lib/validation/helpers'
import { readyRequest } from '@/lib/validation/schemas/offline-pos'

export async function POST(request: Request) {
  return authenticated(request, requireBranchAccess, async c => {
    const parsed = await validateBody(request, readyRequest)
    if (!parsed.success) return parsed.response
    return ready(c, request, parsed.data)
  })
}
