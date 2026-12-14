import { NextResponse } from 'next/server'
import { scopeOf } from '@/lib/branches/scope'
import { refuse } from '@/lib/attendance/access'
import { personalStatus } from '@/lib/attendance/history'
import { attendanceResponse, failure } from '@/lib/attendance/http'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { emptyRead } from '@/lib/validation/schemas/attendance'

export async function GET(request: Request) {
  return attendanceResponse(async session => {
    if (!emptyRead(request)) return failure(refuse('INVALID_REQUEST', 400))
    const result = await withTenantTransaction(session, tx => personalStatus(tx, session, scopeOf(session)))
    return result.ok ? NextResponse.json(result.body) : failure(result)
  })
}
