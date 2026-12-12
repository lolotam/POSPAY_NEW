/**
 * The sanitized shape of a failure of the public recovery routes.
 *
 * The recovery runs in the deferred work of the request, and its failures are
 * logged. A failure of the database carries the arguments of the query in its
 * message, and those arguments are the address of the recipient and the slug
 * of the company. The logged error therefore keeps the kind of the failure and
 * nothing else: no message, no stack, no address, no company.
 */

/** The message every logged failure of the recovery carries. */
export const RECOVERY_ERROR_MESSAGE = 'recovery processing failed'

/** The characters a token of the failure may hold. */
const UNSAFE_TOKEN = /[^A-Za-z0-9_.:-]/g

/** The longest token of the failure that is kept. */
const MAX_TOKEN_LENGTH = 64

/**
 * A token of the failure, safe to write in a log.
 *
 * @param value The value of the token.
 * @returns The token without the characters a log must not hold, or null when
 *   nothing is left of it.
 */
function safeToken(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const cleaned = String(value).replace(UNSAFE_TOKEN, '').slice(0, MAX_TOKEN_LENGTH)
  return cleaned.length > 0 ? cleaned : null
}

/**
 * The kind of the failure.
 *
 * The name of the constructor is used when the failure kept the default name,
 * so a failure of the query is told apart from a plain error.
 *
 * @param error The failure of the recovery.
 * @returns The kind of the failure.
 */
function nameOf(error: Error): string {
  const own = safeToken(error.name)
  if (own && own !== 'Error') return own
  return safeToken(error.constructor?.name) ?? 'Error'
}

/**
 * The code of the failure.
 *
 * A failure of the query wraps the failure of the driver, and the code of the
 * driver is the useful part of it.
 *
 * @param error The failure of the recovery.
 * @returns The code of the failure, or null when it has none.
 */
function codeOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null
  const record = error as { code?: unknown; cause?: unknown }
  const direct = safeToken(record.code)
  if (direct) return direct
  if (typeof record.cause === 'object' && record.cause !== null) {
    return safeToken((record.cause as { code?: unknown }).code)
  }
  return null
}

/**
 * The logged shape of a failure of the recovery.
 */
export interface SanitizedRecoveryError extends Error {
  /** The code of the original failure, when it had one. */
  code?: string
}

/**
 * The error the recovery logs instead of the failure it received.
 *
 * @param error The failure of the recovery.
 * @returns An error with a fixed message, the kind and the code of the
 *   failure, and no part of the message or of the stack of the original.
 */
export function sanitizeRecoveryError(error: unknown): SanitizedRecoveryError {
  const original = error instanceof Error ? error : null
  const name = original ? nameOf(original) : 'Error'
  const code = codeOf(error)

  const sanitized: SanitizedRecoveryError = new Error(
    code ? `${RECOVERY_ERROR_MESSAGE} (${code})` : RECOVERY_ERROR_MESSAGE,
  )
  sanitized.name = name
  if (code) sanitized.code = code
  return sanitized
}
