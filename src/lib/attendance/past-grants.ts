import { and, eq, inArray, or } from 'drizzle-orm'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { attendancePastGrants as grants, rolePermissionOverrides as overrides } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { companyEditor, type Identity } from './access'

// Keep explicit denial distinct from absence: only the former blocks personal grants.
export async function mayChangePastRole(tx: TenantDb, session: TenantSessionContext,
  target: { base: string; previous?: string; id?: string; creating?: boolean }, next?: Record<string, boolean>) {
  return mayChangeStaffRole(tx, session, target, next, ['correctPastAttendance'])
}

export async function mayChangeStaffRole(tx: TenantDb, session: TenantSessionContext,
  target: { base: string; previous?: string; id?: string; creating?: boolean; activationChanged?: boolean },
  next?: Record<string, boolean>,
  keys = ['correctPastAttendance', 'approveLeaveOvertime', 'manageLeaveBalances']) {
  const roles = [target.base, ...(target.previous ? [target.previous] : [])] as typeof overrides.role.enumValues[number][]
  const rows = await tx.select({ key: overrides.permissionKey, role: overrides.role,
    customRoleId: overrides.customRoleId, value: overrides.isGranted })
    .from(overrides).where(and(
      eq(overrides.tenantId, session.user.tenantId), inArray(overrides.permissionKey, keys),
      or(inArray(overrides.role, roles), target.id ? eq(overrides.customRoleId, target.id) : undefined),
    ))
  for (const key of keys) {
    const values = rows.filter(row => row.key === key)
    const base = (name: string) => values.find(row => row.role === name)?.value
    const custom = values.find(row => row.customRoleId === target.id)?.value
    // A custom role PUT without a permissions object keeps its overrides. A supplied
    // object replaces them, so a missing key falls back to the resulting base role.
    const editing = target.previous !== undefined
    const replacement = editing && next === undefined ? custom : next?.[key]
    const before = target.creating ? undefined : custom ?? base(target.previous ?? target.base)
    const after = editing || target.creating ? replacement ?? base(target.base) : replacement
    // A new explicit override also controls future inheritance if the base changes.
    if (before !== after || (editing && custom !== replacement) ||
      (target.activationChanged && before !== undefined)) return !!await companyEditor(tx, session, true)
  }
  return true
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
