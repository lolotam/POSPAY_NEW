import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { resolveBranchFilter } from '@/lib/branches'
import { posClosingEntries, posClosingReconciliation } from '@/lib/db/schema'
import { eq, desc, and, inArray, sql } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { validateSearchParams } from '@/lib/validation'
import { posClosingListSchema } from '@/lib/validation/schemas/pos'
import { subMoney, sumMoney } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'

// GET list of closing entries
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'managePOS')
    if (permError) return permError

    const parsed = validateSearchParams(request, posClosingListSchema)
    if (!parsed.success) return parsed.response
    const { status, userId, page, pageSize } = parsed.data
    // The branch filter of the shift report (station 1.8). An absent value
    // and "all" mean every branch.
    const branchParam =
      parsed.data.branchId === 'all' || parsed.data.branchId === ''
        ? null
        : parsed.data.branchId

    return await withTenant(session, async (db) => {
      // Station 1.9b (B4): the branch filter of the list is the scope of the
      // person. The scope is a required argument, never an optional one.
      const branch = await resolveBranchFilter(
        db,
        session.user.tenantId,
        branchParam,
        scopeOf(session)
      )
      if (!branch.ok) {
        return NextResponse.json(
          { error: branch.error, ...(branch.reason ? { reason: branch.reason } : {}) },
          { status: branch.status ?? 400 }
        )
      }
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Build where clause
      //
      // The tenant is explicit on every query (WSR-012): the rows of another
      // company never come out of this route, not even in the count of the
      // pages.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let where: any = eq(posClosingEntries.tenantId, session.user.tenantId)
      if (status) {
        where = and(where, eq(posClosingEntries.status, status as 'draft' | 'submitted' | 'cancelled'))
      }
      if (userId) {
        where = and(where, eq(posClosingEntries.userId, userId))
      }
      if (branch.branchIds) {
        // The branch the shift was closed at (station 1.8). The filter is the
        // scope of the person: a scoped person sees the closings of their own
        // branches, and never a branch outside their scope.
        where = and(where, inArray(posClosingEntries.branchId, branch.branchIds))
      }

      const entries = await db.query.posClosingEntries.findMany({
        where,
        with: {
          openingEntry: {
            with: {
              balances: true,
            },
          },
          posProfile: true,
          user: { columns: { id: true, fullName: true, email: true, role: true } },
        },
        orderBy: [desc(posClosingEntries.closingTime)],
        limit: pageSize,
        offset: (page - 1) * pageSize,
      })

      // Read reconciliation rows directly instead of through a JSON relation so wide
      // numeric(16,3) amounts keep every fil without float truncation.
      const reconciliationRows = entries.length > 0
        ? await db
            .select()
            .from(posClosingReconciliation)
            .where(and(
              eq(posClosingReconciliation.tenantId, session.user.tenantId),
              inArray(
                posClosingReconciliation.closingEntryId,
                entries.map((entry) => entry.id),
              ),
            ))
        : []

      const reconciliationByEntry = new Map<
        string,
        Array<typeof posClosingReconciliation.$inferSelect>
      >()
      for (const row of reconciliationRows) {
        const rows = reconciliationByEntry.get(row.closingEntryId) ?? []
        rows.push(row)
        reconciliationByEntry.set(row.closingEntryId, rows)
      }

      // Add variance calculations. The difference is exact: the counted cash and the
      // expected cash are compared at the currency's decimals, not as floats.
      const entriesWithVariance = entries.map(entry => {
        const entryReconciliation = reconciliationByEntry.get(entry.id) ?? []
        return {
          ...entry,
          reconciliation: entryReconciliation.map(rec => ({
            ...rec,
            difference: Number(subMoney(rec.actualAmount, rec.expectedAmount, currency)),
          })),
          totalVariance: Number(
            sumMoney(
              entryReconciliation.map(rec => subMoney(rec.actualAmount, rec.expectedAmount, currency)),
              currency
            )
          ),
        }
      })

      // Get total count for pagination
      const [{ count: total }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(posClosingEntries)
        .where(where)


      return NextResponse.json({
        data: entriesWithVariance,
        pagination: {
          page,
          pageSize,
          total,
          totalPages: Math.ceil(total / pageSize),
        },
      })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-closing-entries', error)
    return NextResponse.json({ error: 'Failed to fetch closing entries' }, { status: 500 })
  }
}
