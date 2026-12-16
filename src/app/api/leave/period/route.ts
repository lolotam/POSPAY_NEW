import { NextResponse } from 'next/server'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { failure, invalid, leaveResponse, queryInput } from '@/lib/leave/http'
import { readPeriodFacts } from '@/lib/leave/period-facts'
import { periodQuery } from '@/lib/validation/schemas/leave'

export async function GET(request: Request) {
  return leaveResponse(async session => {
    const parsed = periodQuery.safeParse(queryInput(request))
    if (!parsed.success) return parsed.error.issues.some(issue => issue.path[0] === 'cursor')
      ? failure('INVALID_CURSOR', 400) : invalid(parsed.error)
    return withTenantTransaction(session, async tx =>
      NextResponse.json(await readPeriodFacts(tx, session, scopeOf(session), parsed.data, 'review')),
      { readSnapshot: true })
  })
}
