/**
 * The bank account of a KNET amount (R36, owner decision 3.4).
 *
 * The money of a KNET amount is money of the bank of the company, never money
 * of the drawer. The account it lands on is resolved in ONE place, so every
 * posting of the ledger (the sales, the payments, the gift cards, the
 * commissions, the purchases and the layaways) reads the same rule and there
 * is no second copy of it to drift.
 *
 * The rule:
 *
 * - the account of the mode of payment of KNET is used when it is a bank
 *   account of the company (an active account, not a group of accounts);
 * - a mode of payment of KNET that points at the GROUP of the BANKS (the
 *   number 1120 of the default chart of accounts) is treated as if it
 *   pointed at no account at all (a group never carries a voucher), so the
 *   bank account of the company is looked for in the settings and in the
 *   chart of accounts of the company; a group of any other kind is refused;
 * - otherwise the default bank account of the accounting settings is used,
 *   else any bank account of the company;
 * - otherwise the posting is REFUSED: the money of a KNET amount never falls
 *   back to the cash account of the company.
 *
 * The refusal is typed, so the caller answers the person with the code of the
 * setting that has to be fixed (GL_ACCOUNTS_MISSING when the company has no
 * bank account at all, GL_ACCOUNT_INVALID when the mode of payment of KNET
 * points at an account that is not a bank account) and the transaction of the
 * caller rolls back.
 */

import { and, eq } from 'drizzle-orm'
import { chartOfAccounts } from '@/lib/db/schema'
import { GLAccountInvalidError } from '@/lib/accounting/gl'
import { GLAccountsMissingError } from '@/lib/accounting/gl-refusal'
import { knetBankAccountRefusal } from '@/lib/accounting/knet-bank-account-setting'
import {
  ensureKnetModeOfPayment,
  findAnyBankAccountId,
  readBankAccountId,
  readKnetModeAccountId,
} from '@/lib/accounting/modes-of-payment'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbOrTx = any

/** What the resolver needs to know about the company. */
export interface KnetBankAccountOptions {
  /** The default bank account of the company (its accounting settings). */
  defaultBankAccountId: string | null
}

/** The row of an account, as the resolver reads it. */
interface AccountRow {
  id: string
  name: string
  accountType: string
  isActive: boolean
  isGroup: boolean
}

/**
 * Reads the account of the company, filtered by its company as well: an
 * account of another company is never an account of this one.
 */
async function readAccount(db: DbOrTx, tenantId: string, accountId: string): Promise<AccountRow | null> {
  const [row] = await db
    .select({
      id: chartOfAccounts.id,
      name: chartOfAccounts.name,
      accountType: chartOfAccounts.accountType,
      isActive: chartOfAccounts.isActive,
      isGroup: chartOfAccounts.isGroup,
    })
    .from(chartOfAccounts)
    .where(and(
      eq(chartOfAccounts.id, accountId),
      eq(chartOfAccounts.tenantId, tenantId),
    ))
    .limit(1)

  return row ?? null
}

/**
 * The bank account of the KNET amounts of the company.
 *
 * @param db - The transaction of the caller
 * @param tenantId - The company of the posting
 * @param options - The default bank account of the company
 * @returns The id of the bank account the money of a KNET amount lands on
 * @throws GLAccountInvalidError when the mode of payment of KNET points at an
 *   account that is not a bank account of the company
 * @throws GLAccountsMissingError when the company has no bank account
 */
/**
 * The refusal of the bank account of KNET: the typed refusal of the ledger,
 * named by the setting the owner has to fix (fix round 1, P2-1).
 */
function knetAccountInvalid(message: string) {
  return knetBankAccountRefusal(new GLAccountInvalidError(message))
}

/** The company keeps no bank account at all for the money of its KNET amounts. */
function knetAccountMissing() {
  return knetBankAccountRefusal(new GLAccountsMissingError())
}

export async function resolveKnetBankAccount(
  db: DbOrTx,
  tenantId: string,
  options: KnetBankAccountOptions,
): Promise<string> {
  // The row of the mode of payment of KNET is READ here, and it is WRITTEN
  // only after the checks: a refusal never leaves a row behind (P3 of the
  // fix round 1).
  const modeAccountId = await readKnetModeAccountId(db, tenantId)

  if (modeAccountId) {
    const row = await readAccount(db, tenantId, modeAccountId)

    if (!row) {
      throw knetAccountInvalid(
        'The mode of payment of KNET points at an account that is not one of the accounts of this company. Go to Settings → Accounting to choose the bank account of the company.',
      )
    }

    if (row.isGroup) {
      // A GROUP of accounts is not an account: a group never carries a
      // voucher. The GROUP of the BANKS (the number 1120 of the default chart
      // of accounts) is the one group that means "the banks of this company":
      // the mapping of the mode of payment of KNET is treated as if it was
      // not there, and the bank account of the company is looked for below
      // (R36, P2-a).
      //
      // A group of any OTHER kind is not a group of banks: the mapping is
      // REFUSED (R36, fix round 2, P4).
      if (row.accountType !== 'bank') {
        throw knetAccountInvalid(
          `The mode of payment of KNET points at "${row.name}", which is a group of accounts and not a group of bank accounts. Go to Settings → Accounting to choose the bank account of the company.`,
        )
      }
    } else if (row.accountType !== 'bank') {
      // A mapping at an account that is not a bank account (the cash account
      // of the company, for instance) is refused: the money of a KNET amount
      // is money of the bank, never money of the drawer.
      throw knetAccountInvalid(
        `The mode of payment of KNET points at "${row.name}", which is not a bank account. Go to Settings → Accounting to choose the bank account of the company.`,
      )
    } else if (!row.isActive) {
      throw knetAccountInvalid(
        `The bank account of the KNET payments ("${row.name}") cannot carry a voucher. Go to Settings → Accounting to choose another account.`,
      )
    } else {
      // The money lands on the account the row of the mode of payment of
      // KNET carries, and NOT on the account this resolver had picked before
      // the write: another writer may have won the race and named another
      // bank account of the company (R36, fix round 4, P1).
      const accountId = await ensureKnetModeOfPayment(db, tenantId, row.id)
      if (!accountId) throw knetAccountMissing()
      return accountId
    }
  }

  // No usable mapping in the mode of payment of KNET: the default bank
  // account of the accounting settings is the account of the money of the
  // KNET amounts of the company.
  const settingsAccountId = await readBankAccountId(db, tenantId, options.defaultBankAccountId)
  if (settingsAccountId) {
    const accountId = await ensureKnetModeOfPayment(db, tenantId, settingsAccountId)
    if (accountId) return accountId
  }

  // The company has no default bank account: any bank account of its chart of
  // accounts is the account of the money of its KNET amounts (R36, P2-b).
  const bankAccountId = await findAnyBankAccountId(db, tenantId)
  if (bankAccountId) {
    const accountId = await ensureKnetModeOfPayment(db, tenantId, bankAccountId)
    if (accountId) return accountId
  }

  // No bank account at all: the posting is refused instead of posting the
  // money of the bank to the cash account of the company. The mode of
  // payment of KNET is NOT written here: a refusal leaves nothing behind.
  throw knetAccountMissing()
}
