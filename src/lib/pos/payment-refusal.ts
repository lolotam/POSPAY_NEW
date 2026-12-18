/**
 * The refusals of a payment a screen answers with a sentence of its own.
 *
 * The server answers a refusal with a machine code (`code`) or with a stable
 * reason (`reason`), and a screen answers with its own words. Two refusals
 * need a sentence of their own, because the generic sentence sends the user to
 * the wrong place: a KNET payment the ledger refused because the KNET mode of
 * payment carries no bank account, and an operation the operational resolver
 * refused because the cashier is not assigned to the register of the shift.
 *
 * The helper of the bank account of KNET reads the SETTING the server named
 * (fix round 1, P2-1). It used to read the code of the refusal and to ask
 * whether the request carried KNET, and that was wrong: the same codes answer
 * a missing Sales Revenue account, a missing Accounts Receivable account, a
 * missing Tax account, a missing Gift Card Liability account, a missing
 * Customer Advances account and a card settlement account that cannot carry
 * the voucher. A sale that carried KNET and was refused because of any of
 * them was answered with the sentence of the bank account of KNET, and the
 * owner went to a setting that was already right.
 *
 * The helpers are leaves of the tree of the code: they read an answer, and
 * they import nothing but the reader of a refusal code and the name of the
 * setting the server marks its own refusal with (the server module imports
 * nothing either, so nothing heavier travels to a screen).
 */
import { KNET_BANK_ACCOUNT_SETTING } from '@/lib/accounting/knet-bank-account-setting'
import { readRefusalCode } from './refusal'

/**
 * The setting the server names when the bank account of KNET is what has to
 * be fixed.
 *
 * The name lives with the server that marks the refusal, so a screen and the
 * ledger can never drift apart on it.
 */
export { KNET_BANK_ACCOUNT_SETTING }

/** The reason of the 403 of a cashier who is not assigned to the register of the shift. */
export const STAFF_PROFILE_MISSING_CODE = 'PROFILE_USER_MISSING'

/** The setting an answer names, or null when it names none. */
function readSetting(response: unknown): string | null {
  if (!response || typeof response !== 'object') return null
  const { setting } = response as { setting?: unknown }
  return typeof setting === 'string' && setting ? setting : null
}

/**
 * Whether the answer refused the payment because the KNET mode of payment
 * carries no bank account the money can be posted to.
 *
 * The server names the setting beside the code of the refusal, so a refusal
 * that is about another account of the company is never taken for this one.
 */
export function isKnetBankAccountRefusal(response: unknown): boolean {
  return readSetting(response) === KNET_BANK_ACCOUNT_SETTING
}

/**
 * Whether a 403 was refused because the cashier is not assigned to the
 * register of the shift. An answer that carries no status (a network failure)
 * is never one.
 */
export function isStaffProfileMissingRefusal(status: number | undefined, response: unknown): boolean {
  return status === 403 && readRefusalCode(response) === STAFF_PROFILE_MISSING_CODE
}

/** The refusals a screen answers with a sentence of its own. */
export type NamedPaymentRefusal = 'knetBankAccount' | 'staffProfileMissing'

/**
 * The refusal an answer carries that a screen answers with a sentence of its
 * own, or null when the generic sentence of the screen is the right one.
 */
export function namedPaymentRefusal(status: number | undefined, response: unknown): NamedPaymentRefusal | null {
  if (isKnetBankAccountRefusal(response)) return 'knetBankAccount'
  if (isStaffProfileMissingRefusal(status, response)) return 'staffProfileMissing'
  return null
}
