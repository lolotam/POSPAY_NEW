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
 */

/** The code of the refusal of a payout. */
export const LAYAWAY_PAYOUT_REFUSED = 'LAYAWAY_PAYOUT_REFUSED'

/** The sentence of the refusal, in the language of the server. */
export const LAYAWAY_PAYOUT_REFUSED_MESSAGE =
  'The money of a cancelled or forfeited layaway goes back to the store credit of the customer. No cash, card or bank payout is possible.'

/**
 * The methods that pay money out of the store.
 *
 * The store credit is not one of them: it is a liability of the company, not
 * money that leaves a drawer.
 */
const PAYOUT_METHODS = ['cash', 'card', 'bank_transfer', 'knet', 'online', 'gift_card']

/** A request that asks for a payout of the money of a layaway. */
export interface LayawayPayoutRequest {
  /** Whether the money goes back to the credit of the customer. */
  refundToCredit?: boolean | null
  /** The amount that is paid back. */
  refundAmount?: number | string | null
  /** The method the money is paid back with. */
  refundMethod?: string | null
}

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

  if (request.refundToCredit === false) return refusal

  const method = request.refundMethod?.trim().toLowerCase()
  if (method && PAYOUT_METHODS.includes(method)) return refusal

  if (!options.allowRefundAmount) {
    const amount = request.refundAmount
    if (amount !== undefined && amount !== null && Number(amount) > 0) return refusal
  }

  return null
}
