import { refuse } from '@/lib/attendance/access'
import { changeArea, readArea } from '@/lib/attendance/area'
import { attendanceResponse, failure, jsonBody } from '@/lib/attendance/http'
import { admitAttendance } from '@/lib/attendance/rate-limit'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { areaQuery, areaSchema } from '@/lib/validation/schemas/attendance'

export async function GET(request: Request) {
  return attendanceResponse(async session => {
    const params = new URL(request.url).searchParams
    const parsed = areaQuery.safeParse(Object.fromEntries(params))
    if (!parsed.success || params.size !== 1 || request.body || request.headers.has('transfer-encoding') ||
      Number(request.headers.get('content-length')) !== 0) return failure(refuse('INVALID_REQUEST', 400))
    return withTenantTransaction(session, tx => readArea(tx, session, scopeOf(session), parsed.data.branchId))
  })
}

export async function PUT(request: Request) {
  return attendanceResponse(async session => {
    const parsed = areaSchema.safeParse(await jsonBody(request))
    if (!parsed.success) return failure(refuse('INVALID_REQUEST', 400))
    const header = parseIdempotencyKey(request)
    if ('error' in header || !header.key) return failure(refuse('INVALID_IDEMPOTENCY_KEY', 400))
    const key = header.key
    const admitted = await admitAttendance(session, 'attendance-settings')
    if (!admitted.ok) return failure(admitted)
    return withTenantTransaction(session, tx =>
      changeArea(tx, session, scopeOf(session), admitted.actorId, parsed.data, key))
  })
}
