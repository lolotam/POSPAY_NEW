import { refuse } from '@/lib/attendance/access'
import { attendanceResponse, failure, jsonBody } from '@/lib/attendance/http'
import { attendanceValidationFailure } from '@/lib/attendance/limit-response'
import { admitAttendance } from '@/lib/attendance/rate-limit'
import { readShifts, writeRoster } from '@/lib/attendance/roster'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { shiftsQuery, rosterParams, shiftSchema } from '@/lib/validation/schemas/attendance'

export async function GET(request: Request) {
  return attendanceResponse(async session => {
    const parsed = shiftsQuery.safeParse(rosterParams(request))
    if (!parsed.success) return attendanceValidationFailure(request, parsed.error)
    return withTenantTransaction(session, tx => readShifts(tx, session, scopeOf(session), parsed.data))
  })
}

export async function PUT(request: Request) {
  return attendanceResponse(async session => {
    const parsed = shiftSchema.safeParse(await jsonBody(request))
    if (!parsed.success) return failure(refuse('INVALID_REQUEST', 400))
    const header = parseIdempotencyKey(request)
    if ('error' in header || !header.key) return failure(refuse('INVALID_IDEMPOTENCY_KEY', 400))
    const key = header.key
    const admitted = await admitAttendance(session, 'attendance-settings')
    if (!admitted.ok) return failure(admitted)
    return withTenantTransaction(session, tx =>
      writeRoster(tx, session, scopeOf(session), { key, actorId: admitted.actorId, shift: parsed.data }))
  })
}
