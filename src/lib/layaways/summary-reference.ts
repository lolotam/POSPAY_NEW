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
 * The number of the layaway a summary stands for, when the reference carries
 * one.
 */
export function layawayNoOfSummaryReference(reference: string | null | undefined): string | null {
  if (!isLayawaySummaryReference(reference)) return null
  const layawayNo = reference!.slice(LAYAWAY_SUMMARY_REFERENCE_PREFIX.length).trim()
  return layawayNo.length > 0 ? layawayNo : null
}
