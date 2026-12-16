import { refuse, resolveActor } from '@/lib/attendance/access'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { clock } from '@/lib/attendance/clock'
import { attendanceResponse, failure, jsonBody } from '@/lib/attendance/http'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { clockSchema } from '@/lib/validation/schemas/attendance'

export async function POST(request: Request) {
  return attendanceResponse(async session => {
    const parsed = clockSchema.safeParse(await jsonBody(request))
    if (!parsed.success) {
      const onlyReading = parsed.error.issues.every(issue => issue.path[0] === 'reading')
      return failure(refuse(onlyReading ? 'LOCATION_INVALID' : 'INVALID_REQUEST', 400))
    }
    const header = parseIdempotencyKey(request)
    if ('error' in header) return failure(refuse('INVALID_IDEMPOTENCY_KEY', 400))
    const actor = await withTenantTransaction(session, tx => resolveActor(tx, session))
    if (!actor) return failure(refuse('ATTENDANCE_INELIGIBLE', 403))
    return clock(session, actor, scopeOf(session), parsed.data, header.key)
  })
}
