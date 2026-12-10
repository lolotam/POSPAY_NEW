import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { glEntries, chartOfAccounts } from '@/lib/db/schema'
import { eq, and, sql, gte, lte, inArray } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { cashFlowQuerySchema } from '@/lib/validation/schemas/accounting'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { addMoney, compareMoney, subMoney } from '@/lib/money'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// Human-readable labels for voucher types
const VOUCHER_TYPE_LABELS: Record<string, string> = {
  sale: 'Cash from Sales',
  purchase: 'Cash paid for Purchases',
  payment: 'Cash Payments',
  refund: 'Cash Refunds',
  journal: 'Journal Entries',
  journal_entry: 'Journal Entries',
}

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

      const parsed = validateSearchParams(request, cashFlowQuerySchema)
      if (!parsed.success) return parsed.response
      const { fromDate, toDate } = parsed.data

      const tenantId = session.user.tenantId
      const currency = await getTenantCurrency(db, tenantId)

      // Step 1: Find all cash and bank accounts for this tenant
      const cashBankAccounts = await db.select({
        id: chartOfAccounts.id,
        accountType: chartOfAccounts.accountType,
      })
        .from(chartOfAccounts)
        .where(and(
          eq(chartOfAccounts.tenantId, tenantId),
          sql`${chartOfAccounts.accountType} IN ('cash', 'bank')`,
          eq(chartOfAccounts.isActive, true),
        ))

      if (cashBankAccounts.length === 0) {
        return NextResponse.json({
          operating: { items: [], total: 0 },
          investing: { items: [], total: 0 },
          financing: { items: [], total: 0 },
          netCashFlow: 0,
          openingBalance: 0,
          closingBalance: 0,
          filters: { fromDate, toDate },
        })
      }

      const cashBankAccountIds = cashBankAccounts.map((a) => a.id)

      // Step 2: Calculate opening balance (all cash/bank entries before fromDate)
      // Debit on cash/bank = money in (positive), Credit = money out (negative)
      const [openingResult] = await db.select({
        totalDebit: sql<string>`COALESCE(SUM(CAST(${glEntries.debit} AS numeric)), 0)`,
        totalCredit: sql<string>`COALESCE(SUM(CAST(${glEntries.credit} AS numeric)), 0)`,
      })
        .from(glEntries)
        .where(and(
          eq(glEntries.tenantId, tenantId),
          inArray(glEntries.accountId, cashBankAccountIds),
          sql`${glEntries.postingDate} < ${fromDate}`,
        ))

      // Money: the opening balance is the exact difference of the two sums, at the
      // tenant's currency decimals.
      const openingBalance = moneyNumber(
        subMoney(
          moneyText(openingResult.totalDebit, currency),
          moneyText(openingResult.totalCredit, currency),
          currency,
        ),
        currency,
      )

      // Step 3: Identify investing activity entries -- cash/bank entries whose
      // voucher also has a counterpart on a fixed_asset / CWIP / depreciation account.
      // We find voucher IDs that touch investing accounts, then sum cash/bank entries for those vouchers.
      const investingVoucherIds = await db.select({
        voucherId: glEntries.voucherId,
      })
        .from(glEntries)
        .innerJoin(chartOfAccounts, eq(glEntries.accountId, chartOfAccounts.id))
        .where(and(
          eq(glEntries.tenantId, tenantId),
          gte(glEntries.postingDate, fromDate),
          lte(glEntries.postingDate, toDate),
          sql`${chartOfAccounts.accountType} IN ('fixed_asset', 'capital_work_in_progress', 'accumulated_depreciation')`,
        ))
        .groupBy(glEntries.voucherId)

      let investingTotal = '0'
      const investingItems: { label: string; amount: number }[] = []

      if (investingVoucherIds.length > 0) {
        const investVoucherIdList = investingVoucherIds.map((v) => v.voucherId)

        const [investingResult] = await db.select({
          totalDebit: sql<string>`COALESCE(SUM(CAST(${glEntries.debit} AS numeric)), 0)`,
          totalCredit: sql<string>`COALESCE(SUM(CAST(${glEntries.credit} AS numeric)), 0)`,
        })
          .from(glEntries)
          .where(and(
            eq(glEntries.tenantId, tenantId),
            inArray(glEntries.accountId, cashBankAccountIds),
            inArray(glEntries.voucherId, investVoucherIdList),
            gte(glEntries.postingDate, fromDate),
            lte(glEntries.postingDate, toDate),
          ))

        // Money: the investing movement is the exact difference of the two sums.
        investingTotal = subMoney(
          moneyText(investingResult.totalDebit, currency),
          moneyText(investingResult.totalCredit, currency),
          currency,
        )

        if (compareMoney(investingTotal, 0, currency) !== 0) {
          investingItems.push({
            label: compareMoney(investingTotal, 0, currency) > 0 ? 'Proceeds from Asset Sales' : 'Purchase of Fixed Assets',
            amount: moneyNumber(investingTotal, currency),
          })
        }
      }

      // Step 4: Identify financing activity entries -- cash/bank entries whose
      // voucher also has a counterpart on an equity account or loan-related account.
      const investVoucherIdSet = new Set(investingVoucherIds.map((v) => v.voucherId))

      const financingVoucherIdsRaw = await db.select({
        voucherId: glEntries.voucherId,
      })
        .from(glEntries)
        .innerJoin(chartOfAccounts, eq(glEntries.accountId, chartOfAccounts.id))
        .where(and(
          eq(glEntries.tenantId, tenantId),
          gte(glEntries.postingDate, fromDate),
          lte(glEntries.postingDate, toDate),
          sql`(${chartOfAccounts.rootType} = 'equity' OR ${chartOfAccounts.accountType} = 'equity')`,
        ))
        .groupBy(glEntries.voucherId)

      // Exclude vouchers already classified as investing to prevent double-counting
      const financingVoucherIds = financingVoucherIdsRaw.filter((v) => !investVoucherIdSet.has(v.voucherId))

      let financingTotal = '0'
      const financingItems: { label: string; amount: number }[] = []

      if (financingVoucherIds.length > 0) {
        const finVoucherIdList = financingVoucherIds.map((v) => v.voucherId)

        const [financingResult] = await db.select({
          totalDebit: sql<string>`COALESCE(SUM(CAST(${glEntries.debit} AS numeric)), 0)`,
          totalCredit: sql<string>`COALESCE(SUM(CAST(${glEntries.credit} AS numeric)), 0)`,
        })
          .from(glEntries)
          .where(and(
            eq(glEntries.tenantId, tenantId),
            inArray(glEntries.accountId, cashBankAccountIds),
            inArray(glEntries.voucherId, finVoucherIdList),
            gte(glEntries.postingDate, fromDate),
            lte(glEntries.postingDate, toDate),
          ))

        // Money: the financing movement is the exact difference of the two sums.
        financingTotal = subMoney(
          moneyText(financingResult.totalDebit, currency),
          moneyText(financingResult.totalCredit, currency),
          currency,
        )

        if (compareMoney(financingTotal, 0, currency) !== 0) {
          financingItems.push({
            label: compareMoney(financingTotal, 0, currency) > 0 ? 'Capital / Equity Inflows' : 'Capital / Equity Withdrawals',
            amount: moneyNumber(financingTotal, currency),
          })
        }
      }

      // Step 5: Build operating activities from period entries,
      // excluding vouchers already classified as investing or financing.
      const financingVoucherIdSet = new Set(financingVoucherIds.map((v) => v.voucherId))
      const excludedVoucherIds = [...investVoucherIdSet, ...financingVoucherIdSet]

      // Re-query operating entries excluding investing/financing vouchers
      const operatingConditions = [
        eq(glEntries.tenantId, tenantId),
        inArray(glEntries.accountId, cashBankAccountIds),
        gte(glEntries.postingDate, fromDate),
        lte(glEntries.postingDate, toDate),
      ]

      if (excludedVoucherIds.length > 0) {
        operatingConditions.push(
          sql`${glEntries.voucherId} NOT IN (${sql.join(excludedVoucherIds.map(id => sql`${id}`), sql`, `)})`
        )
      }

      const operatingEntries = await db.select({
        voucherType: glEntries.voucherType,
        totalDebit: sql<string>`COALESCE(SUM(CAST(${glEntries.debit} AS numeric)), 0)`,
        totalCredit: sql<string>`COALESCE(SUM(CAST(${glEntries.credit} AS numeric)), 0)`,
      })
        .from(glEntries)
        .where(and(...operatingConditions))
        .groupBy(glEntries.voucherType)

      const operatingItems: { label: string; amount: number }[] = []
      let operatingTotal = '0'

      for (const entry of operatingEntries) {
        // Money: the net movement is the exact difference of the two sums.
        const netAmount = subMoney(
          moneyText(entry.totalDebit, currency),
          moneyText(entry.totalCredit, currency),
          currency,
        )

        if (compareMoney(netAmount, 0, currency) === 0) continue

        const label = VOUCHER_TYPE_LABELS[entry.voucherType] || `Cash from ${entry.voucherType}`
        operatingItems.push({ label, amount: moneyNumber(netAmount, currency) })
        operatingTotal = addMoney(operatingTotal, netAmount, currency)
      }

      // Step 6: Calculate net cash flow and closing balance
      const netCashFlow = addMoney(
        addMoney(operatingTotal, investingTotal, currency),
        financingTotal,
        currency,
      )
      const closingBalance = addMoney(openingBalance, netCashFlow, currency)

      return NextResponse.json({
        operating: {
          items: operatingItems,
          total: moneyNumber(operatingTotal, currency),
        },
        investing: {
          items: investingItems,
          total: moneyNumber(investingTotal, currency),
        },
        financing: {
          items: financingItems,
          total: moneyNumber(financingTotal, currency),
        },
        netCashFlow: moneyNumber(netCashFlow, currency),
        openingBalance,
        closingBalance: moneyNumber(closingBalance, currency),
        filters: { fromDate, toDate },
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/reports/cash-flow', error)
    return NextResponse.json({ error: 'Failed to generate cash flow report' }, { status: 500 })
  }
}
