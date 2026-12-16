import { and, eq, inArray, or } from 'drizzle-orm'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { attendancePastGrants as grants, rolePermissionOverrides as overrides } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { companyEditor, type Identity } from './access'

// Replacing a whole role or resetting it can remove an explicit grant or denial.
export async function mayChangePastRole(tx: TenantDb, session: TenantSessionContext,
  target: { base: string; previous?: string; id?: string }, next?: Record<string, boolean>) {
  if (next?.correctPastAttendance === undefined) {
    const roles = [target.base, ...(target.previous ? [target.previous] : [])] as typeof overrides.role.enumValues[number][]
    const [existing] = await tx.select({ id: overrides.id }).from(overrides).where(and(
      eq(overrides.tenantId, session.user.tenantId), eq(overrides.permissionKey, 'correctPastAttendance'),
      or(inArray(overrides.role, roles), target.id ? eq(overrides.customRoleId, target.id) : undefined),
    )).limit(1)
    if (!existing) return true
  }
  return !!await companyEditor(tx, session, true)
}

export async function pastGrant(tx: TenantDb, tenantId: string, subject: Identity) {
  const [row] = await tx.select().from(grants)
    .where(and(eq(grants.tenantId, tenantId), eq(grants.userId, subject.id)))
  const decision = await requireFreshPermission(tx, {
    permission: 'correctPastAttendance', userId: subject.id, accountId: subject.accountId,
  })
  if (decision.kind === 'refused' && !['MODULE_DISABLED', 'PERMISSION_NOT_HELD'].includes(decision.code)) {
    throw new Error('GRANT_UNAVAILABLE')
  }
  return { userId: subject.id, version: row?.version ?? 0, enabled: row?.enabled ?? false,
    roleGranted: decision.kind === 'granted' && !!decision.roleGranted, effective: decision.kind === 'granted' }
}
