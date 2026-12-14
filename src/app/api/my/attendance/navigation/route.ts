import { NextResponse } from 'next/server'
import { refuse } from '@/lib/attendance/access'
import { attendanceResponse, failure } from '@/lib/attendance/http'
import { attendanceNavigation } from '@/lib/attendance/navigation'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { emptyRead } from '@/lib/validation/schemas/attendance'

export async function GET(request: Request) {
  return attendanceResponse(async session => {
    if (!emptyRead(request)) return failure(refuse('INVALID_REQUEST', 400))
    const links = await withTenantTransaction(session, async tx => {
      let scope
      try { scope = scopeOf(session) } catch { return undefined }
      return attendanceNavigation(tx, session, scope)
    })
    return links ? NextResponse.json(links) : failure(refuse('SCOPE_UNAVAILABLE', 403))
  })
}
