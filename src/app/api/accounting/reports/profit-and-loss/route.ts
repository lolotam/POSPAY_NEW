import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { getProfitAndLoss } from '@/lib/accounting/reports'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { profitAndLossQuerySchema } from '@/lib/validation/schemas/accounting'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewAccounting')
    if (permError) return permError

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = validateSearchParams(request, profitAndLossQuerySchema)
      if (!parsed.success) return parsed.response
      const { fromDate, toDate, compareFromDate, compareToDate } = parsed.data
      const costCenterId = parsed.data.costCenterId || undefined

      const currency = await getTenantCurrency(db, session.user.tenantId)
      const result = await getProfitAndLoss(db, session.user.tenantId, fromDate, toDate, costCenterId, currency)

      const response: Record<string, unknown> = {
        income: result.income,
        expenses: result.expenses,
        totalIncome: result.totalIncome,
        totalExpenses: result.totalExpenses,
        netProfitLoss: result.netProfit,
        filters: { fromDate, toDate },
      }

      // Run comparison period if requested
      if (compareFromDate && compareToDate) {
        const compResult = await getProfitAndLoss(db, session.user.tenantId, compareFromDate, compareToDate, costCenterId, currency)
        response.comparison = {
          income: compResult.income,
          expenses: compResult.expenses,
          totalIncome: compResult.totalIncome,
          totalExpenses: compResult.totalExpenses,
          netProfitLoss: compResult.netProfit,
        }
      }

      return NextResponse.json(response)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/reports/profit-and-loss', error)
    return NextResponse.json({ error: 'Failed to generate profit and loss report' }, { status: 500 })
  }
}
