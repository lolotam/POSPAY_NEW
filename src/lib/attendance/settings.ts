import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { loadBranchScope, type BranchScope } from '@/lib/branches/scope'
import { attendanceQrSettings as settings, users } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { logActivityTx } from '@/lib/utils/activity-log'
import type { SettingsChange } from '@/lib/validation/schemas/attendance'
import { authorizeAttendance, refuse, resolveActor } from './access'
import { isAttendanceEnabledFor } from './enablement'
import { eligibleBranches } from './history'
import { failure } from './http'
import { lockBranchSettings } from './windows'

async function operator(tx: TenantDb, session: TenantSessionContext) {
  const { tenantId } = session.user
  const actor = await resolveActor(tx, session)
  if (!actor || !isAttendanceEnabledFor({ tenantId })) return null
  const permission = await requireFreshPermission(tx, {
    userId: actor.id, accountId: actor.accountId, permission: 'displayAttendanceQr',
  })
  if (permission.kind !== 'granted') return null
  return { actor, scope: await loadBranchScope(tx, tenantId, actor.id) }
}

export async function readSettings(tx: TenantDb, session: TenantSessionContext, requestScope: BranchScope) {
  const { tenantId } = session.user
  const access = await operator(tx, session)
  if (!access) return failure(refuse('DISPLAY_FORBIDDEN', 403))
  const branches = await eligibleBranches(tx, tenantId, access.scope, requestScope)
  const [defaults] = await tx.select({ seconds: settings.rotationSeconds }).from(settings)
    .where(and(eq(settings.tenantId, tenantId), isNull(settings.branchId)))
  const tenantDefaultSeconds = defaults?.seconds ?? 30
  const rows = branches.length ? await tx.select({ id: settings.branchId, seconds: settings.rotationSeconds }).from(settings)
    .where(and(eq(settings.tenantId, tenantId), inArray(settings.branchId, branches.map(branch => branch.id)))) : []
  const overrides = new Map(rows.map(row => [row.id, row.seconds]))
  return NextResponse.json({
    allowedSeconds: [30, 45, 60], tenantDefaultSeconds, canEditTenantDefault: access.scope.mode === 'company' && requestScope.mode === 'company',
    branches: branches.map(branch => {
      const overrideSeconds = overrides.get(branch.id) ?? null
      return { ...branch, overrideSeconds, effectiveSeconds: overrideSeconds ?? tenantDefaultSeconds }
    }),
  })
}

export async function changeSettings(tx: TenantDb, session: TenantSessionContext, requestScope: BranchScope,
  actorId: string, change: SettingsChange) {
  const { tenantId } = session.user
  const branchId = change.scope === 'branch' ? change.branchId : null
  if (branchId) {
    const access = await authorizeAttendance(tx, { session, actorId, subjectId: actorId, branchId, source: 'display' })
    if (!access.ok) return failure(access)
    if (requestScope.mode === 'scoped' && !requestScope.branchIds.includes(branchId)) return failure(refuse('BRANCH_FORBIDDEN', 403))
  } else {
    const access = await operator(tx, session)
    if (!access || access.actor.id !== actorId) return failure(refuse('DISPLAY_FORBIDDEN', 403))
    if (access.scope.mode !== 'company' || requestScope.mode !== 'company') return failure(refuse('COMPANY_SCOPE_REQUIRED', 403))
  }

  // Take the updated_by FK lock before settings, in the same order as corrections.
  await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, actorId))).for('key share')
  await tx.insert(settings).values({ tenantId, rotationSeconds: 30 }).onConflictDoNothing()
  const [defaults] = await tx.select().from(settings)
    .where(and(eq(settings.tenantId, tenantId), isNull(settings.branchId))).for(branchId ? 'share' : 'update')
  const target = branchId ? await lockBranchSettings(tx, tenantId, branchId, true) : defaults
  const clock = await tx.execute<{ instant: string }>(sql`select clock_timestamp()::text as instant`)
  const now = new Date(clock.rows[0]?.instant)
  const start = target.currentWindowStart ? new Date(target.currentWindowStart).getTime() : null
  if (!Number.isFinite(now.getTime()) || (start !== null && start > now.getTime())) throw new Error('SERVICE_UNAVAILABLE')
  const end = start !== null && target.currentWindowSeconds ? start + target.currentWindowSeconds * 1000 : null
  const previous = target.rotationSeconds
  const next = 'inherit' in change ? null : change.rotationSeconds
  if (previous !== next) {
    await tx.update(settings).set({ rotationSeconds: next, updatedAt: now, updatedBy: actorId })
      .where(and(eq(settings.tenantId, tenantId), eq(settings.id, target.id)))
    await logActivityTx(tx, {
      tenantId, userId: actorId, action: 'update', entityType: 'attendance_qr_settings', entityId: target.id,
      createdAt: now, metadata: { scope: change.scope, branchId, previous, next },
    })
  }
  return NextResponse.json(branchId ? {
    scope: 'branch', branchId, overrideSeconds: next, effectiveSeconds: next ?? defaults.rotationSeconds,
    appliesFrom: end !== null && end > now.getTime() ? new Date(end) : null,
  } : { scope: 'tenant', tenantDefaultSeconds: next, application: 'next_inherited_branch_window' })
}
