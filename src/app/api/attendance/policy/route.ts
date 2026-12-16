import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { refuse } from '@/lib/attendance/access'
import { attendanceResponse, failure, jsonBody } from '@/lib/attendance/http'
import { changePolicy, readPolicy } from '@/lib/attendance/policy'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { emptyRead, policySchema } from '@/lib/validation/schemas/attendance'

export async function GET(request: Request) {
  return attendanceResponse(async session => {
    if (!emptyRead(request)) return failure(refuse('INVALID_REQUEST', 400))
    return withTenantTransaction(session, async tx => {
      try { requireCompanyScreen(scopeOf(session)) } catch { return failure(refuse('SCOPE_UNAVAILABLE', 403)) }
      return readPolicy(tx, session)
    })
  })
}

export async function PUT(request: Request) {
  return attendanceResponse(async session => {
    const allowed = await withTenantTransaction(session, async () => {
      try { requireCompanyScreen(scopeOf(session)) } catch { return false }
      return true
    })
    if (!allowed) return failure(refuse('SCOPE_UNAVAILABLE', 403))
    const parsed = policySchema.safeParse(await jsonBody(request))
    if (!parsed.success) return failure(refuse('INVALID_REQUEST', 400))
    return changePolicy(request, session, parsed.data)
  })
}
