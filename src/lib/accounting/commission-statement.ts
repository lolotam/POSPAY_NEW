/**
 * Station 4.6, T035: the accounting legs of a salon commission settlement
 * (specs/003-salon-commission-statement/contracts/api.md section 9,
 * data-model.md section 2.3, research.md R07 and R08).
 *
 * A bank transfer settles a commission payout with exactly one balanced voucher:
 * the commission cost account is debited and the bank account is credited, both
 * with the settled amount, never with the exact approved amount. The legs are
 * written inside the transaction of the settlement, and nothing is announced
 * here: the caller notifies after its transaction commits.
 *
 * A missing, inactive, foreign or invalid account is a configuration failure and
 * a closed or uncovered period is a period failure; both throw, so the whole
 * settlement rolls back and the statement stays approved.
 */

import { sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { toDbAmount } from '@/lib/money/money'
import { createExactGLEntries } from './gl'

/** The settlement cannot post because the accounting configuration is unusable. */
export class AccountingConfigurationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AccountingConfigurationError'
  }
}

/** The settlement cannot post because the payment date is outside the open period. */
export class AccountingPeriodClosedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AccountingPeriodClosedError'
  }
}

/** The accounting settings of the company, as the settlement locked them. */
export interface SalonAccountingSnapshot {
  autoPostSales: boolean
  fiscalYearId: string | null
  expenseAccountId: string | null
  cogsAccountId: string | null
  salaryExpenseAccountId: string | null
  bankAccountId: string | null
}

/** The voucher a settlement posted (contracts/api.md section 9). */
export interface SalonSettlementVoucher {
  type: 'commission_payout'
  id: string
}

/** The rows of a raw statement of the tenant handle. */
async function rowsOf<T>(db: TenantDb, query: ReturnType<typeof sql>): Promise<T[]> {
  const result = await db.execute(query)
  return ((result as { rows?: unknown[] }).rows ?? []) as T[]
}

/**
 * Locks the accounting settings row of the company for the rest of the
 * transaction and answers its snapshot, or null when the company has none.
 *
 * The lock is taken before the first accounting entry is written, so two
 * settlements of the same company cannot read a configuration the other one is
 * changing. A read that fails throws: the caller aborts the settlement.
 */
export async function readLockedSalonAccountingSnapshot(
  db: TenantDb,
  tenantId: string,
): Promise<SalonAccountingSnapshot | null> {
  const [row] = await rowsOf<{
    auto_post_sales: boolean
    current_fiscal_year_id: string | null
    default_expense_account_id: string | null
    default_cogs_account_id: string | null
    default_salary_expense_account_id: string | null
    default_bank_account_id: string | null
  }>(
    db,
    sql`
      SELECT auto_post_sales, current_fiscal_year_id, default_expense_account_id,
             default_cogs_account_id, default_salary_expense_account_id,
             default_bank_account_id
        FROM accounting_settings
       WHERE tenant_id = ${tenantId}::uuid
         FOR UPDATE
    `,
  )
  if (!row) return null

  return {
    autoPostSales: row.auto_post_sales === true,
    fiscalYearId: row.current_fiscal_year_id,
    expenseAccountId: row.default_expense_account_id,
    cogsAccountId: row.default_cogs_account_id,
    salaryExpenseAccountId: row.default_salary_expense_account_id,
    bankAccountId: row.default_bank_account_id,
  }
}

interface ResolvedAccount {
  id: string
  account_type: string
  root_type: string
  currency: string
}

/** The account types that may carry the cost of a commission. */
const COMMISSION_COST_ACCOUNT_TYPES = ['expense_account', 'cost_of_goods_sold']

/** One account of the company; a foreign, missing or unusable account is a configuration failure. */
async function resolveAccount(
  db: TenantDb,
  tenantId: string,
  accountId: string | null,
  role: string,
): Promise<ResolvedAccount> {
  if (!accountId) {
    throw new AccountingConfigurationError('No ' + role + ' account is configured for a commission settlement')
  }

  const [account] = await rowsOf<ResolvedAccount>(
    db,
    sql`
      SELECT id, account_type, root_type, currency
        FROM chart_of_accounts
       WHERE tenant_id = ${tenantId}::uuid AND id = ${accountId}::uuid
         AND is_active AND NOT is_group
    `,
  )
  if (!account) {
    throw new AccountingConfigurationError(
      'The ' + role + ' account of a commission settlement is missing, inactive or foreign',
    )
  }
  return account
}

/**
 * An account that carries money of another currency may never carry the money
 * of the settlement: the voucher of a settlement is in the currency of the
 * statement.
 */
function assertAccountCurrency(account: ResolvedAccount, currency: string, role: string): void {
  if (account.currency !== currency) {
    throw new AccountingConfigurationError(
      'The ' + role + ' account of a commission settlement is in ' + account.currency +
        ', and the settlement is in ' + currency,
    )
  }
}

/**
 * The bank account a bank transfer settles into.
 *
 * The priority follows plan.md section 5: the ENABLED mapping of the bank
 * transfer wins over the configured bank default, because the mapping names
 * the account the transfer leaves. A mapping that is DISABLED is refused
 * instead of being bypassed: the company turned the method off, and a
 * settlement may not settle through a method the company does not use.
 *
 * A mapping that names no account is no mapping at all: the configured
 * default of the settings answers then, and the default bank account of the
 * company is the last resort.
 *
 * A mapping that resolves to anything but a bank account is refused: a bank
 * transfer may never settle into Cash (FR-027).
 */
async function resolveBankAccount(
  db: TenantDb,
  tenantId: string,
  configured: string | null,
  currency: string,
): Promise<ResolvedAccount> {
  const [mapping] = await rowsOf<{ default_account_id: string | null; is_enabled: boolean }>(
    db,
    sql`
      SELECT default_account_id, is_enabled
        FROM modes_of_payment
       WHERE tenant_id = ${tenantId}::uuid AND method_key = 'bank_transfer'
       ORDER BY created_at, id
       LIMIT 1
    `,
  )

  let candidate: string | null = null

  if (mapping) {
    if (!mapping.is_enabled) {
      throw new AccountingConfigurationError(
        'The bank transfer method of the company is disabled',
      )
    }
    candidate = mapping.default_account_id
  }

  if (!candidate) candidate = configured

  if (!candidate) {
    const [bank] = await rowsOf<{ account_id: string | null }>(
      db,
      sql`
        SELECT account_id
          FROM bank_accounts
         WHERE tenant_id = ${tenantId}::uuid AND is_active AND account_id IS NOT NULL
         ORDER BY is_default DESC, created_at, id
         LIMIT 1
      `,
    )
    candidate = bank?.account_id ?? null
  }

  const account = await resolveAccount(db, tenantId, candidate, 'bank')
  if (account.account_type !== 'bank') {
    throw new AccountingConfigurationError(
      'A bank transfer may never settle into an account that is not a bank account',
    )
  }
  assertAccountCurrency(account, currency, 'bank')
  return account
}

/**
 * The account that carries the cost of the commission.
 *
 * The configured commission cost account answers first: it is the account the
 * company set aside for the cost of its commissions (the existing
 * defaultCOGSAccountId convention). The general expense account and the
 * salary expense account answer only when no commission cost account is
 * configured.
 *
 * An account that cannot carry a cost is refused: a bank account may never
 * carry the cost of a commission.
 */
async function resolveCommissionCostAccount(
  db: TenantDb,
  tenantId: string,
  snapshot: SalonAccountingSnapshot,
  currency: string,
): Promise<ResolvedAccount> {
  const configured =
    snapshot.cogsAccountId ?? snapshot.expenseAccountId ?? snapshot.salaryExpenseAccountId

  const account = await resolveAccount(db, tenantId, configured, 'commission cost')
  if (
    account.root_type !== 'expense' ||
    !COMMISSION_COST_ACCOUNT_TYPES.includes(account.account_type)
  ) {
    throw new AccountingConfigurationError(
      'The commission cost account of a commission settlement cannot carry a commission cost',
    )
  }
  assertAccountCurrency(account, currency, 'commission cost')
  return account
}

/** The open fiscal period of the payment date; a closed or uncovered period is a period failure. */
async function assertOpenPeriod(
  db: TenantDb,
  tenantId: string,
  fiscalYearId: string | null,
  postingDate: string,
): Promise<string> {
  if (!fiscalYearId) {
    throw new AccountingConfigurationError('No fiscal year is configured for a commission settlement')
  }

  const [period] = await rowsOf<{
    id: string
    name: string
    start_date: string
    end_date: string
    is_closed: boolean
  }>(
    db,
    sql`
      SELECT id, name, start_date::text AS start_date, end_date::text AS end_date, is_closed
        FROM fiscal_years
       WHERE tenant_id = ${tenantId}::uuid AND id = ${fiscalYearId}::uuid
         FOR UPDATE
    `,
  )
  if (!period) {
    throw new AccountingConfigurationError('The fiscal year of a commission settlement is not one of this company')
  }
  if (period.is_closed) {
    throw new AccountingPeriodClosedError('The fiscal year ' + period.name + ' is closed')
  }
  if (postingDate < period.start_date || postingDate > period.end_date) {
    throw new AccountingPeriodClosedError(
      'The payment date ' + postingDate + ' is outside the fiscal year ' + period.name,
    )
  }
  return period.id
}

/** The voucher of a salon commission settlement. */
export interface SalonSettlementVoucherInput {
  tenantId: string
  statementId: string
  voucherNumber: string
  /** The currency of the statement and of the settlement. */
  currency: string
  /** The settled amount, at the precision of the currency. */
  amount: string
  /** The payment date, YYYY-MM-DD. */
  postingDate: string
  snapshot: SalonAccountingSnapshot
}

/**
 * Writes the bank legs of one salon commission settlement inside the transaction
 * of the caller, and answers the voucher it wrote.
 *
 * @param db - The tenant transaction of the settlement
 * @param input - The settlement and the locked accounting snapshot
 */
export async function postSalonSettlementVoucher(
  db: TenantDb,
  input: SalonSettlementVoucherInput,
): Promise<SalonSettlementVoucher> {
  const { tenantId, statementId, currency, snapshot } = input

  const cost = await resolveCommissionCostAccount(db, tenantId, snapshot, currency)
  const bank = await resolveBankAccount(db, tenantId, snapshot.bankAccountId, currency)
  if (cost.id === bank.id) {
    throw new AccountingConfigurationError(
      'The commission cost account of a commission settlement may never be the bank account it pays from',
    )
  }
  const fiscalYearId = await assertOpenPeriod(db, tenantId, snapshot.fiscalYearId, input.postingDate)

  // The voucher carries the settled amount, never the exact approved amount.
  const amount = toDbAmount(input.amount, currency, { integerDigits: 13 })
  const zero = toDbAmount('0', currency, { integerDigits: 13 })
  const remarks = 'Commission settlement ' + input.voucherNumber

  await createExactGLEntries(db, {
    tenantId,
    postingDate: input.postingDate,
    voucherType: 'commission_payout',
    voucherId: statementId,
    voucherNumber: input.voucherNumber,
    fiscalYearId,
    entries: [
      { accountId: cost.id, debit: amount, credit: zero, remarks },
      { accountId: bank.id, debit: zero, credit: amount, remarks },
    ],
  })

  return { type: 'commission_payout', id: statementId }
}
