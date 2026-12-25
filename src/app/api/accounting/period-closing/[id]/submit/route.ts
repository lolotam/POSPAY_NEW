import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenantTransaction } from '@/lib/db'
import { periodClosingVouchers, fiscalYears, chartOfAccounts, glEntries, tenants } from '@/lib/db/schema'
import { eq, and, sql, gte, lte, inArray } from 'drizzle-orm'
import { addMoney, subMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber } from '@/lib/utils/money-values'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { getProfitAndLoss } from '@/lib/accounting/reports'
import { createGLEntries, lockTenantUsageForGL, type GLEntryInput } from '@/lib/accounting/gl'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const tenantId = session!.user.tenantId

    const quotaError = await requireQuota(tenantId, 'essential')
    if (quotaError) return quotaError

    const result = await withTenantTransaction(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      // The currency of the tenant decides the decimals of every amount.
      const currency = await getTenantCurrency(db, tenantId)

      // Station 0189: lock tenants FOR KEY SHARE before tenant_usage (slot
      // 12), period_closing_vouchers FOR UPDATE, fiscal_years FOR UPDATE, and
      // chart_of_accounts (slot 13), matching company deletion (tenants FOR
      // UPDATE -> child tables -> tenant_usage) and docs/pospay/LOCK_ORDER.md.
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('key share')
        .limit(1)
      await lockTenantUsageForGL(db, tenantId)

      // 1. Get the period closing voucher with FOR UPDATE lock
      const [voucher] = await db
        .select()
        .from(periodClosingVouchers)
        .where(eq(periodClosingVouchers.id, id))
        .for('update')

      if (!voucher) throw new Error('NOT_FOUND')
      if (voucher.status !== 'draft') throw new Error('INVALID_STATUS')

      // 2. Get the fiscal year to find date range.
      // The row is LOCKED until the commit of this transaction: a settlement
      // that runs at the same time locks the same row, so the two paths
      // serialize on one lock and no voucher is written outside the closing
      // (station 4.6, P1-4 of the review of the station).
      const [fiscalYear] = await db
        .select()
        .from(fiscalYears)
        .where(eq(fiscalYears.id, voucher.fiscalYearId))
        .for('update')
        .limit(1)

      if (!fiscalYear) throw new Error('FISCAL_YEAR_NOT_FOUND')
      if (fiscalYear.isClosed) throw new Error('FISCAL_YEAR_ALREADY_CLOSED')

      // 3. Get all active non-group income and expense accounts
      const incomeExpenseAccounts = await db
        .select({
          id: chartOfAccounts.id,
          rootType: chartOfAccounts.rootType,
        })
        .from(chartOfAccounts)
        .where(and(
          eq(chartOfAccounts.isGroup, false),
          eq(chartOfAccounts.isActive, true),
          sql`${chartOfAccounts.rootType} IN ('income', 'expense')`,
        ))

      if (incomeExpenseAccounts.length === 0) {
        throw new Error('NO_ACCOUNTS')
      }

      const accountIds = incomeExpenseAccounts.map(a => a.id)

      // 4. Get balances for all income/expense accounts within the fiscal year period
      const balances = await db
        .select({
          accountId: glEntries.accountId,
          totalDebit: sql<string>`COALESCE(SUM(CAST(${glEntries.debit} AS numeric)), 0)`,
          totalCredit: sql<string>`COALESCE(SUM(CAST(${glEntries.credit} AS numeric)), 0)`,
        })
        .from(glEntries)
        .where(and(
          gte(glEntries.postingDate, fiscalYear.startDate),
          lte(glEntries.postingDate, fiscalYear.endDate),
          inArray(glEntries.accountId, accountIds),
        ))
        .groupBy(glEntries.accountId)

      const balanceMap = new Map(balances.map(b => [b.accountId, b]))
      const accountRootTypeMap = new Map(incomeExpenseAccounts.map(a => [a.id, a.rootType]))

      // 5. Build closing GL entries
      // For each income account: Dr account for its credit balance (to zero it out)
      // For each expense account: Cr account for its debit balance (to zero it out)
      // The difference (net profit/loss) goes to the closing account
      const closingEntries: GLEntryInput[] = []
      // The totals are money: they are added exactly, at the currency's decimals.
      let totalClosingDebit = '0'
      let totalClosingCredit = '0'

      for (const [accountId, balance] of balanceMap) {
        const debit = balance.totalDebit
        const credit = balance.totalCredit
        const rootType = accountRootTypeMap.get(accountId)

        if (rootType === 'income') {
          // Income accounts have natural credit balance (credit > debit)
          // To close: Dr income account for its net credit balance
          const netCredit = subMoney(credit, debit, currency)
          if (Number(netCredit) !== 0) {
            if (Number(netCredit) > 0) {
              closingEntries.push({
                accountId,
                debit: moneyNumber(netCredit, currency),
                credit: 0,
                remarks: 'Period closing - close income account',
              })
              totalClosingDebit = addMoney(totalClosingDebit, netCredit, currency)
            } else {
              // Unusual case: income account has debit balance
              const absolute = subMoney('0', netCredit, currency)
              closingEntries.push({
                accountId,
                debit: 0,
                credit: moneyNumber(absolute, currency),
                remarks: 'Period closing - close income account',
              })
              totalClosingCredit = addMoney(totalClosingCredit, absolute, currency)
            }
          }
        } else if (rootType === 'expense') {
          // Expense accounts have natural debit balance (debit > credit)
          // To close: Cr expense account for its net debit balance
          const netDebit = subMoney(debit, credit, currency)
          if (Number(netDebit) !== 0) {
            if (Number(netDebit) > 0) {
              closingEntries.push({
                accountId,
                debit: 0,
                credit: moneyNumber(netDebit, currency),
                remarks: 'Period closing - close expense account',
              })
              totalClosingCredit = addMoney(totalClosingCredit, netDebit, currency)
            } else {
              // Unusual case: expense account has credit balance
              const absolute = subMoney('0', netDebit, currency)
              closingEntries.push({
                accountId,
                debit: moneyNumber(absolute, currency),
                credit: 0,
                remarks: 'Period closing - close expense account',
              })
              totalClosingDebit = addMoney(totalClosingDebit, absolute, currency)
            }
          }
        }
      }

      // 6. Calculate the net difference for the closing account (Retained Earnings)
      // totalClosingDebit = sum of income closings (debiting income accounts)
      // totalClosingCredit = sum of expense closings (crediting expense accounts)
      // If totalClosingDebit > totalClosingCredit => net profit => Cr closing account
      // If totalClosingCredit > totalClosingDebit => net loss => Dr closing account
      const netDifference = subMoney(totalClosingDebit, totalClosingCredit, currency)

      if (Number(netDifference) > 0) {
        // Net profit: Credit the closing account (Retained Earnings)
        closingEntries.push({
          accountId: voucher.closingAccountId,
          debit: 0,
          credit: moneyNumber(netDifference, currency),
          remarks: 'Period closing - net profit to retained earnings',
        })
      } else if (Number(netDifference) < 0) {
        // Net loss: Debit the closing account (Retained Earnings)
        closingEntries.push({
          accountId: voucher.closingAccountId,
          debit: moneyNumber(subMoney('0', netDifference, currency), currency),
          credit: 0,
          remarks: 'Period closing - net loss to retained earnings',
        })
      }

      // Only post if there are entries to post
      if (closingEntries.length > 0) {
        // 7. Post GL entries via createGLEntries
        await createGLEntries(db, {
          tenantId,
          postingDate: voucher.closingDate,
          voucherType: 'period_closing',
          voucherId: voucher.id,
          voucherNumber: `PC-${fiscalYear.name}`,
          fiscalYearId: fiscalYear.id,
          skipFiscalYearValidation: true, // Period closing posts to the fiscal year being closed
          currency,
          entries: closingEntries,
        })
      }

      // 8. Recalculate net P&L for storage on the voucher
      const plReport = await getProfitAndLoss(
        db,
        tenantId,
        fiscalYear.startDate,
        fiscalYear.endDate,
        undefined,
        currency
      )

      // 9. Mark the fiscal year as closed
      await db.update(fiscalYears)
        .set({
          isClosed: true,
          closedAt: new Date(),
          closedBy: session!.user.id,
        })
        .where(eq(fiscalYears.id, fiscalYear.id))

      // 10. Update the period closing voucher status to submitted
      const [updated] = await db.update(periodClosingVouchers)
        .set({
          status: 'submitted',
          netProfitLoss: toDbAmount(plReport.netProfit, currency, { integerDigits: 13 }),
          submittedAt: new Date(),
          submittedBy: session!.user.id,
        })
        .where(eq(periodClosingVouchers.id, id))
        .returning()

      return updated
    })

    logAndBroadcast(tenantId, 'period-closing', 'updated', id)
    logAndBroadcast(tenantId, 'fiscal-year', 'updated', result.fiscalYearId)

    return NextResponse.json(result)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    const err = error as Error
    if (err.message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Period closing voucher not found' }, { status: 404 })
    }
    if (err.message === 'INVALID_STATUS') {
      return NextResponse.json({ error: 'Only draft vouchers can be submitted' }, { status: 400 })
    }
    if (err.message === 'FISCAL_YEAR_NOT_FOUND') {
      return NextResponse.json({ error: 'Fiscal year not found' }, { status: 404 })
    }
    if (err.message === 'FISCAL_YEAR_ALREADY_CLOSED') {
      return NextResponse.json({ error: 'Fiscal year is already closed' }, { status: 400 })
    }
    if (err.message === 'NO_ACCOUNTS') {
      return NextResponse.json({ error: 'No income or expense accounts found to close' }, { status: 400 })
    }
    logError('api/accounting/period-closing/[id]/submit', error)
    return NextResponse.json({ error: 'Failed to submit period closing voucher' }, { status: 500 })
  }
}
