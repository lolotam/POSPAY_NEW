import { createHash } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { covers } from '@/lib/attendance/access'
import { readAttendanceFacts } from '@/lib/attendance/results'
import type { BranchScope } from '@/lib/branches/scope'
import { attendanceOccurrences as shifts, overtimeDecisions } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency/server'
import type { OvertimeDecision } from '@/lib/validation/schemas/leave'
import { affectedRanges, leaveAccess, prepareDatedChange } from './access'
import { failure } from './http'
import { forbidden, hidden } from './requests'

type Fact = Awaited<ReturnType<typeof readAttendanceFacts>>[number]
type Event = [string, number, 'approved' | 'cancelled', string]

// The caller supplies a scoped 4.8 result. Only approval and cancellation
// change the digest. An active pending claim independently blocks a write.
export async function overtimeSource(tx: TenantDb, fact: Fact) {
  const { tenantId, userId, branchId, workingDate, occurrenceId, state, workedUs, scheduledUs } = fact
  const { rows } = await tx.execute<{ events: Event[]; pending: boolean; covered: boolean }>(sql`
    SELECT coalesce(json_agg(json_build_array(e.request_id,e.request_version,e.state,e.id)
      ORDER BY e.request_id,e.request_version,e.id) FILTER (WHERE e.state IN ('approved','cancelled')), '[]') AS events,
      coalesce(bool_or(d.active AND r.state='pending'),false) AS pending,
      coalesce(bool_or(d.active AND r.state='approved'),false) AS covered
    FROM leave_dates d
    JOIN leave_requests r ON r.tenant_id=d.tenant_id AND r.id=d.request_id
    JOIN leave_events e ON e.tenant_id=d.tenant_id AND e.request_id=d.request_id
    WHERE d.tenant_id=${tenantId} AND d.user_id=${userId} AND d.branch_id=${branchId} AND d.day=${workingDate}`)
  const { events, pending, covered } = rows[0]
  const sourceRevision = 'ot:v1:' + createHash('sha256').update(JSON.stringify([fact.revision, events])).digest('hex')
  // workedUs already excludes gaps. A retroactive publication must produce
  // a complete occurrence before the corrected visit can earn overtime.
  const extra = state === 'complete' && occurrenceId && workedUs && scheduledUs && !pending && !covered
    ? BigInt(workedUs) - BigInt(scheduledUs) : BigInt(0)
  const whole = Number(extra / BigInt(60000000))
  return { occurrenceId, state, sourceRevision, proposedMinutes: whole > 0 ? whole : null, pending, covered }
}

export async function decideOvertime(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  occurrenceId: string, input: OvertimeDecision, key: string) {
  const { tenantId } = session.user
  const [shift] = await tx.select({ userId: shifts.userId, branchId: shifts.branchId,
    workingDate: shifts.workingDate, endDate: shifts.endDate }).from(shifts)
    .where(and(eq(shifts.tenantId, tenantId), eq(shifts.id, occurrenceId)))
  if (!shift || !covers(scope, shift.branchId)) return hidden()
  const { userId, branchId, workingDate } = shift
  const target = { kind: 'decision' as const, userId, branchId }
  const initial = await leaveAccess(tx, session, target)
  if (!initial) return hidden()
  const { sourceRevision, action } = input
  const replacement = 'supersedesId' in input ? input : null
  const range = { from: workingDate, to: workingDate }
  const match = and(eq(overtimeDecisions.tenantId, tenantId), eq(overtimeDecisions.occurrenceId, occurrenceId),
    eq(overtimeDecisions.sourceRevision, sourceRevision), eq(overtimeDecisions.branchId, branchId),
    eq(overtimeDecisions.userId, userId))
  let proposedMinutes: number | null = null
  return await prepareDatedChange(tx, session, target, {
    operation: replacement ? 'leave.overtime.replace.v1' : 'leave.overtime.v1',
    key, resources: { occurrenceId }, intent: input,
    authorizeReplay: async stored => {
      if (!stored.resourceId || stored.branchId !== branchId) return forbidden()
      const [row] = await tx.select({ id: overtimeDecisions.id }).from(overtimeDecisions)
        .where(and(match, eq(overtimeDecisions.id, stored.resourceId), eq(overtimeDecisions.decidedBy, initial.actor.id)))
      return row ? null : forbidden()
    },
    write: async ({ actor }, now, audit) => {
      if (!proposedMinutes) return failure('SOURCE_CHANGED', 409)
      const [tip] = await tx.select({ id: overtimeDecisions.id, proposed: overtimeDecisions.proposedMinutes })
        .from(overtimeDecisions).where(and(match, sql`NOT EXISTS (
          SELECT 1 FROM overtime_decisions successor WHERE successor.tenant_id=${tenantId}
          AND successor.supersedes_id=${overtimeDecisions.id})`))
      if (tip?.id !== replacement?.supersedesId || (tip && tip.proposed !== proposedMinutes))
        return failure('ALREADY_DECIDED', 409)
      if (action === 'partial' && input.minutes >= proposedMinutes) return failure('INVALID_MINUTES', 409)
      const approvedMinutes = action === 'approve' ? proposedMinutes : action === 'partial' ? input.minutes : 0
      const state = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'partial'
      const decidedAt = new Date(now)
      const [saved] = await tx.insert(overtimeDecisions).values({
        tenantId, occurrenceId, userId, branchId, sourceRevision, proposedMinutes, approvedMinutes,
        decidedBy: actor.id, decidedAt, decision: state, reason: action === 'approve' ? null : input.reason,
        supersedesId: replacement?.supersedesId, replacementReason: replacement?.replacementReason,
      }).onConflictDoNothing().returning({ id: overtimeDecisions.id })
      if (!saved) return failure('ALREADY_DECIDED', 409)
      await audit({ entityType: 'overtime_decision', entityId: saved.id, action: 'create', createdAt: decidedAt,
        metadata: { occurrenceId, branchId, userId, sourceRevision, state, proposedMinutes, approvedMinutes,
          supersedesId: replacement?.supersedesId ?? null } })
      return NextResponse.json({ id: saved.id, state, sourceRevision, proposedMinutes, approvedMinutes })
    },
  }, async () => ({
    grantUsers: [initial.actor.id], decisions: [{ occurrenceId, revision: sourceRevision }],
  }), async asOf => {
    const facts = await readAttendanceFacts(tx, session, scope, { ...range, userId, branchId, asOf })
    const fact = facts.find(row => row.occurrenceId === occurrenceId)
    if (!fact) throw new AbortWrite(failure('SOURCE_CHANGED', 409))
    const current = await overtimeSource(tx, fact)
    if (current.sourceRevision !== sourceRevision || !current.proposedMinutes)
      throw new AbortWrite(failure('SOURCE_CHANGED', 409))
    proposedMinutes = current.proposedMinutes
    return affectedRanges([range], [shift], fact.visits.flatMap(v =>
      v.end ? [v.start.localDate, v.end.localDate] : [v.start.localDate]))
  }, 'overtime') ?? hidden()
}
