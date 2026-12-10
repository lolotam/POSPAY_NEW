import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { glEntries, chartOfAccounts } from '@/lib/db/schema'
import { eq, and, gte, lte } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'
import { addMoney } from '@/lib/money'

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

      // Fetch all GL entries within the date range with account info
      const entries = await db.select({
        id: glEntries.id,
        postingDate: glEntries.postingDate,
        voucherType: glEntries.voucherType,
        voucherNumber: glEntries.voucherNumber,
        accountName: chartOfAccounts.name,
        accountNumber: chartOfAccounts.accountNumber,
        debit: glEntries.debit,
        credit: glEntries.credit,
        remarks: glEntries.remarks,
      })
        .from(glEntries)
        .innerJoin(chartOfAccounts, eq(glEntries.accountId, chartOfAccounts.id))
        .where(and(
          eq(glEntries.tenantId, session.user.tenantId),
          gte(glEntries.postingDate, fromDate),
          lte(glEntries.postingDate, toDate),
        ))
        .orderBy(glEntries.postingDate, glEntries.voucherType, glEntries.createdAt)

      // Calculate totals. The amounts are money: they are summed exactly and rounded
      // at the tenant's currency decimals.
      let totalDebits = '0'
      let totalCredits = '0'

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data = entries.map((entry: any) => {
        const debit = Number(entry.debit)
        const credit = Number(entry.credit)
        totalDebits = addMoney(totalDebits, toAmountText(debit), currency)
        totalCredits = addMoney(totalCredits, toAmountText(credit), currency)

        return {
          id: entry.id,
          postingDate: entry.postingDate,
          voucherType: entry.voucherType,
          voucherNumber: entry.voucherNumber || '-',
          accountName: entry.accountName,
          accountNumber: entry.accountNumber,
          debit: moneyNumber(debit, currency),
          credit: moneyNumber(credit, currency),
          remarks: entry.remarks || '',
        }
      })

      // Group by voucher type for summary
      const voucherTypeCounts = new Map<string, { count: number; debit: string; credit: string }>()
      for (const entry of data) {
        const existing = voucherTypeCounts.get(entry.voucherType)
        if (existing) {
          existing.count++
          existing.debit = addMoney(existing.debit, toAmountText(entry.debit), currency)
          existing.credit = addMoney(existing.credit, toAmountText(entry.credit), currency)
        } else {
          voucherTypeCounts.set(entry.voucherType, {
            count: 1,
            debit: toAmountText(entry.debit),
            credit: toAmountText(entry.credit),
          })
        }
      }

      const voucherSummary = Array.from(voucherTypeCounts.entries()).map(([type, info]) => ({
        voucherType: type,
        count: info.count,
        totalDebit: moneyNumber(info.debit, currency),
        totalCredit: moneyNumber(info.credit, currency),
      }))

      return NextResponse.json({
        summary: {
          totalDebits: moneyNumber(totalDebits, currency),
          totalCredits: moneyNumber(totalCredits, currency),
          transactionCount: data.length,
        },
        voucherSummary,
        data,
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/day-book', error)
    return NextResponse.json({ error: 'Failed to generate day book report' }, { status: 500 })
  }
}
