import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { failure, invalid, jsonBody, leaveResponse } from '@/lib/leave/http'
import { retireLeaveType } from '@/lib/leave/types'
import { requestId, retirementSchema } from '@/lib/validation/schemas/leave'

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return leaveResponse(async session => {
    const id = requestId.safeParse((await context.params).id)
    const body = request.body === null && !new URL(request.url).search ? {} : await jsonBody(request)
    if (!id.success || !retirementSchema.safeParse(body).success) return invalid()
    const key = parseIdempotencyKey(request)
    if ('error' in key || !key.key) return failure('INVALID_IDEMPOTENCY_KEY', 400)
    return withTenantTransaction(session, tx => {
      requireCompanyScreen(scopeOf(session))
      return retireLeaveType(tx, session, id.data, key.key!)
    })
  })
}
