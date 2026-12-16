import type { NextResponse } from 'next/server'
import type { AuthorizeReplay } from '@/lib/idempotency/server'
import { failure, leaveWrite, type LeaveAudit } from './http'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { eligibleEmployee, resolveActor } from '@/lib/attendance/access'
import { eligibleBranches } from '@/lib/attendance/history'
import { lockAttendancePeriods, periodsProtected } from '@/lib/attendance/period-protection'
import { readAttendanceFacts } from '@/lib/attendance/results'
import { freshBalanceAuthority, requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { loadBranchScope } from '@/lib/branches/scope'
import { checkStaffAllowedInBranch } from '@/lib/branches/staff'
import { branches, users, leaveApprovalGrants, leaveTypes, leaveRequests, leaveDates } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'

export async function personalBranches(tx: TenantDb, session: TenantSessionContext) {
  const actor = await resolveActor(tx, session)
  const { tenantId } = session.user
  if (!actor || !await eligibleEmployee(tx, tenantId, actor.id)) return []
  return eligibleBranches(tx, tenantId, await loadBranchScope(tx, tenantId, actor.id))
}

export async function companyHR(tx: TenantDb, session: TenantSessionContext, editSubject?: string) {
  const actor = await resolveActor(tx, session)
  if (!actor || actor.id === editSubject) return null
  const { tenantId } = session.user
  const scope = await loadBranchScope(tx, tenantId, actor.id)
  if (scope.mode !== 'company') return null
  const decision = await freshBalanceAuthority(tx, actor)
  if (decision.kind === 'refused') {
    if (decision.code === 'PERMISSION_UNREADABLE') throw new Error(decision.code)
    return null
  }
  if (editSubject && !await eligibleEmployee(tx, tenantId, editSubject)) return null
  return { actor, scope }
}

type Target = {
  kind: 'personal' | 'pending' | 'decision'
  userId: string
  branchId: string
  replayBranchId?: string
}

// Resolve the subject's destination before intersecting with the caller. A
// manager's own assignments must never break a tie between possible transfers.
export async function leaveAccess(tx: TenantDb, session: TenantSessionContext, target: Target) {
  const { tenantId } = session.user
  const actor = await resolveActor(tx, session)
  if (!actor || (target.kind === 'personal') !== (actor.id === target.userId)) return null
  if (target.kind !== 'personal') {
    const right = await requireFreshPermission(tx, {
      permission: 'approveLeaveOvertime', userId: actor.id, accountId: actor.accountId,
    })
    if (right.kind === 'refused') {
      if (right.code === 'PERMISSION_UNREADABLE') throw new Error(right.code)
      return null
    }
  }
  if (!await eligibleEmployee(tx, tenantId, target.userId)) return null
  const assigned = await eligibleBranches(tx, tenantId, await loadBranchScope(tx, tenantId, target.userId))
  let decisionBranchId = target.branchId
  if (!assigned.some(b => b.id === target.branchId)) {
    if (target.kind !== 'pending' || assigned.length !== 1) return null
    const [origin] = await tx.select({ id: branches.id }).from(branches)
      .where(and(eq(branches.tenantId, tenantId), eq(branches.id, target.branchId)))
    if (!origin) return null
    decisionBranchId = assigned[0].id
  }
  if (target.replayBranchId !== undefined && target.replayBranchId !== decisionBranchId) return null
  const scope = await loadBranchScope(tx, tenantId, actor.id)
  if (!(await eligibleBranches(tx, tenantId, scope)).some(b => b.id === decisionBranchId)) return null
  if (!(await checkStaffAllowedInBranch(tx, tenantId, decisionBranchId, [target.userId])).ok) return null
  return { actor, scope, decisionBranchId }
}

// Reserve the authenticated receipt after this step and before reading evidence.
export async function startLeaveChange(tx: TenantDb, tenantId: string, ids: string[], dated: boolean) {
  if (dated) await lockAttendancePeriods(tx, tenantId)
  const distinct = [...new Set(ids)]
  if (!distinct.length) return false
  const locked = await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, distinct))).orderBy(users.id).for('no key update')
  return locked.length === distinct.length
}

export type AnnualKey = { userId: string; typeId: string; year: number }
type Resources = {
  grantUsers?: string[]
  types?: string[]
  requests?: string[]
  claimRequests?: string[]
  allowances?: AnnualKey[]
  decisions?: { occurrenceId: string; revision: string }[]
}

async function advisory(tx: TenantDb, tenantId: string, resource: string, keys: string[]) {
  for (const key of [...new Set(keys)].sort()) {
    const name = ['leave', tenantId, resource, key].join(':')
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${name}, 0))`)
  }
}

export async function lockAllowances(tx: TenantDb, tenantId: string, keys: AnnualKey[]) {
  await advisory(tx, tenantId, 'allowance', keys.map(k =>
    [k.userId, k.typeId, String(k.year).padStart(4, '0')].join(':')))
}

// Missing rows have no tuple to lock. Every writer uses the same tenant and
// logical key before reading mutable rows, or immutable evidence, again.
export async function finishLeaveLocks(tx: TenantDb, tenantId: string, resources: Resources) {
  const { grantUsers, types, requests, claimRequests, allowances, decisions } = resources
  if (grantUsers?.length) {
    const g = leaveApprovalGrants
    await advisory(tx, tenantId, 'grant', grantUsers)
    await tx.select({ id: g.id }).from(g).where(and(eq(g.tenantId, tenantId), inArray(g.userId, grantUsers)))
      .orderBy(g.userId).for('update')
  }
  if (types?.length) {
    await advisory(tx, tenantId, 'type', types)
    await tx.select({ id: leaveTypes.id }).from(leaveTypes)
      .where(and(eq(leaveTypes.tenantId, tenantId), inArray(leaveTypes.id, types))).orderBy(leaveTypes.id).for('update')
  }
  if (requests?.length) {
    await advisory(tx, tenantId, 'request', requests)
    await tx.select({ id: leaveRequests.id }).from(leaveRequests)
      .where(and(eq(leaveRequests.tenantId, tenantId), inArray(leaveRequests.id, requests))).orderBy(leaveRequests.id).for('update')
  }
  if (claimRequests?.length) {
    await advisory(tx, tenantId, 'claims', claimRequests)
    await tx.select({ id: leaveDates.id }).from(leaveDates)
      .where(and(eq(leaveDates.tenantId, tenantId), inArray(leaveDates.requestId, claimRequests)))
      .orderBy(leaveDates.userId, leaveDates.day, leaveDates.id).for('update')
  }
  if (allowances) await lockAllowances(tx, tenantId, allowances)
  if (decisions) await advisory(tx, tenantId, 'decision', decisions.map(d => d.occurrenceId + ':' + d.revision))
  const result = await tx.execute<{ now: string }>(sql`SELECT clock_timestamp() AS now`)
  return new Date(result.rows[0].now).toISOString()
}

type Range = { from: string; to: string }
export function affectedRanges(days: Range[], occurrences: { workingDate: string; endDate: string }[], endpoints: string[]) {
  const ranges = [...days, ...occurrences.map(o => ({ from: o.workingDate, to: o.endDate })),
    ...endpoints.map(day => ({ from: day, to: day }))]
  return Array.from(new Map(ranges.map(r => [r.from + '/' + r.to, r])).values())
}

type Operation = 'submit' | 'approve' | 'cancel' | 'overtime' | 'withdraw' | 'reject'
export async function protectedChange(tx: TenantDb, tenantId: string, userId: string, op: Operation, ranges: Range[]) {
  if (op === 'withdraw' || op === 'reject') return false
  try {
    return await periodsProtected(tx, tenantId, userId, ranges)
  } catch {
    // Abort the transaction. A failed read cannot establish an open period.
    throw new Error('PERIOD_PROTECTED')
  }
}

type Access = NonNullable<Awaited<ReturnType<typeof leaveAccess>>>
type DatedWrite = Omit<Parameters<typeof leaveWrite>[2], 'tenantId'> & {
  authorizeReplay: AuthorizeReplay
  write: (access: Access, now: string, audit: LeaveAudit) => Promise<NextResponse>
}

// The operation supplies its locked version and evidence checks. Reserve the
// receipt after users, before evidence. Replays never repeat a time limit.
export async function prepareDatedChange(tx: TenantDb, session: TenantSessionContext, target: Target,
  change: DatedWrite,
  plan: (read: (range: Range, asOf: string) => ReturnType<typeof readAttendanceFacts>) => Promise<Resources>,
  recheck: (now: string) => Promise<Range[]>, operation: Operation) {
  const { tenantId } = session.user
  const expected = operation === 'submit' || operation === 'withdraw' ? 'personal'
    : operation === 'approve' || operation === 'reject' ? 'pending' : 'decision'
  if (target.kind !== expected) return null
  const before = await leaveAccess(tx, session, target)
  if (!before || !await startLeaveChange(tx, tenantId, [before.actor.id, target.userId], true)) return null
  const verify = async (replayBranchId?: string) => {
    const access = await leaveAccess(tx, session, { ...target, replayBranchId })
    return access?.actor.id === before.actor.id && access.actor.membershipId === before.actor.membershipId ? access : null
  }
  const current = await verify()
  if (!current) return null
  const resources = { ...change.resources, userId: target.userId, branchId: target.branchId }
  return leaveWrite(tx, current.actor, { ...change, tenantId, resources }, {
    scope: current.scope,
    operationBranch: () => current.decisionBranchId,
    authorizeReplay: async stored => {
      if (!stored.resourceId || !stored.branchId || !await verify(stored.branchId)) return failure('REPLAY_FORBIDDEN', 403)
      return change.authorizeReplay(stored)
    },
  }, async audit => {
    const locks = await plan((range, asOf) => readAttendanceFacts(tx, session, current.scope,
      { ...range, userId: target.userId, branchId: target.branchId, asOf }))
    const now = await finishLeaveLocks(tx, tenantId, locks)
    const access = await verify(current.decisionBranchId)
    if (!access) return failure('LEAVE_FORBIDDEN', 403)
    const ranges = await recheck(now)
    if (await protectedChange(tx, tenantId, target.userId, operation, ranges)) throw new Error('PERIOD_PROTECTED')
    return change.write(access, now, audit)
  })
}
