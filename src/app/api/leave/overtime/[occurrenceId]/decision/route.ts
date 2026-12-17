import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { failure, invalid, jsonBody, leaveResponse } from '@/lib/leave/http'
import { decideOvertime } from '@/lib/leave/overtime'
import { overtimeSchema, requestId } from '@/lib/validation/schemas/leave'

export async function POST(request: Request, context: { params: Promise<{ occurrenceId: string }> }) {
  return leaveResponse(async session => {
    const id = requestId.safeParse((await context.params).occurrenceId)
    if (!id.success) return invalid()
    const parsed = overtimeSchema.safeParse(await jsonBody(request))
    if (!parsed.success) return invalid(parsed.error)
    const key = parseIdempotencyKey(request)
    if ('error' in key || !key.key) return failure('INVALID_IDEMPOTENCY_KEY', 400)
    return withTenantTransaction(session, tx => decideOvertime(tx, session, scopeOf(session), id.data, parsed.data, key.key!))
  })
}
