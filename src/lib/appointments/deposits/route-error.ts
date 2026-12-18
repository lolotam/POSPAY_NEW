import { GLAccountInvalidError } from '@/lib/accounting/gl'
import { bookingFailure, bookingWriteRouteError } from '../booking/http'

/**
 * The codes of the deposit writes that tell the caller that the world moved
 * under it: the deposit changed while the caller was writing, or the version
 * it carries is not the version of the deposit.
 */
const depositConflicts = new Set([
  'DEPOSIT_CHANGED',
  'DEPOSIT_CHECKOUT_CHANGED',
])

/**
 * The codes of the deposit writes that tell the caller that the accounts of
 * the company have to be fixed before the money can move: the posting failed
 * because the Customer Advances account or the account of the tender is
 * missing, inactive or of the wrong type.
 */
const depositUnprocessable = new Set([
  'DEPOSIT_GL_ACCOUNTS_MISSING',
  'DEPOSIT_GL_ACCOUNTS_INVALID',
])

/**
 * The constraints of the row of a deposit that carry its money. A write that
 * breaks one of them promises the money of the customer twice.
 */
const depositMoneyConstraints = new Set([
  'service_deposits_liability_cap',
  'service_deposits_totals',
])

/**
 * The refusal of the database that says: the row of the deposit and the facts
 * of the deposit do not agree, or the money of the deposit is promised twice.
 *
 * The guard of the deposit raises it at the COMMIT of the transaction (P4012,
 * the deferred trigger of the parent projection) and the constraint of the row
 * raises it when the row is written (23514). The caller has to reload the
 * deposit and decide again: it is a conflict, never a fault of the server.
 */
function depositOverflow(error: unknown): boolean {
  const seen = new Set<object>()
  while (error && typeof error === 'object' && !seen.has(error)) {
    seen.add(error)
    const pgError = error as { code?: unknown; constraint?: unknown; cause?: unknown }
    if (pgError.code === 'P4012') return true
    if (pgError.code === '23514' && typeof pgError.constraint === 'string'
      && depositMoneyConstraints.has(pgError.constraint)) return true
    error = pgError.cause
  }
  return false
}

/**
 * The refusal of the database that says: the money of the customer may not
 * become the store credit of the customer, because the request is not a
 * returned deposit. The application refuses the same rule with
 * DEPOSIT_CREDIT_UNAVAILABLE and the database refuses it with P4017.
 */
function depositCreditRefused(error: unknown): boolean {
  const seen = new Set<object>()
  while (error && typeof error === 'object' && !seen.has(error)) {
    seen.add(error)
    if ((error as { code?: unknown }).code === 'P4017') return true
    error = (error as { cause?: unknown }).cause
  }
  return false
}

/**
 * The code of a refusal of a deposit write, read from the error itself and
 * from the errors it wraps.
 */
function depositErrorCode(error: unknown): string | null {
  const seen = new Set<object>()
  while (error && typeof error === 'object' && !seen.has(error)) {
    seen.add(error)
    if (error instanceof GLAccountInvalidError) return 'DEPOSIT_GL_ACCOUNTS_INVALID'
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string') {
      const code = message.trim()
      if (depositConflicts.has(code) || depositUnprocessable.has(code)) return code
    }
    error = (error as { cause?: unknown }).cause
  }
  return null
}

/**
 * The answer of a deposit route when the write failed.
 *
 * A refusal of the business (the deposit changed, the accounts of the company
 * are not ready) is a conflict or an unprocessable answer of the caller: it
 * never reaches the caller as a fault of the server, and the screen of the
 * staff stays usable instead of freezing on a pending write.
 *
 * @param error - The error the write threw
 */
export function depositRouteError(error: unknown) {
  const code = depositErrorCode(error)
  if (code) {
    return depositConflicts.has(code)
      ? bookingFailure(code, 409)
      : bookingFailure(code, 422)
  }
  // The store credit of the customer is only for a returned deposit: the
  // database refuses the same rule that the application refuses with
  // DEPOSIT_CREDIT_UNAVAILABLE (P4017).
  if (depositCreditRefused(error)) return bookingFailure('DEPOSIT_CREDIT_UNAVAILABLE', 422)
  // The money of the deposit was promised twice: the caller reloads the
  // deposit and decides again. It never sees a fault of the server for it.
  if (depositOverflow(error)) return bookingFailure('DEPOSIT_CHANGED', 409)
  return bookingWriteRouteError(error)
}
