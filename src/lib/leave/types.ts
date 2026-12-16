import { and, eq } from 'drizzle-orm'
import { leaveTypes } from '@/lib/db/schema'
import { NextResponse } from 'next/server'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { companyHR, finishLeaveLocks, startLeaveChange } from './access'
import { failure, leaveWrite } from './http'

// New use is active-only. A recorded opening remains readable after retirement.
export async function findLeaveType(tx: TenantDb, tenantId: string, typeId: string, historical = false) {
  const [row] = await tx.select({ id: leaveTypes.id, name: leaveTypes.name, paid: leaveTypes.paid,
    retired: leaveTypes.retired }).from(leaveTypes).where(and(eq(leaveTypes.tenantId, tenantId),
    eq(leaveTypes.id, typeId), historical ? undefined : eq(leaveTypes.retired, false)))
  return row ?? null
}

export async function retireLeaveType(tx: TenantDb, session: TenantSessionContext, typeId: string, key: string) {
  const { tenantId } = session.user
  const denied = () => failure('LEAVE_FORBIDDEN', 403)
  const initial = await companyHR(tx, session)
  if (!initial) return denied()
  const { actor, scope } = initial
  const authorized = async () => {
    const current = await companyHR(tx, session)
    return current?.actor.id === actor.id && current.actor.membershipId === actor.membershipId
  }
  if (!await startLeaveChange(tx, tenantId, [actor.id], false) || !await authorized()) return denied()
  return leaveWrite(tx, actor, {
    tenantId, key, operation: 'leave.type.retire.v1', resources: { typeId }, intent: {},
  }, {
    scope,
    authorizeReplay: async stored => stored.resourceId === typeId && !stored.branchId && await authorized()
      && (await findLeaveType(tx, tenantId, typeId, true))?.retired ? null : denied(),
  }, async audit => {
    const now = await finishLeaveLocks(tx, tenantId, { types: [typeId] })
    if (!await authorized()) return denied()
    const current = await findLeaveType(tx, tenantId, typeId, true)
    if (!current) return failure('LEAVE_UNAVAILABLE', 404)
    if (current.retired) return failure('STALE_VERSION', 409)
    const [row] = await tx.update(leaveTypes).set({ retired: true }).where(and(
      eq(leaveTypes.tenantId, tenantId), eq(leaveTypes.id, typeId), eq(leaveTypes.retired, false)
    )).returning({ id: leaveTypes.id, retired: leaveTypes.retired })
    if (!row) return failure('STALE_VERSION', 409)
    await audit({ entityType: 'leave_type', entityId: typeId, action: 'update', createdAt: new Date(now),
      metadata: { retired: true, paid: current.paid } })
    return NextResponse.json(row)
  })
}
