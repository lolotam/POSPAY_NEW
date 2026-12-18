/**
 * The name of the method of payment of KNET, as the callers write it (R36,
 * fix round 2).
 *
 * The method of payment travels through the request, through the row of the
 * payout and through the helper of the ledger, and every one of them has to
 * recognise it. A method written `KNET`, `Knet` or ` knet ` is the SAME
 * method as `knet`, so the name is normalised ONCE, at the edge of the
 * request, and every check of the money of the bank reads the normalised
 * name.
 *
 * The helper is a leaf of the tree of the code: it imports nothing, so the
 * schema of the request may use it without dragging the ledger with it.
 */

/** The key of the mode of payment of KNET. */
export const KNET_METHOD_KEY = 'knet'

/**
 * Normalises the key of a method of payment.
 *
 * The spaces that are removed are the whitespace of ECMAScript, the same
 * set `String.prototype.trim()` removes. The SQL that reads the rows of
 * the modes of payment removes the same set
 * (src/lib/accounting/modes-of-payment.ts): the two read the SAME key, so
 * a key this helper calls KNET is a key the SQL finds.
 *
 * @param key - The key of the method of payment, as it was written
 * @returns The normalised key, or null when there is no key at all
 */
export function normalizeMethodKey(key: string | null | undefined): string | null {
  return key?.trim().toLowerCase() || null
}

/**
 * Normalises the name of a method of payment: the spaces are dropped and the
 * letters are lowercased, so the same method is always written the same way.
 *
 * @param method - The method of payment, as it was written
 * @returns The normalised name of the method (an empty string when there is
 *   no method at all)
 */
export function normalizePaymentMethod(method: string | null | undefined): string {
  return normalizeMethodKey(method) ?? ''
}

/**
 * True when the method of payment is KNET, whatever the case it was written
 * in.
 *
 * @param method - The method of payment, as it was written
 */
export function isKnet(method: string | null | undefined): boolean {
  return normalizeMethodKey(method) === KNET_METHOD_KEY
}
