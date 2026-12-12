import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { db, withTenant } from '@/lib/db'
import { tenants, users, setupProgress } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { systemTenant } from '@/lib/db/system-tenant'
import { errorResponse } from '@/lib/errors/response'

export async function DELETE(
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

    // Verify user has access to this tenant and is owner
    const userRecord = await withTenant(systemTenant(tenant.id, 'the company setup wizard has no company session'), async (tdb) => {
      return tdb.query.users.findFirst({
        where: and(
          eq(users.id, session.user.id),
          eq(users.tenantId, tenant.id),
          eq(users.isActive, true),
          eq(users.role, 'owner')
        ),
      })
    })

    if (!userRecord) {
      return errorResponse(
        request,
        { error: 'Only the business owner can reset setup' },
        { status: 403, issue: { code: 'SETUP_OWNER_REQUIRED' } }
      )
    }

    // Check if setup is already completed
    if (tenant.setupCompletedAt) {
      return errorResponse(
        request,
        { error: 'Cannot reset setup after it has been completed' },
        { status: 400, issue: { code: 'SETUP_ALREADY_COMPLETED' } }
      )
    }

    // Delete all setup progress entries for this tenant (uses withTenant for RLS)
    const result = await withTenant(systemTenant(tenant.id, 'the company setup wizard has no company session'), async (tdb) => {
      return tdb.delete(setupProgress)
        .where(eq(setupProgress.tenantId, tenant.id))
        .returning()
    })

    return NextResponse.json({
      success: true,
      deletedCount: result.length,
    })
  } catch (error) {
    console.error('Failed to reset setup progress:', error)
    return errorResponse(
      request,
      { error: 'Failed to reset setup progress' },
      { status: 500, issue: { code: 'SETUP_RESET_FAILED' } }
    )
  }
}
