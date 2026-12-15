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
 * - otherwise the default bank account of the accounting settings is used;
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
import { chartOfAccounts, modesOfPayment } from '@/lib/db/schema'
import { GLAccountInvalidError } from '@/lib/accounting/gl'
import { GLAccountsMissingError } from '@/lib/accounting/gl-refusal'
import { ensureKnetModeOfPayment, KNET_METHOD_KEY } from '@/lib/accounting/modes-of-payment'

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
 * The account of the mode of payment of KNET.
 *
 * The row is the declaration of the company of where the money of its KNET
 * amounts goes, so it is read even when it is disabled: the money of a KNET
 * amount always needs a bank account, disabled or not.
 */
async function readKnetModeAccountId(db: DbOrTx, tenantId: string): Promise<string | null> {
  const [mode] = await db
    .select({ defaultAccountId: modesOfPayment.defaultAccountId })
    .from(modesOfPayment)
    .where(and(
      eq(modesOfPayment.tenantId, tenantId),
      eq(modesOfPayment.methodKey, KNET_METHOD_KEY),
    ))
    .limit(1)

  return mode?.defaultAccountId ?? null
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
export async function resolveKnetBankAccount(
  db: DbOrTx,
  tenantId: string,
  options: KnetBankAccountOptions,
): Promise<string> {
  // The company may have no row for KNET yet: it is written here, the first
  // time a KNET amount is posted, so the money of a KNET amount never lands in
  // the cash account of the company.
  const modeAccountId = (await readKnetModeAccountId(db, tenantId))
    ?? (await ensureKnetModeOfPayment(db, tenantId))

  if (modeAccountId) {
    const row = await readAccount(db, tenantId, modeAccountId)

    if (!row) {
      throw new GLAccountInvalidError(
        'The mode of payment of KNET points at an account that is not one of the accounts of this company. Go to Settings → Accounting to choose the bank account of the company.',
      )
    }
    if (row.accountType !== 'bank') {
      throw new GLAccountInvalidError(
        `The mode of payment of KNET points at "${row.name}", which is not a bank account. Go to Settings → Accounting to choose the bank account of the company.`,
      )
    }
    if (!row.isActive || row.isGroup) {
      throw new GLAccountInvalidError(
        `The bank account of the KNET payments ("${row.name}") cannot carry a voucher. Go to Settings → Accounting to choose another account.`,
      )
    }

    return row.id
  }

  // No mode of payment for KNET: the default bank account of the company is
  // the account of the money of its KNET amounts.
  if (options.defaultBankAccountId) {
    const row = await readAccount(db, tenantId, options.defaultBankAccountId)
    if (row && row.accountType === 'bank' && row.isActive && !row.isGroup) {
      return row.id
    }
  }

  // No bank account at all: the posting is refused instead of posting the
  // money of the bank to the cash account of the company.
  throw new GLAccountsMissingError()
}
