import { and, eq, isNotNull } from 'drizzle-orm'
import { z } from 'zod'
import { withTenant, type TenantDb } from '@/lib/db/tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'
import { accounts, accountTenants, branches, customRoles, tenants, users } from '@/lib/db/schema'
import { isPlanPastGrace } from '@/lib/billing/plan-expiry'

export interface MobileActor {
  userId: string
  tenantId: string
  accountId: string
}

export const mobileBranchQuerySchema = z.object({
  tenantId: z.uuid(),
  branchId: z.uuid(),
}).strict()

const RESOLUTION_REASON = 'Resolve an account-linked actor before branch scope exists'

async function linkedActorIds(tx: TenantDb, actor: { accountId: string; tenantId: string }): Promise<string[]> {
  const rows = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(
      eq(users.tenantId, actor.tenantId),
      eq(users.accountId, actor.accountId),
      eq(users.isActive, true),
    ))
    .limit(2)
  return rows.map((row) => row.id)
}

export async function findMobileActor(actor: { accountId: string; tenantId: string }): Promise<MobileActor | null> {
  // System context resolves identity under tenant RLS; it cannot authorize a branch read.
  const linked = await withTenant(systemTenant(actor.tenantId, RESOLUTION_REASON), (tx) => linkedActorIds(tx, actor))
  const [only] = linked
  return linked.length === 1 && only
    ? { userId: only, tenantId: actor.tenantId, accountId: actor.accountId }
    : null
}

export async function hasCurrentCompanyAccess(tx: TenantDb, actor: MobileActor): Promise<boolean> {
  const linked = await linkedActorIds(tx, actor)
  if (linked.length !== 1 || linked[0] !== actor.userId) return false

  const memberships = await tx
    .select({ id: accountTenants.id })
    .from(accountTenants)
    .where(and(
      eq(accountTenants.tenantId, actor.tenantId),
      eq(accountTenants.accountId, actor.accountId),
      eq(accountTenants.isActive, true),
    ))
    .limit(2)
  if (memberships.length !== 1) return false

  const [tenant] = await tx
    .select({ status: tenants.status, planExpiresAt: tenants.planExpiresAt })
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1)
  return tenant?.status === 'active' && !isPlanPastGrace(tenant.planExpiresAt, new Date())
}

export async function readActiveBranch(
  tx: TenantDb,
  tenantId: string,
  branchId: string,
): Promise<{ id: string; name: string } | null> {
  const [branch] = await tx
    .select({ id: branches.id, name: branches.name })
    .from(branches)
    .where(and(
      eq(branches.tenantId, tenantId),
      eq(branches.id, branchId),
      eq(branches.isActive, true),
    ))
    .limit(1)
  return branch ?? null
}

export async function readLinkedMobileMember(tx: TenantDb, tenantId: string, accountId: string, lock = false) {
  const tenantQuery = tx.select({
    name: tenants.name,
    slug: tenants.slug,
    businessType: tenants.businessType,
    status: tenants.status,
    planExpiresAt: tenants.planExpiresAt,
  }).from(tenants).where(eq(tenants.id, tenantId))
  const [tenant] = await (lock ? tenantQuery.for('no key update') : tenantQuery)
  if (!tenant || tenant.status !== 'active' || isPlanPastGrace(tenant.planExpiresAt, new Date())) return null

  const memberQuery = tx.select({ id: accountTenants.id }).from(accountTenants).where(and(
    eq(accountTenants.tenantId, tenantId),
    eq(accountTenants.accountId, accountId),
    eq(accountTenants.isActive, true),
    isNotNull(accountTenants.acceptedAt),
  )).limit(2)
  const memberships = await (lock ? memberQuery.for('share') : memberQuery)
  if (memberships.length !== 1) return null

  const userQuery = tx.select({
    id: users.id,
    role: users.role,
    customRoleId: users.customRoleId,
    fullName: users.fullName,
    isActive: users.isActive,
    isSuperAdmin: users.isSuperAdmin,
  }).from(users).where(and(eq(users.tenantId, tenantId), eq(users.accountId, accountId))).limit(2)
  const [user, ambiguous] = await (lock ? userQuery.for('share') : userQuery)
  if (!user || ambiguous || !user.isActive || user.isSuperAdmin) return null
  const [account] = await tx.select({ id: accounts.id }).from(accounts).where(and(
    eq(accounts.id, accountId),
    eq(accounts.isActive, true),
    eq(accounts.isSuperAdmin, false),
  ))
  if (!account) return null

  let effectiveRole = user.role
  if (user.customRoleId) {
    const roleQuery = tx.select({ baseRole: customRoles.baseRole }).from(customRoles).where(and(
      eq(customRoles.tenantId, tenantId), eq(customRoles.id, user.customRoleId), eq(customRoles.isActive, true),
    ))
    const [custom] = await (lock ? roleQuery.for('share') : roleQuery)
    if (!custom || custom.baseRole === 'owner' || user.role === 'owner') return null
    effectiveRole = custom.baseRole
  }
  return { tenantId, accountId, tenant, user, effectiveRole }
}

export type LinkedMobileMember = NonNullable<Awaited<ReturnType<typeof readLinkedMobileMember>>>
