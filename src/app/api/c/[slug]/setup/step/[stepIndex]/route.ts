import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { db, withTenant } from '@/lib/db'
import { tenants, users, setupProgress } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { sql } from 'drizzle-orm'
import { validateBody } from '@/lib/validation/helpers'
import { setupStepSchema } from '@/lib/validation/schemas/settings'
import { requireQuota } from '@/lib/db/storage-quota'
import { systemTenant } from '@/lib/db/system-tenant'
import { errorResponse } from '@/lib/errors/response'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; stepIndex: string }> }
) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return errorResponse(request, { error: 'Unauthorized' }, { status: 401, issue: { code: 'UNAUTHORIZED' } })
    }

    const { slug, stepIndex } = await params
    const stepIndexNum = parseInt(stepIndex, 10)

    if (isNaN(stepIndexNum) || stepIndexNum < 0 || stepIndexNum > 7) {
      return errorResponse(request, { error: 'Invalid step index' }, { status: 400, issue: { code: 'SETUP_STEP_INVALID' } })
    }

    const parsed = await validateBody(request, setupStepSchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data

    // Find tenant (tenants table has no RLS)
    const tenant = await db.query.tenants.findFirst({
      where: eq(tenants.slug, slug),
    })

    if (!tenant) {
      return errorResponse(request, { error: 'Company not found' }, { status: 404, issue: { code: 'SETUP_COMPANY_NOT_FOUND' } })
    }

    // Verify user has access to this tenant
    const userRecord = await withTenant(systemTenant(tenant.id, 'the company setup wizard has no company session'), async (tdb) => {
      return tdb.query.users.findFirst({
        where: and(
          eq(users.id, session.user.id),
          eq(users.tenantId, tenant.id),
          eq(users.isActive, true)
        ),
      })
    })

    if (!userRecord) {
      return errorResponse(request, { error: 'No access to this company' }, { status: 403, issue: { code: 'SETUP_ACCESS_DENIED' } })
    }

    // Only allow owners to save setup progress
    if (userRecord.role !== 'owner') {
      return errorResponse(
        request,
        { error: 'Only the business owner can save setup progress' },
        { status: 403, issue: { code: 'SETUP_OWNER_REQUIRED' } }
      )
    }

    // Check if setup is already completed
    if (tenant.setupCompletedAt) {
      return errorResponse(request, { error: 'Setup already completed' }, { status: 400, issue: { code: 'SETUP_ALREADY_COMPLETED' } })
    }

    // Check storage quota. The quota response keeps its own body (the reason,
    // the code and the kind of quota) and gains the descriptor of the
    // contract, so a client of the new representation reads the code instead
    // of the sentence of the server.
    const quotaError = await requireQuota(tenant.id, 'standard')
    if (quotaError) {
      const quotaBody = await quotaError.json().catch(() => ({
        error: 'Storage quota exceeded. Please upgrade your plan.',
        code: 'STORAGE_LIMIT',
        quotaType: 'standard',
      }))
      return errorResponse(request, quotaBody as Record<string, unknown>, {
        status: quotaError.status,
        issue: { code: 'STORAGE_LIMIT' },
      })
    }

    const data = body.data && typeof body.data === 'object' ? body.data : {}
    const markAsCompleted = body.completed

    // Upsert the setup progress entry (uses withTenant for RLS context)
    const progress = await withTenant(systemTenant(tenant.id, 'the company setup wizard has no company session'), async (tdb) => {
      const [row] = await tdb
        .insert(setupProgress)
        .values({
          tenantId: tenant.id,
          stepIndex: stepIndexNum,
          data: data,
          completedAt: markAsCompleted ? new Date() : null,
          createdAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .onConflictDoUpdate({
          target: [setupProgress.tenantId, setupProgress.stepIndex],
          set: {
            data: data,
            completedAt: markAsCompleted ? new Date() : sql`${setupProgress.completedAt}`,
            updatedAt: sql`now()`,
          },
        })
        .returning()
      return row
    })

    return NextResponse.json({
      success: true,
      stepIndex: progress.stepIndex,
      completedAt: progress.completedAt,
    })
  } catch (error) {
    console.error('Failed to save setup step:', error)
    return errorResponse(
      request,
      { error: 'Failed to save setup step' },
      { status: 500, issue: { code: 'SETUP_SAVE_FAILED' } }
    )
  }
}
