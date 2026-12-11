import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { db, withTenant } from '@/lib/db'
import { tenants, users, setupProgress } from '@/lib/db/schema'
import { eq, and, desc } from 'drizzle-orm'
import { systemTenant } from '@/lib/db/system-tenant'
import { errorResponse } from '@/lib/errors/response'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return errorResponse(request, { error: 'Unauthorized' }, { status: 401, issue: { code: 'UNAUTHORIZED' } })
    }

    const { slug } = await params

    // Find tenant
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

    // Get all setup progress entries for this tenant (uses withTenant for RLS)
    const progressEntries = await withTenant(systemTenant(tenant.id, 'the company setup wizard has no company session'), async (tdb) => {
      return tdb.query.setupProgress.findMany({
        where: eq(setupProgress.tenantId, tenant.id),
        orderBy: [desc(setupProgress.stepIndex)],
      })
    })

    // Find the latest completed step, or fall back to highest saved step
    const latestCompletedStep = progressEntries
      .filter(entry => entry.completedAt !== null)
      .sort((a, b) => b.stepIndex - a.stepIndex)[0]

    // Find the most recent saved data (highest step index, regardless of completion)
    const latestSavedData = progressEntries[0]

    // Use completed step if available, otherwise use highest saved step index
    const currentStep = latestCompletedStep?.stepIndex
      ?? (latestSavedData ? latestSavedData.stepIndex : -1)

    return NextResponse.json({
      currentStep,
      data: latestSavedData?.data ?? {},
      completedAt: tenant.setupCompletedAt,
    })
  } catch (error) {
    console.error('Failed to load setup progress:', error)
    return errorResponse(
      request,
      { error: 'Failed to load setup progress' },
      { status: 500, issue: { code: 'SETUP_LOAD_FAILED' } }
    )
  }
}
