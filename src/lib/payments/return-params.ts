/**
 * The parameters a provider sends the customer back with.
 *
 * A provider builds the return url from the address we gave it at the checkout
 * and the parameters it wants to add. UPayments glues them to the value of a
 * parameter with a question mark instead of joining them to the query with an
 * ampersand, and the parameter it glues them to is not always the same one:
 *
 *   /api/billing/return?orderRef=PP-1234?payment_id=SESSION123&result=CAPTURED
 *   /api/billing/return?orderRef=PP-1234&status=cancelled?payment_id=SESSION123
 *
 * A url like that reads the value of the parameter it glued to as the whole
 * text `PP-1234?payment_id=SESSION123`, so the order is never found and the
 * reference of the attempt is never read.
 *
 * Every path that receives a return url reads its parameters here, so they are
 * read the same way everywhere: the value of ANY parameter is cut at its first
 * question mark, and the pairs written after it are read as parameters too.
 *
 * Nothing in this module decides anything about a payment. The parameters of a
 * return url are text a provider appended and a visitor may have typed, so the
 * status of a payment is never read from them: they only name the order and
 * the attempt the provider is asked about.
 *
 */

/** The name of the parameter that carries our own reference of the order. */
const ORDER_REF_PARAM = 'orderRef'

/** What a return url says. */
export interface ReturnParams {
  /**
   * Our own reference of the order: the text of `orderRef` up to the first
   * question mark.
   *
   * It is null when the url carries no reference of an order at all.
   */
  orderRef: string | null
  /**
   * The value of a parameter of the return url, or null when the url carries
   * no such parameter or carries an empty one.
   *
   * The parameters of the query and the pairs a provider glued to the value
   * of a parameter are both read. A parameter of the query wins over a glued
   * pair of the same name.
   *
   * The reference of the order is not a parameter: it is read as `orderRef`.
   */
  get(name: string): string | null
}

/**
 * Decodes one text of a query.
 *
 * A text that is not encoded correctly is kept as it is: a reference of a
 * provider is never lost to a stray percent sign.
 */
function decodeQueryText(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '))
  } catch {
    return text
  }
}

/**
 * Reads the pairs a provider glued to the value of a parameter.
 *
 * The first pair of a name is the one that counts, like the first value of a
 * parameter of a query.
 */
function readGluedPairs(text: string, into: Map<string, string>): void {
  for (const pair of text.split('&')) {
    if (pair === '') continue
    const equals = pair.indexOf('=')
    const name = decodeQueryText(equals === -1 ? pair : pair.slice(0, equals)).trim()
    if (name === '' || name === ORDER_REF_PARAM) continue
    if (into.has(name)) continue
    into.set(name, equals === -1 ? '' : decodeQueryText(pair.slice(equals + 1)))
  }
}

/**
 * Reads the parameters of a return url.
 *
 * The source is the query of the url, either as it is or as the text after
 * the question mark.
 */
export function parseReturnParams(source: URLSearchParams | string): ReturnParams {
  const query = typeof source === 'string' ? new URLSearchParams(source) : source

  const queryParams = new Map<string, string>()
  const gluedParams = new Map<string, string>()

  let orderRef = ''
  let orderRefSeen = false

  // The value of every parameter is cut at its first question mark: the text
  // before it is the value, and the pairs written after it are parameters the
  // provider glued to it.
  for (const [name, value] of query.entries()) {
    const mark = value.indexOf('?')
    const head = mark === -1 ? value : value.slice(0, mark)
    const tail = mark === -1 ? '' : value.slice(mark + 1)

    if (name === ORDER_REF_PARAM) {
      // The first value of the reference of the order is the one that counts.
      if (!orderRefSeen) {
        orderRef = head
        orderRefSeen = true
      }
    } else if (!queryParams.has(name)) {
      queryParams.set(name, head)
    }

    readGluedPairs(tail, gluedParams)
  }

  // The parameters of the query win over the pairs glued to a value.
  const params = new Map(gluedParams)
  for (const [name, value] of queryParams) params.set(name, value)

  return {
    orderRef: orderRef === '' ? null : orderRef,
    get(name: string): string | null {
      const value = (params.get(name) ?? '').trim()
      return value === '' ? null : value
    },
  }
}

/**
 * Reads the parameters of a return url a person handed over as text.
 *
 * The text may be the whole url the customer came back with, the address of
 * the page with its query, or the query alone. The query of a whole url is
 * read from the url itself, so the pairs a provider glued to a value are read
 * the way they are written.
 */
export function parseReturnUrlText(text: string): ReturnParams {
  const trimmed = (text ?? '').trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || trimmed.startsWith('/')) {
    try {
      return parseReturnParams(new URL(trimmed, 'http://localhost').searchParams)
    } catch {
      // A text that is not an address is read as the query it may be.
    }
  }
  return parseReturnParams(trimmed.replace(/^\?/, ''))
}
