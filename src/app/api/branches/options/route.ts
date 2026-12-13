import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { hasPermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { branches } from '@/lib/db/schema'
import { and, asc, desc, eq } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { branchFilter, scopeOf } from '@/lib/branches/scope'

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
export async function GET(request?: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const tenantId = session.user.tenantId

    // The switcher is shown to the users who read the reports and to the
    // users who work on the register: one of the two permissions is enough.
    const customRoleId = (session.user as Record<string, unknown>).customRoleId as
      | string
      | undefined
    const includeInactive = request?.nextUrl.searchParams.get('includeInactive') === 'true'
    const canReadBranches =
      hasPermission(session.user.role, 'viewReports', tenantId, customRoleId) ||
      hasPermission(session.user.role, 'managePOS', tenantId, customRoleId) ||
      (includeInactive && hasPermission(session.user.role, 'createSales', tenantId, customRoleId))
    if (!canReadBranches) {
      return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition F (Carbon finding 8): the switcher of the
      // header lists the branches the person may act in, like GET /api/branches.
      // A branch outside the scope would answer 403 on every report anyway.
      const branchCondition = branchFilter(scopeOf(session), branches.id)

      // The register reads the branches that are closed as well (review round
      // 2, P2-10): the receipt of a sale of a branch that was closed prints
      // the day and the hour of that branch, and the zone of a closed branch
      // is not in the list of the switcher.
      const rows = await db
        .select({
          id: branches.id,
          name: branches.name,
          nameAr: branches.nameAr,
          code: branches.code,
          // The zone of the branch travels with it (station 2.7d, review round
          // 1, P2-8): the receipt of a sale prints the day and the hour of the
          // branch the sale happened at, so the register has to know the zone of
          // its branches.
          timezone: branches.timezone,
          isDefault: branches.isDefault,
        })
        .from(branches)
        .where(and(
          eq(branches.tenantId, tenantId),
          includeInactive ? undefined : eq(branches.isActive, true),
          branchCondition,
        ))
        .orderBy(desc(branches.isDefault), asc(branches.name), asc(branches.id))

      return NextResponse.json(rows)
    })
  } catch (error) {
    logError('api/branches/options', error)
    return NextResponse.json({ error: 'Failed to fetch branches' }, { status: 500 })
  }
}
