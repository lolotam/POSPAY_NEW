import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { failure, invalid, leaveResponse, queryInput } from '@/lib/leave/http'
import { overtimeQueue } from '@/lib/leave/overtime'
import { ownOvertimeQuery } from '@/lib/validation/schemas/leave'

export async function GET(request: Request) {
  return leaveResponse(async session => {
    const parsed = ownOvertimeQuery.safeParse(queryInput(request))
    if (!parsed.success) return parsed.error.issues.some(issue => issue.path[0] === 'cursor')
      ? failure('INVALID_CURSOR', 400) : invalid(parsed.error)
    return withTenantTransaction(session, tx => overtimeQueue(tx, session, scopeOf(session), parsed.data, true),
      { readSnapshot: true })
  })
}
