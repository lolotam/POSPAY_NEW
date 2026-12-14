import { offlineCompanyLogin } from '@/lib/auth/session-manager'
import NextAuth from 'next-auth'
import Credentials from 'next-auth/providers/credentials'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import crypto from 'crypto'
import { db, withTenant } from '@/lib/db'
import { users, tenants, accounts, accountTenants } from '@/lib/db/schema'
import { eq, and, sql } from 'drizzle-orm'
import { checkRateLimit, recordRateLimitAttempt, clearRateLimit, LOGIN_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { getClientIp } from '@/lib/http/client-ip'
import { isAccountActive } from '@/lib/auth/account-status'
import { COMPANY_TRANSFER_AUDIENCE } from '@/lib/auth/token-audience'
import { consumeTransferTokenId } from '@/lib/auth/transfer-token'
import { isPlanPastGrace } from '@/lib/billing/plan-expiry'
import { systemTenant } from '@/lib/db/system-tenant'

// ---------------------------------------------------------------------------
// Brute-force rate limiter (database-backed)
// Tracks failed login attempts by email to prevent targeted brute-force attacks.
// Persists across server restarts and works with multiple instances.
// ---------------------------------------------------------------------------

/**
 * Check whether the given email is currently rate-limited.
 * Returns true if the request should be blocked.
 */
async function isRateLimited(email: string): Promise<boolean> {
  const result = await checkRateLimit(email, LOGIN_RATE_LIMIT)
  return result.limited
}

/**
 * Record a failed login attempt for the given email.
 */
async function recordFailedAttempt(email: string): Promise<void> {
  await recordRateLimitAttempt(email, LOGIN_RATE_LIMIT)
}

/**
 * Clear rate limit after successful login.
 */
async function clearLoginRateLimit(email: string): Promise<void> {
  await clearRateLimit(email, LOGIN_RATE_LIMIT.category)
}

// Determine cookie domain based on environment
const getCookieDomain = () => {
  if (process.env.NODE_ENV === 'production') {
    return '.pospay.systems' // Share cookies across all subdomains
  }
  return undefined // Local development: no domain restriction
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  trustHost: true,
  providers: [
    Credentials({
      id: 'credentials',
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
        tenantSlug: { label: 'Tenant', type: 'text' },
        offlineDeviceId: { label: 'Register', type: 'text' },
      },
      async authorize(credentials, request) {
        if (!credentials?.email || !credentials?.password) {
          return null
        }

        const email = (credentials.email as string).toLowerCase()
        const password = credentials.password as string
        const tenantSlug = credentials.tenantSlug as string | undefined

        if (!tenantSlug) {
          // Company auth requires tenantSlug
          return null
        }

        // Extract IP and user-agent from request for session tracking
        const reqIp = getClientIp((name) => request?.headers?.get?.(name)) || 'unknown'
        const reqUserAgent = request?.headers?.get?.('user-agent') || 'unknown'

        // --- Brute-force protection: check rate limit before any DB work ---
        if (await isRateLimited(email)) {
          console.warn('[Auth] Rate limited login attempt:', { email, tenantSlug })
          throw new Error('Too many failed login attempts. Please try again later.')
        }

        try {
          // Users-first flow: authenticate directly via users table
          // 1. Find tenant by slug
          const tenant = await db.query.tenants.findFirst({
            where: eq(tenants.slug, tenantSlug),
          })

          if (!tenant) {
            await recordFailedAttempt(email)
            throw new Error('Invalid credentials')
          }

          if (tenant.status !== 'active') {
            await recordFailedAttempt(email)
            throw new Error('Invalid credentials')
          }

          if (isPlanPastGrace(tenant.planExpiresAt, new Date())) {
            await recordFailedAttempt(email)
            throw new Error('Invalid credentials')
          }

          // 2. Find user in users table by email + tenantId
          const user = await withTenant(systemTenant(tenant.id, 'the authentication callbacks have no company session'), async (tdb) => {
            return tdb.query.users.findFirst({
              where: and(
                eq(users.email, email),
                eq(users.tenantId, tenant.id)
              ),
            })
          })

          if (!user) {
            await recordFailedAttempt(email)
            throw new Error('Invalid credentials')
          }

          if (!user.isActive) {
            await recordFailedAttempt(email)
            throw new Error('Invalid credentials')
          }

          // 3. Validate the password. A row linked to an account signs in with
          // the account password (AC6): the account holds the one hash, and a
          // link clears the copy the row carried (S-14). An unlinked row uses
          // its own hash. An empty hash (cleared by a Google link of an
          // unverified account, on the account and its rows alike) must never
          // reach bcrypt: reject like a wrong password.
          const passwordHash = user.accountId
            ? (await db.query.accounts.findFirst({
                where: eq(accounts.id, user.accountId),
                columns: { passwordHash: true },
              }))?.passwordHash
            : user.passwordHash
          if (!passwordHash) {
            await recordFailedAttempt(email)
            throw new Error('Invalid credentials')
          }
          const isValidPassword = await bcrypt.compare(password, passwordHash)
          if (!isValidPassword) {
            await recordFailedAttempt(email)
            throw new Error('Invalid credentials')
          }

          // A user linked to a deactivated or missing account is refused like a wrong password
          if (user.accountId && !(await isAccountActive(user.accountId))) {
            await recordFailedAttempt(email)
            throw new Error('Invalid credentials')
          }

          // Authentication successful -- clear any prior failed attempts
          await clearLoginRateLimit(email)

          const now = new Date()

          // Update user last login and activity
          try {
            await withTenant(systemTenant(tenant.id, 'the authentication callbacks have no company session'), async (tdb) => {
              return tdb.update(users)
                .set({ lastLoginAt: now, lastActiveAt: now })
                .where(eq(users.id, user.id))
            })
          } catch {
            // Fallback: lastActiveAt column may not exist yet (pre-migration)
            await withTenant(systemTenant(tenant.id, 'the authentication callbacks have no company session'), async (tdb) => {
              return tdb.update(users)
                .set({ lastLoginAt: now })
                .where(eq(users.id, user.id))
            })
          }

          return {
            id: user.id,
            accountId: user.accountId || null,
            email: user.email,
            name: user.fullName,
            role: user.role,
            customRoleId: user.customRoleId || null,
            tenantId: tenant.id,
            tenantSlug: tenant.slug,
            tenantName: tenant.name,
            businessType: tenant.businessType,
            aiEnabled: tenant.aiEnabled,
            isSuperAdmin: user.isSuperAdmin,
            isOwner: user.role === 'owner',
            mode: 'company' as const,
            // The version of the sessions of the person at the moment of the sign-in.
            sessionVersion: user.sessionVersion,
            offlineSignIn: credentials.offlineDeviceId ? offlineCompanyLogin(credentials.offlineDeviceId) : undefined,
            sessionToken: crypto.randomBytes(32).toString('hex'),
            _sessionMeta: { ip: reqIp, userAgent: reqUserAgent },
          }
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : 'Unknown error'
          console.error('[Auth] authorize() failed:', {
            email,
            tenantSlug,
            error: errorMessage,
          })
          return null
        }
      },
    }),
    // Transfer provider: allows account portal to create company sessions
    // via a short-lived signed token (no password needed)
    Credentials({
      id: 'transfer',
      name: 'transfer',
      credentials: {
        transferToken: { label: 'Transfer Token', type: 'text' },
      },
      async authorize(credentials, request) {
        if (!credentials?.transferToken) {
          return null
        }

        const transferToken = credentials.transferToken as string
        const secret = process.env.NEXTAUTH_SECRET
        if (!secret) {
          console.error('[Auth] NEXTAUTH_SECRET not configured for transfer token')
          return null
        }

        try {
          // Verify the transfer token
          const payload = jwt.verify(transferToken, secret, {
            audience: COMPANY_TRANSFER_AUDIENCE,
            algorithms: ['HS256'],
          }) as {
            accountId: string
            tenantSlug: string
            type: string
            jti?: string
            ip?: string
            userAgent?: string
            /** The version of the sessions of the person when the token was issued. */
            sv?: number
          }

          if (payload.type !== 'company-transfer') {
            throw new Error('Invalid token type')
          }

          // S-10: the token is bound to the version of the sessions of the person
          // at the moment it was issued, and a token that carries none cannot be
          // told from a token of a session that was ended: it is refused.
          if (typeof payload.sv !== 'number') {
            throw new Error('Transfer token carries no session version')
          }
          const tokenVersion = payload.sv

          // Single use: consume the token id before any account, tenant or user work
          if (!(await consumeTransferTokenId(payload.jti))) {
            throw new Error('Transfer token already used or invalid')
          }

          const { accountId, tenantSlug } = payload

          // Verify account exists
          const account = await db.query.accounts.findFirst({
            where: eq(accounts.id, accountId),
          })
          if (!account) {
            throw new Error('Account not found')
          }
          if (!account.isActive) {
            throw new Error('Account is inactive')
          }

          // Verify tenant
          const tenant = await db.query.tenants.findFirst({
            where: eq(tenants.slug, tenantSlug),
          })
          if (!tenant || tenant.status !== 'active' || isPlanPastGrace(tenant.planExpiresAt, new Date())) {
            throw new Error('Company not found or inactive')
          }

          // Verify membership
          const membership = await db.query.accountTenants.findFirst({
            where: and(
              eq(accountTenants.accountId, accountId),
              eq(accountTenants.tenantId, tenant.id),
              eq(accountTenants.isActive, true)
            ),
          })
          if (!membership) {
            throw new Error('No access to this company')
          }

          // Find or create the user record. The hash the row copies is read under a
          // lock on the account row, inside the transaction that writes the users
          // row: a password sync that commits between the earlier read and this copy
          // would otherwise leave a stale hash on the new row (S-02).
          //
          // The transaction runs on the privileged login: accounts is a global table
          // and app_user may not lock a row of it, so a tenant-scoped transaction
          // cannot take this lock. The users row keeps its own tenant predicate, and
          // the tenant context is set for it.
          const { user, lockedAccount, lockedMembership } = await db.transaction(async (tx) => {
            const [locked] = await tx
              .select({
                id: accounts.id,
                email: accounts.email,
                fullName: accounts.fullName,
                passwordHash: accounts.passwordHash,
                isActive: accounts.isActive,
              })
              .from(accounts)
              .where(eq(accounts.id, accountId))
              .for('update')

            if (!locked) throw new Error('Account not found')
            // S-13: the state of the account is read again under the lock, so an
            // account that was deactivated after the first read refuses the sign-in.
            if (!locked.isActive) throw new Error('Account is inactive')

            await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenant.id}, true)`)
            // K2: the branch scope of the transaction, next to the tenant scope.
            await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)

            // S-13: the membership is read again under the lock, so a membership
            // that was deactivated after the first read refuses the sign-in.
            const [member] = await tx
              .select({
                role: accountTenants.role,
                isOwner: accountTenants.isOwner,
                customRoleId: accountTenants.customRoleId,
                isActive: accountTenants.isActive,
              })
              .from(accountTenants)
              .where(and(
                eq(accountTenants.accountId, accountId),
                eq(accountTenants.tenantId, tenant.id)
              ))
              .for('update')

            if (!member) throw new Error('No access to this company')
            if (!member.isActive) throw new Error('The access to this company is no longer active')

            const existing = await tx.query.users.findFirst({
              where: and(
                eq(users.accountId, accountId),
                eq(users.tenantId, tenant.id)
              ),
            })

            // S-10: the version of the sessions of the person, read inside the
            // transaction that writes the row. A person who has no row in the
            // company yet is at version 0.
            const rowVersion = existing ? Number(existing.sessionVersion) : 0
            if (rowVersion !== tokenVersion) {
              throw new Error('The sessions of the person were ended after the token was issued')
            }

            // S-13: a row that is no longer active must not open a session.
            if (existing && !existing.isActive) {
              throw new Error('The person is no longer active in this company')
            }

            if (existing) {
              return { user: existing, lockedAccount: locked, lockedMembership: member }
            }

            const [created] = await tx
              .insert(users)
              .values({
                tenantId: tenant.id,
                accountId: accountId,
                email: locked.email,
                fullName: locked.fullName || locked.email.split('@')[0],
                passwordHash: locked.passwordHash || '',
                role: member.role,
                isActive: true,
                isSuperAdmin: false,
              })
              .returning()
            return { user: created, lockedAccount: locked, lockedMembership: member }
          })

          // Update last login on account and user records
          const now = new Date()
          await db.update(accounts)
            .set({ lastLoginAt: now, lastActiveAt: now })
            .where(eq(accounts.id, accountId))

          // Update user's lastActiveAt so /api/auth/validate doesn't
          // reject the brand-new session for inactivity
          await withTenant(systemTenant(tenant.id, 'the authentication callbacks have no company session'), async (tdb) => {
            return tdb.update(users)
              .set({ lastActiveAt: now })
              .where(eq(users.id, user.id))
          })

          // Extract IP/UA: prefer transfer token payload, fallback to request headers
          const transferIp = payload.ip
            || getClientIp((name) => request?.headers?.get?.(name))
            || 'unknown'
          const transferUA = payload.userAgent
            || request?.headers?.get?.('user-agent')
            || 'unknown'

          return {
            id: user.id,
            accountId: lockedAccount.id,
            email: lockedAccount.email,
            name: lockedAccount.fullName,
            // S-11 (round 3): the session is signed with the role of the ROW of
            // the person in this company, never with the role of the membership:
            // a person who was demoted in the company must not get the old role
            // back through the account portal. Every role change of a linked
            // person writes the membership in the same transaction, so the two
            // agree; the row is the one the company manages.
            role: user.role,
            customRoleId: user.customRoleId || lockedMembership.customRoleId || null,
            tenantId: tenant.id,
            tenantSlug: tenant.slug,
            tenantName: tenant.name,
            businessType: tenant.businessType,
            aiEnabled: tenant.aiEnabled,
            isSuperAdmin: user.isSuperAdmin || false,
            // The owner of a company is the person whose row says so, exactly as
            // the credentials provider reads it.
            isOwner: user.role === 'owner',
            mode: 'company' as const,
            // The version of the sessions of the person at the moment of the sign-in.
            sessionVersion: user.sessionVersion,
            sessionToken: crypto.randomBytes(32).toString('hex'),
            _sessionMeta: { ip: transferIp, userAgent: transferUA },
          }
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : 'Unknown error'
          console.error('[Auth] transfer authorize() failed:', errorMessage)
          return null
        }
      },
    }),
  ],
  cookies: {
    sessionToken: {
      name: 'company-session',
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production',
        domain: getCookieDomain(),
      }
    },
    callbackUrl: {
      name: 'company-auth.callback-url',
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production',
        domain: getCookieDomain(),
      }
    },
    csrfToken: {
      name: 'company-auth.csrf-token',
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production',
        domain: getCookieDomain(),
      }
    },
    pkceCodeVerifier: {
      name: 'company-auth.pkce.code_verifier',
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production',
        domain: getCookieDomain(),
        maxAge: 60 * 15,
      }
    },
  },
  callbacks: {
    async jwt({ token, user, trigger, session }) {
      if (user) {
        token.id = user.id
        token.offlineSignIn = user.offlineSignIn
        token.accountId = user.accountId
        token.role = user.role
        token.customRoleId = user.customRoleId || null
        token.tenantId = user.tenantId
        token.tenantSlug = user.tenantSlug
        token.tenantName = user.tenantName
        token.businessType = user.businessType
        token.aiEnabled = user.aiEnabled
        token.isSuperAdmin = user.isSuperAdmin
        token.isOwner = user.isOwner
        token.mode = 'company'
        token.invalid = false
        // The version of the sessions of the person this token is signed with. Every
        // refresh compares it with the row for equality, so a bump on the row ends
        // this token for good.
        token.sv = typeof user.sessionVersion === 'number' ? user.sessionVersion : 0

        // Store session token for JWT tracking
        if (user.sessionToken) {
          token.sessionToken = user.sessionToken

          // Log login activity (fire-and-forget)
          if (user.tenantId && user.id) {
            const meta = (user as unknown as Record<string, unknown>)._sessionMeta as { ip: string; userAgent: string } | undefined
            import('@/lib/utils/activity-log').then(({ logActivity }) => {
              logActivity({
                tenantId: user.tenantId!,
                userId: user.id,
                action: 'login',
                entityType: 'session',
                description: 'Logged in',
                ipAddress: meta?.ip,
                userAgent: meta?.userAgent,
              })
            }).catch(() => {})
          }
        }
      }

      // Validate user and tenant on every request (users-first)
      if (!user && token.tenantId && token.id) {
        // A token that was invalidated once stays invalid: only a new sign-in (the
        // branch above, which resets `invalid`) can make it valid again. A refresh
        // never re-validates it, whatever the database answers next.
        if (token.invalid) {
          return token
        }

        try {
          // 1. Validate tenant is still active
          const tenant = await db.query.tenants.findFirst({
            where: and(
              eq(tenants.id, token.tenantId as string),
              eq(tenants.status, 'active')
            ),
            // The business type is read here as well: the default activity is
            // the authority for it, so a session that is already open has to
            // see the new type after the owner changes it.
            columns: { id: true, logoUrl: true, aiEnabled: true, businessType: true },
          })

          if (!tenant) {
            token.invalid = true
            return token
          }

          // 2. Validate user is still active in users table
          const userRecord = await withTenant(systemTenant(token.tenantId as string, 'the authentication callbacks have no company session'), async (tdb) => {
            return tdb.query.users.findFirst({
              where: and(
                eq(users.id, token.id as string),
                eq(users.isActive, true)
              ),
              columns: { id: true, accountId: true, sessionVersion: true, passwordChangedAt: true },
            })
          })

          if (!userRecord) {
            token.invalid = true
            return token
          }

          // 2b. A linked account that was deactivated (or removed) ends the session.
          // accounts is global, so it is queried outside withTenant.
          if (userRecord.accountId && !(await isAccountActive(userRecord.accountId))) {
            token.invalid = true
            return token
          }

          // 3. The version of the sessions of the person: an EQUALITY check. A
          // company session relies on this alone. The timestamp of the password
          // cannot carry it, because Auth.js re-signs the cookie with a fresh iat
          // on every refresh, so a tab that keeps refreshing would outlive the
          // change, and a sign-in in the very second of the change would be
          // refused (S-04). A token signed before this column existed carries no
          // version and counts as version 0.
          const tokenVersion = typeof token.sv === 'number' ? token.sv : 0
          const rowVersion = typeof userRecord.sessionVersion === 'number' ? userRecord.sessionVersion : 0
          if (tokenVersion !== rowVersion) {
            token.invalid = true
            return token
          }

          // S-12: a token signed BEFORE this column existed carries no version. The
          // equality check alone would accept it although a password change that
          // happened before the upgrade already ended it, so a token without a
          // version also passes the check the sessions relied on before the
          // column: the timestamp of the password against the `iat` of the token.
          if (
            typeof token.sv !== 'number' &&
            userRecord.passwordChangedAt &&
            typeof token.iat === 'number'
          ) {
            const pwChangedSec = Math.floor(userRecord.passwordChangedAt.getTime() / 1000)
            if (pwChangedSec >= token.iat) {
              token.invalid = true
              return token
            }
          }

          // A token that carried no version is re-signed with the version it was
          // checked against, so the next refresh compares a version with a version
          // (S-09).
          token.sv = rowVersion

          token.logoUrl = tenant.logoUrl || undefined
          token.aiEnabled = tenant.aiEnabled
          token.businessType = tenant.businessType
        } catch (error) {
          // S-17: a session that cannot be checked is not a session any more. The
          // version of the sessions is what ends a session, so a read that fails
          // ends it too (fail closed): nobody can keep a revoked token alive by
          // making the read fail.
          console.error('[JWT] Session validation DB error (ending session):', error)
          token.invalid = true
          return token
        }
      }

      // Handle session updates (e.g., tenant name changes). The business
      // type is not copied here: the default activity is the authority for
      // it, and the token got its value from the company row above.
      if (trigger === 'update' && session) {
        if (session.tenantName !== undefined) {
          token.tenantName = session.tenantName
        }
        if (session.aiEnabled !== undefined) {
          token.aiEnabled = session.aiEnabled
        }
      }

      return token
    },
    async session({ session, token }) {
      if (session.user) {
        if (token.invalid) {
          session.user.id = ''
          session.user.accountId = null
          session.user.role = ''
          session.user.tenantId = ''
          session.user.tenantSlug = ''
          session.user.tenantName = ''
          session.user.businessType = ''
          session.user.isSuperAdmin = false
          session.user.isOwner = false
          session.user.aiEnabled = false
          session.user.mode = 'company'
          return session
        }

        session.user.id = token.id as string
        session.user.accountId = token.accountId as string | null
        session.user.role = (token.role || '') as string
        session.user.customRoleId = (token.customRoleId || null) as string | null
        session.user.tenantId = (token.tenantId || '') as string
        session.user.tenantSlug = (token.tenantSlug || '') as string
        session.user.tenantName = (token.tenantName || '') as string
        session.user.businessType = (token.businessType || '') as string
        session.user.isSuperAdmin = token.isSuperAdmin as boolean
        session.user.isOwner = token.isOwner as boolean
        session.user.aiEnabled = token.aiEnabled as boolean
        session.user.mode = 'company'
        session.user.logoUrl = token.logoUrl as string | undefined
        session.user.avatarUrl = token.avatarUrl as string | undefined
        session.user.sessionToken = token.sessionToken as string | undefined
        session.user.offlineSignIn = token.offlineSignIn as CompanySession['user']['offlineSignIn']
        // The version of the sessions this session was signed with: the realtime
        // token is bound to it, so a token minted before a revoke cannot open a
        // connection after it.
        session.user.sessionVersion = typeof token.sv === 'number' ? token.sv : 0
      }
      return session
    },
  },
  pages: {
    signIn: '/login',
    error: '/login',
  },
  session: {
    strategy: 'jwt',
    maxAge: 15 * 60, // 15 minutes — auto-refreshed by SessionProvider refetchInterval
  },
})

// Type extensions for NextAuth
declare module 'next-auth' {
  interface User {
    id: string
    accountId: string | null
    role: string
    customRoleId?: string | null
    customRoleName?: string | null
    tenantId: string
    tenantSlug: string
    tenantName: string
    businessType: string
    aiEnabled: boolean
    isSuperAdmin: boolean
    isOwner: boolean
    mode: 'account' | 'company'
    logoUrl?: string
    avatarUrl?: string
    sessionToken?: string
    offlineSignIn?: { deviceId: string, issuedAt: number, proof: string }
    /** The version of the sessions of the person (`users.session_version`) at sign-in. */
    sessionVersion?: number
    _sessionMeta?: { ip: string; userAgent: string }
  }

  interface Session {
    user: User & {
      id: string
      accountId: string | null
      role: string
      customRoleId?: string | null
      customRoleName?: string | null
      tenantId: string
      tenantSlug: string
      tenantName: string
      businessType: string
      aiEnabled: boolean
      isSuperAdmin: boolean
      isOwner: boolean
      mode: 'account' | 'company'
      logoUrl?: string
      avatarUrl?: string
      sessionToken?: string
    offlineSignIn?: { deviceId: string, issuedAt: number, proof: string }
      /** The version of the sessions (users.session_version) the session was signed with. */
      sessionVersion?: number
    }
  }

  interface JWT {
    id: string
    accountId: string | null
    role: string
    customRoleId?: string | null
    customRoleName?: string | null
    tenantId: string
    tenantSlug: string
    tenantName: string
    businessType: string
    aiEnabled: boolean
    isSuperAdmin: boolean
    isOwner: boolean
    mode: 'account' | 'company'
    invalid?: boolean
    /** The version of the sessions of the person the token was signed with. */
    sv?: number
    logoUrl?: string
    avatarUrl?: string
    sessionToken?: string
    offlineSignIn?: { deviceId: string, issuedAt: number, proof: string }
  }
}

// Helper type for sessions with company context
export interface CompanySession {
  user: {
    sessionToken?: string
    offlineSignIn?: { deviceId: string, issuedAt: number, proof: string }
    id: string
    accountId: string | null
    email: string
    name: string
    role: string
    customRoleId?: string | null
    customRoleName?: string | null
    tenantId: string
    tenantSlug: string
    tenantName: string
    businessType: string
    aiEnabled: boolean
    isSuperAdmin: boolean
    isOwner: boolean
    mode: 'company'
    /** The version of the sessions (users.session_version) the session was signed with. */
    sessionVersion?: number
  }
}

/**
 * Get session with company context validation.
 * Returns null if user is not authenticated or not in company mode (empty tenantId).
 */
export async function authWithCompany(): Promise<CompanySession | null> {
  const session = await auth()
  if (!session?.user?.tenantId) {
    return null
  }
  // Warm permission cache for tenant-specific overrides (non-blocking on error).
  // Also registers cache lookup functions with roles.ts (breaks static import chain to pg).
  // SEC-PERM-2: a company whose overrides cannot be loaded (and of which no
  // earlier load is known) is flagged, and its permissions fail closed. Every
  // request loads again, so the flag clears as soon as the database answers.
  // A failure inside the load is answered by the cache itself; this catch only
  // sees a failed import of the cache module, which leaves the lookups of an
  // earlier request (or none) registered.
  try {
    const cache = await import('./permission-cache')
    await cache.loadPermissionsForRequest(session.user.tenantId)
  } catch {
    console.warn('[permissions] the permission cache module could not be loaded')
  }
  return session as unknown as CompanySession
}

// Re-export user ID resolution utilities
export { resolveUserId, resolveUserIdRequired } from './resolve-user'
