import { NextRequest, NextResponse } from 'next/server'
import { desc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { planPriceHistory } from '@/lib/db/schema'
import { adminAudit, withRateLimit, adminRateLimitKey, STRICT_LIMIT, READ_LIMIT, validateAdminSession } from '@/lib/admin'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { sysUpdatePlanSchema } from '@/lib/validation/schemas/sys-control'
import { getCurrentPlan, PlanChangedError, updatePlan } from '@/lib/billing/plan'
import { invalidateAllStorageCache } from '@/lib/db/storage-quota'

const BYTES_PER_GB = 1024 ** 3

// GET /api/sys-control/plan - Get the current plan and last 20 history rows
export async function GET() {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    const rateLimited = await withRateLimit(
      adminRateLimitKey(session.superAdminId),
      '/api/sys-control/plan:read',
      READ_LIMIT
    )
    if (rateLimited) return rateLimited

    const plan = await getCurrentPlan()
    const history = await db
      .select({
        id: planPriceHistory.id,
        planId: planPriceHistory.planId,
        field: planPriceHistory.field,
        oldValue: planPriceHistory.oldValue,
        newValue: planPriceHistory.newValue,
        changedBy: planPriceHistory.changedBy,
        changedAt: planPriceHistory.changedAt,
      })
      .from(planPriceHistory)
      .where(eq(planPriceHistory.planId, plan.id))
      .orderBy(desc(planPriceHistory.changedAt), desc(planPriceHistory.id))
      .limit(20)

    return NextResponse.json({ plan, history })
  } catch (error) {
    logError('api/sys-control/plan', error)
    return NextResponse.json({ error: 'Failed to fetch plan', code: 'PLAN_FETCH_FAILED' }, { status: 500 })
  }
}

// PUT /api/sys-control/plan - Update yearly price and/or default file storage cap
export async function PUT(request: NextRequest) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    const rateLimited = await withRateLimit(
      adminRateLimitKey(session.superAdminId),
      '/api/sys-control/plan',
      STRICT_LIMIT
    )
    if (rateLimited) return rateLimited

    const bodyClone = request.clone()
    const parsed = await validateBody(request, sysUpdatePlanSchema, { keepNulls: true })
    if (!parsed.success) return parsed.response

    const rawBody = await bodyClone.json().catch(() => null)
    if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
      const emptyFields = Object.entries(rawBody as Record<string, unknown>)
        .filter(([, value]) => value === '')
        .map(([field]) => ({ field, message: `${field} must not be empty` }))
      if (emptyFields.length > 0) {
        return NextResponse.json(
          { error: 'Validation failed', code: 'VALIDATION_FAILED', details: emptyFields },
          { status: 400 }
        )
      }
    }

    const { priceYearly, fileStorageCapGb, expectedVersion } = parsed.data
    const fileStorageCapBytes =
      fileStorageCapGb !== undefined ? Math.round(fileStorageCapGb * BYTES_PER_GB) : undefined

    const updated = await updatePlan({
      priceYearly,
      fileStorageCapBytes,
      changedBy: session.superAdminId,
      expectedVersion,
    })

    if (fileStorageCapBytes !== undefined) {
      invalidateAllStorageCache()
    }

    await adminAudit.update(session.superAdminId, 'subscription_plan', updated.id, {
      ...(priceYearly !== undefined ? { priceYearly: updated.priceYearly } : {}),
      ...(fileStorageCapBytes !== undefined ? { fileStorageCapBytes: updated.fileStorageCapBytes } : {}),
    })

    return NextResponse.json(updated)
  } catch (error) {
    if (error instanceof PlanChangedError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 409 }
      )
    }
    logError('api/sys-control/plan', error)
    return NextResponse.json({ error: 'Failed to update plan', code: 'PLAN_UPDATE_FAILED' }, { status: 500 })
  }
}
