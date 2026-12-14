import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { commissions, users } from '@/lib/db/schema'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { requireNonSalonBusinessType } from '@/lib/commissions/salon-guard'
import { logError } from '@/lib/ai/error-logger'

/**
 * GET /api/commission-payouts/options — the employee picker of the payout
 * screen.
 *
 * The staff directory answers the ACTIVE staff of the company, so a person who
 * was deactivated could never be paid the commissions that were approved for
 * them. This route answers the people a payout may be created for: every user
 * of the company, active or not, who holds at least one approved commission
 * that no payout has taken yet.
 *
 * The answer carries the id and the name, and nothing else. The permission is
 * the one of the payout itself: Manage Commissions.
 *
 * The read belongs to the tenant of the session: both queries filter on that
 * tenant and run inside the tenant transaction.
 */
export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const tenantId = session.user.tenantId

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const permError = requirePermission(session, 'manageCommissions')
      if (permError) return permError

      // The legacy engine of the commissions does not belong to a salon: the
      // refusal of the business type comes after the refusals of the person
      // (403) and before the body of the request (400).
      const businessRefusal = requireNonSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      const owing = await db
        .selectDistinct({ userId: commissions.userId })
        .from(commissions)
        .where(
          and(
            eq(commissions.tenantId, tenantId),
            eq(commissions.status, 'approved'),
            isNull(commissions.payoutId)
          )
        )

      const userIds = owing.map((row) => row.userId)
      if (userIds.length === 0) return NextResponse.json([])

      const rows = await db
        .select({ id: users.id, name: users.fullName })
        .from(users)
        .where(and(eq(users.tenantId, tenantId), inArray(users.id, userIds)))
        .orderBy(asc(users.fullName))

      return NextResponse.json(rows)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-payouts/options', error)
    return NextResponse.json({ error: 'Failed to fetch payout options' }, { status: 500 })
  }
}
