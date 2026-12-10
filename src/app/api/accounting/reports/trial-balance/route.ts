import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { getTrialBalance } from '@/lib/accounting/reports'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { trialBalanceQuerySchema } from '@/lib/validation/schemas/accounting'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'
import { addMoney } from '@/lib/money'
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

      const parsed = validateSearchParams(request, trialBalanceQuerySchema)
      if (!parsed.success) return parsed.response
      const { fromDate, toDate } = parsed.data
      const costCenterId = parsed.data.costCenterId || undefined

      const currency = await getTenantCurrency(db, session.user.tenantId)
      const rows = await getTrialBalance(db, session.user.tenantId, fromDate, toDate, costCenterId, currency)

      // Calculate totals for all columns. Money: the totals are exact sums, at the
      // tenant's currency decimals.
      let totalOpeningDebit = '0'
      let totalOpeningCredit = '0'
      let totalPeriodDebit = '0'
      let totalPeriodCredit = '0'
      let totalClosingDebit = '0'
      let totalClosingCredit = '0'
      for (const row of rows) {
        totalOpeningDebit = addMoney(totalOpeningDebit, toAmountText(row.openingDebit), currency)
        totalOpeningCredit = addMoney(totalOpeningCredit, toAmountText(row.openingCredit), currency)
        totalPeriodDebit = addMoney(totalPeriodDebit, toAmountText(row.periodDebit), currency)
        totalPeriodCredit = addMoney(totalPeriodCredit, toAmountText(row.periodCredit), currency)
        totalClosingDebit = addMoney(totalClosingDebit, toAmountText(row.closingDebit), currency)
        totalClosingCredit = addMoney(totalClosingCredit, toAmountText(row.closingCredit), currency)
      }

      return NextResponse.json({
        rows,
        totals: {
          openingDebit: moneyNumber(totalOpeningDebit, currency),
          openingCredit: moneyNumber(totalOpeningCredit, currency),
          periodDebit: moneyNumber(totalPeriodDebit, currency),
          periodCredit: moneyNumber(totalPeriodCredit, currency),
          closingDebit: moneyNumber(totalClosingDebit, currency),
          closingCredit: moneyNumber(totalClosingCredit, currency),
        },
        filters: { fromDate, toDate },
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/reports/trial-balance', error)
    return NextResponse.json({ error: 'Failed to generate trial balance' }, { status: 500 })
  }
}
