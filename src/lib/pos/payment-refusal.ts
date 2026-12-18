/**
 * The refusals of a payment a screen answers with a sentence of its own.
 *
 * The server answers a refusal with a machine code (`code`) or with a stable
 * reason (`reason`), and a screen answers with its own words. Two refusals
 * need a sentence of their own, because the generic sentence sends the user to
 * the wrong place: a KNET payment the ledger refused because the KNET mode of
 * payment carries no bank account, and an operation the operational resolver
 * refused because the user has no staff profile in the company.
 *
 * The helpers are leaves of the tree of the code: they read a request body and
 * an answer, and they import nothing but the reader of a refusal code and the
 * reader of the name of a method of payment.
 */
import { isKnet } from '@/lib/accounting/knet-method'
import { readRefusalCode } from './refusal'

/**
 * The refusals of the ledger that mean the mode of payment has no bank
 * account the voucher of the money can be posted to.
 */
export const BANK_ACCOUNT_REFUSAL_CODES = ['GL_ACCOUNT_INVALID', 'GL_ACCOUNTS_MISSING'] as const

/** The reason of the 403 of a person who has no staff profile in the company. */
export const STAFF_PROFILE_MISSING_CODE = 'PROFILE_USER_MISSING'

/** Whether a refusal code is one of the refusals of the bank account of a mode of payment. */
export function isBankAccountRefusalCode(code: string | null): boolean {
  return code !== null && (BANK_ACCOUNT_REFUSAL_CODES as readonly string[]).includes(code)
}

/** The method of payment of a leg of a request, or null when it carries none. */
function methodOf(leg: unknown): string | null {
  if (!leg || typeof leg !== 'object') return null
  const { method } = leg as { method?: unknown }
  return typeof method === 'string' ? method : null
}

/**
 * Whether the request carried a KNET payment.
 *
 * A sale carries its tenders in `payments`, a return carries the shares of
 * its refund in `refundTenders`, and the older shapes carry one method in
 * `method`, `paymentMethod` or `refundMethod`.
 */
export function requestCarriesKnet(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false
  const request = body as Record<string, unknown>

  for (const legs of [request.payments, request.refundTenders]) {
    if (Array.isArray(legs) && legs.some((leg) => isKnet(methodOf(leg)))) return true
  }

  for (const field of ['method', 'paymentMethod', 'refundMethod'] as const) {
    const value = request[field]
    if (typeof value === 'string' && isKnet(value)) return true
  }

  return false
}

/**
 * Whether the answer refused a KNET payment because the KNET mode of payment
 * carries no bank account.
 *
 * The code alone is not enough: the ledger refuses a card or a transfer the
 * same way when its own mode of payment points at an account that cannot
 * carry the voucher, and that refusal is about another mode of payment.
 */
export function isKnetBankAccountRefusal(request: unknown, response: unknown): boolean {
  return isBankAccountRefusalCode(readRefusalCode(response)) && requestCarriesKnet(request)
}

/**
 * Whether a 403 was refused because the user has no staff profile in the
 * company. An answer that carries no status (a network failure) is never one.
 */
export function isStaffProfileMissingRefusal(status: number | undefined, response: unknown): boolean {
  return status === 403 && readRefusalCode(response) === STAFF_PROFILE_MISSING_CODE
}
