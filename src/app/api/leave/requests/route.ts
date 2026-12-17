import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { requestQueue } from '@/lib/leave/decisions'
import { invalid, leaveResponse, queryInput } from '@/lib/leave/http'
import { queueQuery } from '@/lib/validation/schemas/leave'

export async function GET(request: Request) {
  return leaveResponse(async session => {
    const parsed = queueQuery.safeParse(queryInput(request))
    if (!parsed.success) return invalid(parsed.error)
    return withTenantTransaction(session, tx => requestQueue(tx, session, scopeOf(session), parsed.data), { readSnapshot: true })
  })
}
