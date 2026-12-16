import { and, eq, sql } from 'drizzle-orm'
import { leaveTypes } from '@/lib/db/schema'
import { NextResponse } from 'next/server'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { companyHR, finishLeaveLocks, startLeaveChange } from './access'
import { failure, leaveWrite, paginate } from './http'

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

export async function catalogue(tx: TenantDb, session: TenantSessionContext, query: { cursor?: string; pageSize?: number }) {
  const auth = await companyHR(tx, session)
  if (!auth) return failure('LEAVE_FORBIDDEN', 403)
  const { tenantId } = session.user
  const rows = await tx.select({ id: leaveTypes.id, name: leaveTypes.name, paid: leaveTypes.paid, retired: leaveTypes.retired })
    .from(leaveTypes).where(eq(leaveTypes.tenantId, tenantId)).orderBy(leaveTypes.name, leaveTypes.id)
  const page = paginate(rows, tenantId, auth.actor.id, 'leave.types', query)
  if (!page) return failure('INVALID_CURSOR', 400)
  const employees = await tx.execute<{ id: string; name: string }>(sql`
    SELECT u.id,u.full_name AS name FROM users u JOIN employee_profiles p
      ON p.tenant_id=u.tenant_id AND p.user_id=u.id AND p.employment_status='active'
    WHERE u.tenant_id=${tenantId} AND u.is_active AND u.id<>${auth.actor.id}
      AND (u.account_id IS NULL OR ((SELECT count(*) FROM users other
        WHERE other.tenant_id=u.tenant_id AND other.account_id=u.account_id)=1
        AND (SELECT count(*)=1 AND bool_and(m.is_active) FROM account_tenants m
          WHERE m.tenant_id=u.tenant_id AND m.account_id=u.account_id)))
    ORDER BY u.full_name,u.id`)
  return NextResponse.json({ types: page.items, nextCursor: page.nextCursor, employees: employees.rows })
}

export async function createType(tx: TenantDb, session: TenantSessionContext, input: { name: string; paid: boolean }, key: string) {
  const auth = await companyHR(tx, session)
  const { tenantId } = session.user
  const denied = () => failure('LEAVE_FORBIDDEN', 403)
  if (!auth || !await startLeaveChange(tx, tenantId, [auth.actor.id], false)) return denied()
  const { actor, scope } = auth
  const fresh = async () => {
    const current = await companyHR(tx, session)
    return current?.actor.id === actor.id && current.actor.membershipId === actor.membershipId
  }
  if (!await fresh()) return denied()
  return leaveWrite(tx, actor, { tenantId, key, operation: 'leave.type.v1', resources: {}, intent: input }, {
    scope, authorizeReplay: async stored => stored.resourceId && await fresh()
      && await findLeaveType(tx, tenantId, stored.resourceId, true) ? null : denied(),
  }, async audit => {
    const [row] = await tx.insert(leaveTypes).values({ tenantId, createdBy: actor.id, ...input })
      .onConflictDoNothing().returning({ id: leaveTypes.id })
    if (!row) return failure('DUPLICATE_TYPE', 409)
    if (!await fresh()) return denied()
    await audit({ action: 'create', entityType: 'leave_type', entityId: row.id, metadata: { paid: input.paid } })
    return NextResponse.json({ ...row, paid: input.paid })
  })
}
