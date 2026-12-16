import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { failure, invalid, jsonBody, leaveResponse, queryInput } from '@/lib/leave/http'
import { readAllowance, openAllowance } from '@/lib/leave/allowances'
import { allowanceQuery, openingSchema } from '@/lib/validation/schemas/leave'

export async function GET(request: Request) {
  return leaveResponse(session => withTenantTransaction(session, tx => {
    requireCompanyScreen(scopeOf(session))
    const parsed = allowanceQuery.safeParse(queryInput(request))
    return parsed.success ? readAllowance(tx, session, parsed.data) : Promise.resolve(invalid(parsed.error))
  }, { readSnapshot: true }))
}

export async function POST(request: Request) {
  return leaveResponse(session => withTenantTransaction(session, async tx => {
    requireCompanyScreen(scopeOf(session))
    const parsed = openingSchema.safeParse(await jsonBody(request))
    if (!parsed.success) return invalid(parsed.error)
    const key = parseIdempotencyKey(request)
    if ('error' in key || !key.key) return failure('INVALID_IDEMPOTENCY_KEY', 400)
    return openAllowance(tx, session, parsed.data, key.key)
  }))
}
