import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { readGrant, changeGrant } from '@/lib/leave/approval-grants'
import { failure, jsonBody, leaveResponse } from '@/lib/leave/http'
import { grantQuery, grantSchema } from '@/lib/validation/schemas/leave'

export async function GET(request: Request) {
  return leaveResponse(session => withTenantTransaction(session, async tx => {
    requireCompanyScreen(scopeOf(session))
    const params = new URL(request.url).searchParams
    const parsed = grantQuery.safeParse(Object.fromEntries(params))
    if (!parsed.success || params.size !== 1 || request.body || request.headers.has('transfer-encoding') ||
      Number(request.headers.get('content-length')) !== 0) return failure('INVALID_REQUEST', 400)
    return readGrant(tx, session, parsed.data.userId)
  }, { readSnapshot: true }))
}

export async function PUT(request: Request) {
  return leaveResponse(session => withTenantTransaction(session, async tx => {
    requireCompanyScreen(scopeOf(session))
    const parsed = grantSchema.safeParse(await jsonBody(request))
    if (!parsed.success) return failure('INVALID_REQUEST', 400)
    const key = parseIdempotencyKey(request)
    if ('error' in key || !key.key) return failure('INVALID_IDEMPOTENCY_KEY', 400)
    return changeGrant(tx, session, parsed.data, key.key)
  }))
}
