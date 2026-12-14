/**
 * The refusals of the posting of a layaway deposit or instalment (R34).
 *
 * With the automatic posting ON the posting is mandatory: a voucher that the
 * ledger refuses rolls the whole transaction back, and the route answers a
 * coded error instead of keeping a payment without its voucher. With the
 * posting OFF nothing is posted and nothing changes.
 *
 * Two refusals are told apart, because the person who reads them fixes two
 * different things:
 *
 * - a missing account is a setting of the company: GL_ACCOUNTS_MISSING (400);
 * - any other refusal of the ledger is a state of the books: GL_POSTING_FAILED
 *   (409) — an inactive account, a closed period, no current fiscal year or a
 *   writer that refused the voucher.
 */

/** The code of a posting refused because an account is not configured. */
export const GL_ACCOUNTS_MISSING_CODE = 'GL_ACCOUNTS_MISSING'

/** The code of a posting the ledger refused for any other reason. */
export const GL_POSTING_FAILED_CODE = 'GL_POSTING_FAILED'

/** A required account of the voucher of the payment is not configured. */
export class LayawayPostingAccountsMissingError extends Error {
  readonly code = GL_ACCOUNTS_MISSING_CODE

  constructor(
    message = 'Accounting not configured: missing Customer Advances or Cash account. Go to Settings → Accounting to configure default accounts.',
  ) {
    super(message)
    this.name = 'LayawayPostingAccountsMissingError'
  }
}

/** The ledger refused the voucher of the payment. */
export class LayawayPostingFailedError extends Error {
  readonly code = GL_POSTING_FAILED_CODE

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'LayawayPostingFailedError'
  }
}

/** The coded answer of a refused posting. */
export interface LayawayPostingRefusal {
  status: 400 | 409
  body: { error: string; code: string }
}

/**
 * The coded answer of a refused posting, or null when the error is not a
 * refusal of the ledger: an error of another kind is not a posting failure
 * and must not wear its code.
 */
export function layawayPostingRefusal(error: unknown): LayawayPostingRefusal | null {
  if (error instanceof LayawayPostingAccountsMissingError) {
    return {
      status: 400,
      body: { error: error.message, code: GL_ACCOUNTS_MISSING_CODE },
    }
  }

  if (error instanceof LayawayPostingFailedError) {
    return {
      status: 409,
      body: {
        error: `The payment could not be posted to the ledger: ${error.message}`,
        code: GL_POSTING_FAILED_CODE,
      },
    }
  }

  return null
}
