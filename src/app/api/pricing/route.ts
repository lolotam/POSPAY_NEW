import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { pricingTiers } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { convertCurrencyAmount } from '@/lib/utils/currency'
import { logError } from '@/lib/ai/error-logger'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

// GET /api/pricing?currency=USD - Get pricing tiers with optional currency conversion
export async function GET(request: NextRequest) {
  try {
    const targetCurrency = request.nextUrl.searchParams.get('currency') || PLATFORM_BILLING_CURRENCY

    const tiers = await db.query.pricingTiers.findMany({
      where: eq(pricingTiers.isActive, true),
      orderBy: (t, { asc }) => [asc(t.sortOrder)],
    })

    const tiersWithConversion = await Promise.all(
      tiers.map(async (tier) => {
        const priceMonthly = Number(tier.priceMonthly)
        const priceYearly = Number(tier.priceYearly)

        let convertedMonthly = priceMonthly
        let convertedYearly = priceYearly
        // When a conversion fails the base price is returned, so it must keep the base label.
        let convertedCurrency = PLATFORM_BILLING_CURRENCY

        if (targetCurrency !== PLATFORM_BILLING_CURRENCY && priceMonthly > 0) {
          const cm = await convertCurrencyAmount(priceMonthly, PLATFORM_BILLING_CURRENCY, targetCurrency)
          const cy = await convertCurrencyAmount(priceYearly, PLATFORM_BILLING_CURRENCY, targetCurrency)
          if (cm !== null && cy !== null) {
            convertedMonthly = cm
            convertedYearly = cy
            convertedCurrency = targetCurrency
          }
        }

        return {
          id: tier.id,
          name: tier.name,
          displayName: tier.displayName,
          priceBase: {
            monthly: priceMonthly,
            yearly: priceYearly,
          },
          priceConverted: {
            monthly: convertedMonthly,
            yearly: convertedYearly,
            currency: convertedCurrency,
          },
          maxDatabaseBytes: tier.maxDatabaseBytes,
          maxFileStorageBytes: tier.maxFileStorageBytes,
          features: tier.features,
        }
      })
    )

    return NextResponse.json({
      tiers: tiersWithConversion,
      baseCurrency: PLATFORM_BILLING_CURRENCY,
      // The requested currency only when every paid tier was converted into it
      displayCurrency: tiersWithConversion
        .filter((t) => t.priceBase.monthly > 0)
        .every((t) => t.priceConverted.currency === targetCurrency)
        ? targetCurrency
        : PLATFORM_BILLING_CURRENCY,
    })
  } catch (error) {
    logError('api/pricing', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
