import { NextRequest, NextResponse } from 'next/server'
import { checkRateLimit, recordRateLimitAttempt, type RateLimitConfig } from '@/lib/auth/rate-limit'
import { getClientIp } from '@/lib/http/client-ip'

/**
 * Rate limit for public read endpoints (price and plan pages).
 *
 * The limit is counted per client IP. When the IP cannot be resolved the request is
 * served without counting it, so visitors without a known IP do not share one bucket.
 * Returns a 429 response when the caller must be blocked, otherwise null.
 */
export async function limitPublicRead(
  request: NextRequest,
  config: RateLimitConfig
): Promise<NextResponse | null> {
  const ip = getClientIp((name) => request.headers.get(name))
  if (!ip) return null

  const rateLimitResult = await checkRateLimit(ip, config)
  if (rateLimitResult.limited) {
    return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }

  await recordRateLimitAttempt(ip, config)

  return null
}
