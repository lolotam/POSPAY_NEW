import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm'
import { z } from 'zod'
import { db, withTenant } from '@/lib/db'
import { accounts, accountTenants, branches } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { scopeOf, type BranchScope } from '@/lib/branches/scope'
import { requireFreshPermission, type Permission } from '@/lib/auth/require-fresh-permission'
import { toAppLocale } from '@/i18n/config'
import { mobileUuid } from './account-schemas'
import { findMobileActor, readLinkedMobileMember, type LinkedMobileMember } from './company-access'
import { bindMobileContext, withCurrentMobileSession, type MobileContextBinding, type MobileSession } from './session'

export const mobileContextSchema = z.strictObject({ tenantId: mobileUuid, branchId: mobileUuid.optional() })

type Selection = z.output<typeof mobileContextSchema>
type Landing = 'account' | 'pos' | 'summary' | 'workspace'
type Choice = { id: string; name: string; role: string; branches: { id: string; name: string }[] }

const MAX_COMPANIES = 200
const MAX_BRANCHES = 500
const WORKSPACE_PERMISSIONS = [
  'manageUsers', 'createSales', 'managePOS', 'viewReports', 'manageSales', 'manageCustomers',
  'manageItems', 'manageInventory', 'managePurchases', 'manageVehicles', 'manageWorkOrders',
  'manageRestaurantOrders', 'takeRestaurantOrders', 'manageAppointments', 'manageServiceAppointments',
  'manageEmployees', 'processPayroll', 'viewAccounting', 'manageAccounting', 'manageSettings',
  'manageDealers', 'viewActivityLogs',
] as const satisfies readonly Permission[]

export async function holdsMobilePermission(tx: TenantDb, member: LinkedMobileMember, permission: Permission) {
  const decision = await requireFreshPermission(tx, { userId: member.user.id, accountId: member.accountId, permission })
  if (decision.kind === 'refused' && decision.code === 'PERMISSION_UNREADABLE') {
    throw new Error('MOBILE_PERMISSION_UNREADABLE')
  }
  return decision.kind === 'granted'
}

export async function activeMobileBranches(tx: TenantDb, tenantId: string, scope: BranchScope, lock = false) {
  if (scope.mode === 'scoped' && scope.branchIds.length === 0) return []
  const query = tx.select({ id: branches.id, name: branches.name }).from(branches)
    .where(and(
      eq(branches.tenantId, tenantId),
      eq(branches.isActive, true),
      scope.mode === 'scoped' ? inArray(branches.id, scope.branchIds) : undefined,
    )).orderBy(asc(branches.name), asc(branches.id))
  return lock ? query.for('share') : query
}

async function readChoices(accountId: string) {
  const memberships = await db.selectDistinct({ tenantId: accountTenants.tenantId }).from(accountTenants).where(and(
    eq(accountTenants.accountId, accountId), eq(accountTenants.isActive, true), isNotNull(accountTenants.acceptedAt),
  )).orderBy(asc(accountTenants.tenantId)).limit(MAX_COMPANIES + 1)
  if (memberships.length > MAX_COMPANIES) throw new Error('MOBILE_COMPANY_LIMIT')
  const choices: Array<{ choice: Choice; userId: string }> = []
  for (const { tenantId } of memberships) {
    const actor = await findMobileActor({ tenantId, accountId })
    if (!actor) continue
    const person = { user: { id: actor.userId, tenantId, accountId } }
    const choice = await withTenant(person, async (tx) => {
      const member = await readLinkedMobileMember(tx, tenantId, accountId)
      if (!member || member.user.id !== actor.userId) return null
      const branches = await activeMobileBranches(tx, tenantId, scopeOf(person))
      if (branches.length > MAX_BRANCHES) throw new Error('MOBILE_BRANCH_LIMIT')
      return {
        userId: member.user.id,
        choice: { id: tenantId, name: member.tenant.name, role: member.effectiveRole, branches },
      }
    })
    if (choice) choices.push(choice)
  }
  return choices
}

function sameBinding(a: MobileContextBinding | null, b: MobileContextBinding | null) {
  return a?.tenantId === b?.tenantId && a?.userId === b?.userId && a?.branchId === b?.branchId
}

async function landingFor(tx: TenantDb, member: LinkedMobileMember): Promise<{ landing: Landing; canManageUsers: boolean }> {
  const canManageUsers = await holdsMobilePermission(tx, member, 'manageUsers')
  if ((member.effectiveRole === 'cashier' || member.effectiveRole === 'pos_user') &&
      await holdsMobilePermission(tx, member, 'createSales')) return { landing: 'pos', canManageUsers }
  if ((member.effectiveRole === 'owner' || member.effectiveRole === 'manager' || member.effectiveRole.endsWith('_manager')) &&
      await holdsMobilePermission(tx, member, 'viewReports')) return { landing: 'summary', canManageUsers }
  if (canManageUsers) return { landing: 'workspace', canManageUsers }
  for (const permission of WORKSPACE_PERMISSIONS) {
    if (permission !== 'manageUsers' && await holdsMobilePermission(tx, member, permission)) {
      return { landing: 'workspace', canManageUsers }
    }
  }
  return { landing: 'account', canManageUsers }
}

export async function resolveMobileContext(session: MobileSession, selected?: Selection) {
  const [account] = await db.select({ language: accounts.language }).from(accounts).where(and(
    eq(accounts.id, session.accountId), eq(accounts.isActive, true), eq(accounts.isSuperAdmin, false),
  ))
  if (!account) return { kind: 'session' } as const
  const choices = await readChoices(session.accountId)
  let company = selected
    ? choices.find(({ choice }) => choice.id === selected.tenantId)
    : choices.find(({ choice, userId }) => choice.id === session.binding?.tenantId && userId === session.binding.userId)
  if (!selected && !company && choices.length === 1) [company] = choices
  if (selected && (!company || (selected.branchId && !company.choice.branches.some(({ id }) => id === selected.branchId)))) {
    if (session.binding && !(await bindMobileContext(session, null))) return { kind: 'session' } as const
    return { kind: 'denied' } as const
  }

  let binding: MobileContextBinding | null = null
  let landing: Landing = 'account'
  let canManageUsers = false
  if (company) {
    const { userId, choice } = company
    const branchId = selected?.branchId ?? (!selected && session.binding?.tenantId === choice.id && session.binding.userId === userId &&
      choice.branches.some(({ id }) => id === session.binding?.branchId) ? session.binding.branchId : null) ??
      (choice.branches.length === 1 ? choice.branches[0].id : null)
    const person = { user: { id: userId, tenantId: choice.id, accountId: session.accountId } }
    const projection = await withTenant(person, async (tx) => {
      const member = await readLinkedMobileMember(tx, choice.id, session.accountId)
      if (!member || member.user.id !== userId) return null
      if (!branchId) return { landing: 'account' as const, canManageUsers: false }
      if (!(await activeMobileBranches(tx, choice.id, scopeOf(person))).some(({ id }) => id === branchId)) return null
      return landingFor(tx, member)
    })
    if (!projection) {
      if (session.binding && !(await bindMobileContext(session, null))) return { kind: 'session' } as const
      return { kind: 'denied' } as const
    }
    binding = { tenantId: choice.id, userId, branchId }
    landing = projection.landing
    canManageUsers = projection.canManageUsers
  }

  const current = selected || !sameBinding(session.binding, binding)
    ? await bindMobileContext(session, binding)
    : (await withCurrentMobileSession(session, async () => true)).kind === 'ok'
  if (!current) return { kind: 'session' } as const
  return {
    kind: 'context',
    context: {
      language: toAppLocale(account.language),
      companies: choices.map(({ choice }) => choice),
      tenantId: binding?.tenantId ?? null,
      branchId: binding?.branchId ?? null,
      landing,
      canManageUsers,
    },
  } as const
}
