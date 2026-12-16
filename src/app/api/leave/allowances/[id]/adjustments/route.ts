import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { failure, invalid, jsonBody, leaveResponse } from '@/lib/leave/http'
import { adjustAllowance } from '@/lib/leave/allowances'
import { requestId, adjustmentSchema } from '@/lib/validation/schemas/leave'

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return leaveResponse(session => withTenantTransaction(session, async tx => {
    requireCompanyScreen(scopeOf(session))
    const id = requestId.safeParse((await context.params).id)
    if (!id.success) return invalid()
    const parsed = adjustmentSchema.safeParse(await jsonBody(request))
    if (!parsed.success) return invalid(parsed.error)
    const key = parseIdempotencyKey(request)
    if ('error' in key || !key.key) return failure('INVALID_IDEMPOTENCY_KEY', 400)
    return adjustAllowance(tx, session, id.data, parsed.data, key.key)
  }))
}
