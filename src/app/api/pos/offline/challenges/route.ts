import { requireBranchAccess } from '@/lib/branches/scope'
import { authenticated } from '@/lib/pos/offline/device'
import { options } from '@/lib/pos/offline/webauthn'
import { issue } from '@/lib/pos/offline/device'
import { validateBody } from '@/lib/validation/helpers'
import { ceremony } from '@/lib/validation/schemas/offline-pos'

export async function POST(request: Request) {
  return authenticated(request, requireBranchAccess, async c => {
    const parsed = await validateBody(request, ceremony)
    if (!parsed.success) return parsed.response
    const purpose = parsed.data.purpose
    return issue(c, parsed.data, purpose === 'credential_register' || purpose === 'credential_assert'
      ? (_, device) => options(c, device, purpose === 'credential_register', 'replace' in parsed.data ? parsed.data.replace : undefined) : undefined)
  })
}
