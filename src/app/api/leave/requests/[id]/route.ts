import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { requestDetail } from '@/lib/leave/decisions'
import { invalid, leaveResponse, queryInput } from '@/lib/leave/http'
import { detailQuery, requestId } from '@/lib/validation/schemas/leave'

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return leaveResponse(async session => {
    const id = requestId.safeParse((await context.params).id)
    if (!id.success) return invalid()
    const parsed = detailQuery.safeParse(queryInput(request))
    if (!parsed.success) return invalid(parsed.error)
    return withTenantTransaction(session, tx => requestDetail(tx, session, scopeOf(session), id.data), { readSnapshot: true })
  })
}
