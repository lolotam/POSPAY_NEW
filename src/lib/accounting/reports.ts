// Accounting report calculation logic
// All reports are computed from gl_entries table

import { eq, and, sql, gte, lte, inArray } from 'drizzle-orm'
import { glEntries, chartOfAccounts } from '@/lib/db/schema'
import { addMoney, compareMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbInstance = any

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

    // Money: keep SQL aggregates as decimal strings through netting so wide values
    // never lose precision or fail JS number significance checks.
    const openingDebitText = roundMoney(toAmountText(opening.totalDebit), currency)
    const openingCreditText = roundMoney(toAmountText(opening.totalCredit), currency)
    const periodDebitText = roundMoney(toAmountText(period.totalDebit), currency)
    const periodCreditText = roundMoney(toAmountText(period.totalCredit), currency)

    // Fix #7: Include all accounts in trial balance per accounting standards,
    // even those with zero balances (previously excluded)

    // Calculate NET balances for proper trial balance presentation
    // Opening and closing show net balance (debit OR credit, not both)
    // Period shows gross movements (both debit and credit)
    const netOpeningText = subMoney(openingDebitText, openingCreditText, currency)
    const netClosingText = subMoney(
      addMoney(netOpeningText, periodDebitText, currency),
      periodCreditText,
      currency,
    )

    const openingCmp = compareMoney(netOpeningText, '0', currency)
    const closingCmp = compareMoney(netClosingText, '0', currency)

    rows.push({
      accountId: account.id,
      accountNumber: account.accountNumber,
      accountName: account.name,
      rootType: account.rootType,
      openingDebit: openingCmp > 0 ? Number(netOpeningText) : 0,
      openingCredit: openingCmp < 0 ? Number(subMoney('0', netOpeningText, currency)) : 0,
      periodDebit: Number(periodDebitText),
      periodCredit: Number(periodCreditText),
      closingDebit: closingCmp > 0 ? Number(netClosingText) : 0,
      closingCredit: closingCmp < 0 ? Number(subMoney('0', netClosingText, currency)) : 0,
    })
  }

  return rows
}

/**
 * Profit & Loss: Shows income and expense accounts for a period.
 * Income accounts have natural credit balances (shown as positive).
 * Expense accounts have natural debit balances (shown as positive).
 */
export async function getProfitAndLoss(
  db: DbInstance,
  tenantId: string,
  fromDate: string,
  toDate: string,
  costCenterId: string | undefined,
  currency: string
): Promise<{
  income: ProfitAndLossRow[]
  expenses: ProfitAndLossRow[]
  totalIncome: number
  totalExpenses: number
  netProfit: number
}> {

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
    const debitText = roundMoney(toAmountText(row.totalDebit), currency)
    const creditText = roundMoney(toAmountText(row.totalCredit), currency)

    if (row.rootType === 'income') {
      const amountText = subMoney(creditText, debitText, currency) // Natural credit balance
      income.push({
        accountId: row.accountId,
        accountNumber: row.accountNumber,
        accountName: row.accountName,
        rootType: row.rootType,
        accountType: row.accountType,
        amount: Number(amountText),
      })
      incomeAmounts.push(amountText)
    } else if (row.rootType === 'expense') {
      const amountText = subMoney(debitText, creditText, currency) // Natural debit balance
      expenses.push({
        accountId: row.accountId,
        accountNumber: row.accountNumber,
        accountName: row.accountName,
        rootType: row.rootType,
        accountType: row.accountType,
        amount: Number(amountText),
      })
      expenseAmounts.push(amountText)
    }
  }

  // Money: the totals are exact sums of the account balances.
  const totalIncomeText = sumMoney(incomeAmounts, currency)
  const totalExpensesText = sumMoney(expenseAmounts, currency)

  return {
    income,
    expenses,
    totalIncome: Number(totalIncomeText),
    totalExpenses: Number(totalExpensesText),
    netProfit: Number(subMoney(totalIncomeText, totalExpensesText, currency)),
  }
}

/**
 * Balance Sheet: Shows asset, liability, and equity balances as of a date.
 * Also includes net profit from P&L (beginning of fiscal year to asOfDate).
 */
export async function getBalanceSheet(
  db: DbInstance,
  tenantId: string,
  asOfDate: string,
  fiscalYearStartDate: string | undefined,
  costCenterId: string | undefined,
  currency: string
): Promise<{
  assets: BalanceSheetRow[]
  liabilities: BalanceSheetRow[]
  equity: BalanceSheetRow[]
  totalAssets: number
  totalLiabilities: number
  totalEquity: number
  netProfit: number
}> {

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
    const debitText = roundMoney(toAmountText(row.totalDebit), currency)
    const creditText = roundMoney(toAmountText(row.totalCredit), currency)

    if (row.rootType === 'asset') {
      const balanceText = subMoney(debitText, creditText, currency) // Natural debit balance
      assets.push({
        accountId: row.accountId,
        accountNumber: row.accountNumber,
        accountName: row.accountName,
        rootType: row.rootType,
        accountType: row.accountType,
        balance: Number(balanceText),
      })
      assetBalances.push(balanceText)
    } else if (row.rootType === 'liability') {
      const balanceText = subMoney(creditText, debitText, currency) // Natural credit balance
      liabilities.push({
        accountId: row.accountId,
        accountNumber: row.accountNumber,
        accountName: row.accountName,
        rootType: row.rootType,
        accountType: row.accountType,
        balance: Number(balanceText),
      })
      liabilityBalances.push(balanceText)
    } else if (row.rootType === 'equity') {
      const balanceText = subMoney(creditText, debitText, currency) // Natural credit balance
      equity.push({
        accountId: row.accountId,
        accountNumber: row.accountNumber,
        accountName: row.accountName,
        rootType: row.rootType,
        accountType: row.accountType,
        balance: Number(balanceText),
      })
      equityBalances.push(balanceText)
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
    totalAssets: Number(sumMoney(assetBalances, currency)),
    totalLiabilities: Number(sumMoney(liabilityBalances, currency)),
    totalEquity: Number(sumMoney(equityBalances, currency)),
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
    lineKind: glEntries.lineKind,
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
