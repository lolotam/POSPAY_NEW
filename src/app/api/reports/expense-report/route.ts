import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { glEntries, chartOfAccounts } from '@/lib/db/schema'
import { eq, and, sql, gte, lte } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'
import { sumMoney } from '@/lib/money'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewReports')
    if (permError) return permError

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition C (B7): the ledger has no branch
      // dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const { searchParams } = new URL(request.url)
      const fromDate = searchParams.get('fromDate')
      const toDate = searchParams.get('toDate')

      if (!fromDate || !toDate) {
        return NextResponse.json({ error: 'fromDate and toDate are required' }, { status: 400 })
      }

      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Query GL entries where the account rootType is 'expense', grouped by account
      const data = await db.select({
        accountId: chartOfAccounts.id,
        accountName: chartOfAccounts.name,
        accountNumber: chartOfAccounts.accountNumber,
        totalAmount: sql<string>`COALESCE(SUM(CAST(${glEntries.debit} AS numeric) - CAST(${glEntries.credit} AS numeric)), 0)`,
        entryCount: sql<number>`COUNT(*)::int`,
      })
        .from(glEntries)
        .innerJoin(chartOfAccounts, eq(glEntries.accountId, chartOfAccounts.id))
        .where(and(
          eq(glEntries.tenantId, session.user.tenantId),
          eq(chartOfAccounts.rootType, 'expense'),
          gte(glEntries.postingDate, fromDate),
          lte(glEntries.postingDate, toDate),
        ))
        .groupBy(chartOfAccounts.id, chartOfAccounts.name, chartOfAccounts.accountNumber)
        .orderBy(sql`SUM(CAST(${glEntries.debit} AS numeric) - CAST(${glEntries.credit} AS numeric)) DESC`)

      // Money: the expense amounts are summed exactly, at the tenant's currency
      // decimals.
      const amounts: string[] = []

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const expenses = data.map((row: any) => {
        const amount = moneyNumber(row.totalAmount, currency)
        amounts.push(toAmountText(amount))
        return {
          accountId: row.accountId,
          accountName: row.accountName,
          accountNumber: row.accountNumber,
          totalAmount: amount,
          entryCount: row.entryCount,
        }
      })

      // Determine top expense category
      const topExpense = expenses.length > 0 ? expenses[0].accountName : 'N/A'

      return NextResponse.json({
        summary: {
          totalExpenses: moneyNumber(sumMoney(amounts, currency), currency),
          topExpenseCategory: topExpense,
          accountCount: expenses.length,
        },
        data: expenses,
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/expense-report', error)
    return NextResponse.json({ error: 'Failed to generate expense report' }, { status: 500 })
  }
}
