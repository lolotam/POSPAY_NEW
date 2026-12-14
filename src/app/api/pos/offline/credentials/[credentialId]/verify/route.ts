import {attemptOnce} from '@/lib/pos/offline/webauthn'
import { requireBranchAccess } from '@/lib/branches/scope'
import { authenticated } from '@/lib/pos/offline/device'
import { person } from '@/lib/pos/offline/webauthn'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { personal, credentialParam } from '@/lib/validation/schemas/offline-pos'

export async function POST(request: Request, context: { params: Promise<{ credentialId: string }> }) {
  return authenticated(request, requireBranchAccess, async c => {
    const params = validateParams(await context.params, credentialParam, request)
    if (!params.success) return params.response
    const parsed = await validateBody(request, personal)
    if (!parsed.success) return parsed.response
    return attemptOnce(c,parsed.data.challengeId,()=>person(c, parsed.data, params.data.credentialId))
  })
}
