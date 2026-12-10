import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { loyaltyTransactions } from '@/lib/db/schema'
import { eq, desc } from 'drizzle-orm'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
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

    return await withTenant(session, async (db) => {
      // Station 1.9b, Codex final review P0 #5: the balance after a movement
      // is the balance of the company, and the difference of two visible
      // snapshots tells the net of the hidden movements, so the screen is
      // company-only and a branch-limited person is refused before the query
      // string is parsed and before any read (B7).
      requireCompanyScreen(scopeOf(session))

      const parsed = validateSearchParams(request, loyaltyTransactionsListSchema)
      if (!parsed.success) return parsed.response
      const { customerId } = parsed.data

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
        .where(eq(loyaltyTransactions.customerId, customerId))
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
