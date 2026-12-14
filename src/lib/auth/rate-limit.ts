import { db } from '@/lib/db'
import { sql } from 'drizzle-orm'

export interface RateLimitConfig {
  maxAttempts: number
  windowMs: number
  category: string
}

interface RateLimitResult {
  limited: boolean
  remaining: number
  retryAfterMs?: number
}

/**
 * Database-backed rate limiter.
 * Persists across server restarts and works with multiple instances.
 */
export async function checkRateLimit(
  key: string,
  config: RateLimitConfig
): Promise<RateLimitResult> {
  const { maxAttempts, windowMs, category } = config
  const now = new Date()
  const windowStart = new Date(now.getTime() - windowMs)

  try {
    // Get or create rate limit entry
    const result = await db.execute(sql`
      SELECT attempts, first_attempt_at, locked_until
      FROM rate_limit_attempts
      WHERE key = ${key} AND category = ${category}
      LIMIT 1
    `)

    const entry = result.rows?.[0] as {
      attempts: number
      first_attempt_at: Date | string
      locked_until: Date | string | null
    } | undefined

    if (!entry) {
      // No entry — not limited
      return { limited: false, remaining: maxAttempts }
    }

    const firstAttempt = new Date(entry.first_attempt_at)
    const lockedUntil = entry.locked_until ? new Date(entry.locked_until) : null

    // Check if there's an active lockout
    if (lockedUntil && now < lockedUntil) {
      return {
        limited: true,
        remaining: 0,
        retryAfterMs: lockedUntil.getTime() - now.getTime(),
      }
    }

    // If the window has expired, not limited
    if (firstAttempt < windowStart) {
      return { limited: false, remaining: maxAttempts }
    }

    // Within window — check attempt count
    const attempts = Number(entry.attempts)
    if (attempts >= maxAttempts) {
      return {
        limited: true,
        remaining: 0,
        retryAfterMs: firstAttempt.getTime() + windowMs - now.getTime(),
      }
    }

    return { limited: false, remaining: maxAttempts - attempts }
  } catch {
    // If database is unavailable, fail open (don't block legitimate users)
    return { limited: false, remaining: maxAttempts }
  }
}

/**
 * Record a failed attempt for rate limiting.
 */
export async function recordRateLimitAttempt(
  key: string,
  config: RateLimitConfig
): Promise<void> {
  const { maxAttempts, windowMs, category } = config
  const now = new Date()
  const windowStart = new Date(now.getTime() - windowMs)

  try {
    // Upsert: insert or update the attempt counter
    await db.execute(sql`
      INSERT INTO rate_limit_attempts (key, category, attempts, first_attempt_at, updated_at)
      VALUES (${key}, ${category}, 1, ${now}, ${now})
      ON CONFLICT (key, category) DO UPDATE SET
        attempts = CASE
          WHEN rate_limit_attempts.first_attempt_at < ${windowStart}
            THEN 1
          ELSE rate_limit_attempts.attempts + 1
        END,
        first_attempt_at = CASE
          WHEN rate_limit_attempts.first_attempt_at < ${windowStart}
            THEN ${now}
          ELSE rate_limit_attempts.first_attempt_at
        END,
        locked_until = CASE
          WHEN rate_limit_attempts.first_attempt_at >= ${windowStart}
            AND rate_limit_attempts.attempts + 1 >= ${maxAttempts}
            THEN ${new Date(now.getTime() + windowMs)}
          WHEN rate_limit_attempts.first_attempt_at < ${windowStart}
            THEN NULL
          ELSE rate_limit_attempts.locked_until
        END,
        updated_at = ${now}
    `)
  } catch {
    // Fail silently — rate limiting is defense-in-depth, not critical path
  }
}

/** The answer of one consumed attempt of a rate limit. */
export interface RateLimitConsumption {
  /** True when this call went over the cap: the action must not run. */
  limited: boolean
  /** The attempts counted in the current window, this call included. */
  attempts: number
  retryAfterMs?: number
}

/**
 * Consume one attempt of a rate limit, atomically.
 *
 * The counter rises and the answer says whether the call is over the cap in ONE
 * statement, so concurrent calls of the same key can never let more than
 * `maxAttempts` of them through: a check followed by a record lets every
 * parallel caller pass the check before any of them records.
 *
 * Fails open when the database is unavailable, like the other helpers here.
 */
export async function consumeRateLimitAttempt(
  key: string,
  config: RateLimitConfig
): Promise<RateLimitConsumption> {
  const { maxAttempts, windowMs, category } = config
  const now = new Date()
  const windowStart = new Date(now.getTime() - windowMs)
  // The columns are timestamptz, so the instants are sent as ISO strings: the
  // same value a driver sends for a Date, and a statement a driver that does
  // not serialize Date objects can still run.
  const nowIso = now.toISOString()
  const windowStartIso = windowStart.toISOString()
  const lockedUntilIso = new Date(now.getTime() + windowMs).toISOString()

  try {
    const result = await db.execute(sql`
      INSERT INTO rate_limit_attempts (key, category, attempts, first_attempt_at, updated_at)
      VALUES (${key}, ${category}, 1, ${nowIso}, ${nowIso})
      ON CONFLICT (key, category) DO UPDATE SET
        attempts = CASE
          WHEN rate_limit_attempts.first_attempt_at < ${windowStartIso}
            THEN 1
          ELSE rate_limit_attempts.attempts + 1
        END,
        first_attempt_at = CASE
          WHEN rate_limit_attempts.first_attempt_at < ${windowStartIso}
            THEN ${nowIso}
          ELSE rate_limit_attempts.first_attempt_at
        END,
        locked_until = CASE
          WHEN rate_limit_attempts.first_attempt_at >= ${windowStartIso}
            AND rate_limit_attempts.attempts + 1 >= ${maxAttempts}
            THEN ${lockedUntilIso}
          WHEN rate_limit_attempts.first_attempt_at < ${windowStartIso}
            THEN NULL
          ELSE rate_limit_attempts.locked_until
        END,
        updated_at = ${nowIso}
      RETURNING attempts, first_attempt_at
    `)

    const entry = result.rows?.[0] as
      | { attempts: number; first_attempt_at: Date | string }
      | undefined
    const attempts = Number(entry?.attempts ?? 1)
    const firstAttempt = entry ? new Date(entry.first_attempt_at) : now

    if (attempts > maxAttempts) {
      return {
        limited: true,
        attempts,
        retryAfterMs: firstAttempt.getTime() + windowMs - now.getTime(),
      }
    }

    return { limited: false, attempts }
  } catch {
    // If database is unavailable, fail open (don't block legitimate users)
    return { limited: false, attempts: 0 }
  }
}

/**
 * Clear rate limit for a key (e.g., after successful login).
 */
export async function clearRateLimit(
  key: string,
  category: string
): Promise<void> {
  try {
    await db.execute(sql`
      DELETE FROM rate_limit_attempts
      WHERE key = ${key} AND category = ${category}
    `)
  } catch {
    // Fail silently
  }
}

/**
 * Clean up expired rate limit entries (call periodically).
 */
export async function cleanupRateLimits(): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000) // 24 hours ago
    await db.execute(sql`
      DELETE FROM rate_limit_attempts
      WHERE first_attempt_at < ${cutoff}
        AND (locked_until IS NULL OR locked_until < now())
    `)
  } catch {
    // Fail silently
  }
}

// Pre-configured rate limit configs
export const LOGIN_RATE_LIMIT: RateLimitConfig = {
  maxAttempts: 5,
  windowMs: 15 * 60 * 1000, // 15 minutes
  category: 'login',
}

export const RESET_PASSWORD_RATE_LIMIT: RateLimitConfig = {
  maxAttempts: 5,
  windowMs: 60 * 60 * 1000, // 1 hour
  category: 'reset_password',
}

// "Log out of all my devices" is a session-wide action of one person: a handful
// per quarter of an hour is enough for a human, and it keeps a stolen cookie from
// spinning the counter.
export const LOGOUT_ALL_RATE_LIMIT: RateLimitConfig = {
  maxAttempts: 5,
  windowMs: 15 * 60 * 1000, // 15 minutes
  category: 'logout_all',
}

// Ending the sessions of another person is an admin action of one actor inside one
// company: a handful per quarter of an hour is enough for a human, and a stolen
// cookie cannot spin the version of somebody else's row.
export const REVOKE_SESSIONS_RATE_LIMIT: RateLimitConfig = {
  maxAttempts: 5,
  windowMs: 15 * 60 * 1000, // 15 minutes
  category: 'revoke_sessions',
}

export const REGISTER_RATE_LIMIT: RateLimitConfig = {
  maxAttempts: 5,
  windowMs: 60 * 60 * 1000, // 1 hour
  category: 'register',
}

export const COUPON_VALIDATE_RATE_LIMIT: RateLimitConfig = {
  maxAttempts: 5,
  windowMs: 60 * 1000, // 1 minute
  category: 'coupon_validate',
}

export const CHECK_EMAIL_RATE_LIMIT: RateLimitConfig = {
  maxAttempts: 10,
  windowMs: 60 * 1000, // 1 minute
  category: 'check_email',
}

export const SEND_OTP_RATE_LIMIT: RateLimitConfig = {
  maxAttempts: 10,
  windowMs: 60 * 60 * 1000, // 1 hour
  category: 'send_otp',
}

// Public price pages are read by every visitor, so the limit is generous but present.
export const PUBLIC_PRICE_READ_RATE_LIMIT: RateLimitConfig = {
  maxAttempts: 120,
  windowMs: 60 * 1000, // 1 minute
  category: 'public_price_read',
}

export const CONTACT_RATE_LIMIT: RateLimitConfig = {
  maxAttempts: 3,
  windowMs: 60 * 60 * 1000, // 1 hour
  category: 'contact',
}
