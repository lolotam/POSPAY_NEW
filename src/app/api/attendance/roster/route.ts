import { refuse } from '@/lib/attendance/access'
import { attendanceResponse, failure, jsonBody } from '@/lib/attendance/http'
import { attendanceValidationFailure } from '@/lib/attendance/limit-response'
import { readRoster, writeRoster } from '@/lib/attendance/roster'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { rosterQuery, rosterParams, rosterSchema } from '@/lib/validation/schemas/attendance'

export async function GET(request: Request) {
  return attendanceResponse(async session => {
    const parsed = rosterQuery.safeParse(rosterParams(request))
    if (!parsed.success) return attendanceValidationFailure(request, parsed.error)
    return withTenantTransaction(session, tx => readRoster(tx, session, scopeOf(session), parsed.data, false))
  })
}

export async function POST(request: Request) {
  return attendanceResponse(async session => {
    const parsed = rosterSchema.safeParse(await jsonBody(request))
    if (!parsed.success) return attendanceValidationFailure(request, parsed.error)
    const header = parseIdempotencyKey(request)
    if ('error' in header || !header.key) return failure(refuse('INVALID_IDEMPOTENCY_KEY', 400))
    const key = header.key
    return withTenantTransaction(session, tx =>
      writeRoster(tx, session, scopeOf(session), { key, ...parsed.data }))
  })
}
