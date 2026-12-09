import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { loyaltyTransactions, sales } from '@/lib/db/schema'
import { and, eq, desc } from 'drizzle-orm'
import { branchFilter, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { loyaltyTransactionsListSchema } from '@/lib/validation/schemas/loyalty'

// GET - list loyalty transactions for a customer
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageSales')
    if (permError) return permError

    const parsed = validateSearchParams(request, loyaltyTransactionsListSchema)
    if (!parsed.success) return parsed.response
    const { customerId } = parsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b: a loyalty transaction is a child of the sale that earned
      // it, so the list joins the sale and keeps the rows of the sales inside
      // the scope of the person (P). A transaction without a sale belongs to
      // no branch and is not visible to a scoped person.
      const conditions = [eq(loyaltyTransactions.customerId, customerId)]
      const scoped = branchFilter(scopeOf(session), sales.branchId)
      if (scoped) conditions.push(scoped)

      const transactions = await db
        .select({
          id: loyaltyTransactions.id,
          tenantId: loyaltyTransactions.tenantId,
          customerId: loyaltyTransactions.customerId,
          type: loyaltyTransactions.type,
          points: loyaltyTransactions.points,
          balanceAfter: loyaltyTransactions.balanceAfter,
          saleId: loyaltyTransactions.saleId,
          notes: loyaltyTransactions.notes,
          createdAt: loyaltyTransactions.createdAt,
        })
        .from(loyaltyTransactions)
        .leftJoin(sales, eq(loyaltyTransactions.saleId, sales.id))
        .where(and(...conditions))
        .orderBy(desc(loyaltyTransactions.createdAt))
        .limit(100)

      return NextResponse.json(transactions)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server
    // fault. The mapping comes before the log (B14).
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/loyalty-transactions', error)
    return NextResponse.json({ error: 'Failed to fetch transactions' }, { status: 500 })
  }
}
