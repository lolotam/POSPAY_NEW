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
  return bookingWriteRouteError(error)
}
