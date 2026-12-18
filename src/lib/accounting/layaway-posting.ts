import enErrors from '../../../messages/en/errors.json'
import { logError } from '@/lib/ai/error-logger'
import { GLAccountsMissingError, GL_ACCOUNTS_MISSING_CODE } from '@/lib/accounting/gl-refusal'
import { GLAccountInvalidError } from '@/lib/accounting/gl'
import { refusalSetting } from '@/lib/accounting/knet-bank-account-setting'

// The code of a posting refused because an account is not configured. It
// lives with the other refusals of the ledger (R36), and it is re-exported
// here for the callers that already read it from this module.
export { GL_ACCOUNTS_MISSING_CODE }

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

/** The code of a posting the ledger refused for any other reason. */
export const GL_POSTING_FAILED_CODE = 'GL_POSTING_FAILED'

/**
 * The sentence of a refusal of the ledger, in English.
 *
 * The answer of a refusal of the ledger is ALWAYS this sentence: the reason of
 * the refusal stays inside the server (in the `cause` of the error, for the
 * log), and the caller never sees it. A sentence of the server can carry the
 * SQL of the query that failed and the values it carried, and that has no
 * business in the answer of a route.
 *
 * The sentence is the one of the registry of the messages
 * (`messages/en/errors.json`), so the code and its sentence never drift
 * apart.
 */
export const GL_POSTING_FAILED_MESSAGE: string = enErrors.codes.GL_POSTING_FAILED

/**
 * A required account of the voucher of the payment is not configured.
 *
 * It is the refusal of the ledger that every caller answers the same way
 * (R36): the code of the refusal is GL_ACCOUNTS_MISSING and the status is a
 * 400.
 */
export class LayawayPostingAccountsMissingError extends GLAccountsMissingError {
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
  /** The `setting` names the setting the owner has to fix, when there is one (fix round 1, P2-1). */
  body: { error: string; code: string; setting?: string }
}

/** The name of the setting the refusal carries, when it carries one. */
function settingOf(error: unknown): { setting?: string } {
  const setting = refusalSetting(error)
  return setting ? { setting } : {}
}

/**
 * The coded answer of a refused posting, or null when the error is not a
 * refusal of the ledger: an error of another kind is not a posting failure
 * and must not wear its code.
 */
export function layawayPostingRefusal(error: unknown): LayawayPostingRefusal | null {
  // Every refusal of the ledger that is a missing account of the company is
  // answered the same way (R36): the layaway and the KNET amount share the
  // refusal of the accounts of the company.
  if (error instanceof GLAccountsMissingError) {
    return {
      status: 400,
      body: { error: error.message, code: GL_ACCOUNTS_MISSING_CODE, ...settingOf(error) },
    }
  }

  // The class of the invalid account comes from the module of the ledger,
  // and a test that mocks that module leaves it undefined: the check asks the
  // class first, so a missing class is a refusal of ANOTHER kind.
  if (typeof GLAccountInvalidError === 'function' && error instanceof GLAccountInvalidError) {
    // Station R36: the account the money of the payment lands on cannot carry
    // the voucher (a KNET amount pointed at an account that is not a bank
    // account): the answer carries the code of the refusal.
    return {
      status: 400,
      body: {
        error: error.message,
        code: error.code,
        ...settingOf(error),
      },
    }
  }

  if (error instanceof LayawayPostingFailedError) {
    // The answer of a refusal of the ledger is the fixed sentence of the
    // registry: the message of the error (and the reason it carries in its
    // `cause`) stays inside the server, for the log.
    return {
      status: 409,
      body: {
        error: GL_POSTING_FAILED_MESSAGE,
        code: GL_POSTING_FAILED_CODE,
      },
    }
  }

  return null
}

/**
 * Logs a refusal of the posting of a layaway deposit or instalment (R34).
 *
 * The error log can send what it records to an AI provider, and it asks the
 * company for its consent only when it knows the company. So the log always
 * carries the company, and only a clean sentence of the refusal (its code and
 * the kind of the error behind it): the raw error, whose sentence can carry
 * the SQL of the query and the values it carried, stays in the console of the
 * server.
 *
 * @param source - The route that refused the payment
 * @param error - The refusal the posting threw
 * @param tenantId - The company of the payment
 */
export function logLayawayPostingRefusal(source: string, error: unknown, tenantId: string | undefined): void {
  const refusal = layawayPostingRefusal(error)
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error
  const kind = refusalKind(cause)
  console.error(`[${source}] layaway posting refused`, cause)
  logError(source, new Error(`${refusal?.body.code ?? GL_POSTING_FAILED_CODE}: the ledger refused the layaway payment (${kind})`), { tenantId })
}

/**
 * The kind of the error behind a refusal, from a fixed list.
 *
 * The name of an error is a field anyone can write, so the log never takes it
 * as it is: an error of an unknown kind is logged as "unknown".
 */
const KNOWN_REFUSAL_KINDS = ['DrizzleQueryError', 'AccountingPeriodClosedError', 'LayawayPostingAccountsMissingError', 'LayawayPostingFailedError', 'Error'] as const

function refusalKind(cause: unknown): string {
  if (!(cause instanceof Error)) return 'unknown'
  // The name is read ONCE, and the answer is the constant of the list, never
  // the name itself: a name read twice can change between the two reads.
  const name: unknown = cause.name
  return KNOWN_REFUSAL_KINDS.find((kind) => kind === name) ?? 'unknown'
}
