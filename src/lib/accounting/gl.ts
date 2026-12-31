// Core General Ledger functions
// Creates, validates, and reverses GL entries using double-entry bookkeeping

import { eq, and, or, asc, sql, lte, inArray, type SQL } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { glEntries, chartOfAccounts, fiscalYears, costCenters } from '@/lib/db/schema'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { compareMoney, isZeroMoney, parseMoneyInput, subMoney, sumMoney, toDbAmount, toMinor, type MoneyInput } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toAmountText } from '@/lib/utils/round'
import { knetBankAccountRefusal } from '@/lib/accounting/knet-bank-account-setting'

// Accept any drizzle DB instance (PgTransaction or NodePgDatabase)
// Both support insert/select/update which is all we need
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbOrTx = any

export interface GLEntryInput {
  accountId: string
  /**
   * The amount of the line. It is decimal text at the decimals of the
   * currency of the tenant: the money of the ledger keeps its third decimal
   * from the screen to the column, so the amount is never carried as a float.
   */
  debit?: MoneyInput
  credit?: MoneyInput
  partyType?: 'customer' | 'supplier' | 'employee' | null
  partyId?: string | null
  costCenterId?: string | null
  againstVoucherType?: string | null
  againstVoucherId?: string | null
  remarks?: string | null
  /**
   * Station 5.2: the generic classification of the line. Ordinary restaurant
   * merchandise revenue is `goods`; service revenue and actual service
   * refund debits are `service_charge`. Unrelated tender, tax, COGS and other
   * lines stay unclassified. The classification is independent of paymentTag.
   */
  lineKind?: 'goods' | 'service_charge' | null
  /**
   * The tag of the money of the line (R36).
   *
   * A line of a KNET amount carries the tag 'knet': the writer checks the
   * LOCKED row of its account and refuses the voucher when the account is
   * not a bank account of the company, so the money of a KNET amount never
   * lands in the drawer.
   */
  paymentTag?: 'knet'
}

export interface GLPostingInput {
  tenantId: string
  postingDate: string // YYYY-MM-DD
  voucherType: string
  voucherId: string
  voucherNumber?: string
  fiscalYearId?: string | null
  isOpening?: boolean
  skipFiscalYearValidation?: boolean // Only for period-closing entries
  entries: GLEntryInput[]
  /**
   * The currency of the tenant. When it is missing the currency is read from the
   * tenant row, so a caller that already knows it does not pay for a second query.
   */
  currency?: string
  /**
   * The checks the caller runs on the LOCKED row of its accounts.
   *
   * A caller that knows the classification its accounts must carry (the root
   * type of an income account, for instance) declares it here, and the writer
   * runs it on the row it LOCKED: the classification the caller checks is the
   * classification of the account at the instant of the write, and a change
   * that waits for the lock is refused until the transaction commits.
   */
  accountChecks?: readonly GLAccountExpectation[]
}

/**
 * Reads a money amount a request sent, at the currency's decimals.
 *
 * The amount arrives as decimal text; the currency decides how many decimals it may
 * carry. An amount with more decimals than the currency has is refused (null) instead
 * of being rounded, so `1.235` is accepted for KWD and refused for SAR.
 */
export function readMoneyAmount(text: string, currency: string): string | null {
  const parsed = parseMoneyInput(text, currency)
  return parsed.ok ? parsed.value : null
}

/**
 * Validates that total debits equal total credits (fundamental double-entry rule)
 *
 * The sums are exact: the amounts are decimal text at the currency's decimals.
 */
export function validateDoubleEntry(
  entries: GLEntryInput[],
  currency: string
): { valid: boolean; difference: string } {
  const totalDebit = sumMoney(
    entries.map((entry) => toAmountText(entry.debit || 0)),
    currency
  )
  const totalCredit = sumMoney(
    entries.map((entry) => toAmountText(entry.credit || 0)),
    currency
  )

  const difference = subMoney(totalDebit, totalCredit, currency)

  return {
    valid: difference === '0.000' || difference === '0.00' || Number(difference) === 0,
    difference,
  }
}

/**
 * The lock plan of the general ledger, on the level of the transaction.
 *
 * The order of the locks of the ledger is always the same: every fiscal year
 * of the transaction, by identifier, and then every account of the
 * transaction, by identifier. A transaction that writes two vouchers of two
 * years would otherwise lock an account of the first year and then the year
 * of the second one, while the closing of that year locks the year and then
 * the accounts: the two transactions would wait for each other, and
 * PostgreSQL would abort one of them with 40P01 (P1-2 of the fourth review).
 *
 * The plan is collected BEFORE the first write of the transaction: a caller
 * that writes several vouchers declares them all, and the locks are taken
 * once, in that order.
 */
interface GLLockPlan {
  /** Every fiscal year of the transaction. */
  fiscalYearIds: Set<string>
  /** Every account of the transaction. */
  accountIds: Set<string>
  /** The years whose lock is already taken. */
  lockedFiscalYearIds: Set<string>
  /** The accounts whose lock is already taken. */
  lockedAccountIds: Set<string>
  /** The locked years, as they were read. */
  fiscalYears: Map<string, GLFiscalYearRow>
  /** The locked accounts, as they were read. */
  accounts: Map<string, GLAccountRow>
  /** Whether the row of the usage of the company is already locked. */
  tenantUsageLocked: boolean
}

/** A fiscal year, as the plan reads it on the locked row. */
interface GLFiscalYearRow {
  id: string
  name: string
  startDate: string
  endDate: string
  isClosed: boolean
}

/** An account, as the plan reads it on the locked row. */
interface GLAccountRow {
  id: string
  name: string
  isActive: boolean
  /** The type of the account (bank, cash, receivable, ...). */
  accountType: string
  /** The company the account belongs to. */
  tenantId: string
  /** A group of accounts never carries a posting. */
  isGroup: boolean
  /** The side of the ledger the account belongs to (asset, liability, income, expense, equity). */
  rootType: string
}

/**
 * The row of an account, as the plan reads it on the LOCKED row.
 *
 * A caller that knows the classification its account must carry (the root
 * type of an income account, for instance) declares it, and the writer runs
 * the check on the row it LOCKED: the classification the caller checks is the
 * classification of the account at the instant of the write, and a change
 * that waits for the lock is refused until the transaction commits.
 */
export type GLLockedAccountRow = GLAccountRow

/**
 * The check a caller runs on the LOCKED row of one of its accounts.
 *
 * The row is null when the account is not one of the company of the voucher.
 */
export interface GLAccountExpectation {
  accountId: string
  check?: (row: GLLockedAccountRow | null) => void
}

/**
 * The failure of a check a caller runs on the LOCKED row of one of its
 * accounts.
 *
 * The code travels with the failure, so the route that asked for the posting
 * answers the caller with the code of the refusal (GL_ACCOUNT_INVALID)
 * instead of the sentence of the server.
 */
export class GLAccountInvalidError extends Error {
  readonly code = 'GL_ACCOUNT_INVALID'

  constructor(message: string) {
    super(message)
    this.name = 'GLAccountInvalidError'
  }
}

/**
 * The refusal of a fiscal year that is not a fiscal year of the company of
 * the voucher (R36, fix round 4, P7).
 *
 * The year of a voucher belongs to the company of the voucher: the year of
 * another company, and a year that does not exist, are refused with a TYPED
 * error, so the route answers a 400 with the code of the refusal instead of
 * a fault of the server.
 *
 * The class lives beside the refusal of the invalid account, and the module
 * of the refusals (src/lib/accounting/gl-refusal.ts) re-exports it: the
 * writer of the ledger and the routes that answer the refusals read the same
 * class.
 */
export class GLFiscalYearNotFoundError extends Error {
  readonly code = 'GL_FISCAL_YEAR_NOT_FOUND'

  constructor(
    message: string = 'The fiscal year of this voucher is not a fiscal year of this company. Go to Settings → Accounting to choose the fiscal year of the company.',
  ) {
    super(message)
    this.name = 'GLFiscalYearNotFoundError'
  }
}

/**
 * The refusal of a voucher whose fiscal year is closed.
 *
 * Both writers throw it with their existing messages preserved verbatim, so
 * callers that read the message (the salon payroll reversal classifies the
 * closed period by its text) keep their behaviour. The routes map the refusal
 * locally (409 GL_FISCAL_YEAR_CLOSED); the shared glRefusal() stays a 400-only
 * mapper and is not extended for it.
 */
export class GLFiscalYearClosedError extends Error {
  readonly code = 'GL_FISCAL_YEAR_CLOSED'

  constructor(message: string) {
    super(message)
    this.name = 'GLFiscalYearClosedError'
  }
}

/**
 * The plan of every transaction of the process.
 *
 * The plan is kept for a TRANSACTION only. A handle that is not a
 * transaction runs every call in its own transaction, and the locks of a
 * call are released with it: a plan kept on such a handle would tell the
 * next call that the accounts and the years are already locked, and they are
 * not (the second reversal of a payroll cancel is exactly that case).
 */
const glLockPlans = new WeakMap<object, GLLockPlan>()

/** A plan with nothing in it yet. */
function newGLLockPlan(): GLLockPlan {
  return {
    fiscalYearIds: new Set<string>(),
    accountIds: new Set<string>(),
    lockedFiscalYearIds: new Set<string>(),
    lockedAccountIds: new Set<string>(),
    fiscalYears: new Map<string, GLFiscalYearRow>(),
    accounts: new Map<string, GLAccountRow>(),
    tenantUsageLocked: false,
  }
}

/**
 * True when the handle is a transaction: a transaction can roll back.
 *
 * The handle of a shared database cannot, so it is not a transaction, and it
 * keeps no plan between its calls.
 */
function isTransactionHandle(tx: DbOrTx): boolean {
  return typeof (tx as { rollback?: unknown }).rollback === 'function'
}

/**
 * The plan of the transaction of the caller.
 *
 * A transaction keeps its plan until it ends, so every write of the
 * transaction shares ONE order of locks. A handle that is not a transaction
 * gets a FRESH plan on every call: nothing is kept across the calls.
 */
function glLockPlanOf(tx: DbOrTx): GLLockPlan {
  if (!isTransactionHandle(tx)) return newGLLockPlan()
  const existing = glLockPlans.get(tx as object)
  if (existing) return existing
  const plan = newGLLockPlan()
  glLockPlans.set(tx as object, plan)
  return plan
}

/** The fiscal years and the accounts a transaction is going to write. */
export interface GLPostingPlan {
  /** The fiscal years of the writes of the transaction. */
  fiscalYearIds?: readonly (string | null | undefined)[]
  /** The accounts of the writes of the transaction. */
  accountIds?: readonly (string | null | undefined)[]
}

/**
 * Declares the fiscal years and the accounts a transaction is going to write.
 *
 * A caller that writes several vouchers in ONE transaction declares them all
 * before the first write: the locks are then taken once, the years by
 * identifier and then the accounts by identifier, and the transaction never
 * waits for another one on the way (P1-2 of the fourth review).
 *
 * @param tx - The transaction of the caller
 * @param plan - The fiscal years and the accounts of the writes
 */
export function planGLPosting(tx: DbOrTx, plan: GLPostingPlan): void {
  addToGLLockPlan(glLockPlanOf(tx), plan)
}

/**
 * Adds the years and the accounts of a write to a plan.
 *
 * @param plan - The plan of the transaction
 * @param declaration - The years and the accounts of the write
 */
function addToGLLockPlan(plan: GLLockPlan, declaration: GLPostingPlan): void {
  for (const id of declaration.fiscalYearIds ?? []) {
    if (id) plan.fiscalYearIds.add(id)
  }
  for (const id of declaration.accountIds ?? []) {
    if (id) plan.accountIds.add(id)
  }
}

/**
 * Declares the vouchers a transaction is going to reverse.
 *
 * The fiscal years and the accounts of the reversals are read from the
 * entries of the vouchers, so the plan of the transaction holds every year
 * of the transaction before its first write.
 *
 * A handle that is not a transaction keeps no plan between its calls: the
 * declaration is then read and dropped, and the locks are taken by the
 * write itself, as they were before the plan existed.
 *
 * @param tx - The transaction of the caller
 * @param tenantId - The company of the vouchers
 * @param vouchers - The vouchers the transaction is going to reverse
 */
export async function planGLReversals(
  tx: DbOrTx,
  tenantId: string,
  vouchers: readonly { voucherType: string; voucherId: string }[],
): Promise<void> {
  if (vouchers.length === 0) return

  const rows = await tx
    .select({
      fiscalYearId: glEntries.fiscalYearId,
      accountId: glEntries.accountId,
    })
    .from(glEntries)
    .where(
      and(
        eq(glEntries.tenantId, tenantId),
        or(
          ...vouchers.map((voucher) =>
            and(
              eq(glEntries.voucherType, voucher.voucherType),
              eq(glEntries.voucherId, voucher.voucherId),
            ),
          ),
        ),
      ),
    )

  planGLPosting(tx, {
    fiscalYearIds: rows.map((row: { fiscalYearId: string | null }) => row.fiscalYearId),
    accountIds: rows.map((row: { accountId: string }) => row.accountId),
  })
}

/**
 * Locks the row of the usage of the company, before the accounts of the ledger.
 *
 * The row of `tenant_usage` is the row the storage trigger updates on every
 * insert into a tracked table, so a writer of the ledger and a writer of a
 * tracked table met on the two rows in the opposite order: the writer of the
 * ledger held the accounts and asked for the row of the usage, while the writer
 * of the tracked table held the row of the usage and asked for the accounts
 * (40P01). The row of the usage is slot 12 and the accounts are slot 13 of
 * docs/pospay/LOCK_ORDER.md, and this lock is taken before the accounts.
 *
 * The lock is taken once per transaction: the plan of the transaction
 * remembers it, and a second write of the same transaction does not take it
 * again. A handle that is not a transaction takes the lock on every call,
 * because its locks do not outlive the call.
 *
 * @param tx - The transaction of the caller
 * @param tenantId - The company of the caller
 */
export async function lockTenantUsageForGL(tx: DbOrTx, tenantId: string): Promise<void> {
  const plan = glLockPlanOf(tx)
  if (plan.tenantUsageLocked) return
  await tx.execute(sql`SELECT public.lock_tenant_usage_for_gl(${tenantId}::uuid)`)
  plan.tenantUsageLocked = true
}

/**
 * Takes the locks of the plan of the transaction: the years by identifier,
 * then the accounts by identifier.
 *
 * The rows are read on the locked row, so the state the caller decides on is
 * the state at the instant of the write.
 *
 * @param tx - The transaction of the caller
 * @param plan - The plan of the transaction
 */
async function acquireGLLocks(tx: DbOrTx, plan: GLLockPlan, tenantId: string): Promise<GLLockPlan> {
  // The row of the usage of the company comes before the years and before the
  // accounts (slot 12 before slot 13 of docs/pospay/LOCK_ORDER.md).
  await lockTenantUsageForGL(tx, tenantId)

  const years = [...plan.fiscalYearIds]
    .filter((id) => !plan.lockedFiscalYearIds.has(id))
    .sort()

  if (years.length > 0) {
    // A year that was NOT declared before the first write of the transaction is
    // locked NOW, in the order of the plan (a KEY SHARE), and it is NEVER
    // refused. The paths that do not declare their years (the cancel of a
    // work order, the forfeit of a layaway, the cancel of a payroll run)
    // would break on a refusal, and their reversal would be skipped: the
    // ledger would keep the movement of the original voucher. A path that
    // declares its years (the cancel of a sale) keeps the strict order: the
    // years are locked before the accounts, so the transaction never waits
    // for the closing of a year while it holds an account (P1-2 of the
    // fourth review).
    const rows = await tx
      .select({
        id: fiscalYears.id,
        name: fiscalYears.name,
        startDate: fiscalYears.startDate,
        endDate: fiscalYears.endDate,
        isClosed: fiscalYears.isClosed,
      })
      .from(fiscalYears)
      .where(and(
        inArray(fiscalYears.id, years),
        // Station R36 (fix round 2, P6): the year of the voucher belongs to
        // the company of the voucher: the year of another company is never
        // the year of this one.
        eq(fiscalYears.tenantId, tenantId),
      ))
      .orderBy(asc(fiscalYears.id))
      .for('key share')

    for (const row of rows) {
      plan.fiscalYears.set(row.id, row as GLFiscalYearRow)
      plan.lockedFiscalYearIds.add(row.id)
    }
  }

  const accounts = [...plan.accountIds]
    .filter((id) => !plan.lockedAccountIds.has(id))
    .sort()

  if (accounts.length > 0) {
    const rows = await tx
      .select({
        id: chartOfAccounts.id,
        name: chartOfAccounts.name,
        isActive: chartOfAccounts.isActive,
        tenantId: chartOfAccounts.tenantId,
        isGroup: chartOfAccounts.isGroup,
        rootType: chartOfAccounts.rootType,
        // Station R36: the type of the account is read on the LOCKED row, so
        // the check of a KNET line runs on the classification of the account
        // at the instant of the write.
        accountType: chartOfAccounts.accountType,
      })
      .from(chartOfAccounts)
      .where(and(
        inArray(chartOfAccounts.id, accounts),
        // Station R36 (fix round 2, P6): the accounts of the voucher belong
        // to the company of the voucher: an account of another company is
        // never an account of this one.
        eq(chartOfAccounts.tenantId, tenantId),
      ))
      .orderBy(asc(chartOfAccounts.id))
      .for('no key update')

    for (const row of rows) {
      plan.accounts.set(row.id, row as GLAccountRow)
      plan.lockedAccountIds.add(row.id)
    }
  }

  return plan
}
/**
 * Creates GL entries within a transaction. Validates double-entry before inserting.
 * Also updates account running balances.
 */
export async function createGLEntries(
  tx: DbOrTx,
  input: GLPostingInput
): Promise<string[]> {
  const { tenantId, postingDate, voucherType, voucherId, voucherNumber, fiscalYearId, isOpening, skipFiscalYearValidation, entries } = input

  if (entries.length === 0) {
    throw new Error('At least one GL entry is required')
  }

  // The currency of the tenant decides the number of decimals of every amount.
  const currency = input.currency || (await getTenantCurrency(tx, tenantId))

  // Station 5.2: a service_charge line is a single positive side of an
  // eligible voucher. Zero, negative or two-sided service lines are refused
  // instead of being skipped or written without classification.
  if (entries.some((entry) => entry.lineKind === 'service_charge')) {
    if (!['sale', 'refund', 'journal_entry'].includes(voucherType)) {
      throw new Error(`A service_charge GL entry is not allowed on voucher type "${voucherType}".`)
    }
    for (const entry of entries) {
      if (entry.lineKind !== 'service_charge') continue
      const debit = toDbAmount(entry.debit ?? '0', currency, { integerDigits: 13 })
      const credit = toDbAmount(entry.credit ?? '0', currency, { integerDigits: 13 })
      const debitMinor = toMinor(debit, currency)
      const creditMinor = toMinor(credit, currency)
      if (debitMinor < BigInt(0) || creditMinor < BigInt(0)) {
        throw new Error(`GL entry for account ${entry.accountId} carries a negative service_charge amount.`)
      }
      const debitPositive = debitMinor > BigInt(0)
      const creditPositive = creditMinor > BigInt(0)
      if (debitPositive === creditPositive) {
        throw new Error(
          `GL entry for account ${entry.accountId} must carry a positive single-sided service_charge amount.`,
        )
      }
    }
  }

  // Validate double-entry
  const validation = validateDoubleEntry(entries, currency)
  if (!validation.valid) {
    throw new Error(`Double-entry validation failed: debits and credits differ by ${validation.difference}`)
  }

  // The plan of the transaction collects every fiscal year and every account
  // of the ledger writes of the transaction, and the locks are taken in ONE
  // order: the years by identifier, then the accounts by identifier.
  //
  // The closing of a year locks the row of the year and then the accounts,
  // and a transaction that took an account and then a year would wait for the
  // closing while the closing waits for the account: a deadlock (P1-2 of the
  // fourth review). The lock of the year is a KEY SHARE: it waits for a
  // closing that holds the row, and it never makes two vouchers of the same
  // year wait for each other.
  //
  // A year that the plan did not know is locked when it appears, and it is
  // never refused: the write of the caller goes on, as it went before the
  // plan existed.
  const uniqueAccountIds = [...new Set(entries.map(e => e.accountId))]
  // The plan of the transaction: a transaction keeps ONE plan for all its
  // writes, and a handle that is not a transaction gets a fresh plan for
  // this call, because its locks do not outlive the call.
  const plan = glLockPlanOf(tx)
  addToGLLockPlan(plan, { fiscalYearIds: [fiscalYearId], accountIds: uniqueAccountIds })
  // Station 0189: the cost centers the lines name are taken first (KEY
  // SHARE, by identifier): cost_centers always comes before the usage row
  // (slot 12, tenant_usage) for a writer that reaches the ledger through
  // this function alone, and before the fiscal years and the accounts the
  // lines take a KEY SHARE on (slot 13).
  const uniqueCostCenterIds = [...new Set(entries.flatMap((entry) => entry.costCenterId ? [entry.costCenterId] : []))].sort()
  if (uniqueCostCenterIds.length > 0) {
    await tx
      .select({ id: costCenters.id })
      .from(costCenters)
      .where(and(
        eq(costCenters.tenantId, tenantId),
        inArray(costCenters.id, uniqueCostCenterIds),
      ))
      .orderBy(costCenters.id)
      .for('key share')
  }
  await acquireGLLocks(tx, plan, tenantId)

  // The state of the fiscal year is read on the locked row.
  if (fiscalYearId) {
    const fy = plan.fiscalYears.get(fiscalYearId)
    if (!fy) {
      // Station R36 (fix round 4, P7): the year of the voucher belongs to the
      // company of the voucher. The year of another company, and a year that
      // does not exist, are refused with a TYPED error: the route answers a
      // 400 with the code of the refusal.
      throw new GLFiscalYearNotFoundError()
    }
    if (!skipFiscalYearValidation) {
      if (fy.isClosed) {
        throw new GLFiscalYearClosedError(`Cannot post to closed fiscal year "${fy.name}". Reopen the fiscal year first.`)
      }
      if (postingDate < fy.startDate || postingDate > fy.endDate) {
        throw new Error(`Posting date ${postingDate} is outside fiscal year "${fy.name}" (${fy.startDate} to ${fy.endDate})`)
      }
    }
  }

  // The checks of the caller run on the LOCKED row, BEFORE the generic
  // checks of the writer: a caller that knows the classification its account
  // must carry (the root type of an income account, for instance) refuses the
  // voucher with its own error, and the row it reads is the row the
  // transaction holds the lock on until it commits.
  for (const expectation of input.accountChecks ?? []) {
    const account = plan.accounts.get(expectation.accountId) ?? null
    expectation.check?.(account)
  }

  // Station R36 (P2-d): the money of a KNET amount is money of the bank of
  // the company. The check runs on the LOCKED row of the account: a change
  // of the type of the account that waits for the lock is refused until the
  // transaction commits, so the money never lands in the drawer.
  for (const entry of entries) {
    if (entry.paymentTag !== 'knet') continue

    const account = plan.accounts.get(entry.accountId) ?? null
    if (!account || account.tenantId !== tenantId) {
      throw knetBankAccountRefusal(new GLAccountInvalidError(
        'The money of a KNET payment points at an account that is not one of the accounts of this company. Go to Settings → Accounting to choose the bank account of the company.',
      ))
    }
    if (account.accountType !== 'bank' || account.isGroup) {
      throw knetBankAccountRefusal(new GLAccountInvalidError(
        `The money of a KNET payment cannot be posted to "${account.name}": the money of a KNET amount is money of the bank. Go to Settings → Accounting to choose the bank account of the company.`,
      ))
    }
  }

  // Station R36 (fix round 2, P6): every account of the voucher belongs to
  // the company of the voucher. An account of another company is never an
  // account of this one: the voucher is REFUSED and NOTHING is written.
  const foreignAccountIds = uniqueAccountIds.filter((id) => {
    const account = plan.accounts.get(id)
    return !account || account.tenantId !== tenantId
  })
  if (foreignAccountIds.length > 0) {
    throw new GLAccountInvalidError(
      'The voucher points at an account that is not one of the accounts of this company. Go to Settings → Accounting to choose the accounts of the company.',
    )
  }

  // Validate all target accounts are active before posting.
  //
  // The rows are LOCKED in the order of their identifiers, until the commit of
  // the transaction: a closing that reads the balance of an account while a
  // voucher moves it must not close a balance that is still being written, and
  // two writers of the same accounts must never wait for each other (P2-1 of
  // the review of the station).
  //
  // The lock is a NO KEY UPDATE: it moves the balance of the account, but it
  // never changes its key, so a foreign key that names the account may take
  // its KEY SHARE lock at the same time. A plain FOR UPDATE would wait for
  // every draft that names the account, and a draft that names two accounts
  // would wait for a voucher that holds the first one (P1-3 of the third
  // review).
  const inactiveAccounts = uniqueAccountIds
    .map((id) => plan.accounts.get(id))
    .filter((account): account is GLAccountRow => !!account && !account.isActive)
  if (inactiveAccounts.length > 0) {
    const names = inactiveAccounts.map((a) => a.name).join(', ')
    throw new Error(`Cannot post to inactive account(s): ${names}`)
  }

  // Fix round 3 (HIGH-5): the accounts of the voucher are locked in ONE
  // fixed order (the id of the account) BEFORE any balance of them is
  // updated.
  //
  // The voucher of a sale touches the receivable before the cash, and the
  // voucher of a collection touches the cash before the receivable: two
  // transactions that post at the same time took the two accounts in
  // opposite orders and deadlocked. The accounts of the ledger are shared by
  // every branch of the company, so the deadlock was possible between two
  // branches as well.
  //
  // The lock is taken on every account of the voucher at once, sorted by its
  // id, so every writer of the ledger takes the accounts in the very same
  // order and no two of them can wait for each other.
  //
  // The lock is a NO KEY UPDATE (the rule of the ledger on main): the voucher
  // moves the balance of the account, but it never changes its key, so a
  // foreign key that names the account may take its KEY SHARE lock at the
  // same time. A plain FOR UPDATE waits for every draft that names the
  // account, and a draft that names two accounts waits for a voucher that
  // holds the first one: the voucher and the draft deadlock.
  await tx
    .select({ id: chartOfAccounts.id })
    .from(chartOfAccounts)
    .where(and(
      inArray(chartOfAccounts.id, [...uniqueAccountIds].sort()),
      // Station R36 (fix round 4, P7): the accounts of the voucher belong to
      // the company of the voucher: the lock of this second pass never
      // reaches the account of another company.
      eq(chartOfAccounts.tenantId, tenantId),
    ))
    .orderBy(asc(chartOfAccounts.id))
    .for('no key update')

  const insertedIds: string[] = []

  for (const entry of entries) {
    // The amounts are read as text and written as text: the column keeps
    // three decimals, and a text never loses one on the way.
    const debit = toDbAmount(entry.debit ?? '0', currency, { integerDigits: 13 })
    const credit = toDbAmount(entry.credit ?? '0', currency, { integerDigits: 13 })

    // Skip zero entries
    if (isZeroMoney(debit, currency) && isZeroMoney(credit, currency)) continue

    // A negative leg reverses the movement of the account while keeping the
    // voucher balanced (debit -1 and credit -1): refuse it instead of writing
    // a negative amount to the ledger.
    if (compareMoney(debit, '0', currency) < 0 || compareMoney(credit, '0', currency) < 0) {
      throw new Error(`GL entry for account ${entry.accountId} carries a negative amount (debit ${debit}, credit ${credit}).`)
    }

    // Validate debit XOR credit (not both on same entry)
    if (compareMoney(debit, '0', currency) > 0 && compareMoney(credit, '0', currency) > 0) {
      throw new Error(`GL entry for account ${entry.accountId} has both debit (${debit}) and credit (${credit}). Each entry must have only one.`)
    }

    const [inserted] = await tx.insert(glEntries).values({
      tenantId,
      postingDate,
      accountId: entry.accountId,
      debit,
      credit,
      partyType: entry.partyType || null,
      partyId: entry.partyId || null,
      costCenterId: entry.costCenterId || null,
      voucherType,
      voucherId,
      voucherNumber: voucherNumber || null,
      againstVoucherType: entry.againstVoucherType || null,
      againstVoucherId: entry.againstVoucherId || null,
      remarks: entry.remarks || null,
      lineKind: entry.lineKind ?? null,
      isOpening: isOpening || false,
      fiscalYearId: fiscalYearId || null,
    }).returning({ id: glEntries.id })

    insertedIds.push(inserted.id)

    // Update account running balance
    // Convention: balance is stored as (total debits - total credits) for ALL account types.
    // For asset/expense accounts, a positive stored balance = normal (debit) balance.
    // For liability/income/equity, a negative stored balance = normal (credit) balance.
    // Reports interpret the sign based on rootType (see reports.ts).
    // The change is exact: it is the difference of two amounts at the currency's decimals.
    const balanceChange = subMoney(
      toAmountText(debit),
      toAmountText(credit),
      currency
    )
    await tx.update(chartOfAccounts)
      .set({
        balance: sql`CAST(CAST(${chartOfAccounts.balance} AS numeric) + ${balanceChange} AS numeric(16,3))`,
        updatedAt: new Date(),
      })
      // Station R36 (P2-e): the balance is moved on the account of the
      // company of the voucher, and never on the account of another company.
      .where(and(
        eq(chartOfAccounts.id, entry.accountId),
        eq(chartOfAccounts.tenantId, tenantId),
      ))
  }

  // Broadcast GL entry creation and affected account updates for real-time UI refresh
  if (insertedIds.length > 0) {
    logAndBroadcast(tenantId, 'gl-entry', 'created', voucherId)
    // Notify account updates so COA balances refresh
    const affectedAccountIds = new Set(entries.filter(e => !isZeroMoney(e.debit ?? '0', currency) || !isZeroMoney(e.credit ?? '0', currency)).map(e => e.accountId))
    for (const accountId of affectedAccountIds) {
      logAndBroadcast(tenantId, 'account', 'updated', accountId)
    }
  }

  return insertedIds
}

/**
 * Reverses all GL entries for a given voucher by creating opposite entries.
 * Used for voids, cancellations, and corrections.
 */
export async function reverseGLEntries(
  tx: DbOrTx,
  tenantId: string,
  voucherType: string,
  voucherId: string,
  reversalDate?: string
): Promise<string[]> {
  // Find all existing entries for this voucher, excluding any prior reversal entries
  const allEntries = await tx.select()
    .from(glEntries)
    .where(and(
      eq(glEntries.tenantId, tenantId),
      eq(glEntries.voucherType, voucherType),
      eq(glEntries.voucherId, voucherId),
    ))

  // Filter out reversal entries to prevent double-reversal
  const existingEntries = allEntries.filter((e: { remarks?: string | null; voucherNumber?: string | null }) =>
    !e.remarks?.startsWith('Reversal:') &&
    !e.voucherNumber?.startsWith('REV-')
  )

  if (existingEntries.length === 0) {
    return [] // No entries to reverse (or already reversed)
  }

  // Check if reversal already exists (guard against double-reversal)
  const hasReversal = allEntries.some((e: { remarks?: string | null; voucherNumber?: string | null }) =>
    e.remarks?.startsWith('Reversal:') || e.voucherNumber?.startsWith('REV-')
  )
  if (hasReversal) {
    return [] // Already reversed, skip
  }

  // Create reversal entries (swap debits and credits)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const reversalEntries: GLEntryInput[] = existingEntries.map((entry: any) => ({
    accountId: entry.accountId,
    // The amounts are swapped as the decimal text the ledger stored: a
    // reversal never carries a third decimal through a float.
    debit: toAmountText(entry.credit), // Swap
    credit: toAmountText(entry.debit), // Swap
    partyType: entry.partyType,
    partyId: entry.partyId,
    costCenterId: entry.costCenterId,
    lineKind: entry.lineKind ?? null,
    remarks: `Reversal: ${entry.remarks || ''}`.trim(),
  }))

  return createGLEntries(tx, {
    tenantId,
    postingDate: reversalDate || existingEntries[0].postingDate,
    voucherType: voucherType,
    voucherId: voucherId,
    voucherNumber: existingEntries[0].voucherNumber ? `REV-${existingEntries[0].voucherNumber}` : undefined,
    fiscalYearId: existingEntries[0].fiscalYearId,
    entries: reversalEntries,
  })
}


/**
 * Station 5.2 (plan §4.2): the historical service posting evidence of an
 * original sale.
 *
 * Finds the original positive `service_charge` credit of the original sale
 * voucher, excluding unrelated vouchers, reversal entries and other tenants.
 * An absent voucher or absent typed service credit yields `missing`;
 * conflicting, duplicated or unusable attribution yields `unusable` and does
 * not silently trust foreign or contradictory account evidence. A database
 * read failure propagates: it is never converted into missing evidence.
 */
export type ServicePostingEvidence =
  | { status: 'available'; accountId: string; costCenterId: string | null }
  | { status: 'missing' }
  | { status: 'unusable'; reason: string }

export async function resolveServiceChargePostingEvidence(
  tx: DbOrTx,
  input: {
    tenantId: string
    originalSaleId: string
    originalServiceLineId?: string | null
    originalServiceAmount: MoneyInput
  },
): Promise<ServicePostingEvidence> {
  const { tenantId, originalSaleId } = input
  const currency = await getTenantCurrency(tx, tenantId)
  const expectedMinor = toMinor(input.originalServiceAmount, currency)
  if (expectedMinor <= BigInt(0)) {
    return { status: 'unusable', reason: 'The original invoice carries no positive service charge.' }
  }

  const rows: {
    id: string
    accountId: string
    debit: string
    credit: string
    costCenterId: string | null
    remarks: string | null
    voucherNumber: string | null
  }[] = await tx
    .select({
      id: glEntries.id,
      accountId: glEntries.accountId,
      debit: glEntries.debit,
      credit: glEntries.credit,
      costCenterId: glEntries.costCenterId,
      remarks: glEntries.remarks,
      voucherNumber: glEntries.voucherNumber,
    })
    .from(glEntries)
    .where(and(
      eq(glEntries.tenantId, tenantId),
      eq(glEntries.voucherType, 'sale'),
      eq(glEntries.voucherId, originalSaleId),
      eq(glEntries.lineKind, 'service_charge'),
    ))

  const originalRows = rows.filter(
    (row) =>
      !(row.remarks ?? '').startsWith('Reversal:') &&
      !(row.voucherNumber ?? '').startsWith('REV-'),
  )
  if (originalRows.length === 0) return { status: 'missing' }
  if (originalRows.length > 1) {
    return {
      status: 'unusable',
      reason: 'More than one original service charge posting was found for the invoice.',
    }
  }

  const row = originalRows[0]
  const debitMinor = toMinor(row.debit, currency)
  const creditMinor = toMinor(row.credit, currency)
  if (
    debitMinor !== BigInt(0) ||
    creditMinor <= BigInt(0) ||
    creditMinor !== expectedMinor
  ) {
    return {
      status: 'unusable',
      reason: 'The original service charge posting does not carry the original single-sided credit amount.',
    }
  }

  const [account] = await tx
    .select({
      id: chartOfAccounts.id,
      tenantId: chartOfAccounts.tenantId,
      rootType: chartOfAccounts.rootType,
      isGroup: chartOfAccounts.isGroup,
      isActive: chartOfAccounts.isActive,
    })
    .from(chartOfAccounts)
    .where(and(
      eq(chartOfAccounts.id, row.accountId),
      eq(chartOfAccounts.tenantId, tenantId),
    ))
    .limit(1)
  if (!account || account.tenantId !== tenantId) {
    return {
      status: 'unusable',
      reason: 'The account of the original service charge posting does not belong to this company.',
    }
  }
  if (!account.isActive || account.isGroup || account.rootType !== 'income') {
    return {
      status: 'unusable',
      reason: 'The original service charge account is not an active posting income account.',
    }
  }

  if (row.costCenterId) {
    const [center] = await tx
      .select({ id: costCenters.id, tenantId: costCenters.tenantId })
      .from(costCenters)
      .where(and(
        eq(costCenters.id, row.costCenterId),
        eq(costCenters.tenantId, tenantId),
      ))
      .limit(1)
    if (!center || center.tenantId !== tenantId) {
      return {
        status: 'unusable',
        reason: 'The cost center of the original service charge posting does not belong to this company.',
      }
    }
  }

  return {
    status: 'available',
    accountId: row.accountId,
    costCenterId: row.costCenterId ?? null,
  }
}

/**
 * Gets the balance of an account as of a specific date.
 * Returns the sum of (debits - credits) for the account.
 */
export async function getAccountBalance(
  db: DbOrTx,
  tenantId: string,
  accountId: string,
  asOfDate?: string
): Promise<number> {
  const conditions = [
    eq(glEntries.tenantId, tenantId),
    eq(glEntries.accountId, accountId),
  ]

  if (asOfDate) {
    conditions.push(lte(glEntries.postingDate, asOfDate))
  }

  const result = await db.select({
    totalDebit: sql<string>`COALESCE(SUM(CAST(${glEntries.debit} AS numeric)), 0)`,
    totalCredit: sql<string>`COALESCE(SUM(CAST(${glEntries.credit} AS numeric)), 0)`,
  })
    .from(glEntries)
    .where(and(...conditions))

  const currency = await getTenantCurrency(db, tenantId)

  return Number(
    subMoney(
      String(result[0]?.totalDebit || 0),
      String(result[0]?.totalCredit || 0),
      currency
    )
  )
}

// ==================== EXACT VOUCHERS (station 4.6, T035) ====================
//
// The strict writer of the salon commission settlement. It is additive: the
// legacy createGLEntries above keeps its behaviour, its float inputs and its
// immediate broadcast, and nothing of it changes.
//
// What this writer guarantees, on top of the legacy one:
//
//   - the amounts arrive as exact decimal text and are compared as integers,
//     so a third decimal is never read through a float;
//   - every account is checked inside the company of the voucher, and must be
//     active and postable;
//   - the fiscal period is checked inside the company of the voucher;
//   - the legs are balanced before a single row is written;
//   - the balance of an account moves by exactly the leg that was written;
//   - it announces nothing: the caller notifies after its transaction commits,
//     so a settlement that rolls back leaves no event behind.

/** One leg of an exact voucher: the amounts are decimal text, never a float. */
export interface ExactGLEntryInput {
  accountId: string
  /** The debit of the leg, as exact decimal text. */
  debit: string
  /** The credit of the leg, as exact decimal text. */
  credit: string
  remarks?: string | null
}

/** The voucher an exact writer writes, inside the transaction of its caller. */
export interface ExactGLPostingInput {
  tenantId: string
  /** The posting date, YYYY-MM-DD. */
  postingDate: string
  voucherType: string
  voucherId: string
  voucherNumber?: string | null
  fiscalYearId?: string | null
  entries: ExactGLEntryInput[]
  /**
   * The checks the caller runs on the accounts of the voucher.
   *
   * A caller that knows the classification its accounts must carry (the type,
   * the root and the currency of a commission cost account, for instance)
   * declares it here, and the writer runs it on the row it LOCKED: the
   * classification the caller checks is the classification of the account at
   * the instant of the write, and a change that waits for the lock is refused
   * until the transaction commits (P1-3 of the review of the station).
   */
  accounts?: ExactGLAccountExpectation[]
}

/** The classification of a locked account row. */
export interface ExactGLAccountRow {
  id: string
  account_type: string
  root_type: string
  currency: string
  is_active: boolean
  is_group: boolean
}

/**
 * The check a caller runs on the LOCKED row of one of its accounts. The row
 * is null when the account is not one of the company of the voucher.
 */
export interface ExactGLAccountExpectation {
  accountId: string
  check?: (row: ExactGLAccountRow | null) => void
}

/** A decimal with at most three fractional digits, with an optional sign. */
const EXACT_AMOUNT_PATTERN = /^(-?)(\d+)(?:\.(\d{1,3}))?$/

const EXACT_THOUSANDTHS = BigInt(1000)
const EXACT_ZERO = BigInt(0)

/** The exact value of a decimal amount in thousandths; anything else is refused. */
function exactUnitsOf(text: string): bigint {
  const match = EXACT_AMOUNT_PATTERN.exec(String(text).trim())
  if (!match) {
    throw new Error(
      'An exact accounting amount is not a decimal with at most three decimals: ' + String(text),
    )
  }
  const fraction = (match[3] ?? '').padEnd(3, '0')
  const units = BigInt(match[2]) * EXACT_THOUSANDTHS + BigInt(fraction)
  return match[1] === '-' ? -units : units
}

/** The rows of a raw statement of the tenant handle. */
async function exactRowsOf<T>(tx: TenantDb, query: SQL): Promise<T[]> {
  const result = await tx.execute(query)
  return ((result as { rows?: unknown[] }).rows ?? []) as T[]
}

/**
 * Takes the accounts of the ledger a later voucher of the transaction writes,
 * in ONE statement ordered by their identifier (docs/pospay/LOCK_ORDER.md,
 * slot 13).
 *
 * A transaction that writes several vouchers over overlapping sets of accounts
 * (the payout of a deposit funded by several receipts) calls this once before
 * the first voucher: every account of the transaction is then taken in the
 * order of its identifier, and no later voucher takes an account lower than
 * one the transaction already holds (40P01).
 *
 * @param tx - The tenant transaction of the caller
 * @param tenantId - The company of the accounts
 * @param accountIds - The accounts the vouchers of the transaction write
 */
export async function lockGLAccounts(
  tx: TenantDb,
  tenantId: string,
  accountIds: readonly (string | null | undefined)[],
): Promise<void> {
  const ids = [...new Set(accountIds.filter((id): id is string => Boolean(id)))].sort()
  if (ids.length === 0) return
  // The row of the usage of the company comes before the accounts (slot 12
  // before slot 13 of docs/pospay/LOCK_ORDER.md).
  await lockTenantUsageForGL(tx, tenantId)
  const identifiers = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)
  await exactRowsOf<{ id: string }>(
    tx,
    sql`
      SELECT id
        FROM chart_of_accounts
       WHERE tenant_id = ${tenantId}::uuid AND id IN (${identifiers})
         ORDER BY id
         FOR NO KEY UPDATE
    `,
  )
}

/**
 * Writes one balanced voucher of exact decimal legs inside the transaction of the
 * caller, and returns the identifiers of the rows it wrote.
 *
 * @param tx - The tenant transaction of the caller
 * @param input - The voucher and its exact legs
 */
export async function createExactGLEntries(
  tx: TenantDb,
  input: ExactGLPostingInput,
): Promise<string[]> {
  const { tenantId, postingDate, voucherType, voucherId, entries } = input
  const voucherNumber = input.voucherNumber ?? null
  const fiscalYearId = input.fiscalYearId ?? null

  if (entries.length === 0) throw new Error('At least one exact GL entry is required')

  // The legs are balanced before a single row is written.
  let debitTotal = EXACT_ZERO
  let creditTotal = EXACT_ZERO
  for (const entry of entries) {
    const debit = exactUnitsOf(entry.debit)
    const credit = exactUnitsOf(entry.credit)
    // A negative leg reverses the movement of the account: a debit of -1.000
    // and a credit of -1.000 are balanced, and they describe the reverse of
    // the movement that is meant. The writer refuses them whatever the caller
    // is (P2-5 of the review of the station).
    if (debit < EXACT_ZERO || credit < EXACT_ZERO) {
      throw new Error(
        'An exact GL entry of account ' + entry.accountId + ' carries a negative amount',
      )
    }
    if (debit > EXACT_ZERO && credit > EXACT_ZERO) {
      throw new Error('An exact GL entry of account ' + entry.accountId + ' carries both a debit and a credit')
    }
    debitTotal += debit
    creditTotal += credit
  }
  if (debitTotal !== creditTotal) {
    throw new Error('The exact voucher is not balanced: the debits and the credits differ')
  }

  // The row of the usage of the company comes before the year and before the
  // accounts (slot 12 before slot 13 of docs/pospay/LOCK_ORDER.md).
  await lockTenantUsageForGL(tx, tenantId)

  // The fiscal period belongs to the company of the voucher, is open and covers
  // the date. The row is LOCKED until the commit of the transaction: an
  // accountant who closes the year while the voucher is written must not
  // leave a PAID statement with a voucher outside the closing (P1-4 of the
  // review of the station). The closing path takes the same row with FOR
  // UPDATE, so the two paths serialize on one lock: the SHARE of the writer
  // waits for the closing, and the closing waits for the writer. The lock is
  // a SHARE and not an UPDATE: it holds the year against a change without
  // blocking the drafts that name it in a foreign key (P1-5 of the fourth
  // review).
  if (fiscalYearId) {
    const [period] = await exactRowsOf<{
      id: string
      name: string
      start_date: string
      end_date: string
      is_closed: boolean
    }>(
      tx,
      sql`
        SELECT id, name, start_date::text AS start_date, end_date::text AS end_date, is_closed
          FROM fiscal_years
         WHERE tenant_id = ${tenantId}::uuid AND id = ${fiscalYearId}::uuid
           FOR SHARE
      `,
    )
    if (!period) throw new Error('The fiscal year of the voucher is not one of this company')
    if (period.is_closed) throw new GLFiscalYearClosedError('The fiscal year ' + period.name + ' is closed')
    if (postingDate < period.start_date || postingDate > period.end_date) {
      throw new Error('The posting date ' + postingDate + ' is outside the fiscal year ' + period.name)
    }
  }

  // Every account belongs to the company of the voucher, is active and is
  // postable. The rows are LOCKED until the commit of the transaction, for
  // the same reason as the fiscal year: a closing that reads the balance of
  // the account while the voucher moves it must not close a balance that is
  // still being written.
  //
  // The rows are locked in the order of their identifiers, so two writers of
  // the accounts of the same company never wait for each other (P2-1 of the
  // review of the station).
  //
  // The lock is a NO KEY UPDATE: it moves the balance of the account, but it
  // never changes its key, so a foreign key that names the account may take
  // its KEY SHARE lock at the same time (P1-3 of the third review).
  const identifiers = sql.join(
    [...new Set(entries.map((entry) => entry.accountId))].map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const accounts = await exactRowsOf<ExactGLAccountRow>(
    tx,
    sql`
      SELECT id, account_type, root_type, currency, is_active, is_group
        FROM chart_of_accounts
       WHERE tenant_id = ${tenantId}::uuid AND id IN (${identifiers})
         ORDER BY id
         FOR NO KEY UPDATE
    `,
  )
  // The checks of the caller run on the LOCKED row, before the generic checks
  // of the writer: a caller that knows the classification its account must
  // carry refuses the voucher with its own error.
  for (const expectation of input.accounts ?? []) {
    const account =
      accounts.find((candidate) => candidate.id === expectation.accountId) ?? null
    expectation.check?.(account)
  }
  for (const entry of entries) {
    const account = accounts.find((candidate) => candidate.id === entry.accountId)
    if (!account) throw new Error('The account ' + entry.accountId + ' is not one of this company')
    if (!account.is_active) throw new Error('The account ' + entry.accountId + ' is not active')
    if (account.is_group) throw new Error('The account ' + entry.accountId + ' is a group and cannot be posted to')
  }

  const insertedIds: string[] = []

  for (const entry of entries) {
    const debitUnits = exactUnitsOf(entry.debit)
    const creditUnits = exactUnitsOf(entry.credit)
    if (debitUnits === EXACT_ZERO && creditUnits === EXACT_ZERO) continue

    const [inserted] = await exactRowsOf<{ id: string }>(
      tx,
      sql`
        INSERT INTO gl_entries (tenant_id, posting_date, account_id, debit, credit,
                               voucher_type, voucher_id, voucher_number, remarks,
                               is_opening, fiscal_year_id)
        VALUES (${tenantId}::uuid, ${postingDate}::date, ${entry.accountId}::uuid,
                ${entry.debit}::numeric(16,3), ${entry.credit}::numeric(16,3),
                ${voucherType}::varchar, ${voucherId}::uuid, ${voucherNumber}::varchar,
                ${entry.remarks ?? null}::text, false, ${fiscalYearId}::uuid)
        RETURNING id
      `,
    )
    if (!inserted) throw new Error('The exact voucher leg could not be written')
    insertedIds.push(inserted.id)

    // The stored balance is the total of the debits minus the total of the credits.
    const delta = (debitUnits - creditUnits).toString()
    const moved = await exactRowsOf<{ id: string }>(
      tx,
      sql`
        UPDATE chart_of_accounts
           SET balance = CAST(CAST(balance AS numeric) + (CAST(${delta} AS numeric) / 1000) AS numeric(16,3)),
               updated_at = now()
         WHERE tenant_id = ${tenantId}::uuid AND id = ${entry.accountId}::uuid
        RETURNING id
      `,
    )
    if (moved.length !== 1) throw new Error('The balance of account ' + entry.accountId + ' could not be moved')
  }

  if (insertedIds.length === 0) throw new Error('The exact voucher wrote no leg')

  return insertedIds
}

