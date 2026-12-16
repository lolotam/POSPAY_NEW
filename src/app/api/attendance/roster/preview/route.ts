import { attendanceResponse, jsonBody } from '@/lib/attendance/http'
import { attendanceValidationFailure } from '@/lib/attendance/limit-response'
import { previewRoster } from '@/lib/attendance/roster'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { previewSchema } from '@/lib/validation/schemas/attendance'

export async function POST(request: Request) {
  return attendanceResponse(async session => {
    const parsed = previewSchema.safeParse(await jsonBody(request))
    if (!parsed.success) return attendanceValidationFailure(request, parsed.error)
    return withTenantTransaction(session, tx => previewRoster(tx, session, scopeOf(session), parsed.data))
  })
}
