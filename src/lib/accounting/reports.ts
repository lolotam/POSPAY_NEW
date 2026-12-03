// Accounting report calculation logic
// All reports are computed from gl_entries table

import { eq, and, sql, gte, lte, inArray } from 'drizzle-orm'
import { glEntries, chartOfAccounts } from '@/lib/db/schema'
import { addMoney, subMoney, sumMoney } from '@/lib/money'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbInstance = any

/**
 * The currency the money module rounds at for a caller that has not been migrated to
 * the tenant's currency yet.
 *
 * Two decimals on purpose: it keeps the precision the report used before the money
 * module, and the amount never reaches a column. Any two-decimal currency would do;
 * 'SAR' is one of the six codes the product accepts.
 *
 * TODO(slice 3c): the callers that still pass no currency pass the tenant's currency;
 * this constant and the optional parameters go with them.
 */
const LEGACY_TWO_DECIMAL_CURRENCY = 'SAR'

/**
 * The currency a report rounds at: the tenant's currency, or the two-decimal
 * fallback for a caller that has not been migrated to the tenant's currency yet.
 */
function reportCurrency(currency?: string): string {
  return currency ?? LEGACY_TWO_DECIMAL_CURRENCY
}

export interface TrialBalanceRow {
  accountId: string
  accountNumber: string
  accountName: string
  rootType: string
  openingDebit: number
  openingCredit: number
  periodDebit: number
  periodCredit: number
  closingDebit: number
  closingCredit: number
}

export interface ProfitAndLossRow {
  accountId: string
  accountNumber: string
  accountName: string
  rootType: string
  accountType: string
  amount: number // positive for income, negative for expense from P&L perspective
}

export interface BalanceSheetRow {
  accountId: string
  accountNumber: string
  accountName: string
  rootType: string
  accountType: string
  balance: number
}

/**
 * Trial Balance: For each account, shows opening balance, period movement, closing balance.
 * Opening = all entries before fromDate
 * Period = entries between fromDate and toDate
 * Closing = opening + period
 */
export async function getTrialBalance(
  db: DbInstance,
  tenantId: string,
  fromDate: string,
  toDate: string,
  costCenterId: string | undefined,
  currency: string
): Promise<TrialBalanceRow[]> {
  // Get all active ledger accounts
  const accounts = await db.select({
    id: chartOfAccounts.id,
    accountNumber: chartOfAccounts.accountNumber,
    name: chartOfAccounts.name,
    rootType: chartOfAccounts.rootType,
  })
    .from(chartOfAccounts)
    .where(and(
      eq(chartOfAccounts.tenantId, tenantId),
      eq(chartOfAccounts.isGroup, false),
      eq(chartOfAccounts.isActive, true),
    ))
    .orderBy(chartOfAccounts.accountNumber)

  if (accounts.length === 0) return []

  const accountIds = accounts.map((a: { id: string }) => a.id)

  // Opening balances (before fromDate)
  const openingConditions = [
    eq(glEntries.tenantId, tenantId),
    sql`${glEntries.postingDate} < ${fromDate}`,
    inArray(glEntries.accountId, accountIds),
  ]
  if (costCenterId) openingConditions.push(eq(glEntries.costCenterId, costCenterId))

  const openingQuery = await db.select({
    accountId: glEntries.accountId,
    totalDebit: sql<string>`COALESCE(SUM(CAST(${glEntries.debit} AS numeric)), 0)`,
    totalCredit: sql<string>`COALESCE(SUM(CAST(${glEntries.credit} AS numeric)), 0)`,
  })
    .from(glEntries)
    .where(and(...openingConditions))
    .groupBy(glEntries.accountId)

  // Period balances
  const periodConditions = [
    eq(glEntries.tenantId, tenantId),
    gte(glEntries.postingDate, fromDate),
    lte(glEntries.postingDate, toDate),
    inArray(glEntries.accountId, accountIds),
  ]
  if (costCenterId) periodConditions.push(eq(glEntries.costCenterId, costCenterId))

  const periodQuery = await db.select({
    accountId: glEntries.accountId,
    totalDebit: sql<string>`COALESCE(SUM(CAST(${glEntries.debit} AS numeric)), 0)`,
    totalCredit: sql<string>`COALESCE(SUM(CAST(${glEntries.credit} AS numeric)), 0)`,
  })
    .from(glEntries)
    .where(and(...periodConditions))
    .groupBy(glEntries.accountId)

  // Build lookup maps
  type BalanceEntry = { accountId: string; totalDebit: string; totalCredit: string }
  const zeroEntry: BalanceEntry = { accountId: '', totalDebit: '0', totalCredit: '0' }
  const openingMap = new Map<string, BalanceEntry>(openingQuery.map((r: BalanceEntry) => [r.accountId, r]))
  const periodMap = new Map<string, BalanceEntry>(periodQuery.map((r: BalanceEntry) => [r.accountId, r]))

  const rows: TrialBalanceRow[] = []

  for (const account of accounts) {
    const opening = openingMap.get(account.id) || zeroEntry
    const period = periodMap.get(account.id) || zeroEntry

    // Money: the movements are rounded at the tenant's currency decimals.
    const openingDebit = moneyNumber(opening.totalDebit, currency)
    const openingCredit = moneyNumber(opening.totalCredit, currency)
    const periodDebit = moneyNumber(period.totalDebit, currency)
    const periodCredit = moneyNumber(period.totalCredit, currency)

    // Fix #7: Include all accounts in trial balance per accounting standards,
    // even those with zero balances (previously excluded)

    // Calculate NET balances for proper trial balance presentation
    // Opening and closing show net balance (debit OR credit, not both)
    // Period shows gross movements (both debit and credit)
    const netOpening = moneyNumber(subMoney(openingDebit, openingCredit, currency), currency)
    const netClosing = moneyNumber(
      subMoney(addMoney(netOpening, periodDebit, currency), periodCredit, currency),
      currency,
    )

    rows.push({
      accountId: account.id,
      accountNumber: account.accountNumber,
      accountName: account.name,
      rootType: account.rootType,
      openingDebit: netOpening > 0 ? netOpening : 0,
      openingCredit: netOpening < 0 ? Math.abs(netOpening) : 0,
      periodDebit,
      periodCredit,
      closingDebit: netClosing > 0 ? netClosing : 0,
      closingCredit: netClosing < 0 ? Math.abs(netClosing) : 0,
    })
  }

  return rows
}

/**
 * Profit & Loss: Shows income and expense accounts for a period.
 * Income accounts have natural credit balances (shown as positive).
 * Expense accounts have natural debit balances (shown as positive).
 *
 * The currency is optional: the callers that have not been migrated to the tenant's
 * currency yet keep the two decimals they had before the money module.
 *
 * TODO(slice 3c): the period-closing callers pass the tenant's currency; the optional
 * parameter and the two-decimal fallback go with them.
 */
export async function getProfitAndLoss(
  db: DbInstance,
  tenantId: string,
  fromDate: string,
  toDate: string,
  costCenterId?: string,
  currency?: string
): Promise<{
  income: ProfitAndLossRow[]
  expenses: ProfitAndLossRow[]
  totalIncome: number
  totalExpenses: number
  netProfit: number
}> {
  const money = reportCurrency(currency)

  const result = await db.select({
    accountId: glEntries.accountId,
    accountNumber: chartOfAccounts.accountNumber,
    accountName: chartOfAccounts.name,
    rootType: chartOfAccounts.rootType,
    accountType: chartOfAccounts.accountType,
    totalDebit: sql<string>`COALESCE(SUM(CAST(${glEntries.debit} AS numeric)), 0)`,
    totalCredit: sql<string>`COALESCE(SUM(CAST(${glEntries.credit} AS numeric)), 0)`,
  })
    .from(glEntries)
    .innerJoin(chartOfAccounts, eq(glEntries.accountId, chartOfAccounts.id))
    .where(and(
      eq(glEntries.tenantId, tenantId),
      gte(glEntries.postingDate, fromDate),
      lte(glEntries.postingDate, toDate),
      sql`${chartOfAccounts.rootType} IN ('income', 'expense')`,
      ...(costCenterId ? [eq(glEntries.costCenterId, costCenterId)] : []),
    ))
    .groupBy(glEntries.accountId, chartOfAccounts.accountNumber, chartOfAccounts.name, chartOfAccounts.rootType, chartOfAccounts.accountType)
    .orderBy(chartOfAccounts.accountNumber)

  const income: ProfitAndLossRow[] = []
  const expenses: ProfitAndLossRow[] = []
  const incomeAmounts: string[] = []
  const expenseAmounts: string[] = []

  for (const row of result) {
    const debit = moneyNumber(row.totalDebit, money)
    const credit = moneyNumber(row.totalCredit, money)

    if (row.rootType === 'income') {
      const amount = moneyNumber(subMoney(credit, debit, money), money) // Natural credit balance
      income.push({
        accountId: row.accountId,
        accountNumber: row.accountNumber,
        accountName: row.accountName,
        rootType: row.rootType,
        accountType: row.accountType,
        amount,
      })
      incomeAmounts.push(toAmountText(amount))
    } else if (row.rootType === 'expense') {
      const amount = moneyNumber(subMoney(debit, credit, money), money) // Natural debit balance
      expenses.push({
        accountId: row.accountId,
        accountNumber: row.accountNumber,
        accountName: row.accountName,
        rootType: row.rootType,
        accountType: row.accountType,
        amount,
      })
      expenseAmounts.push(toAmountText(amount))
    }
  }

  // Money: the totals are exact sums of the account balances.
  const totalIncome = moneyNumber(sumMoney(incomeAmounts, money), money)
  const totalExpenses = moneyNumber(sumMoney(expenseAmounts, money), money)

  return {
    income,
    expenses,
    totalIncome,
    totalExpenses,
    netProfit: moneyNumber(subMoney(totalIncome, totalExpenses, money), money),
  }
}

/**
 * Balance Sheet: Shows asset, liability, and equity balances as of a date.
 * Also includes net profit from P&L (beginning of fiscal year to asOfDate).
 *
 * The currency is optional: the callers that have not been migrated to the tenant's
 * currency yet keep the two decimals they had before the money module.
 *
 * TODO(slice 3c): the balance-sheet route passes the tenant's currency; the optional
 * parameter and the two-decimal fallback go with it.
 */
export async function getBalanceSheet(
  db: DbInstance,
  tenantId: string,
  asOfDate: string,
  fiscalYearStartDate?: string,
  costCenterId?: string,
  currency?: string
): Promise<{
  assets: BalanceSheetRow[]
  liabilities: BalanceSheetRow[]
  equity: BalanceSheetRow[]
  totalAssets: number
  totalLiabilities: number
  totalEquity: number
  netProfit: number
}> {
  const money = reportCurrency(currency)

  const result = await db.select({
    accountId: glEntries.accountId,
    accountNumber: chartOfAccounts.accountNumber,
    accountName: chartOfAccounts.name,
    rootType: chartOfAccounts.rootType,
    accountType: chartOfAccounts.accountType,
    totalDebit: sql<string>`COALESCE(SUM(CAST(${glEntries.debit} AS numeric)), 0)`,
    totalCredit: sql<string>`COALESCE(SUM(CAST(${glEntries.credit} AS numeric)), 0)`,
  })
    .from(glEntries)
    .innerJoin(chartOfAccounts, eq(glEntries.accountId, chartOfAccounts.id))
    .where(and(
      eq(glEntries.tenantId, tenantId),
      lte(glEntries.postingDate, asOfDate),
      sql`${chartOfAccounts.rootType} IN ('asset', 'liability', 'equity')`,
      ...(costCenterId ? [eq(glEntries.costCenterId, costCenterId)] : []),
    ))
    .groupBy(glEntries.accountId, chartOfAccounts.accountNumber, chartOfAccounts.name, chartOfAccounts.rootType, chartOfAccounts.accountType)
    .orderBy(chartOfAccounts.accountNumber)

  const assets: BalanceSheetRow[] = []
  const liabilities: BalanceSheetRow[] = []
  const equity: BalanceSheetRow[] = []
  const assetBalances: string[] = []
  const liabilityBalances: string[] = []
  const equityBalances: string[] = []

  for (const row of result) {
    const debit = moneyNumber(row.totalDebit, money)
    const credit = moneyNumber(row.totalCredit, money)

    if (row.rootType === 'asset') {
      const balance = moneyNumber(subMoney(debit, credit, money), money) // Natural debit balance
      assets.push({
        accountId: row.accountId,
        accountNumber: row.accountNumber,
        accountName: row.accountName,
        rootType: row.rootType,
        accountType: row.accountType,
        balance,
      })
      assetBalances.push(toAmountText(balance))
    } else if (row.rootType === 'liability') {
      const balance = moneyNumber(subMoney(credit, debit, money), money) // Natural credit balance
      liabilities.push({
        accountId: row.accountId,
        accountNumber: row.accountNumber,
        accountName: row.accountName,
        rootType: row.rootType,
        accountType: row.accountType,
        balance,
      })
      liabilityBalances.push(toAmountText(balance))
    } else if (row.rootType === 'equity') {
      const balance = moneyNumber(subMoney(credit, debit, money), money) // Natural credit balance
      equity.push({
        accountId: row.accountId,
        accountNumber: row.accountNumber,
        accountName: row.accountName,
        rootType: row.rootType,
        accountType: row.accountType,
        balance,
      })
      equityBalances.push(toAmountText(balance))
    }
  }

  // Calculate net profit for the period (to include in equity)
  // Use provided fiscal year start date; fallback to Jan 1 of current calendar year
  // when no fiscal year is configured. Configure a fiscal year in settings for accuracy.
  let fyStart: string
  if (fiscalYearStartDate) {
    fyStart = fiscalYearStartDate
  } else {
    fyStart = `${asOfDate.substring(0, 4)}-01-01`
  }

  const plResult = await getProfitAndLoss(db, tenantId, fyStart, asOfDate, costCenterId, currency)
  const netProfit = plResult.netProfit

  return {
    assets,
    liabilities,
    equity,
    // Money: the totals are exact sums of the account balances.
    totalAssets: moneyNumber(sumMoney(assetBalances, money), money),
    totalLiabilities: moneyNumber(sumMoney(liabilityBalances, money), money),
    totalEquity: moneyNumber(sumMoney(equityBalances, money), money),
    netProfit,
  }
}

/**
 * General Ledger detail: All entries for an account in a date range.
 */
export async function getGeneralLedgerDetail(
  db: DbInstance,
  tenantId: string,
  filters: {
    accountId?: string
    fromDate?: string
    toDate?: string
    partyType?: string
    partyId?: string
    voucherType?: string
    costCenterId?: string
    page?: number
    pageSize?: number
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ data: Record<string, any>[]; pagination: { page: number; pageSize: number; total: number; totalPages: number } }> {
  const { accountId, fromDate, toDate, partyType, partyId, voucherType, costCenterId, page = 1, pageSize = 50 } = filters

  const conditions = [eq(glEntries.tenantId, tenantId)]

  if (accountId) conditions.push(eq(glEntries.accountId, accountId))
  if (fromDate) conditions.push(gte(glEntries.postingDate, fromDate))
  if (toDate) conditions.push(lte(glEntries.postingDate, toDate))
  if (partyType) conditions.push(sql`${glEntries.partyType} = ${partyType}`)
  if (partyId) conditions.push(eq(glEntries.partyId, partyId))
  if (voucherType) conditions.push(eq(glEntries.voucherType, voucherType))
  if (costCenterId) conditions.push(eq(glEntries.costCenterId, costCenterId))

  // Count total
  const [{ count }] = await db.select({
    count: sql<number>`COUNT(*)::int`,
  })
    .from(glEntries)
    .where(and(...conditions))

  const total = count
  const totalPages = Math.ceil(total / pageSize)
  const offset = (page - 1) * pageSize

  // Fetch entries with account info
  const data = await db.select({
    id: glEntries.id,
    postingDate: glEntries.postingDate,
    accountId: glEntries.accountId,
    accountNumber: chartOfAccounts.accountNumber,
    accountName: chartOfAccounts.name,
    debit: glEntries.debit,
    credit: glEntries.credit,
    partyType: glEntries.partyType,
    partyId: glEntries.partyId,
    voucherType: glEntries.voucherType,
    voucherId: glEntries.voucherId,
    voucherNumber: glEntries.voucherNumber,
    costCenterId: glEntries.costCenterId,
    remarks: glEntries.remarks,
    createdAt: glEntries.createdAt,
  })
    .from(glEntries)
    .innerJoin(chartOfAccounts, eq(glEntries.accountId, chartOfAccounts.id))
    .where(and(...conditions))
    .orderBy(sql`${glEntries.postingDate} DESC, ${glEntries.createdAt} DESC`)
    .limit(pageSize)
    .offset(offset)

  return {
    data,
    pagination: { page, pageSize, total, totalPages },
  }
}
