/**
 * QA #226: goods a stock transfer shipped but the destination did not receive.
 * The receipt writes one `adjustment` movement per short line, with a negative
 * quantity, this reference type and the transfer as reference, and the reason
 * the receiver gave as notes.
 */
export const TRANSIT_LOSS_REFERENCE = 'stock_transfer_loss'
