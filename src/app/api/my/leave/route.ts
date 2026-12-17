import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { myRequests, submitLeave } from '@/lib/leave/requests'
import { failure, invalid, jsonBody, leaveResponse, queryInput } from '@/lib/leave/http'
import { personalQuery, submissionSchema } from '@/lib/validation/schemas/leave'

export async function GET(request: Request) {
  return leaveResponse(async session => {
    const parsed = personalQuery.safeParse(queryInput(request))
    if (!parsed.success) return invalid(parsed.error)
    return withTenantTransaction(session, tx => myRequests(tx, session, scopeOf(session), parsed.data), { readSnapshot: true })
  })
}

export async function POST(request: Request) {
  return leaveResponse(async session => {
    const parsed = submissionSchema.safeParse(await jsonBody(request))
    if (!parsed.success) return invalid(parsed.error)
    const key = parseIdempotencyKey(request)
    if ('error' in key || !key.key) return failure('INVALID_IDEMPOTENCY_KEY', 400)
    return withTenantTransaction(session, tx => submitLeave(tx, session, scopeOf(session), parsed.data, key.key!))
  })
}
