import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { withoutTenant, type TenantDb } from '@/lib/db'
import { customRoles, users } from '@/lib/db/schema'
import { loadBranchStaff, loadStaffBranchScopes, type BranchStaffMember } from '@/lib/branches/staff'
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
  lockTargets?: (tx: TenantDb, actorUserId: string) => Promise<void>,
) {
  return withoutTenant(async (tx) => {
    if (!(await lockCurrentMobileSession(tx, session))) return { kind: 'session' } as const
    if (!session.binding || session.binding.tenantId !== tenantId) return { kind: 'denied' } as const
    // The caller's row locks run after the session and binding validation and
    // BEFORE the authority read, which takes the actor row FOR SHARE: locks
    // taken here can never invert against that later share of the same row.
    if (lockTargets) await lockTargets(tx, session.binding.userId)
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
    const page = staff.slice(0, 500)
    // The contact number is projected only for a person the authority may
    // manage: a scoped authority reads no phone of a company-wide person or of
    // a person whose branches reach past its own — the containment of the
    // edit, mirrored on visibility.
    const phones = await visibleContactPhones(tx, tenantId, scope, page)
    return { roles, staff: page.map(({ id, fullName }) => ({ id, fullName, phone: phones.get(id) ?? null })) }
  })
}

// The phones of the staff page that the authority may manage. A company
// authority may manage everyone on the page; a scoped authority only a person
// whose live scope is fully inside its own.
async function visibleContactPhones(
  tx: TenantDb,
  tenantId: string,
  scope: BranchScope,
  staff: BranchStaffMember[],
) {
  const phones = new Map<string, string | null>()
  if (staff.length === 0) return phones
  if (scope.mode === 'company') {
    for (const member of staff) phones.set(member.id, member.phone ?? null)
    return phones
  }
  const scopes = await loadStaffBranchScopes(tx, tenantId, staff.map(({ id }) => id))
  const allowed = new Set(scope.branchIds)
  for (const member of staff) {
    const memberScope = scopes.get(member.id)
    if (memberScope?.mode === 'scoped' && memberScope.branchIds.every((id) => allowed.has(id))) {
      phones.set(member.id, member.phone ?? null)
    }
  }
  return phones
}

// The row locks of the scope route (lockScopeUsers, SALON-410-SCOPE-RACE): the
// actor and the target of a contact edit are taken in ONE ascending-id
// statement, so two edits that name each other can never hold one row while
// asking for the other, and a scope edit of either person serializes behind
// this lock instead of slipping between the checks and the write.
async function lockContactUsers(tx: TenantDb, tenantId: string, actorId: string, targetId: string) {
  const ids = [...new Set([actorId.toLowerCase(), targetId.toLowerCase()])]
  return tx.select({
    id: users.id,
    role: users.role,
    isActive: users.isActive,
    isSuperAdmin: users.isSuperAdmin,
  }).from(users).where(and(eq(users.tenantId, tenantId), inArray(users.id, ids)))
    .orderBy(users.id).for('no key update')
}

// The tenant-local contact number of one in-scope person. The same live team
// authority as the roles and invite actions guards the write, and the row of
// the target is locked (sorted actor/target acquisition, the discipline of the
// scope route) before the final branch, containment, active, platform and role
// checks, so a scope change can never race the write. The number is profile
// data of the tenant user, never the account phone and never a credential.
export async function writeMobileContact(
  session: MobileSession,
  input: { tenantId: string; userId: string; phone: string | null },
) {
  let locked: Array<{ id: string; role: string; isActive: boolean; isSuperAdmin: boolean }> = []
  return withMobileTeam(session, input.tenantId, async (tx, authority) => {
    const target = locked.find((row) => row.id.toLowerCase() === input.userId.toLowerCase())
    if (!target) return { kind: 'denied' } as const
    // Same-branch visibility: the person must be staff the authority can
    // already see in the selected branch, the rule the roles read lists.
    const visible = (await loadBranchStaff(tx, input.tenantId, authority.branchId))
      .some((member) => member.id === input.userId)
    // Full containment, the rule of the invite acceptance (mayLinkLegacy): a
    // scoped authority manages nobody company-wide and nobody whose branches
    // reach past its own. A company authority contains everyone. The read is
    // race-free: any scope edit of this person waits behind the row lock.
    if (authority.scope.mode === 'scoped') {
      const targetScope = await loadBranchScope(tx, input.tenantId, input.userId)
      if (targetScope.mode === 'company') return { kind: 'denied' } as const
      const allowed = new Set(authority.scope.branchIds)
      if (targetScope.branchIds.some((branchId) => !allowed.has(branchId))) {
        return { kind: 'denied' } as const
      }
    }
    if (!visible || !target.isActive || target.isSuperAdmin) return { kind: 'denied' } as const
    if (!canModifyUser(authority.member.effectiveRole, target.role)) return { kind: 'denied' } as const
    const updated = await tx.update(users).set({
      contactPhone: input.phone, updatedAt: new Date(),
    }).where(and(
      eq(users.tenantId, input.tenantId), eq(users.id, input.userId), eq(users.isActive, true),
    )).returning({ id: users.id })
    return updated.length === 1 ? { kind: 'ok' } as const : { kind: 'denied' } as const
  }, async (tx, actorUserId) => {
    locked = await lockContactUsers(tx, input.tenantId, actorUserId, input.userId)
  })
}
