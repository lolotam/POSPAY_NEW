import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { myBalances } from '@/lib/leave/requests'
import { invalid, leaveResponse, queryInput } from '@/lib/leave/http'
import { balanceQuery } from '@/lib/validation/schemas/leave'

export async function GET(request: Request) {
  return leaveResponse(async session => {
    const parsed = balanceQuery.safeParse(queryInput(request))
    if (!parsed.success) return invalid(parsed.error)
    return withTenantTransaction(session, tx => myBalances(tx, session, scopeOf(session), parsed.data), { readSnapshot: true })
  })
}
