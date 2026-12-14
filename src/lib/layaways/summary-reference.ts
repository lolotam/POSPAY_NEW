/**
 * The reserved reference of the summary payment row of a completed layaway
 * (station layaway cash, R06 and R08).
 *
 * The module holds nothing but the marker and the two readings of it, so a
 * screen can reserve the reference without loading the ledger of the company.
 */

/**
 * The prefix of the reference of a summary payment row.
 *
 * The reference of a summary is the prefix and the number of the layaway:
 * `LAYAWAY_SUMMARY:LAY-000001`.
 */
export const LAYAWAY_SUMMARY_REFERENCE_PREFIX = 'LAYAWAY_SUMMARY:'

/**
 * The length of the prefix.
 *
 * The readers that match the marker in SQL do it with
 * `left(reference, LAYAWAY_SUMMARY_REFERENCE_PREFIX_LENGTH)`, so the prefix
 * is matched LITERALLY: the underscore and the percent sign of the prefix
 * are not wildcards of a LIKE, and a row whose reference is
 * `LAYAWAYXSUMMARY:LAY-000001` is never a summary.
 */
export const LAYAWAY_SUMMARY_REFERENCE_PREFIX_LENGTH = LAYAWAY_SUMMARY_REFERENCE_PREFIX.length

/** The reference of the summary payment row of a layaway. */
export function layawaySummaryReference(layawayNo: string): string {
  return `${LAYAWAY_SUMMARY_REFERENCE_PREFIX}${layawayNo}`
}

/**
 * Whether a reference is the reference of a summary payment row.
 *
 * The reference is free text, but this one is reserved: the schema of the
 * payment references refuses it, so the only rows that carry it are the rows
 * the completion wrote.
 */
export function isLayawaySummaryReference(reference: string | null | undefined): boolean {
  return typeof reference === 'string' && reference.startsWith(LAYAWAY_SUMMARY_REFERENCE_PREFIX)
}

/**
 * Whether a payment row is the summary of a completed layaway.
 *
 * The reference alone is not enough: it is free text, and a cashier may type
 * the very same words on a receipt of their own. The row of the system is
 * recognised by its reference AND by the receiver it does not have
 * (`receivedBy IS NULL`), exactly the way the row that pins the money of the
 * header of a sale is recognised (`isLegacyHeaderPinRow` in
 * `src/lib/utils/pos-calculations.ts`): no receipt of a person ever carries
 * no receiver.
 */
export function isLayawaySummaryRow(row: {
  reference?: string | null
  receivedBy?: string | null
}): boolean {
  if (!isLayawaySummaryReference(row.reference)) return false
  return row.receivedBy === null || row.receivedBy === undefined
}

/**
 * The shape of the number of a layaway, exactly the way
 * `DOCUMENT_SERIES.layaway` writes it (`src/lib/db/document-number.ts`):
 * the `LAY-` prefix and the counter padded to six digits, so six digits, or
 * more digits without a leading zero. The counter starts at one, so a number
 * of zeros only is never written.
 */
const LAYAWAY_NO_PATTERN = /^LAY-(?!0{6}$)(?:\d{6}|[1-9]\d{6,})$/

/**
 * The number of the layaway a summary stands for, when the reference carries
 * a valid one.
 *
 * Anything after the prefix that is not the number of a layaway is not a
 * number (review round 5, P1-c): the reference names no contract, and the
 * readers treat the row as a summary that proves nothing, never as an
 * ordinary receipt.
 */
export function layawayNoOfSummaryReference(reference: string | null | undefined): string | null {
  if (!isLayawaySummaryReference(reference)) return null
  const layawayNo = reference!.slice(LAYAWAY_SUMMARY_REFERENCE_PREFIX.length).trim()
  return LAYAWAY_NO_PATTERN.test(layawayNo) ? layawayNo : null
}
