import { db } from '@/lib/db'
import { adminRateLimits } from '@/lib/db/schema'
import { and, eq, gte, sql } from 'drizzle-orm'
import { hashEmail } from './email-hash'
import { NextResponse } from 'next/server'

interface RateLimitConfig {
  windowMs: number     // Time window in milliseconds
  maxRequests: number  // Max requests per window
}

// Default: 30 requests per minute for admin endpoints
const DEFAULT_CONFIG: RateLimitConfig = {
  windowMs: 60 * 1000, // 1 minute
  maxRequests: 30,
}

// Stricter limit for sensitive operations
export const STRICT_LIMIT: RateLimitConfig = {
  windowMs: 60 * 1000, // 1 minute
  maxRequests: 10,
}

// Outbound mail relay: caps how many emails one admin can push through the system sender
export const SEND_EMAIL_LIMIT: RateLimitConfig = {
  windowMs: 60 * 60 * 1000, // 1 hour
  maxRequests: 30,
}

// Read endpoints are cheap but not free, so they get their own, looser limit.
export const READ_LIMIT: RateLimitConfig = {
  windowMs: 60 * 1000, // 1 minute
  maxRequests: 60,
}

// Very strict for login attempts
export const LOGIN_LIMIT: RateLimitConfig = {
  windowMs: 15 * 60 * 1000, // 15 minutes
  maxRequests: 5,
}

// Per email across all IPs. Wrong passwords no longer lock the account, so this is what stops a
// distributed guess at one admin's password; it answers 429 and never touches the account.
export const LOGIN_EMAIL_LIMIT: RateLimitConfig = {
  windowMs: 60 * 60 * 1000, // 1 hour
  maxRequests: 20,
}

interface RateLimitResult {
  success: boolean
  remaining: number
  resetAt: Date
}

// The key builders are the only place that knows the bucket-key format.
// The email is hashed so admin_rate_limits never stores it in the clear.
export { hashEmail }

export function loginRateLimitKey(email: string, clientIp: string | null): string {
  return `login:${hashEmail(email)}:${clientIp || 'unknown'}`
}

export function loginEmailRateLimitKey(email: string): string {
  return `login-email:${hashEmail(email)}`
}

export function adminRateLimitKey(superAdminId: string): string {
  return `admin:${superAdminId}`
}

/**
 * Check rate limit for a bucket (see the key builders above) and endpoint
 */
export async function checkRateLimit(
  bucketKey: string,
  endpoint: string,
  config: RateLimitConfig = DEFAULT_CONFIG
): Promise<RateLimitResult> {
  const windowStart = new Date(Date.now() - config.windowMs)

  // The read-modify-write below is serialised per (bucket, endpoint) with a transaction-scoped
  // advisory lock, so parallel requests cannot all read the same count and slip past the limit.
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${bucketKey} || '|' || ${endpoint}, 0))`)

    // Get current count for this bucket and endpoint within the window
    const existing = await tx.query.adminRateLimits.findFirst({
      where: and(
        eq(adminRateLimits.bucketKey, bucketKey),
        eq(adminRateLimits.endpoint, endpoint),
        gte(adminRateLimits.windowStart, windowStart)
      ),
    })

    if (existing) {
      // Increment existing counter
      const newCount = existing.requestCount + 1
      await tx.update(adminRateLimits)
        .set({ requestCount: newCount })
        .where(eq(adminRateLimits.id, existing.id))

      const resetAt = new Date(existing.windowStart.getTime() + config.windowMs)

      return {
        success: newCount <= config.maxRequests,
        remaining: Math.max(0, config.maxRequests - newCount),
        resetAt,
      }
    }

    // Create new rate limit entry
    const now = new Date()
    await tx.insert(adminRateLimits).values({
      bucketKey,
      endpoint,
      requestCount: 1,
      windowStart: now,
    })

    return {
      success: true,
      remaining: config.maxRequests - 1,
      resetAt: new Date(now.getTime() + config.windowMs),
    }
  })
}

/**
 * Create a rate-limited response with proper headers
 */
export function rateLimitExceeded(result: RateLimitResult): NextResponse {
  return NextResponse.json(
    { error: 'Too many requests. Please try again later.' },
    {
      status: 429,
      headers: {
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': result.resetAt.toISOString(),
        'Retry-After': Math.ceil((result.resetAt.getTime() - Date.now()) / 1000).toString(),
      },
    }
  )
}

/**
 * Middleware helper - returns error response if rate limited, null if OK
 */
export async function withRateLimit(
  bucketKey: string,
  endpoint: string,
  config?: RateLimitConfig
): Promise<NextResponse | null> {
  const result = await checkRateLimit(bucketKey, endpoint, config)
  if (!result.success) {
    return rateLimitExceeded(result)
  }
  return null
}

/**
 * Clean up old rate limit entries (run periodically)
 */
export async function cleanupRateLimits(): Promise<void> {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000)
  await db.delete(adminRateLimits)
    .where(sql`${adminRateLimits.windowStart} < ${oneHourAgo}`)
}
