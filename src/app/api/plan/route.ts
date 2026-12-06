import { NextRequest, NextResponse } from 'next/server'
import { getCurrentPlan } from '@/lib/billing/plan'
import { logError } from '@/lib/ai/error-logger'
import { PUBLIC_PRICE_READ_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { limitPublicRead } from '@/lib/auth/public-read-limit'

export const dynamic = 'force-dynamic'

// GET /api/plan - Public read of the current yearly subscription plan
export async function GET(request: NextRequest) {
  try {
    // Rate limit by IP, the plan price is public but the read still costs a query.
    const limited = await limitPublicRead(request, PUBLIC_PRICE_READ_RATE_LIMIT)
    if (limited) return limited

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
