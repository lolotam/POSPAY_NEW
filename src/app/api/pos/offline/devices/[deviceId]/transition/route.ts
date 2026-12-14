import { requireBranchAccess } from '@/lib/branches/scope'
import { authenticated } from '@/lib/pos/offline/device'
import { retire } from '@/lib/pos/offline/device'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { transition, deviceParam } from '@/lib/validation/schemas/offline-pos'

export async function POST(request: Request, context: { params: Promise<{ deviceId: string }> }) {
  return authenticated(request, requireBranchAccess, async c => {
    const params = validateParams(await context.params, deviceParam, request)
    if (!params.success) return params.response
    const parsed = await validateBody(request, transition)
    if (!parsed.success) return parsed.response
    return retire(c, request, params.data.deviceId, parsed.data)
  })
}
