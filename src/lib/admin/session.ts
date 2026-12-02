import { db } from '@/lib/db'
import { adminSessions, superAdmins } from '@/lib/db/schema'
import { and, eq, gte, lt } from 'drizzle-orm'
import { headers, cookies } from 'next/headers'
import { createHash, randomBytes } from 'crypto'
import bcrypt from 'bcryptjs'
import { getClientIp } from '@/lib/http/client-ip'

// Admin session timeout: 15 minutes of inactivity
const SESSION_TIMEOUT_MS = 15 * 60 * 1000 // 15 minutes
const SESSION_COOKIE_NAME = 'admin_session'

interface AdminSession {
  id: string
  superAdminId: string
  /** Stored sha256 hex of the cookie token (see hashAdminSessionToken), NOT the cookie value. */
  sessionToken: string
  lastActivityAt: Date
  expiresAt: Date
}

/**
 * sha256 hex of a raw admin session token. The database stores only this hash,
 * so a leaked admin_sessions row cannot be replayed as a cookie (finding SC3).
 */
export function hashAdminSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/**
 * Create a new admin session for a super admin.
 * Returns the raw token (the cookie value); only its hash is stored.
 */
export async function createAdminSession(superAdminId: string): Promise<string> {
  const headersList = await headers()
  const ipAddress = getClientIp((name) => headersList.get(name)) || 'unknown'
  const userAgent = headersList.get('user-agent') || undefined

  const sessionToken = randomBytes(32).toString('hex')
  const now = new Date()
  const expiresAt = new Date(now.getTime() + SESSION_TIMEOUT_MS)

  // Invalidate any existing sessions for this super admin
  await db.delete(adminSessions)
    .where(eq(adminSessions.superAdminId, superAdminId))

  // Create new session
  await db.insert(adminSessions).values({
    superAdminId,
    sessionToken: hashAdminSessionToken(sessionToken),
    ipAddress,
    userAgent,
    lastActivityAt: now,
    expiresAt,
  })

  // Set cookie
  const cookieStore = await cookies()
  cookieStore.set(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: SESSION_TIMEOUT_MS / 1000,
    path: '/',
  })

  return sessionToken
}

/**
 * Whether the super admin behind a session may still act: the row must exist,
 * be active and not be locked. Mirrors the login checks in authenticateSuperAdmin.
 */
async function isSuperAdminUsable(superAdminId: string): Promise<boolean> {
  const admin = await db.query.superAdmins.findFirst({
    where: eq(superAdmins.id, superAdminId),
    columns: { id: true, isActive: true, lockedUntil: true },
  })

  if (!admin || !admin.isActive) {
    return false
  }

  if (admin.lockedUntil && new Date(admin.lockedUntil) > new Date()) {
    return false
  }

  return true
}

/**
 * Validate admin session (read-only, for Server Components)
 * Returns the session if valid, null if invalid/expired
 * Does NOT refresh the cookie - use validateAdminSessionWithRefresh for Route Handlers
 */
export async function validateAdminSession(): Promise<AdminSession | null> {
  const cookieStore = await cookies()
  const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value

  if (!sessionToken) {
    return null
  }

  const now = new Date()

  // Find valid session
  const session = await db.query.adminSessions.findFirst({
    where: and(
      eq(adminSessions.sessionToken, hashAdminSessionToken(sessionToken)),
      gte(adminSessions.expiresAt, now)
    ),
  })

  if (!session) {
    return null
  }

  // Check if session has timed out due to inactivity
  const inactivityLimit = new Date(now.getTime() - SESSION_TIMEOUT_MS)
  if (session.lastActivityAt < inactivityLimit) {
    return null
  }

  // Deactivated or locked super admins lose their session (read-only: no mutation)
  if (!(await isSuperAdminUsable(session.superAdminId))) {
    return null
  }

  return session
}

/**
 * Validate and refresh admin session (for Route Handlers/Server Actions only)
 * Returns the session if valid, null if invalid/expired
 * Refreshes the cookie expiry on each valid access
 */
export async function validateAdminSessionWithRefresh(): Promise<AdminSession | null> {
  const cookieStore = await cookies()
  const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value

  if (!sessionToken) {
    return null
  }

  const now = new Date()

  // Find valid session
  const session = await db.query.adminSessions.findFirst({
    where: and(
      eq(adminSessions.sessionToken, hashAdminSessionToken(sessionToken)),
      gte(adminSessions.expiresAt, now)
    ),
  })

  if (!session) {
    // Clear invalid cookie
    cookieStore.delete(SESSION_COOKIE_NAME)
    return null
  }

  // Check if session has timed out due to inactivity
  const inactivityLimit = new Date(now.getTime() - SESSION_TIMEOUT_MS)
  if (session.lastActivityAt < inactivityLimit) {
    // Session timed out due to inactivity
    await destroyAdminSession(sessionToken)
    return null
  }

  // Deactivated or locked super admins lose their session
  if (!(await isSuperAdminUsable(session.superAdminId))) {
    await destroyAdminSession(sessionToken)
    return null
  }

  // Refresh session - update last activity and extend expiry
  const newExpiresAt = new Date(now.getTime() + SESSION_TIMEOUT_MS)
  await db.update(adminSessions)
    .set({
      lastActivityAt: now,
      expiresAt: newExpiresAt,
    })
    .where(eq(adminSessions.id, session.id))

  // Refresh cookie
  cookieStore.set(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: SESSION_TIMEOUT_MS / 1000,
    path: '/',
  })

  return session
}

/**
 * Destroy admin session (logout)
 * sessionToken is the RAW cookie token; the row is deleted by its hash.
 */
export async function destroyAdminSession(sessionToken?: string): Promise<void> {
  const cookieStore = await cookies()

  if (!sessionToken) {
    sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value
  }

  if (sessionToken) {
    await db.delete(adminSessions)
      .where(eq(adminSessions.sessionToken, hashAdminSessionToken(sessionToken)))
  }

  cookieStore.delete(SESSION_COOKIE_NAME)
}

/**
 * Get remaining session time in seconds
 */
export async function getSessionTimeRemaining(): Promise<number | null> {
  const session = await validateAdminSession()
  if (!session) return null

  const now = new Date()
  const remaining = Math.max(0, session.expiresAt.getTime() - now.getTime())
  return Math.ceil(remaining / 1000)
}

/**
 * Clean up expired sessions (run periodically)
 */
export async function cleanupExpiredSessions(): Promise<void> {
  const now = new Date()
  await db.delete(adminSessions)
    .where(lt(adminSessions.expiresAt, now))
}

/**
 * Check if super admin has an active session
 */
export async function hasActiveAdminSession(superAdminId: string): Promise<boolean> {
  const now = new Date()
  const session = await db.query.adminSessions.findFirst({
    where: and(
      eq(adminSessions.superAdminId, superAdminId),
      gte(adminSessions.expiresAt, now)
    ),
  })
  return !!session
}

/**
 * Get super admin data from session
 */
export async function getAdminFromSession(): Promise<{
  id: string
  email: string
  fullName: string
} | null> {
  const session = await validateAdminSession()
  if (!session) return null

  const admin = await db.query.superAdmins.findFirst({
    where: eq(superAdmins.id, session.superAdminId),
    columns: {
      id: true,
      email: true,
      fullName: true,
    },
  })

  return admin || null
}

// Every login failure answers with this one message (no account enumeration).
const INVALID_LOGIN_MESSAGE = 'Invalid email or password'

// Real bcrypt hash (cost 10, same as admin hashes) of a random value nobody knows. It is compared
// against when no admin row exists, so an unknown email costs the same time as a wrong password.
const DUMMY_PASSWORD_HASH = '$2b$10$06hzjGR44K4PXJ7Eq5uKv.rHEtGr3lYbZQoZjuC3ufnkLznxEsMPu'

async function recordFailedLogin(adminId: string, previousAttempts: number): Promise<void> {
  // Informational counter only: wrong passwords never lock the account (the per-email and
  // per-email+IP rate limits slow guessing down without letting anyone lock the admin out).
  await db.update(superAdmins)
    .set({ failedLoginAttempts: previousAttempts + 1, updatedAt: new Date() })
    .where(eq(superAdmins.id, adminId))
}

type LoginRefusalReason = 'unknown_email' | 'locked' | 'deactivated' | 'wrong_password'

// The client always gets INVALID_LOGIN_MESSAGE; the real reason goes to the server log only.
// The email and password are never logged.
function refuseLogin(reason: LoginRefusalReason, adminId?: string): { success: false; error: string } {
  console.warn('[sys-control login] refused', { reason, adminId })
  return { success: false, error: INVALID_LOGIN_MESSAGE }
}

/**
 * Authenticate super admin login
 * Returns admin data if successful, a uniform error if failed
 */
export async function authenticateSuperAdmin(email: string, password: string, ipAddress?: string): Promise<{
  success: boolean
  error?: string
  admin?: { id: string; email: string; fullName: string }
}> {
  const admin = await db.query.superAdmins.findFirst({
    where: eq(superAdmins.email, email.toLowerCase()),
  })

  // bcrypt runs on every path so response time does not reveal whether the email exists
  const passwordMatches = await bcrypt.compare(password, admin?.passwordHash ?? DUMMY_PASSWORD_HASH)

  if (!admin) {
    return refuseLogin('unknown_email')
  }

  if (admin.lockedUntil !== null && new Date(admin.lockedUntil) > new Date()) {
    return refuseLogin('locked', admin.id)
  }

  if (!admin.isActive) {
    return refuseLogin('deactivated', admin.id)
  }

  if (!passwordMatches) {
    await recordFailedLogin(admin.id, admin.failedLoginAttempts)
    return refuseLogin('wrong_password', admin.id)
  }

  // Reset failed attempts and update login info
  await db.update(superAdmins)
    .set({
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: new Date(),
      lastLoginIp: ipAddress || null,
      updatedAt: new Date(),
    })
    .where(eq(superAdmins.id, admin.id))

  return {
    success: true,
    admin: {
      id: admin.id,
      email: admin.email,
      fullName: admin.fullName,
    },
  }
}
