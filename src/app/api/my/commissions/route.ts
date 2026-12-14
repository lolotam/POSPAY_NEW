import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { commissions, commissionPayouts } from '@/lib/db/schema'
import { and, desc, eq, sql } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { requirePermission } from '@/lib/auth/roles'
import { validateSearchParams } from '@/lib/validation/helpers'
import { myCommissionsListSchema } from '@/lib/validation/schemas/hr'
import { requireNonSalonBusinessType } from '@/lib/commissions/salon-guard'

/**
 * The columns of the legacy answer of the self-service payouts.
 *
 * The rows of the answer are the legacy payouts alone, and the answer carries
 * the columns the legacy API always carried: the columns of the salon
 * statement never reach it, so a client that validates the shape of the answer
 * strictly does not meet a field it does not know (P2-8 of the review of the
 * station).
 */
const LEGACY_PAYOUT_COLUMNS = {
  id: commissionPayouts.id,
  tenantId: commissionPayouts.tenantId,
  payoutNo: commissionPayouts.payoutNo,
  userId: commissionPayouts.userId,
  periodStart: commissionPayouts.periodStart,
  periodEnd: commissionPayouts.periodEnd,
  totalAmount: commissionPayouts.totalAmount,
  commissionsCount: commissionPayouts.commissionsCount,
  status: commissionPayouts.status,
  paymentMethod: commissionPayouts.paymentMethod,
  paymentReference: commissionPayouts.paymentReference,
  paidAt: commissionPayouts.paidAt,
  paidBy: commissionPayouts.paidBy,
  approvedBy: commissionPayouts.approvedBy,
  approvedAt: commissionPayouts.approvedAt,
  notes: commissionPayouts.notes,
  createdBy: commissionPayouts.createdBy,
  createdAt: commissionPayouts.createdAt,
  salarySlipId: commissionPayouts.salarySlipId,
} as const

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewOwnCommissions')
    if (permError) return permError

    // The self-service shows the commissions and the payouts of the legacy
    // engine of the commissions. A salon runs the engine of the plans and the
    // statements, so the route answers 404 and never discloses that it
    // exists. The refusal comes after the refusal of the person (403) and
    // before the body of the request (400).
    const businessRefusal = requireNonSalonBusinessType(session.user.businessType)
    if (businessRefusal) return businessRefusal

    const parsed = validateSearchParams(request, myCommissionsListSchema)
    if (!parsed.success) return parsed.response
    const { page, pageSize, view } = parsed.data

    return await withTenant(session, async (db) => {
      if (view === 'payouts') {
        // Station 4.6: the self-service shows the legacy payouts only; a salon
        // commission statement is never part of it (tasks.md T012).
        const [{ count }] = await db
          .select({ count: sql<number>`count(*)` })
          .from(commissionPayouts)
          .where(and(
            eq(commissionPayouts.userId, session.user.id),
            eq(commissionPayouts.origin, 'legacy'),
          ))

        const total = Number(count)
        const totalPages = Math.ceil(total / pageSize)
        const offset = (page - 1) * pageSize

        const result = await db
          .select(LEGACY_PAYOUT_COLUMNS)
          .from(commissionPayouts)
          .where(and(
            eq(commissionPayouts.userId, session.user.id),
            eq(commissionPayouts.origin, 'legacy'),
          ))
          .orderBy(desc(commissionPayouts.createdAt))
          .limit(pageSize)
          .offset(offset)

        return NextResponse.json({
          data: result,
          pagination: { page, pageSize, total, totalPages },
        })
      }

      // Default: commissions
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(commissions)
        .where(eq(commissions.userId, session.user.id))

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      const result = await db.query.commissions.findMany({
        where: eq(commissions.userId, session.user.id),
        orderBy: (c, { desc: d }) => [d(c.createdAt)],
        limit: pageSize,
        offset,
      })

      return NextResponse.json({
        data: result,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    logError('api/my/commissions', error)
    return NextResponse.json({ error: 'Failed to fetch commissions' }, { status: 500 })
  }
}
