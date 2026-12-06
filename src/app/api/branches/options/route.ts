import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { branches } from '@/lib/db/schema'
import { and, asc, desc, eq } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'

/**
 * The active branches of the company, for the branch switcher of the header.
 *
 * The route is read only and gives the name of the branches only. The
 * switcher is shown to the users who read the reports, and not only to the
 * owner who manages the branches, so it cannot read the management route
 * (GET /api/branches), which is reserved to the owner.
 *
 * Every query filters on the tenant (WSR-012), so a branch of another company
 * is never in the list.
 */
export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewReports')
    if (permError) return permError

    const tenantId = session.user.tenantId

    return await withTenant(tenantId, async (db) => {
      const rows = await db
        .select({
          id: branches.id,
          name: branches.name,
          nameAr: branches.nameAr,
          code: branches.code,
          isDefault: branches.isDefault,
        })
        .from(branches)
        .where(and(eq(branches.tenantId, tenantId), eq(branches.isActive, true)))
        .orderBy(desc(branches.isDefault), asc(branches.name), asc(branches.id))

      return NextResponse.json(rows)
    })
  } catch (error) {
    logError('api/branches/options', error)
    return NextResponse.json({ error: 'Failed to fetch branches' }, { status: 500 })
  }
}
