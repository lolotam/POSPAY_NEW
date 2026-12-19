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
import { addMoney, subMoney } from '@/lib/money'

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
      const accountId = searchParams.get('accountId')

      if (!fromDate || !toDate) {
        return NextResponse.json({ error: 'fromDate and toDate are required' }, { status: 400 })
      }

      if (!accountId) {
        return NextResponse.json({ error: 'accountId is required' }, { status: 400 })
      }

      // Validate UUID format
      const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      if (!UUID_RE.test(accountId)) {
        return NextResponse.json({ error: 'Invalid accountId format' }, { status: 400 })
      }

      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Get account info
      const [account] = await db.select({
        id: chartOfAccounts.id,
        name: chartOfAccounts.name,
        accountNumber: chartOfAccounts.accountNumber,
        rootType: chartOfAccounts.rootType,
      })
        .from(chartOfAccounts)
        .where(and(
          eq(chartOfAccounts.id, accountId),
          eq(chartOfAccounts.tenantId, session.user.tenantId),
        ))

      if (!account) {
        return NextResponse.json({ error: 'Account not found' }, { status: 404 })
      }

      // Opening balance: sum of all GL entries before fromDate
      const [opening] = await db.select({
        totalDebit: sql<string>`COALESCE(SUM(CAST(${glEntries.debit} AS numeric)), 0)`,
        totalCredit: sql<string>`COALESCE(SUM(CAST(${glEntries.credit} AS numeric)), 0)`,
      })
        .from(glEntries)
        .where(and(
          eq(glEntries.tenantId, session.user.tenantId),
          eq(glEntries.accountId, accountId),
          sql`${glEntries.postingDate} < ${fromDate}`,
        ))

      const openingDebit = moneyNumber(opening.totalDebit, currency)
      const openingCredit = moneyNumber(opening.totalCredit, currency)
      const openingBalance = moneyNumber(subMoney(openingDebit, openingCredit, currency), currency)

      // GL entries within the date range
      const entries = await db.select({
        id: glEntries.id,
        postingDate: glEntries.postingDate,
        voucherType: glEntries.voucherType,
        voucherNumber: glEntries.voucherNumber,
        debit: glEntries.debit,
        credit: glEntries.credit,
        remarks: glEntries.remarks,
        partyType: glEntries.partyType,
        lineKind: glEntries.lineKind,
      })
        .from(glEntries)
        .where(and(
          eq(glEntries.tenantId, session.user.tenantId),
          eq(glEntries.accountId, accountId),
          gte(glEntries.postingDate, fromDate),
          lte(glEntries.postingDate, toDate),
        ))
        .orderBy(glEntries.postingDate, glEntries.createdAt)

      // Build entries with running balance. The amounts are money: the running
      // balance and the totals are exact, at the tenant's currency decimals.
      let runningBalance = toAmountText(openingBalance)
      let totalDebit = '0'
      let totalCredit = '0'

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data = entries.map((entry: any) => {
        const debit = moneyNumber(entry.debit, currency)
        const credit = moneyNumber(entry.credit, currency)
        runningBalance = subMoney(
          addMoney(runningBalance, toAmountText(debit), currency),
          toAmountText(credit),
          currency,
        )
        totalDebit = addMoney(totalDebit, toAmountText(debit), currency)
        totalCredit = addMoney(totalCredit, toAmountText(credit), currency)

        return {
          id: entry.id,
          postingDate: entry.postingDate,
          voucherType: entry.voucherType,
          voucherNumber: entry.voucherNumber || '-',
          debit,
          credit,
          balance: moneyNumber(runningBalance, currency),
          remarks: entry.remarks || '',
          partyType: entry.partyType || '',
          lineKind: entry.lineKind || '',
        }
      })

      const closingBalance = moneyNumber(
        subMoney(addMoney(openingBalance, totalDebit, currency), totalCredit, currency),
        currency,
      )

      return NextResponse.json({
        account: {
          id: account.id,
          name: account.name,
          accountNumber: account.accountNumber,
          rootType: account.rootType,
        },
        summary: {
          openingBalance,
          totalDebit: moneyNumber(totalDebit, currency),
          totalCredit: moneyNumber(totalCredit, currency),
          closingBalance,
        },
        data,
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/general-ledger', error)
    return NextResponse.json({ error: 'Failed to generate general ledger report' }, { status: 500 })
  }
}
