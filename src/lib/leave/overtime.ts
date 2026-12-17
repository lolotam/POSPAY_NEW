import { decode, encode, hash } from './period-cursor'
import { overtimeDigest, proposedTime, type OvertimeEvent } from './overtime-source'
import { MAX_ATTENDANCE_PAGE_SIZE } from '@/lib/attendance/limits'
import { resolveActor } from '@/lib/attendance/access'
import { approverBranches } from './decisions'
import { and, eq, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { covers } from '@/lib/attendance/access'
import { readAttendanceFacts, readAttendanceFactsBatch } from '@/lib/attendance/results'
import type { BranchScope } from '@/lib/branches/scope'
import { attendanceOccurrences as shifts, overtimeDecisions } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency/server'
import type { OvertimeDecision, OvertimeQuery } from '@/lib/validation/schemas/leave'
import { affectedRanges, leaveAccess, personalBranches, prepareDatedChange } from './access'
import { failure } from './http'
import { forbidden, hidden } from './requests'

type Fact = Awaited<ReturnType<typeof readAttendanceFacts>>[number]
export type Tip = {
  id: string; revision: string; state: 'approved' | 'partial' | 'rejected'; minutes: number
}
type Evidence = { events: OvertimeEvent[]; pending: boolean; covered: boolean; tips: Tip[]; protected: boolean }

// Each record comes from the caller's attendance projection. Read the entire
// page's claims (including released ones), chain tips and payroll in one snapshot.
async function evidence(tx: TenantDb, tenantId: string, facts: Fact[]) {
  const keys = facts.map(overtimeKey)
  const { rows } = await tx.execute<Evidence>(sql`
    SELECT claims.*,
      decisions.tips,
      ${linkedPayroll(tenantId)} AS protected
    FROM jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) AS k(
      index int, employee uuid, branch uuid,
      occurrence uuid, day date, months int[]
    )
    CROSS JOIN LATERAL (
      SELECT coalesce(json_agg(json_build_array(
          e.request_id, e.request_version, e.state, e.id
        ) ORDER BY e.request_id, e.request_version, e.id)
        FILTER (WHERE d.branch_id=k.branch AND e.state IN ('approved','cancelled')), '[]') AS events,
        coalesce(bool_or(d.active AND r.state='pending'),false) AS pending,
        coalesce(bool_or(d.active AND r.state='approved'),false) AS covered
      FROM leave_dates d JOIN leave_requests r ON r.tenant_id=d.tenant_id AND r.id=d.request_id
      JOIN leave_events e ON e.tenant_id=d.tenant_id AND e.request_id=d.request_id
      WHERE d.tenant_id=${tenantId} AND d.user_id=k.employee AND d.day=k.day
    ) claims CROSS JOIN LATERAL (
      SELECT coalesce(json_agg(json_build_object('id',o.id,'revision',o.source_revision,
        'state',o.decision,'minutes',o.approved_minutes) ORDER BY o.id),'[]') AS tips
      FROM overtime_decisions o WHERE o.tenant_id=${tenantId} AND o.occurrence_id=k.occurrence
        AND o.user_id=k.employee AND o.branch_id=k.branch AND NOT EXISTS (
          SELECT 1 FROM overtime_decisions newer WHERE newer.tenant_id=o.tenant_id AND newer.supersedes_id=o.id)
    ) decisions ORDER BY k.index`)
  return rows
}

function projection(fact: Fact, data: Evidence) {
  const sourceRevision = overtimeDigest(fact.revision, data.events)
  const proposedMinutes = data.pending || data.covered ? null : proposedTime(fact)
  return { occurrenceId: fact.occurrenceId, state: fact.state, sourceRevision, proposedMinutes,
    pending: data.pending, covered: data.covered }
}

export async function overtimeSource(tx: TenantDb, fact: Fact) {
  return projection(fact, (await evidence(tx, fact.tenantId, [fact]))[0])
}

export async function decideOvertime(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  occurrenceId: string, input: OvertimeDecision, key: string) {
  if (!await approverBranches(tx, session, scope)) return forbidden()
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
    const facts = await readAttendanceFacts(tx, session, scope, { ...range, userId, branchId, asOf }, 'recorded')
    const fact = facts.find(row => row.occurrenceId === occurrenceId)
    if (!fact) throw new AbortWrite(failure('SOURCE_CHANGED', 409))
    const current = await overtimeSource(tx, fact)
    if (current.sourceRevision !== sourceRevision || current.covered) throw new AbortWrite(failure('SOURCE_CHANGED', 409))
    if (current.pending) throw new AbortWrite(failure('SOURCE_CHANGED', 409))
    proposedMinutes = proposedTime(fact)
    return affectedRanges([range], [shift], fact.visits.flatMap(v =>
      v.end ? [v.start.localDate, v.end.localDate] : [v.start.localDate]))
  }, 'overtime') ?? forbidden()
}

export async function overtimeQueue(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  query: OvertimeQuery, personal: boolean) {
  const actor = await resolveActor(tx, session)
  if (!actor) return forbidden()
  const { tenantId } = session.user
  const branches = personal ? (await personalBranches(tx, session)).filter(b => covers(scope, b.id))
    : (await approverBranches(tx, session, scope))?.branches
  if (!branches?.length) return forbidden()
  const { cursor, ...filters } = query
  const { from, to, branchId, state, pageSize = MAX_ATTENDANCE_PAGE_SIZE } = filters
  if (branchId && !branches.some(b => b.id === branchId)) return hidden()
  const binding = hash([tenantId, actor, personal, branches.map(b => b.id), filters])
  const previous = cursor && decode(cursor, binding)
  if (cursor && !previous) return failure('INVALID_CURSOR', 400)
  const asOf = previous ? previous.asOf : (await tx.execute<{ now: string }>(sql`
    SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS now`)).rows[0].now
  const userId = personal ? actor.id : filters.userId
  const range = { from, to, branchId, asOf }
  const facts = userId
    ? await readAttendanceFacts(tx, session, scope, { ...range, userId }, personal ? 'current' : 'recorded').catch(error => {
      if (error.message === 'ATTENDANCE_INELIGIBLE') return []
      throw error
    })
    : await readAttendanceFactsBatch(tx, session, scope, range, 'recorded')
  const records = await evidence(tx, tenantId, facts)
  const excluded = new Set(['upcoming', 'in_progress', 'missing', 'cancelled'])
  const rows = facts.flatMap((fact, index) => {
    if (excluded.has(fact.state)) return []
    const data = records[index]
    const source = projection(fact, data)
    const tip = data.tips.find(t => t.revision === source.sourceRevision)
    const disputed = data.protected && data.tips.length > 0 && !tip
    const status = source.covered ? 'covered' : source.pending ? 'blocked' : disputed ? 'review'
      : fact.state === 'without_shift' ? 'without_shift'
      : source.proposedMinutes ? tip?.state ?? 'pending'
      : ['review','incomplete'].includes(fact.state) ? 'review' : data.tips.length ? 'superseded' : null
    if (!status || (state && status !== state)) return []
    return [{
      id: fact.id, branchId: fact.branchId, workingDate: fact.workingDate, state: status,
      ...(!personal && { userId: fact.userId, employeeName: fact.employeeName }),
      occurrenceId: fact.occurrenceId, sourceRevision: source.sourceRevision, corrected: fact.corrected,
      references: fact.visits.map(v => v.id), scheduledUs: fact.scheduledUs, workedUs: fact.workedUs, gapsUs: fact.gapsUs,
      proposedMinutes: source.proposedMinutes, decisionId: tip?.id ?? null, protected: data.protected,
      approvedMinutes: source.proposedMinutes && tip ? tip.minutes : null,
      canDecide: !personal && actor.id !== fact.userId && !data.protected && !!source.proposedMinutes,
    }]
  })
  rows.sort((a, b) => a.workingDate.localeCompare(b.workingDate) || a.id.localeCompare(b.id))
  const digest = hash(facts.map((f, i) => [f.id, f.revision, f.userId, f.branchId, records[i]]))
  if (previous && previous.digest !== digest) return failure('PERIOD_CHANGED', 409)
  const identity = (row: typeof rows[number]) => hash([row.workingDate, row.branchId, row.userId, row.id])
  const offset = previous ? rows.findIndex(r => identity(r) === previous.last) + 1 : 0
  if (previous && !offset) return failure('INVALID_CURSOR', 400)
  const items = rows.slice(offset, offset + pageSize)
  let nextCursor = null
  if (offset + items.length < rows.length) {
    nextCursor = encode('overtime', binding, { asOf, digest, last: identity(items[items.length - 1]) })
  }
  return NextResponse.json({ rows: items, total: rows.length, asOf, branches, nextCursor })
}

export async function pendingOvertimeCount(tx: TenantDb, tenantId: string, facts: Fact[]) {
  const candidates = facts.filter(f => proposedTime(f) !== null)
  const records = await evidence(tx, tenantId, candidates)
  const pending = new Set<string>()
  candidates.forEach((fact, i) => {
    const data = records[i]
    const source = projection(fact, data)
    if (source.proposedMinutes && !data.protected && !data.tips.some(t => t.revision === source.sourceRevision))
      pending.add(fact.id)
  })
  return pending.size
}

export function overtimeKey(row: Fact, index: number) {
  const dates = [row.workingDate, row.end?.localDate, ...row.visits.flatMap(v =>
    [v.start.localDate, v.end?.localDate])]
  return {
    index, employee: row.userId, branch: row.branchId, occurrence: row.occurrenceId, day: row.workingDate,
    months: [...new Set(dates.flatMap(day => day ? [Number(day.slice(0, 7).replace('-', ''))] : []))],
  }
}

// Both projections pass only authorised attendance keys as recordset k.
export function linkedPayroll(tenantId: string) {
  return sql`EXISTS (
    SELECT 1 FROM salary_slips s JOIN payroll_runs r ON r.tenant_id=s.tenant_id AND r.id=s.payroll_run_id
    WHERE s.tenant_id=${tenantId} AND s.user_id=k.employee AND r.status IN ('processing','completed')
      AND r.payroll_year*100+r.payroll_month=ANY(k.months)
  )`
}
