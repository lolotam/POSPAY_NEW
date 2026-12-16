import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { decideLeave } from '@/lib/leave/decisions'
import { failure, invalid, jsonBody, leaveResponse } from '@/lib/leave/http'
import { decisionSchema, requestId } from '@/lib/validation/schemas/leave'

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return leaveResponse(async session => {
    const id = requestId.safeParse((await context.params).id)
    if (!id.success) return invalid()
    const parsed = decisionSchema.safeParse(await jsonBody(request))
    if (!parsed.success) return invalid(parsed.error)
    const key = parseIdempotencyKey(request)
    if ('error' in key || !key.key) return failure('INVALID_IDEMPOTENCY_KEY', 400)
    return withTenantTransaction(session, tx => decideLeave(tx, session, scopeOf(session), id.data, parsed.data, key.key!))
  })
}
