/**
 * The refusal of a line of performers (station 4.3).
 *
 * The API answers a line of performers it refuses with the code
 * `PERFORMERS_INVALID`, the reason of the refusal and the number of the line
 * in the cart. The screen turns that answer into a message the cashier reads:
 * the reason picks the message, and the line of the cart is added to it when
 * the API gave one.
 *
 * The API keeps its code and its reasons: this module only reads them.
 */

/** The code the API answers when it refuses a line of performers. */
export const PERFORMERS_INVALID_CODE = 'PERFORMERS_INVALID'

/** The reasons the API refuses a line of performers for. */
export type PerformerErrorReason = 'SUM' | 'DUPLICATE' | 'NOT_ALLOWED'

/** The message the screen shows for a refused line of performers. */
export type PerformerErrorKind = 'sharesInvalid' | 'duplicate' | 'notAllowed'

/** What the screen has to say about a refused line of performers. */
export interface PerformerErrorDescriptor {
  /** The message the screen shows. */
  kind: PerformerErrorKind
  /** The line of the cart the server refused, when it gave one. */
  line?: number
}

/**
 * The message a refused line of performers asks for.
 *
 * The answer of the API is read by its code and its reason: an answer that
 * carries another code, or a reason this screen does not know, is not a
 * refusal of performers and is left to the caller (the caller then shows the
 * message of the server).
 *
 * @param body - The parsed body of the answer of the API
 */
export function describePerformerError(body: unknown): PerformerErrorDescriptor | null {
  if (!body || typeof body !== 'object') return null

  const error = body as { code?: unknown; reason?: unknown; line?: unknown }
  if (error.code !== PERFORMERS_INVALID_CODE) return null

  const kind = kindOfReason(error.reason)
  if (!kind) return null

  const line = typeof error.line === 'number' && Number.isInteger(error.line) && error.line > 0
    ? error.line
    : undefined

  return line === undefined ? { kind } : { kind, line }
}

/** The message of a reason of the API. */
function kindOfReason(reason: unknown): PerformerErrorKind | null {
  switch (reason) {
    case 'SUM':
      return 'sharesInvalid'
    case 'DUPLICATE':
      return 'duplicate'
    case 'NOT_ALLOWED':
      return 'notAllowed'
    default:
      return null
  }
}
