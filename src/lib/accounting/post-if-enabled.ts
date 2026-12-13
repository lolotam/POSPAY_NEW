/**
 * The shared conditional posting decision (research.md R07 of station 4.6, and
 * R05 of the layaway specification).
 *
 * The decision is taken once, from the snapshot the caller already holds: the
 * helper never reads the settings again, so a switch that is flipped while the
 * voucher is written cannot change the outcome of the request.
 *
 * When the switch is on the callback is mandatory: a throw propagates and a
 * null or undefined result raises `PostingRequiredError`, so the transaction of
 * the caller rolls back instead of recording a settlement without its voucher.
 * A caller never null-checks the result.
 */

/** The settings snapshot the decision is taken from. */
export interface ConditionalPostingSettings {
  autoPostSales: boolean
}

/** The answer of the decision: the effective switch and the result of the callback. */
export interface ConditionalPostingResult<T> {
  autoPostSales: boolean
  result: T | null
}

/** An enabled posting that produced nothing: the caller has to roll back. */
export class PostingRequiredError extends Error {
  constructor(message = 'The required accounting posting produced no voucher') {
    super(message)
    this.name = 'PostingRequiredError'
  }
}

/**
 * Runs the posting callback when auto-post is on, and answers the decision that
 * was taken with the result of the callback.
 *
 * @param settings - The accounting settings snapshot of the company, or null
 * @param post - The transaction-bound posting callback
 */
export async function postIfEnabled<T>(
  settings: ConditionalPostingSettings | null,
  post: () => Promise<T>,
): Promise<ConditionalPostingResult<T>> {
  const enabled = settings !== null && settings.autoPostSales === true
  if (!enabled) return { autoPostSales: false, result: null }

  const result = await post()
  if (result === null || result === undefined) throw new PostingRequiredError()

  return { autoPostSales: true, result }
}
