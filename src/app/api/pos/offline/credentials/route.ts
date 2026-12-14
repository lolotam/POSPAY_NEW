import {attemptOnce} from '@/lib/pos/offline/webauthn'
import { requireBranchAccess } from '@/lib/branches/scope'
import { authenticated, locked, retry } from '@/lib/pos/offline/device'
import { fresh, person } from '@/lib/pos/offline/webauthn'
import { validateBody } from '@/lib/validation/helpers'
import { personal } from '@/lib/validation/schemas/offline-pos'

export async function POST(request: Request) {
  return authenticated(request, requireBranchAccess, async c => {
    const parsed = await validateBody(request, personal)
    if (!parsed.success) return parsed.response
    const device = await locked(c, parsed.data.deviceId)
    fresh(c, device)
    // Retries of a lost registration response share the ceremony identity.
    const ceremony = new Request(request.url, { headers: { 'Idempotency-Key': parsed.data.challengeId } })
    return attemptOnce(c,parsed.data.challengeId,()=>retry(c, ceremony, 'offline.credential', device.branchId, parsed.data, () => person(c, parsed.data)))
  })
}
