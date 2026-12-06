import { NextRequest, NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { logError } from '@/lib/ai/error-logger'
import type { RateLimitConfig } from '@/lib/auth/rate-limit'
import { getClientIp } from '@/lib/http/client-ip'

/**
 * Rate limit for public read endpoints (price and plan pages).
 *
 * The limit is counted per client IP. When the IP cannot be resolved the request is
 * served without counting it, so visitors without a known IP do not share one bucket.
 * Returns a 429 response when the caller must be blocked, otherwise null.
 *
 * The counter is kept in one atomic statement, so parallel requests cannot lose a count.
 * The row is never locked: only the number of attempts inside the window matters.
 * On a database error the request is served anyway (fail open) and the error is logged.
 */
export async function limitPublicRead(
  request: NextRequest,
  config: RateLimitConfig
): Promise<NextResponse | null> {
  const ip = getClientIp((name) => request.headers.get(name))
  if (!ip) return null

  let attempts: number
  try {
    const result = await db.execute(sql`
      INSERT INTO rate_limit_attempts
        (key, category, attempts, first_attempt_at, locked_until, updated_at)
      VALUES
        (${ip}, ${config.category}, 1, now(), NULL, now())
      ON CONFLICT (key, category) DO UPDATE SET
        attempts = CASE
          WHEN rate_limit_attempts.first_attempt_at < now() - (${config.windowMs} * interval '1 millisecond')
            THEN 1
          ELSE rate_limit_attempts.attempts + 1
        END,
        first_attempt_at = CASE
          WHEN rate_limit_attempts.first_attempt_at < now() - (${config.windowMs} * interval '1 millisecond')
            THEN now()
          ELSE rate_limit_attempts.first_attempt_at
        END,
        locked_until = NULL,
        updated_at = now()
      RETURNING attempts
    `)

    const row = (result as unknown as { rows?: Array<{ attempts: number }> }).rows?.[0]
    attempts = Number(row?.attempts ?? 0)
  } catch (error) {
    // Fail open: a broken limiter must not stop the public pages.
    logError('public-read-limit', error, {
      method: 'GET',
      path: request.nextUrl?.pathname,
    })
    return null
  }

  if (attempts > config.maxAttempts) {
    return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }

  return null
}
