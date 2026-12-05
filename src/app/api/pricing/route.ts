import { NextRequest, NextResponse } from 'next/server'
import { convertCurrencyAmount } from '@/lib/utils/currency'
import { logError } from '@/lib/ai/error-logger'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { getCurrentPlan } from '@/lib/billing/plan'
import { checkRateLimit, recordRateLimitAttempt, PUBLIC_PRICE_READ_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { getClientIp } from '@/lib/http/client-ip'

// GET /api/pricing?currency=USD - Get the single subscription plan with optional currency conversion
export async function GET(request: NextRequest) {
  try {
    // Rate limit by IP, the price list is public but the read still costs a query.
    const ip = getClientIp((name) => request.headers.get(name)) || 'unknown'
    const rateLimitResult = await checkRateLimit(ip, PUBLIC_PRICE_READ_RATE_LIMIT)
    if (rateLimitResult.limited) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 })
    }

    await recordRateLimitAttempt(ip, PUBLIC_PRICE_READ_RATE_LIMIT)

    const targetCurrency = request.nextUrl.searchParams.get('currency') || PLATFORM_BILLING_CURRENCY

    const plan = await getCurrentPlan()

    const priceYearly = Number(plan.priceYearly)

    let convertedYearly = priceYearly
    // When a conversion fails the base price is returned, so it must keep the base label.
    let convertedCurrency = PLATFORM_BILLING_CURRENCY

    if (targetCurrency !== PLATFORM_BILLING_CURRENCY && priceYearly > 0) {
      const cy = await convertCurrencyAmount(priceYearly, PLATFORM_BILLING_CURRENCY, targetCurrency)
      if (cy !== null) {
        convertedYearly = cy
        convertedCurrency = targetCurrency
      }
    }

    return NextResponse.json({
      plan: {
        id: plan.id,
        name: 'standard',
        displayName: 'Standard',
        priceBase: {
          yearly: priceYearly,
        },
        priceConverted: {
          yearly: convertedYearly,
          currency: convertedCurrency,
        },
        fileStorageCapBytes: plan.fileStorageCapBytes,
      },
      baseCurrency: PLATFORM_BILLING_CURRENCY,
      // The requested currency only when the plan price was converted into it
      displayCurrency: convertedCurrency,
    })
  } catch (error) {
    logError('api/pricing', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
