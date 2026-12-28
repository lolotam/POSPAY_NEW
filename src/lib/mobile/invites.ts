import bcrypt from 'bcryptjs'
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { withoutTenant, type TenantDb } from '@/lib/db'
import { accounts, accountTenants, staffInvites, users, userScopes } from '@/lib/db/schema'
import { loadBranchScope } from '@/lib/branches/scope'
import { notifySessionsEnded, raiseSessionVersion } from '@/lib/auth/session-bump'
import { mobileAcceptInviteSchema, mobileAssignmentSchema, mobileInviteSchema } from './account-schemas'
import { containsAssignment, previewMobileGrant, readMobileTeamAuthority } from './account-team'
import { reserveInviteAcceptance } from './invite-attempts'
import { mobileInviteVerifier, newMobileInviteToken } from './invite-token'

function inviteOrigin() {
  return process.env.MOBILE_API_HOST === 'api.pospay.test'
    ? 'https://api.pospay.test'
    : 'https://api.pospay.systems'
}
const INVITE_LIFETIME = 7 * 24 * 60 * 60 * 1000
const DUMMY_HASH = '$2b$12$Ulr9mLZK8He0JwnKZ0zT4.RGZPMofw/x1OiwKYYVOAtRXndzNM/a.'

async function recipientAccount(tx: TenantDb, email: string, lock = false) {
  const query = tx.select({
    id: accounts.id, email: accounts.email, fullName: accounts.fullName, passwordHash: accounts.passwordHash,
    active: accounts.isActive, platform: accounts.isSuperAdmin,
  }).from(accounts).where(eq(accounts.email, email))
  const [account] = await (lock ? query.for('no key update') : query)
  return account
}

async function recipientUsers(tx: TenantDb, tenantId: string, email: string, accountId?: string | null) {
  return tx.select({
    id: users.id, accountId: users.accountId, role: users.role, customRoleId: users.customRoleId,
    passwordHash: users.passwordHash, active: users.isActive, platform: users.isSuperAdmin,
  }).from(users).where(and(
    eq(users.tenantId, tenantId),
    or(sql`lower(${users.email}) = ${email}`, accountId ? eq(users.accountId, accountId) : undefined),
  )).limit(2).for('no key update')
}

type TeamAuthority = NonNullable<Awaited<ReturnType<typeof readMobileTeamAuthority>>>
type RecipientUser = Awaited<ReturnType<typeof recipientUsers>>[number]

async function mayLinkLegacy(tx: TenantDb, authority: TeamAuthority, legacy: RecipientUser) {
  if (legacy.accountId || legacy.platform || !legacy.active) return false
  const existingScope = await loadBranchScope(tx, authority.member.tenantId, legacy.id)
  if (authority.scope.mode === 'scoped') {
    if (existingScope.mode === 'company') return false
    const allowed = new Set(authority.scope.branchIds)
    if (existingScope.branchIds.some((id) => !allowed.has(id))) return false
  }
  return (await previewMobileGrant(tx, authority.member, legacy)) !== null
}

export async function issueMobileInvite(tx: TenantDb, authority: TeamAuthority, input: z.output<typeof mobileInviteSchema>) {
  const { member, scope, branchId, eligibleBranchIds } = authority
  const { email, ...grant } = input
  const { tenantId } = grant
  if (!containsAssignment(scope, eligibleBranchIds, grant.branchIds)) return { kind: 'denied' } as const
  const account = await recipientAccount(tx, email)
  if (account?.id === member.accountId) return { kind: 'denied' } as const
  const [legacy, ambiguous] = await recipientUsers(tx, tenantId, email, account?.id)
  if (ambiguous || (legacy && !(await mayLinkLegacy(tx, authority, legacy)))) return { kind: 'denied' } as const

  const [pending] = await tx.select({ id: staffInvites.id }).from(staffInvites).where(and(
    eq(staffInvites.email, email), isNull(staffInvites.acceptedAt), gt(staffInvites.expiresAt, new Date()),
    sql`${staffInvites.tenantAssignments} @> ${JSON.stringify([{ tenantId }])}::jsonb`,
  )).limit(1)
  const permissions = await previewMobileGrant(tx, member, grant)
  if (!permissions || (grant.branchIds.length > 0 && permissions.includes('manageTenant'))) return { kind: 'denied' } as const
  if (pending) return { kind: 'pending' } as const

  const token = newMobileInviteToken()
  await tx.insert(staffInvites).values({
    email,
    token: mobileInviteVerifier(token),
    invitedBy: member.accountId,
    expiresAt: new Date(Date.now() + INVITE_LIFETIME),
    tenantAssignments: [{
      ...grant,
      version: 1,
      accessMode: grant.branchIds.length ? 'scoped' : 'company',
      issuerUserId: member.user.id,
      issuerBranchId: branchId,
      recipientAccountId: account?.id ?? null,
      legacyUserId: legacy?.id ?? null,
    }],
  })
  return { kind: 'issued', inviteUrl: `${inviteOrigin()}/invite/${token}` } as const
}

class ExpiredDuringAcceptance extends Error {}

export async function acceptMobileInvite(input: z.output<typeof mobileAcceptInviteSchema>) {
  const { token, password, fullName } = input
  let result
  try {
    result = await withoutTenant(async (tx) => {
      const [invite] = await tx.select().from(staffInvites).where(and(
        eq(staffInvites.token, mobileInviteVerifier(token)),
        isNull(staffInvites.acceptedAt),
        gt(staffInvites.expiresAt, new Date()),
      )).for('update')
      const assignments = z.tuple([mobileAssignmentSchema]).safeParse(invite?.tenantAssignments)
      if (!invite?.invitedBy || !assignments.success || invite.expiresAt.getTime() <= Date.now()) {
        return { kind: 'invalid' } as const
      }
      if (!reserveInviteAcceptance(token)) return { kind: 'limited' } as const

      const [grant] = assignments.data
      const { tenantId, role, branchIds, customRoleId, accessMode } = grant
      const intended = await recipientAccount(tx, invite.email, true)
      const hash = fullName ? await bcrypt.hash(password, 12) : intended?.passwordHash
      const proved = fullName ? !intended : await bcrypt.compare(password, hash || DUMMY_HASH)
      if (!proved || !hash || grant.recipientAccountId !== (intended?.id ?? null) ||
          (intended && (!intended.active || intended.platform || !intended.passwordHash))) {
        return { kind: 'failed' } as const
      }

      const authority = await readMobileTeamAuthority(tx, invite.invitedBy, {
        tenantId, userId: grant.issuerUserId, branchId: grant.issuerBranchId,
      })
      if (!authority || !containsAssignment(authority.scope, authority.eligibleBranchIds, branchIds)) {
        return { kind: 'failed' } as const
      }
      const [legacy, ambiguous] = await recipientUsers(tx, tenantId, invite.email, intended?.id)
      // A shared link is not proof of control of a pre-existing, unlinked staff identity.
      if (ambiguous || (legacy?.id ?? null) !== grant.legacyUserId || (legacy && (
        !(await mayLinkLegacy(tx, authority, legacy)) || !(await bcrypt.compare(password, legacy.passwordHash))
      ))) return { kind: 'failed' } as const

      if (intended) {
        const [membership] = await tx.select({ id: accountTenants.id }).from(accountTenants).where(and(
          eq(accountTenants.tenantId, tenantId), eq(accountTenants.accountId, intended.id),
        )).limit(1)
        if (membership) return { kind: 'failed' } as const
      }
      const current = await readMobileTeamAuthority(tx, invite.invitedBy, {
        tenantId, userId: grant.issuerUserId, branchId: grant.issuerBranchId,
      })
      if (!current || !containsAssignment(current.scope, current.eligibleBranchIds, branchIds)) return { kind: 'failed' } as const
      const permissions = await previewMobileGrant(tx, current.member, grant)
      if (!permissions || (accessMode === 'scoped' && permissions.includes('manageTenant'))) return { kind: 'failed' } as const

      const now = new Date()
      let accountId = intended?.id
      if (!accountId && fullName) {
        const [created] = await tx.insert(accounts).values({
          email: invite.email, fullName, passwordHash: hash,
        }).onConflictDoNothing({ target: accounts.email }).returning({ id: accounts.id })
        accountId = created?.id
      }
      if (!accountId) return { kind: 'failed' } as const

      const assignment = {
        accountId,
        role,
        customRoleId: customRoleId ?? null,
      }
      const identity = {
        ...assignment, passwordHash: hash, accessMode, updatedAt: now,
      }
      const [staff] = legacy
        ? await tx.update(users).set({ ...identity, sessionVersion: raiseSessionVersion }).where(and(
          eq(users.tenantId, tenantId), eq(users.id, legacy.id), isNull(users.accountId),
        )).returning({ id: users.id })
        : await tx.insert(users).values({
          ...identity, tenantId, email: invite.email, fullName: intended?.fullName ?? fullName!, sessionVersion: 1,
        }).returning({ id: users.id })
      if (!staff) throw new Error('MOBILE_INVITE_USER_NOT_WRITTEN')
      if (legacy) await tx.delete(userScopes).where(and(eq(userScopes.tenantId, tenantId), eq(userScopes.userId, staff.id)))
      if (branchIds.length) {
        await tx.insert(userScopes).values(branchIds.map((branchId) => ({
          tenantId, userId: staff.id, branchId, createdBy: current.member.user.id,
        })))
      }
      await tx.insert(accountTenants).values({ ...assignment, tenantId, acceptedAt: now, invitedBy: invite.invitedBy })
      const [consumed] = await tx.update(staffInvites).set({ acceptedAt: now }).where(and(
        eq(staffInvites.id, invite.id), isNull(staffInvites.acceptedAt), gt(staffInvites.expiresAt, new Date()),
      )).returning({ id: staffInvites.id })
      if (!consumed) throw new ExpiredDuringAcceptance()
      return { kind: 'accepted', ended: legacy ? [{ tenantId, userId: staff.id }] : [] } as const
    })
  } catch (error) {
    if (error instanceof ExpiredDuringAcceptance) return { kind: 'invalid' } as const
    throw error
  }
  if (result.kind === 'accepted') notifySessionsEnded([...result.ended])
  return result
}
