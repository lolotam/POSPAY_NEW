import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { and, asc, eq } from 'drizzle-orm'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { logError } from '@/lib/ai/error-logger'

/**
 * GET /api/commission-plans/staff-options — the staff picker of the
 * commission screens.
 *
 * The commission screens write a version of a plan for a staff member, and
 * the staff picker of those screens used to read the staff directory of the
 * company. That directory answers the people who may be administered, so it
 * asks for the permission of the administration (manageUsers) and the person
 * who writes the commissions (sales_manager) was refused with a 403 and saw
 * an empty picker.
 *
 * This route answers the same names with the permission of the commissions
 * (manageCommissions) and with the names alone: the id and the name of the
 * active staff of the company, nothing else. The company is the scope of the
 * screen: a commission plan carries no branch, so a branch-limited person is
 * refused before any read (B7, OD-3).
 *
 * The read belongs to the tenant of the session: the query filters on that
 * tenant and runs inside the tenant transaction.
 */
export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageCommissions')
    if (permError) return permError

    const tenantId = session.user.tenantId

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen.
      requireCompanyScreen(scopeOf(session))

      // The plans are the commission engine of the salon: a company of
      // another business type gets 404, so the route does not disclose that
      // it exists. The refusal comes after the refusals of the person (403)
      // and before the body of the request (400).
      const businessRefusal = requireSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      // The company of the rows is named in the read, and not only in the
      // RLS: a reader of another company never sees a staff member.
      const rows = await db
        .select({ id: users.id, fullName: users.fullName })
        .from(users)
        .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true)))
        .orderBy(asc(users.fullName))

      return NextResponse.json(rows)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-plans/staff-options', error)
    return NextResponse.json({ error: 'Failed to fetch the staff options' }, { status: 500 })
  }
}
