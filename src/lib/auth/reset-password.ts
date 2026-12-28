import { jwtVerify } from 'jose'
import bcrypt from 'bcryptjs'
import { and, eq, exists, isNull, lt, or } from 'drizzle-orm'
import { db, withTenant } from '@/lib/db'
import { accounts, tenants, users } from '@/lib/db/schema'
import { systemTenant } from '@/lib/db/system-tenant'
import { setAccountPassword } from '@/lib/auth/sync-account-password'
import { PASSWORD_RESET_AUDIENCE, STAFF_PASSWORD_RESET_AUDIENCE } from '@/lib/auth/token-audience'
import { raiseSessionVersion, notifySessionsEnded } from '@/lib/auth/session-bump'

export async function resetAccountPassword(token: string, newPassword: string, excludePlatform = false) {
  // Verify the JWT token
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) {
    throw new Error('NEXTAUTH_SECRET not configured')
  }

  let payload: { accountId?: string; email?: string; purpose?: string; iat?: number }
  try {
    const result = await jwtVerify(token, new TextEncoder().encode(secret), {
      audience: PASSWORD_RESET_AUDIENCE,
      algorithms: ['HS256'],
      ...(excludePlatform ? { requiredClaims: ['iat', 'exp'] } : {}),
    })
    payload = result.payload as typeof payload
  } catch {
    return 'invalid'
  }

  // Validate token purpose
  if (payload.purpose !== 'password-reset' || !payload.accountId || !payload.email || typeof payload.iat !== 'number') {
    return 'bad_payload'
  }
  const iat = payload.iat

  // Look up the account
  const account = await db.query.accounts.findFirst({
    where: eq(accounts.id, payload.accountId),
  })

  if (!account) {
    return 'missing_account'
  }

  if (excludePlatform && (!account.isActive || account.isSuperAdmin)) return 'invalid'

  // Verify the email matches
  if (account.email !== payload.email) {
    return 'email_mismatch'
  }

  // Reject links issued before the last password change (tokens are valid for 1h)
  if (account.passwordChangedAt && iat * 1000 <= account.passwordChangedAt.getTime()) {
    return 'used'
  }

  // Hash the new password
  const passwordHash = await bcrypt.hash(newPassword, 12)

  // Single-use link: the update only applies if the password has not changed since this token
  // was issued (iat is in seconds, so compare against the exact issue instant). Concurrent
  // or repeated use of the same link matches zero rows. Company user copies of the hash change
  // in the same transaction, and are left alone when the guard matches nothing.
  const changedAt = new Date()
  const applied = await setAccountPassword(account.id, passwordHash, changedAt, {
    issuedBefore: new Date(iat * 1000),
    ...(excludePlatform ? { activeNonPlatformEmail: payload.email } : {}),
    revoke: { reason: 'password_reset' },
  })

  if (!applied) {
    return 'used'
  }
  return 'reset'
}

export async function resetStaffPassword(
  token: string,
  newPassword: string,
  expectedSlug: string | null | undefined,
  bodySlug?: string,
  excludePlatform = false,
) {
  // Verify the JWT token
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) {
    throw new Error('NEXTAUTH_SECRET not configured')
  }

  let payload: { userId?: string; email?: string; tenantId?: string; tenantSlug?: string; purpose?: string; iat?: number }
  try {
    const result = await jwtVerify(token, new TextEncoder().encode(secret), {
      audience: STAFF_PASSWORD_RESET_AUDIENCE,
      algorithms: ['HS256'],
      ...(excludePlatform ? { requiredClaims: ['iat', 'exp'] } : {}),
    })
    payload = result.payload as typeof payload
  } catch {
    return 'invalid'
  }

  // Validate token purpose
  if (payload.purpose !== 'staff-password-reset' || !payload.userId || !payload.email || !payload.tenantId || typeof payload.tenantSlug !== 'string' || !payload.tenantSlug || typeof payload.iat !== 'number') {
    return 'bad_payload'
  }
  if (expectedSlug !== payload.tenantSlug || (bodySlug !== undefined && bodySlug !== payload.tenantSlug)) {
    return 'invalid'
  }
  const iat = payload.iat

  // Look up the user via RLS
  const user = await withTenant(systemTenant(payload.tenantId, 'the staff password reset takes the tenant from the payload'), async (tdb) => {
    return tdb.query.users.findFirst({
      where: and(
        eq(users.id, payload.userId!),
        eq(users.tenantId, payload.tenantId!),
        eq(users.isActive, true)
      ),
    })
  })

  if (!user) {
    return 'missing_user'
  }
  if (excludePlatform && user.isSuperAdmin) return 'invalid'

  // Verify the email matches
  if (user.email !== payload.email) {
    return 'email_mismatch'
  }

  // A linked login's password belongs to the account; writing it here would drift from the account
  if (user.accountId) {
    return 'linked'
  }

  // Reject links issued before the last password change (tokens are valid for 1h)
  if (user.passwordChangedAt && iat * 1000 <= user.passwordChangedAt.getTime()) {
    return 'used'
  }

  // Hash the new password
  const passwordHash = await bcrypt.hash(newPassword, 12)

  // Single-use link: the update only applies if the password has not changed since this token
  // was issued (iat is in seconds, so compare against the exact issue instant). Concurrent
  // or repeated use of the same link matches zero rows.
  const updated = await withTenant(systemTenant(payload.tenantId, 'the staff password reset takes the tenant from the payload'), async (tdb) => {
    // The version of the sessions rises in the SAME statement as the password:
    // the jwt callback compares it for equality, so every session opened before
    // this reset ends at its next refresh, however often it refreshes.
    return tdb.update(users)
      .set({ passwordHash, passwordChangedAt: new Date(), sessionVersion: raiseSessionVersion })
      .where(and(
        eq(users.id, user.id),
        eq(users.tenantId, user.tenantId),
        eq(users.isActive, true),
        eq(users.email, user.email),
        isNull(users.accountId),
        excludePlatform && expectedSlug ? and(eq(users.isSuperAdmin, false), exists(
          tdb.select({ id: tenants.id }).from(tenants).where(and(
            eq(tenants.id, user.tenantId), eq(tenants.slug, expectedSlug), eq(tenants.status, 'active'),
          )),
        )) : undefined,
        or(
          isNull(users.passwordChangedAt),
          lt(users.passwordChangedAt, new Date(iat * 1000))
        )
      ))
      .returning({ tenantId: users.tenantId, userId: users.id })
  })

  if (updated.length === 0) {
    return 'used'
  }

  // The live connections of the person end after the commit, never inside it.
  notifySessionsEnded(updated)
  return 'reset'
}
