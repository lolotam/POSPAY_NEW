import { withoutTenant } from '@/lib/db'
import { revokeAllSessions } from '@/lib/auth/session-manager'
import { accounts, users } from '@/lib/db/schema'
import { and, eq, isNull, lt, or } from 'drizzle-orm'
import { notifySessionsEnded, raiseSessionVersion, type EndedSessions } from '@/lib/auth/session-bump'

/**
 * Set an account's password hash and copy it onto every company-level user row of that
 * account, all or nothing. Each company keeps its own copy of the hash, so without the copy
 * the old password would keep working on direct company login and open company sessions
 * would survive the change.
 *
 * Runs privileged (withoutTenant): one transaction must span rows of several tenants, which a
 * tenant-scoped connection cannot do. The only cross-tenant write is the users update keyed
 * on users.accountId, i.e. rows that already belong to this account.
 *
 * `issuedBefore` makes the accounts update single-use: it only applies if the password was
 * not changed at or after that instant (reset links). When it matches nothing the users rows
 * are left untouched and the function returns false.
 *
 * Staff-only users (accountId null) never match. Errors propagate: a partial sync must not
 * look like success.
 */
export async function setAccountPassword(
  accountId: string,
  passwordHash: string,
  changedAt: Date,
  opts: {
    issuedBefore?: Date
    activeNonPlatformEmail?: string
    revoke?: { reason: 'password_changed'; exceptToken?: string } | { reason: 'password_reset' }
  } = {}
): Promise<boolean> {
  const outcome = await withoutTenant(async (tx) => {
    const guard = opts.issuedBefore
      ? or(isNull(accounts.passwordChangedAt), lt(accounts.passwordChangedAt, opts.issuedBefore))
      : undefined

    const [updated] = await tx
      .update(accounts)
      .set({ passwordHash, passwordChangedAt: changedAt, updatedAt: changedAt })
      .where(and(eq(accounts.id, accountId), guard, opts.activeNonPlatformEmail === undefined ? undefined : and(
        eq(accounts.isActive, true), eq(accounts.isSuperAdmin, false), eq(accounts.email, opts.activeNonPlatformEmail),
      )))
      .returning({ id: accounts.id })

    if (!updated) return null

    const ended = await tx
      .update(users)
      // The version of the sessions of every linked row rises in the SAME statement
      // as the hash: the jwt callback compares it for equality, so a company session
      // opened before this change ends at its next refresh, however often it refreshes.
      .set({
        passwordHash,
        passwordChangedAt: changedAt,
        updatedAt: changedAt,
        sessionVersion: raiseSessionVersion,
      })
      .where(eq(users.accountId, accountId))
      .returning({ tenantId: users.tenantId, userId: users.id })

    if (opts.revoke) {
      const except = opts.revoke.reason === 'password_changed' ? opts.revoke.exceptToken : undefined
      await revokeAllSessions(accountId, except, opts.revoke.reason, tx)
    }
    return ended
  })

  if (!outcome) return false

  // S-03: the live WebSocket and SSE connections of every linked person are closed
  // after the commit, so a connection is never closed for a write that rolled back.
  notifySessionsEnded(outcome)
  return true
}

/**
 * Link a Google identity to an account whose email was never verified and drop its password
 * everywhere (accounts and company user copies) in one transaction. Same reasoning as
 * setAccountPassword: a leftover users copy would keep the pre-hijack password usable on
 * direct company login.
 */
export async function linkGoogleAndClearPassword(
  accountId: string,
  googleId: string,
  now: Date
): Promise<void> {
  const ended: EndedSessions[] = await withoutTenant(async (tx) => {
    await tx
      .update(accounts)
      .set({
        googleId,
        emailVerified: true,
        passwordHash: '',
        // No accounts.passwordChangedAt here: this runs inside the Google sign-in minting the
        // new account session, and stamping it would invalidate that fresh JWT at once.
        // Older sessions are ended by revokeAllSessions.
        updatedAt: now,
        lastLoginAt: now,
        lastActiveAt: now,
      })
      .where(eq(accounts.id, accountId))

    const rows = await tx
      .update(users)
      // Same rule as setAccountPassword: the company sessions opened with the
      // dropped password end with the hash, in the same statement.
      .set({
        passwordHash: '',
        passwordChangedAt: now,
        updatedAt: now,
        sessionVersion: raiseSessionVersion,
      })
      .where(eq(users.accountId, accountId))
      .returning({ tenantId: users.tenantId, userId: users.id })

    return rows
  })

  // S-03: the live connections of every linked person are closed after the commit.
  notifySessionsEnded(ended)
}
