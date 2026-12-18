/**
 * The refusals of the ledger that every caller of a posting answers the same
 * way (R36).
 *
 * The ledger refuses a voucher, and the person who reads the answer fixes two
 * different things:
 *
 * - an account of the company is missing, or it cannot carry the money of the
 *   voucher: the answer carries the code of the setting that has to be fixed
 *   (GL_ACCOUNTS_MISSING or GL_ACCOUNT_INVALID) and the status is a 400;
 * - any other refusal of the ledger is a state of the books (R34 answers it
 *   with GL_POSTING_FAILED and a 409).
 *
 * The refusal travels OUT of the transaction of the caller: the transaction
 * rolls back (nothing of the operation is kept) and the route builds its
 * answer outside the transaction, where the session is gone.
 */

import enErrors from '../../../messages/en/errors.json'
import { GLAccountInvalidError, GLFiscalYearNotFoundError } from '@/lib/accounting/gl'
import { logError } from '@/lib/ai/error-logger'
import { refusalSetting } from '@/lib/accounting/knet-bank-account-setting'

/**
 * The refusal of a fiscal year that is not a fiscal year of the company of
 * the voucher (R36, fix round 4, P7).
 *
 * The class is defined in the module of the ledger, beside the refusal of an
 * invalid account, and it is re-exported here: the writer of the ledger and
 * the routes that answer the refusals read the SAME class.
 */
export { GLFiscalYearNotFoundError }

/** The code of a posting refused because an account of the company is missing. */
export const GL_ACCOUNTS_MISSING_CODE = 'GL_ACCOUNTS_MISSING'

/**
 * The sentence of the registry for the missing accounts.
 *
 * The answer of a refusal never carries the reason of the server: the reason
 * stays inside the server (in the `cause` of the error, for the log), and the
 * caller reads the sentence of the registry of the messages.
 */
export const GL_ACCOUNTS_MISSING_MESSAGE: string = enErrors.codes.GL_ACCOUNTS_MISSING

/**
 * A required account of the voucher is not configured (or it cannot carry the
 * money of the voucher).
 */
export class GLAccountsMissingError extends Error {
  readonly code = GL_ACCOUNTS_MISSING_CODE

  constructor(message: string = GL_ACCOUNTS_MISSING_MESSAGE) {
    super(message)
    this.name = 'GLAccountsMissingError'
  }
}

export class GiftCardTenderIsLiabilityError extends Error {
  readonly code = 'GIFT_CARD_TENDER_IS_LIABILITY'

  constructor() {
    super('The payment account cannot be the gift card liability account.')
    this.name = 'GiftCardTenderIsLiabilityError'
  }
}

/** The coded answer of a refused posting. */
export interface GLRefusal {
  status: 400
  /**
   * The code stays the code of the class of the refusal; the `setting` names
   * the setting the owner has to fix when the refusal is about one setting of
   * the company (fix round 1, P2-1).
   */
  body: { error: string; code: string; setting?: string }
}

/** The name of the setting the refusal carries, when it carries one. */
function settingOf(error: unknown): { setting?: string } {
  const setting = refusalSetting(error)
  return setting ? { setting } : {}
}

/**
 * The coded answer of a refused posting, or null when the error is not a
 * refusal of the ledger: an error of another kind is not a posting failure and
 * must not wear its code.
 */
export function glRefusal(error: unknown): GLRefusal | null {
  if (error instanceof GiftCardTenderIsLiabilityError) {
    return { status: 400, body: { error: error.message, code: error.code } }
  }

  if (error instanceof GLAccountsMissingError) {
    return {
      status: 400,
      body: { error: error.message, code: GL_ACCOUNTS_MISSING_CODE, ...settingOf(error) },
    }
  }

  // The class of the invalid account comes from the module of the ledger, and
  // a test that mocks that module leaves it undefined: the check asks the
  // class first, so a missing class is a refusal of ANOTHER kind and never a
  // fault of the server.
  if (isInstanceOf(error, GLAccountInvalidError)) {
    return {
      status: 400,
      body: {
        error: (error as Error).message,
        code: (error as GLAccountInvalidError).code,
        ...settingOf(error),
      },
    }
  }

  // The year of a voucher belongs to the company of the voucher: the year of
  // another company, and a year that does not exist, are refused the same
  // way (R36, fix round 4, P7).
  if (isInstanceOf(error, GLFiscalYearNotFoundError)) {
    return {
      status: 400,
      body: { error: (error as Error).message, code: (error as GLFiscalYearNotFoundError).code },
    }
  }

  return null
}

/**
 * True when the error is an instance of the class, and false when the class
 * itself is missing (a module that is mocked without it).
 */
function isInstanceOf(error: unknown, kind: unknown): boolean {
  if (typeof kind !== 'function') return false
  return error instanceof (kind as new (...args: never[]) => Error)
}

/**
 * Logs a refusal of the ledger (R36).
 *
 * The error log can send what it records to an AI provider, and it asks the
 * company for its consent only when it knows the company. So the log always
 * carries the company, and only a clean sentence of the refusal (its code and
 * the kind of the error behind it): the raw error, whose sentence can carry
 * the SQL of the query and the values it carried, stays in the console of the
 * server.
 *
 * @param source - The route that refused the operation
 * @param error - The refusal the posting threw
 * @param tenantId - The company of the operation
 */
export function logGLRefusal(source: string, error: unknown, tenantId?: string): void {
  const refusal = glRefusal(error)
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error
  console.error(`[${source}] the ledger refused the posting`, cause)
  logError(
    source,
    new Error(`${refusal?.body.code ?? 'GL_POSTING_FAILED'}: the ledger refused the posting (${refusalKind(cause)})`),
    { tenantId },
  )
}

/**
 * The kinds of error behind a refusal, from a fixed list.
 *
 * The name of an error is a field anyone can write, so the log never takes it
 * as it is: an error of an unknown kind is logged as "unknown".
 */
const KNOWN_REFUSAL_KINDS = [
  'DrizzleQueryError',
  'AccountingPeriodClosedError',
  'GLAccountsMissingError',
  'GLAccountInvalidError',
  'GiftCardTenderIsLiabilityError',
  'GLFiscalYearNotFoundError',
  'LayawayPostingAccountsMissingError',
  'LayawayPostingFailedError',
  'Error',
] as const

function refusalKind(cause: unknown): string {
  if (!(cause instanceof Error)) return 'unknown'
  // The name is read ONCE, and the answer is the constant of the list, never
  // the name itself: a name read twice can change between the two reads.
  const name: unknown = cause.name
  return KNOWN_REFUSAL_KINDS.find((kind) => kind === name) ?? 'unknown'
}
