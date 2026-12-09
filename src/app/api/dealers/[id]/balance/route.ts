import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { dealers, dealerAllocations } from '@/lib/db/schema'
import { eq, and, sql } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { formatMoneyPlain, subMoney } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText } from '@/lib/utils/money-values'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { scopeOf, visibleRow } from '@/lib/branches/scope'

// GET dealer balance summary
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageDealers')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      // The currency of the tenant decides the number of decimals of the balances below.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Get dealer
      const dealer = await db.query.dealers.findFirst({
        where: eq(dealers.id, id),
        with: { warehouse: true },
      })

      if (!dealer) {
        return NextResponse.json({ error: 'Dealer not found' }, { status: 404 })
      }

      // Station 1.9b, disposition W: a dealer belongs to the branch of its
      // warehouse. A dealer of a warehouse outside the scope of the person
      // answers like a dealer that does not exist.
      if (!visibleRow(scopeOf(session), { branchId: dealer.warehouse?.branchId ?? null })) {
        return NextResponse.json({ error: 'Dealer not found' }, { status: 404 })
      }

      // Count active allocations
      const [allocationCount] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(dealerAllocations)
        .where(and(
          eq(dealerAllocations.dealerId, id),
          eq(dealerAllocations.status, 'allocated')
        ))

      const currentBalance = moneyText(dealer.currentBalance || '0', currency)
      const creditLimit = moneyText(dealer.creditLimit || '0', currency)
      // The available credit is the credit limit minus the balance, never below zero.
      const availableCredit = Number(creditLimit) > 0
        ? subMoney(creditLimit, currentBalance, currency)
        : '0'
      const availableCreditText = Number(availableCredit) > 0 ? availableCredit : '0'

      return NextResponse.json({
        currentBalance: formatMoneyPlain(currentBalance, currency),
        creditLimit: formatMoneyPlain(creditLimit, currency),
        availableCredit: formatMoneyPlain(availableCreditText, currency),
        totalAllocated: allocationCount.count,
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/dealers/[id]/balance', error)
    return NextResponse.json({ error: 'Failed to fetch dealer balance' }, { status: 500 })
  }
}
