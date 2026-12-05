import { NextRequest, NextResponse } from 'next/server'
import { headers } from 'next/headers'
import { getCurrentPlan } from '@/lib/billing/plan'
import { logError } from '@/lib/ai/error-logger'
import { checkRateLimit, recordRateLimitAttempt, PUBLIC_PRICE_READ_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { getClientIp } from '@/lib/http/client-ip'

export const dynamic = 'force-dynamic'

// The client IP behind the proxies. The request headers come first, then the request headers of
// the server, so the limiter still works when the route is called without a request object.
async function resolveClientIp(request?: NextRequest): Promise<string> {
  const fromRequest = request ? getClientIp((name) => request.headers.get(name)) : null
  if (fromRequest) return fromRequest

  const headerList = await headers()
  return getClientIp((name) => headerList.get(name)) || 'unknown'
}

// GET /api/plan - Public read of the current yearly subscription plan
export async function GET(request?: NextRequest) {
  try {
    // Rate limit by IP, the plan price is public but the read still costs a query.
    const ip = await resolveClientIp(request)
    const rateLimitResult = await checkRateLimit(ip, PUBLIC_PRICE_READ_RATE_LIMIT)
    if (rateLimitResult.limited) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 })
    }

    await recordRateLimitAttempt(ip, PUBLIC_PRICE_READ_RATE_LIMIT)

    const plan = await getCurrentPlan()
    return NextResponse.json(
      {
        priceYearly: plan.priceYearly,
        currency: plan.currency,
        fileStorageCapBytes: plan.fileStorageCapBytes,
      },
      {
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    )
  } catch (error) {
    logError('api/plan', error)
    return NextResponse.json({ error: 'Failed to load plan' }, { status: 500 })
  }
}
