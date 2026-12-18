/**
 * The name of the setting a refusal of the ledger sends the owner to (fix
 * round 1, P2-1).
 *
 * A refusal of the ledger carries a CODE, and the same code answers several
 * settings of the company: `GL_ACCOUNTS_MISSING` is the missing Sales Revenue
 * account, the missing Accounts Receivable account, the missing Customer
 * Advances account and the missing bank account of KNET alike. A screen that
 * only reads the code cannot tell which setting the owner has to fix, so a
 * screen that carries KNET money answered a missing Sales Revenue account with
 * the sentence of the bank account of KNET.
 *
 * The refusal of the bank account of KNET therefore carries the name of its
 * setting beside the code. The code stays what it was (every answer of the
 * ledger keeps its contract), and the screen that knows the setting answers
 * with the sentence of that setting.
 *
 * This module is a leaf of the tree of the code: it imports nothing, so the
 * ledger, the modes of payment and the routes may all read it.
 */

/** The setting of the bank account the money of a KNET amount lands on. */
export const KNET_BANK_ACCOUNT_SETTING = 'knet_bank_account'

/** A refusal that names the setting the owner has to fix. */
export interface SettingRefusal {
  readonly setting: string
}

/**
 * Marks a refusal of the ledger as the refusal of the bank account of KNET.
 *
 * The error keeps its class and its code (it is still the refusal of an
 * account of the company that the routes answer with a 400), and it carries
 * the name of the setting beside them.
 */
export function knetBankAccountRefusal<T extends Error>(error: T): T & SettingRefusal {
  return Object.assign(error, { setting: KNET_BANK_ACCOUNT_SETTING })
}

/** The setting a refusal names, or null when it names none. */
export function refusalSetting(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null
  const { setting } = error as { setting?: unknown }
  return typeof setting === 'string' && setting ? setting : null
}
