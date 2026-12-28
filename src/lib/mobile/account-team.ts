import { and, asc, eq, sql } from 'drizzle-orm'
import { withoutTenant, type TenantDb } from '@/lib/db'
import { customRoles, users } from '@/lib/db/schema'
import { loadBranchStaff } from '@/lib/branches/staff'
import { branchScopeSetting, loadBranchScope, type BranchScope } from '@/lib/branches/scope'
import { previewFreshRoleGrant } from '@/lib/auth/fresh-role-grant'
import { canModifyUser } from '@/lib/auth/roles'
import { mobileRole } from './account-schemas'
import { readLinkedMobileMember, type LinkedMobileMember } from './company-access'
import { activeMobileBranches, holdsMobilePermission } from './context'
import { lockCurrentMobileSession, type MobileContextBinding, type MobileSession } from './session'

export async function readMobileTeamAuthority(tx: TenantDb, accountId: string, binding: MobileContextBinding) {
  const { tenantId, userId, branchId } = binding
  if (!branchId) return null

  // Invitations are platform rows not writable by the application RLS role.
  // Pin all tenant reads explicitly and set the context used by the fresh permission reader.
  await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`)
  const member = await readLinkedMobileMember(tx, tenantId, accountId, true)
  if (!member || member.user.id !== userId) return null
  const scope = await loadBranchScope(tx, tenantId, userId)
  await tx.execute(sql`SELECT set_config('app.branch_ids', ${branchScopeSetting(scope)}, true)`)
  const eligible = await activeMobileBranches(tx, tenantId, scope, true)
  if (!eligible.some((branch) => branch.id === branchId) || !(await holdsMobilePermission(tx, member, 'manageUsers'))) return null
  return { member, scope, branchId, eligibleBranchIds: new Set(eligible.map(({ id }) => id)) }
}

export function containsAssignment(scope: BranchScope, eligibleBranchIds: Set<string>, branchIds: string[]) {
  return branchIds.length ? branchIds.every((id) => eligibleBranchIds.has(id)) : scope.mode === 'company'
}

type RoleTarget = { role: typeof mobileRole._output; customRoleId?: string | null }

export async function previewMobileGrant(tx: TenantDb, actor: LinkedMobileMember, target: RoleTarget) {
  if (target.role === 'owner' || !canModifyUser(actor.effectiveRole, target.role)) return null
  if (target.customRoleId) {
    const [custom] = await tx.select({ baseRole: customRoles.baseRole }).from(customRoles).where(and(
      eq(customRoles.tenantId, actor.tenantId), eq(customRoles.id, target.customRoleId), eq(customRoles.isActive, true),
    )).for('share')
    if (!custom || custom.baseRole !== target.role) return null
  }
  const result = await previewFreshRoleGrant(tx, { ...actor.user, tenantId: actor.tenantId }, target)
  if (result.decision.kind === 'refused') {
    if (result.decision.unreadable) throw new Error('MOBILE_ROLE_GRANT_UNREADABLE')
    return null
  }
  return result.permissions
}

export function withMobileTeam<T>(
  session: MobileSession,
  tenantId: string,
  run: (tx: TenantDb, authority: NonNullable<Awaited<ReturnType<typeof readMobileTeamAuthority>>>) => Promise<T>,
) {
  return withoutTenant(async (tx) => {
    if (!(await lockCurrentMobileSession(tx, session))) return { kind: 'session' } as const
    if (!session.binding || session.binding.tenantId !== tenantId) return { kind: 'denied' } as const
    const authority = await readMobileTeamAuthority(tx, session.accountId, session.binding)
    if (!authority) return { kind: 'denied' } as const
    return { kind: 'ok', value: await run(tx, authority) } as const
  })
}

export function readMobileRoles(session: MobileSession, tenantId: string) {
  return withMobileTeam(session, tenantId, async (tx, { member, branchId, scope }) => {
    const custom = await tx.select({ role: customRoles.baseRole, customRoleId: customRoles.id }).from(customRoles).where(and(
      eq(customRoles.tenantId, tenantId), eq(customRoles.isActive, true),
    )).orderBy(asc(customRoles.id)).limit(300)
    const roles: Array<{ role: string; permissions: string[]; customRoleId?: string }> = []
    const targets = [...mobileRole.options.map((role) => ({ role, customRoleId: undefined })), ...custom]
    for (const target of targets) {
      const permissions = await previewMobileGrant(tx, member, target)
      if (permissions && !(scope.mode === 'scoped' && permissions.includes('manageTenant'))) {
        roles.push({ ...target, permissions })
      }
      if (roles.length >= 300) break
    }
    const staff = await loadBranchStaff(tx, tenantId, branchId)
    return { roles, staff: staff.slice(0, 500).map(({ id, fullName, phone }) => ({ id, fullName, phone })) }
  })
}

// The tenant-local contact number of one in-scope person. The same live team
// authority as the roles and invite actions guards the write: a current
// manageUsers permission, the selected branch and the containment of the target
// in the branch the authority can already see. The number is profile data of
// the tenant user, never the account phone and never a credential.
export async function writeMobileContact(
  session: MobileSession,
  input: { tenantId: string; userId: string; phone: string | null },
) {
  return withMobileTeam(session, input.tenantId, async (tx, authority) => {
    const target = (await loadBranchStaff(tx, input.tenantId, authority.branchId))
      .find((member) => member.id === input.userId)
    if (!target || !canModifyUser(authority.member.effectiveRole, target.role)) {
      return { kind: 'denied' } as const
    }
    const updated = await tx.update(users).set({
      contactPhone: input.phone, updatedAt: new Date(),
    }).where(and(
      eq(users.tenantId, input.tenantId), eq(users.id, input.userId), eq(users.isActive, true),
    )).returning({ id: users.id })
    return updated.length === 1 ? { kind: 'ok' } as const : { kind: 'denied' } as const
  })
}
