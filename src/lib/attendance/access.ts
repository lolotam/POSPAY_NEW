import { and, eq, inArray } from 'drizzle-orm'
import { isAttendanceEnabledFor } from './enablement'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { loadBranchScope, requireCompanyScope, requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { accountTenants, activities, attendanceWindowConsumptions as endpoints,
  branches, employeeProfiles, tenants, users } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'

export type Refusal = {
  ok: false
  code: string
  status: number
  headers?: { 'Retry-After': string }
}

export function refuse(code: string, status: number): Refusal {
  return { ok: false, code, status }
}

export type Identity = { id: string; accountId: string | null; membershipId: string | null }
const identity = { id: users.id, accountId: users.accountId, active: users.isActive }

// Count inactive duplicates too. Neither an arbitrary first match nor a newly
// provisioned user is a valid historical attendance identity.
export async function localUser(tx: TenantDb, tenantId: string, id: string, accountId?: string | null): Promise<Identity | null> {
  const rows = await tx.select(identity).from(users).where(and(
    eq(users.tenantId, tenantId), accountId ? eq(users.accountId, accountId) : eq(users.id, id),
  )).limit(2)
  const person = rows[0]
  if (rows.length !== 1 || !person.active) return null
  if (person.id !== id && id !== accountId) return null
  if (!person.accountId) return { id: person.id, accountId: null, membershipId: null }
  if (!accountId) return localUser(tx, tenantId, person.id, person.accountId)

  const memberships = await tx.select({ id: accountTenants.id, active: accountTenants.isActive })
    .from(accountTenants).where(and(eq(accountTenants.tenantId, tenantId), eq(accountTenants.accountId, accountId))).limit(2)
  if (memberships.length !== 1 || !memberships[0].active) return null
  return { id: person.id, accountId, membershipId: memberships[0].id }
}

export async function resolveActor(tx: TenantDb, { user }: TenantSessionContext) {
  if (!isAttendanceEnabledFor({ tenantId: user.tenantId })) return null
  const [tenant] = await tx.select({ id: tenants.id }).from(tenants)
    .where(and(eq(tenants.id, user.tenantId), eq(tenants.status, 'active')))
  if (!tenant) return null
  return localUser(tx, user.tenantId, user.id, user.accountId)
}

export function covers(scope: BranchScope, branchId: string) {
  return scope.mode === 'company' || scope.branchIds.includes(branchId)
}

export async function activeProfile(tx: TenantDb, tenantId: string, id: string) {
  const [profile] = await tx.select({ id: employeeProfiles.id }).from(employeeProfiles)
    .where(and(eq(employeeProfiles.tenantId, tenantId), eq(employeeProfiles.userId, id),
      eq(employeeProfiles.employmentStatus, 'active')))
  return !!profile
}

export async function eligibleEmployee(tx: TenantDb, tenantId: string, id: string) {
  return !!await localUser(tx, tenantId, id) && await activeProfile(tx, tenantId, id)
}

export type AttendanceAccess = {
  session: TenantSessionContext
  actorId: string
  subjectId: string
  branchId: string
} & ({ source: 'qr' | 'display' } | { source: 'manual'; correctionMode?: 'past' })

type Authorized = {
  ok: true
  actor: Identity
  tenantTimeZone: string
  branchTimeZone: string | null
}

// Called inside the protected operation, even after a separate admission transaction.
export async function authorizeAttendance(tx: TenantDb, input: AttendanceAccess): Promise<Authorized | Refusal> {
  const { session, actorId, subjectId, branchId, source } = input
  const { tenantId } = session.user
  const manual = source === 'manual'
  const manualPermission = manual && input.correctionMode === 'past' ? 'correctPastAttendance' : 'manageEmployees'
  const display = source === 'display'
  const denied = manual ? 'CORRECTION_FORBIDDEN' : display ? 'DISPLAY_FORBIDDEN' : 'ATTENDANCE_INELIGIBLE'
  if (!display) {
    if (manual ? actorId === subjectId : actorId !== subjectId) return refuse(denied, 403)
    if (manual) {
      // Reject unauthorized actors before touching the subject. Even KEY SHARE
      // here can invert revoke-sessions' lock order. Recheck after locking both rows.
      const [recorder] = await tx.select(identity).from(users)
        .where(and(eq(users.tenantId, tenantId), eq(users.id, actorId)))
      if (!recorder?.active || (await requireFreshPermission(tx, {
        userId: recorder.id, accountId: recorder.accountId, permission: manualPermission,
      })).kind !== 'granted') return refuse(denied, 403)
    }
    await tx.select({ id: users.id }).from(users)
      .where(and(eq(users.tenantId, tenantId), inArray(users.id, [actorId, subjectId])))
      .orderBy(users.id).for('no key update')
  }
  const actor = await resolveActor(tx, session)
  if (!actor || actor.id !== actorId) return refuse(denied, 403)
  if (manual || display) {
    const permission = await requireFreshPermission(tx, {
      userId: actor.id, accountId: actor.accountId, permission: manual ? manualPermission : 'displayAttendanceQr',
    })
    if (permission.kind !== 'granted') return refuse(denied, 403)
  }
  const branch = await enabledBranch(tx, tenantId, branchId)
  if (!branch) return refuse('BRANCH_UNAVAILABLE', 404)
  const scope = await loadBranchScope(tx, tenantId, actor.id)
  try { requireBranchAccess(scope, branchId) } catch { return refuse('BRANCH_FORBIDDEN', 403) }
  if (!display) {
    const unavailable = manual ? refuse('EMPLOYEE_UNAVAILABLE', 404) : refuse(denied, 403)
    if (manual && (!await localUser(tx, tenantId, subjectId) ||
      !covers(await loadBranchScope(tx, tenantId, subjectId), branchId))) return unavailable
    if (!await activeProfile(tx, tenantId, subjectId)) return unavailable
  }
  return { ok: true, actor, ...branch }
}

// The endpoint's composite FK binds the retained resource to this subject
// and branch. A later clock-out does not invalidate the original clock-in.
export async function hasRecordedEndpoint(tx: TenantDb,
  input: AttendanceAccess & { action: 'clock_in' | 'clock_out' }, attendanceId: string) {
  const [record] = await tx.select({ id: endpoints.id }).from(endpoints).where(and(
    eq(endpoints.tenantId, input.session.user.tenantId), eq(endpoints.attendanceId, attendanceId),
    eq(endpoints.userId, input.subjectId), eq(endpoints.recordedBy, input.actorId),
    eq(endpoints.branchId, input.branchId), eq(endpoints.action, input.action),
    eq(endpoints.source, input.source === 'manual' ? 'manual' : 'qr'),
  ))
  return !!record
}

async function enabledBranch(tx: TenantDb, tenantId: string, branchId: string) {
  const [branch] = await tx.select({ activityId: activities.id, branchTimeZone: branches.timezone, tenantTimeZone: tenants.timezone })
    .from(branches)
    .innerJoin(activities, and(eq(activities.tenantId, tenantId), eq(activities.id, branches.activityId)))
    .innerJoin(tenants, eq(tenants.id, branches.tenantId))
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId), eq(branches.isActive, true),
      eq(activities.isActive, true)))
  return branch && isAttendanceEnabledFor({ tenantId, activityId: branch.activityId }) ? branch : null
}

export async function companyEditor(tx: TenantDb, session: TenantSessionContext, ownerOnly = false) {
  const actor = await resolveActor(tx, session)
  if (!actor) return null
  const scope = await loadBranchScope(tx, session.user.tenantId, actor.id)
  try { requireCompanyScope(scope) } catch { return null }
  const decision = await requireFreshPermission(tx, {
    userId: actor.id, accountId: actor.accountId, permission: 'manageEmployees',
  })
  if (decision.kind !== 'granted') return null
  const owner = decision.role === 'owner' && !decision.customRoleId
  return ownerOnly && !owner ? null : { actor, owner, scope }
}

type ControlTarget = { branchId: string; subjectId?: string; kind: 'personal' | 'manage' | 'past' }

// Call on the actual stored resource for replay, including every affected subject.
export async function authorizeControl(tx: TenantDb, session: TenantSessionContext, target: ControlTarget) {
  const { tenantId } = session.user
  const { kind, branchId, subjectId } = target
  const actor = await resolveActor(tx, session)
  const denied = refuse('ATTENDANCE_FORBIDDEN', 403)
  if (!actor) return denied
  if (kind === 'personal') {
    if (subjectId !== actor.id) return denied
  } else {
    if (kind === 'past' && actor.id === subjectId) return denied
    const right = await requireFreshPermission(tx, { userId: actor.id, accountId: actor.accountId,
      permission: kind === 'past' ? 'correctPastAttendance' : 'manageEmployees' })
    if (right.kind !== 'granted') return denied
  }
  const scope = await loadBranchScope(tx, tenantId, actor.id)
  try { requireBranchAccess(scope, branchId) } catch { return denied }
  const branch = await enabledBranch(tx, tenantId, branchId)
  if (!branch) return refuse('BRANCH_UNAVAILABLE', 404)
  if (subjectId && (!await eligibleEmployee(tx, tenantId, subjectId) ||
    !covers(await loadBranchScope(tx, tenantId, subjectId), branchId))) return refuse('EMPLOYEE_UNAVAILABLE', 404)
  return { ok: true as const, actor, scope, ...branch }
}
