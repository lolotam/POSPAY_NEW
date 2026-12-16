import { and, eq, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { resolveActor } from '@/lib/attendance/access'
import { readAttendanceFactsBatch } from '@/lib/attendance/results'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { loadBranchScope, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { payrollRuns } from '@/lib/db/schema'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { invalid, leaveResponse, queryInput } from '@/lib/leave/http'
import { pendingOvertimeCount } from '@/lib/leave/overtime'
import { forbidden, hidden } from '@/lib/leave/requests'
import { detailQuery, requestId } from '@/lib/validation/schemas/leave'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return leaveResponse(async session => {
    return withTenantTransaction(session, async tx => {
      requireCompanyScreen(scopeOf(session))
      const id = requestId.safeParse((await params).id)
      if (!id.success || !detailQuery.safeParse(queryInput(request)).success) return invalid()
      const actor = await resolveActor(tx, session)
      if (!actor || (await requireFreshPermission(tx, {
        userId: actor.id, accountId: actor.accountId, permission: 'processPayroll',
      })).kind !== 'granted') return forbidden()
      const { tenantId } = session.user
      requireCompanyScreen(await loadBranchScope(tx, tenantId, actor.id))
      const month = sql`make_date(${payrollRuns.payrollYear},${payrollRuns.payrollMonth},1)`
      const [range] = await tx.select({
        from: sql<string>`${month}::text`, to: sql<string>`(${month}+interval '1 month - 1 day')::date::text`,
        asOf: sql<string>`to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      }).from(payrollRuns).where(and(eq(payrollRuns.tenantId, tenantId), eq(payrollRuns.id, id.data)))
      if (!range) return hidden()
      const pending = await tx.execute<{ count: number }>(sql`
        SELECT count(DISTINCT id)::int AS count FROM leave_requests
        WHERE tenant_id=${tenantId} AND state='pending' AND start_date<=${range.to} AND end_date>=${range.from}`)
      const facts = await readAttendanceFactsBatch(tx, session, scopeOf(session), range, 'recorded')
      return NextResponse.json({
        pendingLeaveCount: pending.rows[0].count,
        pendingOvertimeCount: await pendingOvertimeCount(tx, tenantId, facts)
      })
    }, { readSnapshot: true })
  })
}
