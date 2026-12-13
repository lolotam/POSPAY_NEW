// Core General Ledger functions
// Creates, validates, and reverses GL entries using double-entry bookkeeping

import { eq, and, sql, lte, inArray, type SQL } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { glEntries, chartOfAccounts, fiscalYears } from '@/lib/db/schema'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { parseMoneyInput, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toAmountText } from '@/lib/utils/round'

// Accept any drizzle DB instance (PgTransaction or NodePgDatabase)
// Both support insert/select/update which is all we need
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbOrTx = any

export interface GLEntryInput {
  accountId: string
  debit?: number
  credit?: number
  partyType?: 'customer' | 'supplier' | 'employee' | null
  partyId?: string | null
  costCenterId?: string | null
  againstVoucherType?: string | null
  againstVoucherId?: string | null
  remarks?: string | null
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

  // Validate double-entry
  const validation = validateDoubleEntry(entries, currency)
  if (!validation.valid) {
    throw new Error(`Double-entry validation failed: debits and credits differ by ${validation.difference}`)
  }

  // The fiscal year of the entry is LOCKED before the accounts, and its
  // state is read on the locked row.
  //
  // The order of the locks is always the year, then the accounts: the closing
  // of a year locks the row of the year and then the accounts, and a voucher
  // that waits for the accounts while the closing waits for the year is a
  // deadlock (P1-2 of the third review). The lock of the year is a KEY SHARE:
  // it waits for a closing that holds the row, and it never makes two
  // vouchers of the same year wait for each other.
  if (fiscalYearId) {
    const [fy] = await tx.select().from(fiscalYears)
      .where(eq(fiscalYears.id, fiscalYearId))
      .for('key share')

    if (!fy) {
      throw new Error('Fiscal year not found')
    }
    if (!skipFiscalYearValidation) {
      if (fy.isClosed) {
        throw new Error(`Cannot post to closed fiscal year "${fy.name}". Reopen the fiscal year first.`)
      }
      if (postingDate < fy.startDate || postingDate > fy.endDate) {
        throw new Error(`Posting date ${postingDate} is outside fiscal year "${fy.name}" (${fy.startDate} to ${fy.endDate})`)
      }
    }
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
  const uniqueAccountIds = [...new Set(entries.map(e => e.accountId))]
  const accountStatuses = await tx.select({
    id: chartOfAccounts.id,
    name: chartOfAccounts.name,
    isActive: chartOfAccounts.isActive,
  })
    .from(chartOfAccounts)
    .where(inArray(chartOfAccounts.id, uniqueAccountIds))
    .orderBy(chartOfAccounts.id)
    .for('no key update')

  const inactiveAccounts = accountStatuses.filter((a: { isActive: boolean }) => !a.isActive)
  if (inactiveAccounts.length > 0) {
    const names = inactiveAccounts.map((a: { name: string }) => a.name).join(', ')
    throw new Error(`Cannot post to inactive account(s): ${names}`)
  }

  const insertedIds: string[] = []

  for (const entry of entries) {
    const debit = Number(entry.debit || 0)
    const credit = Number(entry.credit || 0)

    // Skip zero entries
    if (debit === 0 && credit === 0) continue

    // Validate debit XOR credit (not both on same entry)
    if (debit > 0 && credit > 0) {
      throw new Error(`GL entry for account ${entry.accountId} has both debit (${debit}) and credit (${credit}). Each entry must have only one.`)
    }

    const [inserted] = await tx.insert(glEntries).values({
      tenantId,
      postingDate,
      accountId: entry.accountId,
      debit: toDbAmount(debit, currency, { integerDigits: 13 }),
      credit: toDbAmount(credit, currency, { integerDigits: 13 }),
      partyType: entry.partyType || null,
      partyId: entry.partyId || null,
      costCenterId: entry.costCenterId || null,
      voucherType,
      voucherId,
      voucherNumber: voucherNumber || null,
      againstVoucherType: entry.againstVoucherType || null,
      againstVoucherId: entry.againstVoucherId || null,
      remarks: entry.remarks || null,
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
      .where(eq(chartOfAccounts.id, entry.accountId))
  }

  // Broadcast GL entry creation and affected account updates for real-time UI refresh
  if (insertedIds.length > 0) {
    logAndBroadcast(tenantId, 'gl-entry', 'created', voucherId)
    // Notify account updates so COA balances refresh
    const affectedAccountIds = new Set(entries.filter(e => (Number(e.debit || 0) + Number(e.credit || 0)) > 0).map(e => e.accountId))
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
    debit: Number(entry.credit), // Swap
    credit: Number(entry.debit), // Swap
    partyType: entry.partyType,
    partyId: entry.partyId,
    costCenterId: entry.costCenterId,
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

  // The fiscal period belongs to the company of the voucher, is open and covers
  // the date. The row is LOCKED until the commit of the transaction: an
  // accountant who closes the year while the voucher is written must not
  // leave a PAID statement with a voucher outside the closing (P1-4 of the
  // review of the station). The closing path takes the same lock on the same
  // row, so the two paths serialize on one lock.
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
           FOR UPDATE
      `,
    )
    if (!period) throw new Error('The fiscal year of the voucher is not one of this company')
    if (period.is_closed) throw new Error('The fiscal year ' + period.name + ' is closed')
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

