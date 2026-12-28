import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { withoutTenant, type TenantDb } from '@/lib/db'
import { branches, customRoles, tenants, users } from '@/lib/db/schema'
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
  // Stabilize the branch rows of the tenant BEFORE any scope is derived: the
  // actor's and the target's activity grants both expand through the branches
  // table, so every derivation below reads one instant of them. The rows are
  // taken in ascending-id order, matching the default switch lock order.
  await tx.select({ id: branches.id }).from(branches)
    .where(eq(branches.tenantId, tenantId)).orderBy(branches.id).for('share')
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
    // One contact snapshot answers who is an eligible contact; the roster sent
    // to the client carries only those people, with the number it holds.
    const contacts = await readContactSnapshot(tx, tenantId, branchId,
      staff.slice(0, 500).map(({ id }) => id),
      scope.mode === 'company' ? null : scope.branchIds)
    return {
      roles,
      staff: contacts.filter((row) => contactEligible(member, row))
        .map(({ id, fullName, phone }) => ({ id, fullName, phone })),
    }
  })
}

// One snapshot of the contact facts, ONE statement, shared by the roles read
// and the contact write: the tenant-local phone, the selected branch
// membership (the roster rule: owner, company mode, or a grant for the branch
// or its activity), the complete expanded scope judged against the allowed
// branches of the authority (an empty grant set has no branch and no
// membership, so it is refused either way), active and not platform, and the
// role facts canModifyUser decides on. Every fact belongs to one instant.
type ContactSnapshot = {
  id: string
  fullName: string
  role: string
  effectiveRole: string
  customRoleId: string | null
  phone: string | null
  personOk: boolean
  inBranch: boolean
  contained: boolean
}

function contactRows(result: unknown): ContactSnapshot[] {
  const rows = (result as { rows?: Array<Record<string, unknown>> } | undefined)?.rows ?? []
  const snapshots: ContactSnapshot[] = []
  for (const row of rows) {
    if (typeof row.id !== 'string') continue
    snapshots.push({
      id: row.id,
      fullName: typeof row.full_name === 'string' ? row.full_name : '',
      role: typeof row.role === 'string' ? row.role : '',
      effectiveRole: typeof row.effective_role === 'string' ? row.effective_role : '',
      customRoleId: typeof row.custom_role_id === 'string' ? row.custom_role_id : null,
      phone: typeof row.contact_phone === 'string' ? row.contact_phone : null,
      personOk: row.person_ok === true,
      inBranch: row.in_branch === true,
      contained: row.contained === true,
    })
  }
  return snapshots
}

async function readContactSnapshot(
  tx: TenantDb,
  tenantId: string,
  branchId: string,
  userIds: string[],
  allowedBranchIds: string[] | null,
): Promise<ContactSnapshot[]> {
  if (userIds.length === 0) return []
  const ids = sql.join(userIds.map((id) => sql`${id}`), sql`, `)
  // A company authority contains everyone; a scoped authority only a person
  // whose every expanded branch stays inside its own.
  const scoped = allowedBranchIds !== null
  const outsideCte = scoped && allowedBranchIds.length > 0 ? sql`
    , outside AS (
      SELECT e."user_id" AS "user_id"
      FROM expanded e
      WHERE e."branch_id" NOT IN (${sql.join(allowedBranchIds.map((id) => sql`${id}`), sql`, `)})
      GROUP BY e."user_id"
    )` : sql.empty()
  const contained = !scoped
    ? sql`TRUE`
    : allowedBranchIds.length === 0
      ? sql`FALSE`
      : sql`(p."access_mode" = 'scoped' AND NOT EXISTS (SELECT 1 FROM outside o WHERE o."user_id" = p."id"))`
  const result = await tx.execute(sql`
    WITH person AS (
      SELECT u."id", u."full_name" AS "full_name", u."role", u."custom_role_id" AS "custom_role_id",
             u."contact_phone" AS "contact_phone", u."is_active" AS "is_active",
             u."is_super_admin" AS "is_super_admin", u."access_mode" AS "access_mode"
      FROM "users" u
      WHERE u."tenant_id" = ${tenantId} AND u."id" IN (${ids})
    ), expanded AS (
      SELECT s."user_id" AS "user_id", b."id" AS "branch_id"
      FROM "user_scopes" s
      JOIN "branches" b
        ON b."tenant_id" = s."tenant_id"
       AND (b."id" = s."branch_id" OR b."activity_id" = s."activity_id")
      WHERE s."tenant_id" = ${tenantId} AND s."user_id" IN (${ids})
    ), serves AS (
      SELECT s."user_id" AS "user_id"
      FROM "user_scopes" s
      WHERE s."tenant_id" = ${tenantId} AND s."user_id" IN (${ids})
        AND (s."branch_id" = ${branchId}
          OR s."activity_id" = (SELECT b."activity_id" FROM "branches" b
                                WHERE b."tenant_id" = ${tenantId} AND b."id" = ${branchId}))
    )${outsideCte}, effective AS (
      -- The effective role of the person, live like the actor's own: a custom
      -- role is read from its active row of this tenant, and a person whose
      -- custom role is missing or inactive, whose custom base is the owner or
      -- who is the owner with a custom role is refused, exactly as
      -- readLinkedMobileMember refuses such an actor.
      SELECT p."id",
             (p."custom_role_id" IS NULL OR (cr."base_role" IS NOT NULL
                AND cr."base_role" <> 'owner' AND p."role" <> 'owner')) AS "custom_ok",
             CASE WHEN p."custom_role_id" IS NULL OR p."role" = 'owner' THEN p."role"
                  ELSE cr."base_role" END AS "effective_role"
      FROM person p
      LEFT JOIN "custom_roles" cr
        ON cr."tenant_id" = ${tenantId} AND cr."id" = p."custom_role_id" AND cr."is_active" = true
    )
    SELECT p."id", p."full_name" AS "full_name", p."role", p."custom_role_id" AS "custom_role_id",
           e."effective_role" AS "effective_role", p."contact_phone" AS "contact_phone",
           (p."is_active" AND NOT p."is_super_admin" AND e."custom_ok") AS "person_ok",
           (p."role" = 'owner' OR p."access_mode" = 'company'
            OR EXISTS (SELECT 1 FROM serves s WHERE s."user_id" = p."id")) AS "in_branch",
           ${contained} AS "contained"
    FROM person p JOIN effective e ON e."id" = p."id"
    ORDER BY p."id"
  `)
  return contactRows(result)
}

// The one eligibility decision, read and write alike: the snapshot facts plus
// the role hierarchy of canModifyUser over the LIVE effective role of the
// target (the base of its active tenant-owned custom role, the raw role
// otherwise) against the live effective role of the actor.
function contactEligible(member: LinkedMobileMember, row: ContactSnapshot) {
  return row.personOk && row.inBranch && row.contained &&
    canModifyUser(member.effectiveRole, row.effectiveRole)
}

// The tenant row is the first lock of every team flow (the authority's
// readLinkedMobileMember takes it whenever it locks): taking it before any
// user row keeps one order everywhere.
async function lockMobileTenant(tx: TenantDb, tenantId: string) {
  await tx.select({ id: tenants.id }).from(tenants)
    .where(eq(tenants.id, tenantId)).for('no key update')
}

// The row locks of the scope route (lockScopeUsers, SALON-410-SCOPE-RACE): the
// actor and the target of a contact write are taken in ONE ascending-id
// statement, so two writes that name each other can never hold one row while
// asking for the other, and a scope edit of either person serializes behind
// this lock instead of slipping between the snapshot and the write.
async function lockContactUsers(tx: TenantDb, tenantId: string, actorId: string, targetId: string) {
  const ids = [...new Set([actorId.toLowerCase(), targetId.toLowerCase()])]
  return tx.select({ id: users.id })
    .from(users).where(and(eq(users.tenantId, tenantId), inArray(users.id, ids)))
    .orderBy(users.id).for('no key update')
}

// The tenant-local contact number of one person. The locks come first (the
// tenant row, then the sorted actor+target rows), the authority read follows,
// and the same snapshot statement as the roles read answers the eligibility,
// so read and write decide by the same facts of the same instant. The number
// is profile data of the tenant user, never the account phone and never a
// credential.
export async function writeMobileContact(
  session: MobileSession,
  input: { tenantId: string; userId: string; phone: string | null },
) {
  let locked: string[] = []
  return withMobileTeam(session, input.tenantId, async (tx, authority) => {
    if (!locked.includes(input.userId.toLowerCase())) return { kind: 'denied' } as const
    const [target] = await readContactSnapshot(tx, input.tenantId, authority.branchId, [input.userId],
      authority.scope.mode === 'company' ? null : authority.scope.branchIds)
    if (!target || !contactEligible(authority.member, target)) return { kind: 'denied' } as const
    const updated = await tx.update(users).set({
      contactPhone: input.phone, updatedAt: new Date(),
    }).where(and(
      eq(users.tenantId, input.tenantId), eq(users.id, input.userId), eq(users.isActive, true),
    )).returning({ id: users.id })
    return updated.length === 1 ? { kind: 'ok' } as const : { kind: 'denied' } as const
  }, async (tx, actorUserId) => {
    await lockMobileTenant(tx, input.tenantId)
    locked = (await lockContactUsers(tx, input.tenantId, actorUserId, input.userId))
      .map(({ id }) => id.toLowerCase())
  })
}
