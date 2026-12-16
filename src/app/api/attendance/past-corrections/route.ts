import { refuse } from '@/lib/attendance/access'
import { attendanceResponse, failure, jsonBody } from '@/lib/attendance/http'
import { attendanceValidationFailure } from '@/lib/attendance/limit-response'
import { pastOptions, writePastCorrection } from '@/lib/attendance/past-correction'
import { admitAttendance } from '@/lib/attendance/rate-limit'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { pastQuery, pastSchema, rosterParams } from '@/lib/validation/schemas/attendance'

export async function GET(request: Request) {
  return attendanceResponse(async session => {
    const params = rosterParams(request)
    const parsed = pastQuery.safeParse(params)
    if (!parsed.success && (!params || Object.keys(params).length)) return attendanceValidationFailure(request, parsed.error)
    return withTenantTransaction(session, tx => pastOptions(tx, session, scopeOf(session), parsed.data))
  })
}

export async function POST(request: Request) {
  return attendanceResponse(async session => {
    const parsed = pastSchema.safeParse(await jsonBody(request))
    if (!parsed.success) return attendanceValidationFailure(request, parsed.error)
    const header = parseIdempotencyKey(request)
    if ('error' in header || !header.key) return failure(refuse('INVALID_IDEMPOTENCY_KEY', 400))
    const key = header.key
    const admission = await admitAttendance(session, 'attendance-correction')
    if (!admission.ok) return failure(admission)
    return withTenantTransaction(session, tx => writePastCorrection(tx, session, scopeOf(session),
      { ...parsed.data, key, actorId: admission.actorId }))
  })
}
