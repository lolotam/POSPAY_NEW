type StockMessage = {
  name: string
  requested: string
  available: string
}

const stockPrefix = /^Insufficient stock(?: for)?:\s*/
const stockLine = /(.*?) \(need: (-?\d+(?:\.\d+)?), (?:available|have): (-?\d+(?:\.\d+)?)\)(?:, |$)/g
const stockRequest = /^Insufficient stock for (.+): requested (-?\d+(?:\.\d+)?), available (-?\d+(?:\.\d+)?)$/

export function checkoutStockMessage(
  error: string | undefined,
  formatLine: (options: StockMessage) => string,
  generic: () => string,
  joinLines: (lines: string[]) => string,
): string | undefined {
  if (!error) return error
  const request = stockRequest.exec(error)
  if (request) {
    const [, name, requested, available] = request
    return formatLine({ name, requested, available })
  }
  if (!stockPrefix.test(error)) return error
  const details = error.replace(stockPrefix, '')
  const lines = Array.from(details.matchAll(stockLine))
  if (lines.length === 0 || lines.map(([line]) => line).join('') !== details) return generic()
  return joinLines(lines.map(([, name, requested, available]) => formatLine({ name, requested, available })))
}
