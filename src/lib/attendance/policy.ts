import { NextResponse } from 'next/server'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { accountTenants, attendancePolicies as policies, attendancePastGrants as grants, users } from '@/lib/db/schema'
import { withTenantTransaction, type TenantDb, type TenantSessionContext } from '@/lib/db/tenant-context'
import { hashRequest, parseIdempotencyKey, runIdempotentWrite } from '@/lib/idempotency/server'
import { logActivityTx } from '@/lib/utils/activity-log'
import type { GrantChange, PolicyChange } from '@/lib/validation/schemas/attendance'
import { companyEditor, localUser, refuse, type Identity } from './access'
import { failure } from './http'
import { pastGrant } from './past-grants'
import { admitAttendance } from './rate-limit'

const forbidden = () => failure(refuse('ATTENDANCE_FORBIDDEN', 403))
const missing = () => failure(refuse('USER_UNAVAILABLE', 404))
const stale = () => failure(refuse('STALE_VERSION', 409))

export async function readPolicy(tx: TenantDb, session: TenantSessionContext, userId?: string) {
  const { tenantId } = session.user
  const access = await companyEditor(tx, session, !!userId)
  if (!access) return forbidden()
  if (userId) {
    const subject = await localUser(tx, tenantId, userId)
    return subject ? NextResponse.json(await pastGrant(tx, tenantId, subject)) : missing()
  }
  const [row] = await tx.select().from(policies).where(eq(policies.tenantId, tenantId))
  const people = access.owner ? await tx.select({ id: users.id, name: users.fullName }).from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true),
      sql`(${users.accountId} IS NULL OR (
        (SELECT count(*) FROM ${users} linked WHERE linked.tenant_id = ${tenantId}
          AND linked.account_id = ${users.accountId}) = 1
        AND (SELECT count(*) = 1 AND bool_and(m.is_active) FROM ${accountTenants} m
          WHERE m.tenant_id = ${tenantId} AND m.account_id = ${users.accountId})
      ))`)).orderBy(users.fullName, users.id) : undefined
  return NextResponse.json({ version: row?.version ?? 0, graceMinutes: row?.graceMinutes ?? null,
    ...(access.owner && { lookbackDays: row?.lookbackDays ?? null, people }), owner: access.owner })
}

type Change = GrantChange | PolicyChange

async function persist(tx: TenantDb, tenantId: string, actor: Identity, change: Change) {
  const { expectedVersion } = change
  const version = expectedVersion + 1
  const metadata = { updatedBy: actor.id, updatedAt: sql`clock_timestamp()`, version }
  let updatedAt: Date
  let id: string
  let delta
  if ('userId' in change) {
    const { userId, enabled } = change
    const where = and(eq(grants.tenantId, tenantId), eq(grants.userId, userId))
    const [current] = await tx.select().from(grants).where(where).for('update')
    if ((current?.version ?? 0) !== expectedVersion) return stale()
    if (current?.enabled === enabled) return NextResponse.json({ id: current.id, version: expectedVersion, enabled })
    const [saved] = current
      ? await tx.update(grants).set({ ...metadata, enabled })
        .where(and(where, eq(grants.id, current.id), eq(grants.version, expectedVersion))).returning()
      : await tx.insert(grants).values({ ...metadata, tenantId, userId, enabled }).onConflictDoNothing().returning()
    if (!saved) return stale()
    updatedAt = saved.updatedAt
    id = saved.id
    delta = { userId, enabled }
  } else {
    const [current] = await tx.select().from(policies).where(eq(policies.tenantId, tenantId)).for('update')
    if ((current?.version ?? 0) !== expectedVersion) return stale()
    const value = 'graceMinutes' in change ? { graceMinutes: change.graceMinutes } : { lookbackDays: change.lookbackDays }
    const unchanged = 'graceMinutes' in change ? current?.graceMinutes === change.graceMinutes
      : current?.lookbackDays === change.lookbackDays
    if (unchanged) return NextResponse.json({ id: tenantId, version: expectedVersion, ...value })
    const [saved] = current
      ? await tx.update(policies).set({ ...metadata, ...value })
        .where(and(eq(policies.tenantId, tenantId), eq(policies.version, expectedVersion))).returning()
      : await tx.insert(policies).values({ ...metadata, tenantId, ...value }).onConflictDoNothing().returning()
    if (!saved) return stale()
    updatedAt = saved.updatedAt
    id = tenantId
    delta = value
  }
  await logActivityTx(tx, {
    tenantId, userId: actor.id, action: expectedVersion ? 'update' : 'create', createdAt: updatedAt,
    entityType: 'userId' in change ? 'attendance_past_grant' : 'attendance_policy', entityId: id,
    metadata: { previousVersion: expectedVersion, version, ...delta },
  })
  return NextResponse.json({ id, version, ...delta })
}

export async function changePolicy(request: Request, session: TenantSessionContext, change: Change) {
  const parsed = parseIdempotencyKey(request)
  if ('error' in parsed || !parsed.key) return failure(refuse('INVALID_IDEMPOTENCY_KEY', 400))
  const key = parsed.key
  const admitted = await admitAttendance(session, 'attendance-settings')
  if (!admitted.ok) return failure(admitted)
  const { tenantId } = session.user
  const subjectId = 'userId' in change ? change.userId : undefined
  const ownerOnly = !!subjectId || 'lookbackDays' in change
  const operation = subjectId ? 'attendance.past-grant.v1' : 'attendance.policy.v1'
  return withTenantTransaction(session, async tx => {
    const before = await companyEditor(tx, session, ownerOnly)
    if (!before || before.actor.id !== admitted.actorId) return forbidden()
    const ids = subjectId ? [admitted.actorId, subjectId] : [admitted.actorId]
    await tx.select({ id: users.id }).from(users)
      .where(and(eq(users.tenantId, tenantId), inArray(users.id, ids))).orderBy(users.id).for('no key update')
    const access = await companyEditor(tx, session, ownerOnly)
    if (!access || access.actor.id !== admitted.actorId || before.actor.membershipId !== access.actor.membershipId) return forbidden()
    if (subjectId && !await localUser(tx, tenantId, subjectId)) return missing()
    const { actor, scope } = access
    const routeResources = subjectId ? { userId: subjectId } : {}
    const response = await runIdempotentWrite(tx, {
      tenantId, key, scope: operation, userId: actor.id, membershipId: actor.membershipId, membershipActive: true,
      routeResources, requestHash: hashRequest(operation, routeResources, change),
    }, async () => persist(tx, tenantId, actor, change), {
      scope,
      authorizeReplay: async stored => {
        const current = await companyEditor(tx, session, ownerOnly)
        if (!current || current.actor.id !== actor.id || current.actor.membershipId !== actor.membershipId ||
          !stored.resourceId || stored.branchId) return forbidden()
        if (!subjectId) return stored.resourceId === tenantId ? null : forbidden()
        if (stored.routeResources?.userId !== subjectId || !await localUser(tx, tenantId, subjectId)) return forbidden()
        const [grant] = await tx.select({ id: grants.id }).from(grants).where(and(eq(grants.tenantId, tenantId),
          eq(grants.id, stored.resourceId), eq(grants.userId, subjectId)))
        return grant ? null : forbidden()
      },
    })
    if (response.ok) return response
    return failure(refuse(response.status === 422 ? 'IDEMPOTENCY_CONFLICT'
      : response.status === 503 ? 'REQUEST_IN_PROGRESS' : 'REPLAY_FORBIDDEN', response.status))
  })
}
