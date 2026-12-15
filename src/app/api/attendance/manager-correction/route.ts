import { refuse, resolveActor } from '@/lib/attendance/access'
import { clock } from '@/lib/attendance/clock'
import { attendanceResponse, failure, jsonBody } from '@/lib/attendance/http'
import { correctionOptions } from '@/lib/attendance/manager-correction'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { correctionQuery, correctionSchema } from '@/lib/validation/schemas/attendance'

export async function GET(request: Request) {
  return attendanceResponse(async session => {
    const params = new URL(request.url).searchParams
    const parsed = correctionQuery.safeParse(Object.fromEntries(params))
    if (!parsed.success || params.size !== Object.keys(parsed.data).length || request.body ||
      request.headers.has('transfer-encoding') || Number(request.headers.get('content-length')) !== 0) {
      return failure(refuse('INVALID_REQUEST', 400))
    }
    return withTenantTransaction(session, async tx => {
      let scope
      try { scope = scopeOf(session) } catch { return failure(refuse('SCOPE_UNAVAILABLE', 403)) }
      return correctionOptions(tx, session, scope, parsed.data)
    })
  })
}

export async function POST(request: Request) {
  return attendanceResponse(async session => {
    const header = parseIdempotencyKey(request)
    if ('error' in header || !header.key) return failure(refuse('INVALID_IDEMPOTENCY_KEY', 400))
    const parsed = correctionSchema.safeParse(await jsonBody(request))
    if (!parsed.success) {
      const field = parsed.error.issues[0].path[0]
      return failure(refuse(field === 'reason' ? 'INVALID_REASON' : field === 'occurredAt' ? 'INVALID_OCCURRED_AT' : 'INVALID_REQUEST', 400))
    }
    const actor = await withTenantTransaction(session, tx => resolveActor(tx, session))
    if (!actor) return failure(refuse('CORRECTION_FORBIDDEN', 403))
    let scope
    try { scope = scopeOf(session) } catch { return failure(refuse('SCOPE_UNAVAILABLE', 403)) }
    return clock(session, actor, scope, parsed.data, header.key)
  })
}
