import { NextResponse } from 'next/server'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { attendanceAreas as areas, attendanceQrSettings as settings, users } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { hashRequest, runIdempotentWrite } from '@/lib/idempotency/server'
import { logActivityTx } from '@/lib/utils/activity-log'
import type { AreaChange } from '@/lib/validation/schemas/attendance'
import { authorizeControl, covers, refuse } from './access'
import { failure } from './http'
import { loadArea } from './location'
import { lockBranchSettings } from './windows'

const forbidden = () => failure(refuse('ATTENDANCE_FORBIDDEN', 403))
const stale = () => failure(refuse('STALE_VERSION', 409))
const operation = 'attendance.area.v1'

export async function readArea(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, branchId: string) {
  const access = await authorizeControl(tx, session, { kind: 'manage', branchId })
  if (!access.ok) return failure(access)
  if (!covers(scope, branchId)) return forbidden()
  const area = await loadArea(tx, session.user.tenantId, branchId, scope)
  return NextResponse.json({ branchId, ...(area ?? { version: 0, radiusM: 100 }) })
}

export async function changeArea(tx: TenantDb, session: TenantSessionContext, requestScope: BranchScope,
  actorId: string, change: AreaChange, key: string) {
  const { tenantId } = session.user
  const { branchId, expectedVersion, latitude, longitude, radiusM = 100 } = change
  const target = { kind: 'manage' as const, branchId }
  const routeResources = { branchId }
  try { requireBranchAccess(requestScope, branchId) } catch { return forbidden() }
  await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, actorId))).for('no key update')
  const access = await authorizeControl(tx, session, target)
  if (!access.ok) return failure(access)
  const { actor, scope } = access
  if (actor.id !== actorId) return forbidden()
  const stillAllowed = async () => {
    const current = await authorizeControl(tx, session, target)
    return current.ok && current.actor.id === actor.id && current.actor.membershipId === actor.membershipId
  }
  const where = and(eq(areas.tenantId, tenantId), eq(areas.branchId, branchId))
  let resourceId: string | null = null
  const response = await runIdempotentWrite(tx, {
    tenantId, key, scope: operation, userId: actor.id, membershipId: actor.membershipId, membershipActive: true,
    routeResources, requestHash: hashRequest(operation, routeResources, change),
  }, async () => {
    await tx.insert(settings).values({ tenantId, rotationSeconds: 30 }).onConflictDoNothing()
    await tx.select({ id: settings.id }).from(settings)
      .where(and(eq(settings.tenantId, tenantId), isNull(settings.branchId))).for('share')
    await lockBranchSettings(tx, tenantId, branchId, true)
    if (!await stillAllowed()) return forbidden()
    const [current] = await tx.select().from(areas).where(where)
    if ((current?.version ?? 0) !== expectedVersion) return stale()
    if (current && current.latitude === latitude && current.longitude === longitude && current.radiusM === radiusM) {
      resourceId = current.id
      return NextResponse.json({ branchId, version: current.version })
    }
    const version = expectedVersion + 1
    const values = { latitude, longitude, radiusM, version, updatedBy: actor.id, updatedAt: sql`clock_timestamp()` }
    const [saved] = current
      ? await tx.update(areas).set(values).where(and(where, eq(areas.id, current.id),
        eq(areas.version, expectedVersion))).returning()
      : await tx.insert(areas).values({ ...values, tenantId, branchId }).onConflictDoNothing().returning()
    if (!saved) return stale()
    resourceId = saved.id
    await logActivityTx(tx, {
      tenantId, userId: actor.id, entityType: 'attendance_area', entityId: saved.id,
      action: current ? 'update' : 'create', createdAt: saved.updatedAt,
      metadata: { branchId, previousVersion: expectedVersion, version },
    })
    return NextResponse.json({ branchId, version })
  }, {
    scope, operationBranch: () => branchId, resourceIdFromBody: () => resourceId,
    authorizeReplay: async stored => {
      if (!stored.resourceId || stored.branchId !== branchId ||
        stored.routeResources?.branchId !== branchId || !await stillAllowed()) return forbidden()
      const [area] = await tx.select({ id: areas.id }).from(areas).where(and(where, eq(areas.id, stored.resourceId)))
      return area ? null : forbidden()
    },
  })
  if (response.ok) return response
  return failure(refuse(response.status === 422 ? 'IDEMPOTENCY_CONFLICT'
    : response.status === 503 ? 'REQUEST_IN_PROGRESS' : 'REPLAY_FORBIDDEN', response.status))
}
