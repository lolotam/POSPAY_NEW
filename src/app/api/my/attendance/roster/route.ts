import { attendanceResponse } from '@/lib/attendance/http'
import { attendanceValidationFailure } from '@/lib/attendance/limit-response'
import { readRoster } from '@/lib/attendance/roster'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { myRosterQuery, rosterParams } from '@/lib/validation/schemas/attendance'

export async function GET(request: Request) {
  return attendanceResponse(async session => {
    const parsed = myRosterQuery.safeParse(rosterParams(request))
    if (!parsed.success) return attendanceValidationFailure(request, parsed.error)
    return withTenantTransaction(session, tx => readRoster(tx, session, scopeOf(session), parsed.data, true))
  })
}
