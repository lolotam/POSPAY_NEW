import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { previewLeave } from '@/lib/leave/requests'
import { invalid, jsonBody, leaveResponse } from '@/lib/leave/http'
import { previewSchema } from '@/lib/validation/schemas/leave'

export async function POST(request: Request) {
  return leaveResponse(async session => {
    const parsed = previewSchema.safeParse(await jsonBody(request))
    if (!parsed.success) return invalid(parsed.error)
    return withTenantTransaction(session, tx => previewLeave(tx, session, scopeOf(session), parsed.data), { readSnapshot: true })
  })
}
