import { and, eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { authorizeAttendance, refuse } from '@/lib/attendance/access'
import { branchFields } from '@/lib/attendance/history'
import { attendanceResponse, failure, jsonBody } from '@/lib/attendance/http'
import { admitAttendance } from '@/lib/attendance/rate-limit'
import { signToken } from '@/lib/attendance/token'
import { coordinateWindow } from '@/lib/attendance/windows'
import { branches } from '@/lib/db/schema'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { displaySchema } from '@/lib/validation/schemas/attendance'

export async function POST(request: Request) {
  return attendanceResponse(async session => {
    const parsed = displaySchema.safeParse(await jsonBody(request))
    if (!parsed.success) return failure(refuse('INVALID_REQUEST', 400))
    const admission = await admitAttendance(session, 'attendance-issue')
    if (!admission.ok) return failure(admission)
    const { actorId } = admission
    const { branchId } = parsed.data
    const { tenantId } = session.user
    return withTenantTransaction(session, async tx => {
      const access = await authorizeAttendance(tx, { session, actorId, subjectId: actorId, branchId, source: 'display' })
      if (!access.ok) return failure(access)
      try { requireBranchAccess(scopeOf(session), branchId) } catch { return failure(refuse('BRANCH_FORBIDDEN', 403)) }
      const [branch] = await tx.select(branchFields).from(branches).where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
      if (!branch) return failure(refuse('BRANCH_UNAVAILABLE', 404))
      const window = await coordinateWindow(tx, tenantId, branchId, 'display')
      const token = signToken({ tenantId, branchId, ...window })
      return NextResponse.json({
        branch, token, serverNow: window.recordedAt, window: {
          start: new Date(window.windowStart * 1000), end: new Date(window.windowEnd * 1000), seconds: window.windowSeconds,
        }
      })
    })
  })
}
