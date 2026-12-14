/**
 * The body of the receipt of a stock transfer.
 *
 * The receive modal keeps one quantity per line of the transfer, keyed by the
 * id of the line (stock_transfer_items.id). The route reads them from
 * `receivedItems`, matched by `transferItemId`; `items` is the array of the
 * `update` action and must not carry them.
 */
export type ReceivedItem = { transferItemId: string; receivedQuantity: number }

export type ReceivedItemsResult =
  | { ok: true; receivedItems: ReceivedItem[] }
  | { ok: false; transferItemId: string }

/**
 * Turns the quantities typed in the modal into `receivedItems`. A blank or
 * non-numeric or negative quantity is refused: it names the line so the page
 * can say which one, and nothing is sent.
 */
export function buildReceivedItems(quantities: Record<string, string>): ReceivedItemsResult {
  const receivedItems: ReceivedItem[] = []
  for (const [transferItemId, raw] of Object.entries(quantities)) {
    const text = (raw ?? '').trim()
    const quantity = text === '' ? NaN : Number(text)
    if (!Number.isFinite(quantity) || quantity < 0) {
      return { ok: false, transferItemId }
    }
    receivedItems.push({ transferItemId, receivedQuantity: quantity })
  }
  return { ok: true, receivedItems }
}
