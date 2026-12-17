import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { subscriptions, tenantUsage } from '@/lib/db/schema'
import { eq, desc } from 'drizzle-orm'
import { validateAdminSession } from '@/lib/admin'
import { logError } from '@/lib/ai/error-logger'
import { getCurrentPlan } from '@/lib/billing/plan'

export async function GET(request: NextRequest) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status') || 'all'
    const includeUsage = searchParams.get('includeUsage') === 'true'

    const whereClause = status !== 'all'
      ? eq(subscriptions.status, status as 'trial' | 'active' | 'past_due' | 'cancelled' | 'locked')
      : undefined

    const allSubscriptions = await db.query.subscriptions.findMany({
      where: whereClause,
      with: {
        tenant: true,
        billingAccount: { columns: { id: true, email: true, fullName: true } },
      },
      orderBy: [desc(subscriptions.createdAt)],
    })

    const currentPlan = await getCurrentPlan()
    const planSummary = {
      id: currentPlan.id,
      name: 'standard',
      displayName: 'Standard',
      priceYearly: currentPlan.priceYearly,
      currency: currentPlan.currency,
      fileStorageCapBytes: currentPlan.fileStorageCapBytes,
    }

    // Optionally include usage data for each subscription
    if (includeUsage) {
      const subsWithUsage = await Promise.all(
        allSubscriptions.map(async (sub) => {
          const usage = await db.query.tenantUsage.findFirst({
            where: eq(tenantUsage.tenantId, sub.tenantId),
          })
          return {
            ...sub,
            plan: planSummary,
            usage: usage ? {
              storageBytes: Number(usage.storageBytes),
              fileStorageBytes: Number(usage.fileStorageBytes),
            } : null,
          }
        })
      )
      return NextResponse.json(subsWithUsage)
    }

    return NextResponse.json(allSubscriptions.map((sub) => ({ ...sub, plan: planSummary })))
  } catch (error) {
    logError('api/sys-control/subscriptions', error)
    return NextResponse.json({ error: 'Failed to fetch subscriptions' }, { status: 500 })
  }
}
