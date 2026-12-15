import { requireBranchAccess } from '@/lib/branches/scope'
import { authenticated } from '@/lib/pos/offline/device'
import { download } from '@/lib/pos/offline/snapshot'
import { validateBody } from '@/lib/validation/helpers'
import { downloadRequest } from '@/lib/validation/schemas/offline-pos'

export async function POST(request: Request) {
  return authenticated(request, requireBranchAccess, async c => {
    const parsed = await validateBody(request, downloadRequest)
    if (!parsed.success) return parsed.response
    return download(c, parsed.data)
  })
}
