import { NextResponse } from 'next/server'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { accounts, tenants, subscriptions, billingInvoices } from '@/lib/db/schema'
import { eq, and, desc } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { getVolumeDiscountPercentAsync, getVolumeDiscountTiers } from '@/lib/billing/settings'
import { getCurrentPlanPrice } from '@/lib/billing/plan'
import { isFreeSubscription } from '@/lib/billing/pricing'

// GET /api/account/billing - Get billing summary with volume discount
export async function GET() {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Get user's currency
    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, session.user.accountId),
    })
    const userCurrency = account?.currency || PLATFORM_BILLING_CURRENCY

    // Get all active companies where user is the billing account
    const companies = await db
      .select({
        tenant: tenants,
        subscription: subscriptions,
      })
      .from(subscriptions)
      .innerJoin(tenants, eq(subscriptions.tenantId, tenants.id))
      .where(
        and(
          eq(subscriptions.billingAccountId, session.user.accountId),
          eq(tenants.status, 'active')
        )
      )

    // Calculate billing
    const activeCompanies = companies.filter(c =>
      c.subscription.status === 'active' || c.subscription.status === 'trial'
    )

    const companyCount = activeCompanies.length
    const discountPercent = await getVolumeDiscountPercentAsync(companyCount)

    // One yearly plan only: every company is billed the current yearly price.
    // The paid snapshot is history: it says what was paid for, not what is due now.
    const planPrice = await getCurrentPlanPrice()
    const yearlyPrice = Number(planPrice.amount)

    const lineItems = activeCompanies.map(c => {
      const isFree = isFreeSubscription({
        status: c.subscription.status,
        subscribedPriceYearly: c.subscription.subscribedPriceYearly,
      })

      return {
        tenantId: c.tenant.id,
        tenantName: c.tenant.name,
        planName: 'Standard',
        priceYearly: yearlyPrice,
        planCurrency: planPrice.currency || PLATFORM_BILLING_CURRENCY,
        status: c.subscription.status,
        isFree,
        trialEndsAt: c.subscription.trialEndsAt,
      }
    })

    // Calculate subtotal (free subscriptions are not billed)
    const subtotal = lineItems
      .filter(item => !item.isFree)
      .reduce((sum, item) => sum + item.priceYearly, 0)

    const discount = subtotal * (discountPercent / 100)
    const total = subtotal - discount

    // Get recent invoices
    const recentInvoices = await db
      .select()
      .from(billingInvoices)
      .where(eq(billingInvoices.accountId, session.user.accountId))
      .orderBy(desc(billingInvoices.createdAt))
      .limit(10)

    return NextResponse.json({
      summary: {
        companyCount,
        discountPercent,
        subtotal,
        discount,
        total,
        currency: PLATFORM_BILLING_CURRENCY,
      },
      lineItems,
      userCurrency,
      discountTiers: (await getVolumeDiscountTiers()).map(t => ({
        minCompanies: t.min,
        discount: t.percent,
      })),
      recentInvoices: recentInvoices.map(inv => ({
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        periodStart: inv.periodStart,
        periodEnd: inv.periodEnd,
        subtotal: inv.subtotal,
        volumeDiscount: inv.volumeDiscount,
        total: inv.total,
        status: inv.status,
        paidAt: inv.paidAt,
      })),
    })
  } catch (error) {
    logError('api/account/billing', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
