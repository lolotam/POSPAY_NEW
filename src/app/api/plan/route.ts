import { NextResponse } from 'next/server'
import { getCurrentPlan } from '@/lib/billing/plan'
import { logError } from '@/lib/ai/error-logger'

export const dynamic = 'force-dynamic'

// GET /api/plan - Public read of the current yearly subscription plan
export async function GET() {
  try {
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
