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
import {
  createExactGLEntries,
  lockTenantUsageForGL,
  type ExactGLAccountExpectation,
  type ExactGLAccountRow,
} from './gl'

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

/** The account types that may carry the cost of a commission. */
const COMMISSION_COST_ACCOUNT_TYPES = ['expense_account', 'cost_of_goods_sold']

/**
 * The check of an account the settlement posts into, run on the LOCKED row.
 *
 * The writer of the voucher locks the rows of the accounts and hands them to
 * the check of the caller, so the classification the check reads is the
 * classification of the account at the instant of the write: a change that
 * waits for the lock is refused until the transaction commits (P1-3 of the
 * review of the station).
 */
function accountExpectation(
  accountId: string,
  role: string,
  check: (row: ExactGLAccountRow) => void,
): ExactGLAccountExpectation {
  return {
    accountId,
    check: (row) => {
      if (!row || !row.is_active || row.is_group) {
        throw new AccountingConfigurationError(
          'The ' + role + ' account of a commission settlement is missing, inactive or foreign',
        )
      }
      check(row)
    },
  }
}

/**
 * An account that carries money of another currency may never carry the money
 * of the settlement: the voucher of a settlement is in the currency of the
 * statement.
 */
function assertAccountCurrency(account: ExactGLAccountRow, currency: string, role: string): void {
  if (account.currency !== currency) {
    throw new AccountingConfigurationError(
      'The ' + role + ' account of a commission settlement is in ' + account.currency +
        ', and the settlement is in ' + currency,
    )
  }
}

/**
 * The account a bank transfer settles into.
 *
 * The priority follows plan.md section 5: the ENABLED mapping of the bank
 * transfer wins over the configured bank default, because the mapping names
 * the account the transfer leaves. A mapping that is DISABLED is refused
 * instead of being bypassed: the company turned the method off, and a
 * settlement may not settle through a method the company does not use.
 *
 * A mapping that names no account is a broken configuration: the company
 * bound the transfer to a method that has no account, and the settlement is
 * refused (409 ACCOUNTING_CONFIGURATION_REQUIRED) instead of falling back to
 * another bank the company never chose for it (P1-4 of the third review).
 *
 * Without a mapping at all, the configured bank default of the company
 * answers. There is no third answer: the first active bank of the company is
 * not a configuration of the settlement, so a company that configured no bank
 * account is refused (409 ACCOUNTING_CONFIGURATION_REQUIRED) instead of
 * settling into a bank it never chose (P1-2 of the review of the station).
 *
 * The mapping is LOCKED: the account the transfer leaves is fixed for the
 * rest of the transaction, so a change of the payment method waits for the
 * settlement instead of crossing it. The lock is a SHARE: it holds the row
 * against a change of the mapping, and it never blocks a payment that names
 * the method in a foreign key (P1-5 of the fourth review).
 */
async function resolveBankAccountId(
  db: TenantDb,
  tenantId: string,
  configured: string | null,
): Promise<string> {
  const [mapping] = await rowsOf<{ default_account_id: string | null; is_enabled: boolean }>(
    db,
    sql`
      SELECT default_account_id, is_enabled
        FROM modes_of_payment
       WHERE tenant_id = ${tenantId}::uuid AND method_key = 'bank_transfer'
       ORDER BY created_at, id
       LIMIT 1
         FOR SHARE
    `,
  )

  let candidate: string | null = null

  if (mapping) {
    if (!mapping.is_enabled) {
      throw new AccountingConfigurationError(
        'The bank transfer method of the company is disabled',
      )
    }
    // A mapping that names no account is a broken configuration of the
    // company: it bound the transfer to a method that has no account. The
    // settlement may not fall back to another bank the company never chose
    // for it (P1-4 of the third review).
    if (!mapping.default_account_id) {
      throw new AccountingConfigurationError(
        'The bank transfer method of the company names no account',
      )
    }
    candidate = mapping.default_account_id
  }

  if (!candidate) candidate = configured

  if (!candidate) {
    throw new AccountingConfigurationError(
      'No bank account is configured for a commission settlement',
    )
  }
  return candidate
}

/**
 * The account that carries the cost of the commission.
 *
 * It is the account the company set aside for the cost of its commissions:
 * the existing defaultCOGSAccountId convention of plan.md section 5. There is
 * no other answer: the general expense account and the salary expense account
 * are other accounts of the company, and a settlement may never post the cost
 * of a commission into one of them instead of the account the company
 * configured for it (P1-2 of the review of the station). A company that
 * configured no commission cost account is refused (409
 * ACCOUNTING_CONFIGURATION_REQUIRED).
 *
 * The classification of the account is checked on the row the writer of the
 * voucher locks, not on a row read before the lock.
 */
function commissionCostAccountId(snapshot: SalonAccountingSnapshot): string {
  const configured = snapshot.cogsAccountId
  if (!configured) {
    throw new AccountingConfigurationError(
      'No commission cost account is configured for a commission settlement',
    )
  }
  return configured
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

  // Station 0189: the row of the usage of the company comes BEFORE the
  // year of the voucher (slot 12 before slot 13 of docs/pospay/LOCK_ORDER.md),
  // so a writer of the ledger never meets a writer of a tracked table in the
  // opposite order (40P01).
  await lockTenantUsageForGL(db, tenantId)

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
         FOR SHARE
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

  // The accounts of the voucher are the ones the company configured. They are
  // only IDENTIFIED here: the writer of the voucher locks their rows and
  // checks their classification on the locked rows.
  const costId = commissionCostAccountId(snapshot)
  // Station 0189: accounting_settings (:92) -> tenant_usage (slot 12) ->
  // modes_of_payment (:186) -> fiscal_years (:278), the order of
  // docs/pospay/LOCK_ORDER.md: the row of the usage is taken before the mapping
  // of the bank transfer, which the next call locks FOR SHARE.
  await lockTenantUsageForGL(db, tenantId)
  const bankId = await resolveBankAccountId(db, tenantId, snapshot.bankAccountId)
  if (costId === bankId) {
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
      { accountId: costId, debit: amount, credit: zero, remarks },
      { accountId: bankId, debit: zero, credit: amount, remarks },
    ],
    // The classification of the accounts is checked on the rows the writer
    // locks: the cost account carries a commission cost, and the account the
    // transfer leaves is a bank account of the currency of the settlement.
    accounts: [
      accountExpectation(costId, 'commission cost', (row) => {
        if (
          row.root_type !== 'expense' ||
          !COMMISSION_COST_ACCOUNT_TYPES.includes(row.account_type)
        ) {
          throw new AccountingConfigurationError(
            'The commission cost account of a commission settlement cannot carry a commission cost',
          )
        }
        assertAccountCurrency(row, currency, 'commission cost')
      }),
      accountExpectation(bankId, 'bank', (row) => {
        // The account the transfer leaves is an asset of the company and a
        // bank account: a row that carries another root type is not a bank,
        // whatever its account type says (P1-4 of the third review).
        if (row.account_type !== 'bank' || row.root_type !== 'asset') {
          throw new AccountingConfigurationError(
            'A bank transfer may never settle into an account that is not a bank account',
          )
        }
        assertAccountCurrency(row, currency, 'bank')
      }),
    ],
  })

  return { type: 'commission_payout', id: statementId }
}
