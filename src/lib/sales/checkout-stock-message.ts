type StockMessage = {
  name: string
  requested: string
  available: string
}

const stockPrefix = /^Insufficient stock(?: for)?:\s*/
const stockLine = /(.*?) \(need: (-?\d+(?:\.\d+)?), (?:available|have): (-?\d+(?:\.\d+)?)\)(?:, |$)/g

/**
 * The refusal of a checkout that ran out of stock, as the screen shows it.
 *
 * The server writes one refusal for the whole sale: "Insufficient stock for:
 * Coffee (need: 2, have: 1), Tea (need: 3, have: 0)". Every short line of it
 * is read and written in the language of the screen. A refusal that cannot be
 * read keeps the generic sentence, and a refusal that is not about the stock
 * is shown as it is (2.7-gap item 5).
 */
export function checkoutStockMessage(
  error: string | undefined,
  formatLine: (options: StockMessage) => string,
  generic: () => string,
  joinLines: (lines: string[]) => string,
): string | undefined {
  if (!error) return error
  if (!stockPrefix.test(error)) return error
  const details = error.replace(stockPrefix, '')
  const lines = Array.from(details.matchAll(stockLine))
  if (lines.length === 0 || lines.map(([line]) => line).join('') !== details) return generic()
  return joinLines(lines.map(([, name, requested, available]) => formatLine({ name, requested, available })))
}
