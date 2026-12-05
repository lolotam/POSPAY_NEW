import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { subscriptions } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'

// GET /api/company/subscription - Get current company's subscription status
export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Execute with RLS tenant context
    return await withTenant(session.user.tenantId, async (tenantDb) => {
      // Get subscription (subscriptions has no RLS, so filter by tenant explicitly)
      const subscription = await tenantDb.query.subscriptions.findFirst({
        where: eq(subscriptions.tenantId, session.user.tenantId),
      })

      if (!subscription) {
        return NextResponse.json({ error: 'Subscription not found' }, { status: 404 })
      }

      return NextResponse.json({
        status: subscription.status,
        trialEndsAt: subscription.trialEndsAt,
        currentPeriodEnd: subscription.currentPeriodEnd,
        planName: 'Standard',
        cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      })
    })
  } catch (error) {
    logError('api/company/subscription', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
