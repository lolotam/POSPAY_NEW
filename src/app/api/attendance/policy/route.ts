import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { refuse } from '@/lib/attendance/access'
import { attendanceResponse, failure, jsonBody } from '@/lib/attendance/http'
import { changePolicy, readPolicy } from '@/lib/attendance/policy'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { emptyRead, policySchema } from '@/lib/validation/schemas/attendance'

export async function GET(request: Request) {
  return attendanceResponse(async session => {
    try {
      return await withTenantTransaction(session, async tx => {
        // Station 1.9b: a screen with no branch dimension is a company screen:
        // a scoped person is refused before the request is parsed and before
        // any read (B7, OD-3).
        requireCompanyScreen(scopeOf(session))

        if (!emptyRead(request)) return failure(refuse('INVALID_REQUEST', 400))
        return readPolicy(tx, session)
      })
    } catch (error) {
      // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
      const refusal = hierarchyErrorResponse(error)
      if (refusal) return refusal

      throw error
    }
  })
}

export async function PUT(request: Request) {
  return attendanceResponse(async session => {
    try {
      // Station 1.9b: a company screen: the refusal comes before the body is
      // parsed and before any write (B7, OD-3).
      await withTenantTransaction(session, async () => {
        requireCompanyScreen(scopeOf(session))
      })

      const parsed = policySchema.safeParse(await jsonBody(request))
      if (!parsed.success) return failure(refuse('INVALID_REQUEST', 400))
      return changePolicy(request, session, parsed.data)
    } catch (error) {
      // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
      const refusal = hierarchyErrorResponse(error)
      if (refusal) return refusal

      throw error
    }
  })
}
