import { NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { companyEditor, localUser, type Identity } from '@/lib/attendance/access'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { leaveApprovalGrants as grants } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import type { GrantChange } from '@/lib/validation/schemas/leave'
import { startLeaveChange, finishLeaveLocks } from './access'
import { failure, leaveWrite } from './http'

const denied = () => failure('LEAVE_FORBIDDEN', 403)
const missing = () => failure('USER_UNAVAILABLE', 404)
const stale = () => failure('STALE_VERSION', 409)
const match = (tenantId: string, userId: string) => and(eq(grants.tenantId, tenantId), eq(grants.userId, userId))

export async function readGrant(tx: TenantDb, session: TenantSessionContext, userId: string) {
  const { tenantId } = session.user
  if (!await companyEditor(tx, session, true)) return denied()
  const subject = await localUser(tx, tenantId, userId)
  if (!subject) return missing()
  const [grant] = await tx.select().from(grants).where(match(tenantId, userId))
  const effective = await requireFreshPermission(tx, {
    userId, accountId: subject.accountId, permission: 'approveLeaveOvertime',
  })
  if (effective.kind === 'refused' && !['MODULE_DISABLED', 'PERMISSION_NOT_HELD'].includes(effective.code)) {
    throw new Error(effective.code)
  }
  return NextResponse.json({ userId, enabled: grant?.enabled ?? false, version: grant?.version ?? 0,
    roleGranted: effective.kind === 'granted' && !!effective.roleGranted, effective: effective.kind === 'granted' })
}

function samePerson(current: Identity | null | undefined, original: Identity) {
  return current?.id === original.id && current.membershipId === original.membershipId &&
    current.accountId === original.accountId
}

export async function changeGrant(tx: TenantDb, session: TenantSessionContext, change: GrantChange, key: string) {
  const { tenantId } = session.user
  const { userId, expectedVersion, enabled } = change
  const before = await companyEditor(tx, session, true)
  if (!before) return denied()
  const { actor, scope } = before
  if (!await startLeaveChange(tx, tenantId, [actor.id, userId], false)) return missing()
  const subject = await localUser(tx, tenantId, userId)
  if (!subject) return missing()
  const authorized = async () => samePerson((await companyEditor(tx, session, true))?.actor, actor) &&
    samePerson(await localUser(tx, tenantId, userId), subject)
  if (!await authorized()) return denied()
  const where = match(tenantId, userId)
  return leaveWrite(tx, actor, { tenantId, operation: 'leave.approval-grant.v1', key,
    resources: { userId }, intent: change }, {
    scope,
    authorizeReplay: async stored => {
      if (!stored.resourceId || stored.branchId || stored.routeResources?.userId !== userId || !await authorized()) return denied()
      const [row] = await tx.select({ id: grants.id }).from(grants).where(and(where, eq(grants.id, stored.resourceId)))
      return row ? null : denied()
    },
  }, async audit => {
    const updatedAt = new Date(await finishLeaveLocks(tx, tenantId, { grantUsers: [userId] }))
    if (!await authorized()) return denied()
    const [current] = await tx.select().from(grants).where(where)
    if ((current?.version ?? 0) !== expectedVersion) return stale()
    if (current?.enabled === enabled) return NextResponse.json({ id: current.id, version: expectedVersion, enabled })
    const version = expectedVersion + 1
    const values = { version, enabled, updatedAt, updatedBy: actor.id }
    const [saved] = current
      ? await tx.update(grants).set(values).where(and(where, eq(grants.id, current.id),
        eq(grants.version, expectedVersion))).returning()
      : await tx.insert(grants).values({ tenantId, userId, ...values }).onConflictDoNothing().returning()
    if (!saved) return stale()
    await audit({ action: current ? 'update' : 'create', entityType: 'leave_approval_grant', entityId: saved.id,
      createdAt: updatedAt, metadata: { userId, enabled, previousEnabled: current?.enabled ?? false, previousVersion: expectedVersion, version } })
    return NextResponse.json({ id: saved.id, version, enabled })
  })
}
