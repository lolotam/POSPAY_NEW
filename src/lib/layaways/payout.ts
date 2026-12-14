/**
 * The money of a cancelled or forfeited layaway (station layaway cash, R07).
 *
 * The owner decided on 2026-12-11: a cancelled layaway is refunded as store
 * credit only (decision C). The money never leaves the drawer of a shift, and
 * no cash, card or bank payout is possible.
 *
 * A request that asks for a payout is refused at the validation of the
 * request, before anything is written: the refusal carries a code, so the
 * screen can show the sentence in the language of the cashier instead of the
 * prose of the server (the code is in the catalogue of the errors, in both
 * languages).
 *
 * The refusal is an ALLOW list, not a list of the methods that pay out: only
 * the store credit may be named, and every other method is a payout. A method
 * the list of the payouts does not know is a payout too (fix round 1, item 5).
 */

/** The code of the refusal of a payout. */
export const LAYAWAY_PAYOUT_REFUSED = 'LAYAWAY_PAYOUT_REFUSED'

/** The sentence of the refusal, in the language of the server. */
export const LAYAWAY_PAYOUT_REFUSED_MESSAGE =
  'The money of a cancelled or forfeited layaway goes back to the store credit of the customer. No cash, card or bank payout is possible.'

/**
 * The only method the money of a layaway may be paid back with: the store
 * credit of the customer.
 */
export const LAYAWAY_STORE_CREDIT_METHOD = 'credit'

/** A request that asks for a payout of the money of a layaway. */
export interface LayawayPayoutRequest {
  /** Whether the money goes back to the credit of the customer. */
  refundToCredit?: boolean | null
  /** The amount that is paid back. */
  refundAmount?: number | string | null
  /** The method the money is paid back with. */
  refundMethod?: string | null
}

/**
 * The keys a request that CANCELS a layaway may carry.
 *
 * The request of a cancellation names the status of the contract and why it
 * is cancelled, and nothing else: a key that is not named here is a request
 * the route does not know, and it may be a request for a payout (fix round 3,
 * P2-2).
 */
export const LAYAWAY_CANCEL_ALLOWED_KEYS: readonly string[] = [
  'status',
  'cancellationReason',
  'dueDate',
  'notes',
  'expectedUpdatedAt',
  'refundToCredit',
  'refundAmount',
  'refundMethod',
]

/**
 * The keys a request that FORFEITS a layaway may carry.
 *
 * The request of a forfeit names the share of the money that goes back to the
 * credit of the customer and why the contract is forfeited.
 */
export const LAYAWAY_FORFEIT_ALLOWED_KEYS: readonly string[] = [
  'refundPercentage',
  'refundAmount',
  'refundToCredit',
  'refundMethod',
  'reason',
]

/** The options of the reading of a payout request. */
export interface LayawayPayoutOptions {
  /**
   * Whether an amount of money may be named.
   *
   * The forfeit of a layaway names the share of the money that goes back to
   * the credit of the customer, so an amount is allowed there. The
   * cancellation of a layaway pays the whole amount back, so an amount is a
   * request for a payout there.
   */
  allowRefundAmount?: boolean
  /**
   * The keys the request may carry, when the reader knows them.
   *
   * A key that is not named here is a request the route does not know, and it
   * may be a request for a payout: the refusal comes before the validation
   * strips it (fix round 3, P2-2).
   */
  allowedKeys?: readonly string[]
}

/**
 * The refusal of a request that asks for a payout of the money of a layaway,
 * or null when the request asks for the store credit.
 */
export function layawayPayoutRefusal(
  request: LayawayPayoutRequest,
  options: LayawayPayoutOptions = {},
): { error: string; code: string } | null {
  const refusal = { error: LAYAWAY_PAYOUT_REFUSED_MESSAGE, code: LAYAWAY_PAYOUT_REFUSED }

  // The money that does not go back to the credit of the customer is money
  // that leaves the store.
  if (request.refundToCredit === false) return refusal

  // The method the money is paid back with: only the store credit is allowed.
  // Every other method is a payout, and a method that is not even a known
  // one is a payout too.
  const method =
    typeof request.refundMethod === 'string'
      ? request.refundMethod.trim().toLowerCase()
      : ''
  if (method !== '' && method !== LAYAWAY_STORE_CREDIT_METHOD) return refusal

  // The amount of the money that is paid back: the cancellation pays the
  // whole amount to the credit of the customer, so an amount in the request
  // is a request for a payout.
  if (
    !options.allowRefundAmount &&
    request.refundAmount !== undefined &&
    request.refundAmount !== null
  ) {
    return refusal
  }

  return null
}

/**
 * The refusal of a request that asks for a payout, read from the RAW body of
 * the request.
 *
 * The validation of a request strips the fields it does not know and drops
 * the empty values, so a field that asks for a payout can be gone by the time
 * the parsed body is read. The raw body IS the request: the refusal looks at
 * it, and a request that names a payout never reaches the validation.
 *
 * The raw body is a plain object: a body that is not one carries no field
 * that could ask for a payout.
 */
export function layawayPayoutRefusalFromRaw(
  raw: unknown,
  options: LayawayPayoutOptions = {},
): { error: string; code: string } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const body = raw as Record<string, unknown>

  const refusal = { error: LAYAWAY_PAYOUT_REFUSED_MESSAGE, code: LAYAWAY_PAYOUT_REFUSED }

  // The request may only carry the keys the operation names. A key that is
  // not one of them asks for something the operation does not do, and the
  // operation may be a payout of the money of the layaway (fix round 3,
  // P2-2).
  if (options.allowedKeys) {
    for (const key of Object.keys(body)) {
      if (!options.allowedKeys.includes(key)) return refusal
    }
  }

  if (body.refundToCredit === false) return refusal

  const method =
    typeof body.refundMethod === 'string' ? body.refundMethod.trim().toLowerCase() : ''
  if (method !== '' && method !== LAYAWAY_STORE_CREDIT_METHOD) return refusal

  if (
    !options.allowRefundAmount &&
    'refundAmount' in body &&
    body.refundAmount !== undefined
  ) {
    return refusal
  }

  return null
}

/**
 * The refusal of a request that asks for a payout, read from the RAW body of
 * a request that carries a given status.
 *
 * A route that answers more than one thing (the cancellation of a layaway
 * and the edit of its notes, for instance) refuses a payout only for the
 * request that pays out: the raw body says which of them it is.
 */
export function layawayPayoutRefusalForStatus(
  raw: unknown,
  status: string,
  options: LayawayPayoutOptions = {},
): { error: string; code: string } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const body = raw as Record<string, unknown>
  if (body.status !== status) return null
  return layawayPayoutRefusalFromRaw(raw, options)
}
