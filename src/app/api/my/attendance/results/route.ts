import { attendanceResponse } from '@/lib/attendance/http'
import { attendanceValidationFailure } from '@/lib/attendance/limit-response'
import { readResults } from '@/lib/attendance/results'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { myResultsQuery, rosterParams } from '@/lib/validation/schemas/attendance'

export async function GET(request: Request) {
  return attendanceResponse(async session => {
    const parsed = myResultsQuery.safeParse(rosterParams(request))
    if (!parsed.success) return attendanceValidationFailure(request, parsed.error)
    return withTenantTransaction(session, tx => readResults(tx, session, scopeOf(session), parsed.data, true), { readSnapshot: true })
  })
}
